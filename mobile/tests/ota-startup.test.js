import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { withChrome } from './chrome.mjs'
import { DEFAULT_RELAY } from '../web/relay-client.js'
import { DEFAULT_OTA_PUBLIC_KEY } from '../web/ota-client.js'

test('OTA: Android assets exactly mirror the web directory', () => {
  const src = new URL('../web/',import.meta.url)
  const dest = new URL('../android/app/src/main/assets/web/',import.meta.url)
  assert.deepEqual(readdirSync(dest).sort(),readdirSync(src).sort())
  for (const name of readdirSync(src)) {
    assert.ok(readFileSync(new URL(name,src)).equals(readFileSync(new URL(name,dest))),name)
  }
})

function install({mode,status,pendingVersion,conflict,relayUrl='https://custom.invalid'}) {
  localStorage.clear()
  localStorage.setItem('shang.relay.v1',JSON.stringify({config:{mode,relayUrl}}))
  if (conflict) localStorage.setItem('shang.otaKey:' + conflict,'custom')
  window.calls = []
  const interval = window.setInterval
  window.setInterval = (fn,ms,...args) => {
    if (ms === 900000) window.checkInterval = fn
    return interval(fn,ms,...args)
  }
  const timeout = window.setTimeout
  window.setTimeout = (fn,ms,...args) => {
    if (ms === 150000) window.expireCheck = fn
    if (ms === 15000) window.runRetry = fn
    return timeout(fn,ms,...args)
  }
  window.stageSlot = () => { pendingVersion = '2.0.169' }
  window.ShangAndroid = {
    setSystemBars(){}, haptic(){},
    confirmOtaReady(){ calls.push('ready') },
    getOtaStatus(){
      if (!calls.includes('status')) calls.push('status')
      return JSON.stringify({pendingVersion,pendingSequence:pendingVersion ? 10 : undefined,bundleVersion:'2.0.166',sequence:7})
    },
    applyMobileOta(id,json){
      calls.push(JSON.parse(json))
      if (status === 'held') {
        window.finishOta = result => window.__shangOtaCallback(id,JSON.stringify({status:result,bundleVersion:'2.0.169'}))
        return
      }
      if (status === 'offline') throw new Error('offline')
      if (status === 'reconnect') {
        if (calls.length === 3) throw new Error('offline')
        status = 'otaApplied'
      }
      queueMicrotask(() => window.__shangOtaCallback(id,JSON.stringify({status,bundleVersion:'2.0.164'})))
    },
    reloadApp(){ calls.push('reload') },
    openPaymentUrl(url){ calls.push(url); return true }
  }
}

async function boot(options,check) {
  await withChrome(async ({send,evalJS,url,errors}) => {
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'(' + install + ')(' + JSON.stringify(options) + ')'})
    await send('Page.navigate',{url})
    for (let i=0;i<200 && !await evalJS('window.calls?.includes("status")');i++) await sleep(25)
    const calls = await evalJS('window.calls')
    assert.deepEqual(calls.slice(0,2),['ready','status'])
    assert.deepEqual(calls.slice(2),options.conflict ? [] : [{baseUrl:DEFAULT_RELAY,publicKey:DEFAULT_OTA_PUBLIC_KEY}])
    assert.equal(await evalJS('document.getElementById("toast").hidden'),true)
    await check(evalJS)
    assert.deepEqual(errors,[])
  })
}

for (const mode of ['official','third_party','shang_relay']) {
  test('OTA: silent default-site check and explicit restart in ' + mode, async () => {
    await boot({mode,status:'otaApplied'},async evaluate => {
      assert.equal(await evaluate('document.querySelector("header #otaBanner").innerText'),'检测到更新 2.0.164 · 点击更新')
      assert.equal(await evaluate('document.getElementById("otaBanner").click(); calls.at(-1)'),'reload')
    })
  })
}

test('OTA: foreground timer and resume check respect visibility and cooldown', async () => {
  await boot({mode:'third_party',status:'otaUnchanged'},async evaluate => {
    await evaluate('document.dispatchEvent(new Event("visibilitychange"))')
    assert.equal(await evaluate('calls.length'),3)
    await evaluate('Object.defineProperty(document,"hidden",{configurable:true,value:true}); checkInterval()')
    assert.equal(await evaluate('calls.length'),3)
    await evaluate('delete document.hidden; checkInterval()')
    assert.equal(await evaluate('calls.length'),4)
    await evaluate('const time = Date.now(); Date.now=()=>time+61000; document.dispatchEvent(new Event("visibilitychange"))')
    assert.equal(await evaluate('calls.length'),5)
    assert.equal(await evaluate('!!document.getElementById("otaBanner")'),false)
  })
})

test('OTA: failure is visible without changing provider; reconnect deduplicates and pins one working update', async () => {
  await boot({mode:'official',status:'reconnect'},async evaluate => {
    await evaluate('document.getElementById("settings").click()')
    assert.equal(await evaluate('document.getElementById("mobileOtaCheck").offsetWidth > 0'),true)
    assert.match(await evaluate('document.getElementById("mobileOtaVersion").textContent'),/2\.0\.166 · #7/)
    assert.match(await evaluate('document.getElementById("mobileOtaStatus").textContent'),/失败/)
    await evaluate('document.getElementById("config").close(); for (let i=0;i<3;i++) dispatchEvent(new Event("online"))')
    assert.equal(await evaluate('calls.length'),4)
    assert.equal(await evaluate('document.querySelectorAll("header #otaBanner").length'),1)
    await evaluate('document.querySelector("nav button:last-child").click(); dispatchEvent(new Event("online"))')
    assert.equal(await evaluate('calls.length'),4)
    assert.equal(await evaluate('document.getElementById("otaBanner").click(); calls.at(-1)'),'reload')
  })
})

test('OTA: offline startup preserves an already downloaded update', async () => {
  await boot({mode:'official',pendingVersion:'2.0.163',status:'offline'},async evaluate => {
    assert.match(await evaluate('document.getElementById("otaBanner").textContent'),/2\.0\.163/)
  })
})

test('OTA: conflicting key prevents silent installs without hiding a pending update', async () => {
  await boot({mode:'third_party',pendingVersion:'2.0.163',conflict:DEFAULT_RELAY},async evaluate => {
    assert.equal(await evaluate('document.getElementById("otaBanner").click(); calls.at(-1)'),'reload')
  })
})

test('OTA: an old shell links to the APK, never restarts', async () => {
  await boot({mode:'official',status:'otaShellOld'},async evaluate => {
    assert.match(await evaluate('document.getElementById("otaBanner").textContent'),/2\.0\.162/)
    assert.equal(await evaluate('document.getElementById("otaBanner").click(); calls.at(-1)'),'https://nai.shangworlds.com/downloads/')
  })
})

test('OTA: advanced manual check and foreground events share one native request in both directions',async () => {
  await boot({mode:'shang_relay',status:'held',relayUrl:DEFAULT_RELAY},async evaluate => {
    await evaluate('document.getElementById("otaKey").value=calls[2].publicKey; document.getElementById("relayCheck").click(); dispatchEvent(new Event("online"))')
    assert.equal(await evaluate('calls.length'),3)
    await evaluate('finishOta("otaUnchanged")')
    assert.equal(await evaluate('document.getElementById("cancel").hidden'),true)
    await evaluate('document.getElementById("relayCheck").click(); checkInterval(); dispatchEvent(new Event("online"))')
    assert.equal(await evaluate('calls.length'),4)
    await evaluate('finishOta("otaApplied")')
    assert.equal(await evaluate('document.querySelectorAll("#otaBanner").length'),1)
    assert.match(await evaluate('document.getElementById("relayReport").textContent'),/2\.0\.169/)
  })
})

test('OTA: lost callback recovers the verified pending slot even during resume cooldown',async () => {
  await boot({mode:'third_party',status:'held'},async evaluate => {
    await evaluate('stageSlot(); document.dispatchEvent(new Event("visibilitychange"))')
    assert.equal(await evaluate('calls.length'),3)
    assert.match(await evaluate('document.getElementById("otaBanner").textContent'),/2\.0\.169/)
    assert.equal(await evaluate('document.getElementById("mobileOtaCheck").disabled'),false)
    await evaluate('expireCheck()')
    assert.equal(await evaluate('document.getElementById("otaBanner").click(); calls.at(-1)'),'reload')
  })
})

test('OTA: timeout is not success; retry recovers a late verified slot and ignores abandoned replies',async () => {
  await boot({mode:'official',status:'held'},async evaluate => {
    await evaluate('expireCheck()')
    assert.match(await evaluate('document.getElementById("otaBanner").textContent'),/重试/)
    await evaluate('finishOta("otaApplied")')
    assert.equal(await evaluate('document.getElementById("otaRestart").hidden'),true)
    await evaluate('stageSlot(); runRetry()')
    assert.equal(await evaluate('calls.length'),3)
    assert.match(await evaluate('document.getElementById("otaBanner").textContent'),/2\.0\.169/)
    assert.equal(await evaluate('document.getElementById("mobileOtaCheck").click(); calls.at(-1)'),'reload')
  })
})

test('OTA: pinned key blocks silent checks; one-time official consent does not rewrite it',async () => {
  await boot({mode:'official',status:'otaUnchanged',conflict:DEFAULT_RELAY},async evaluate => {
    await evaluate('window.prompts=0; window.confirm=()=>++prompts===2; document.getElementById("mobileOtaCheck").click()')
    assert.equal(await evaluate('calls.length'),2)
    await evaluate('document.getElementById("mobileOtaCheck").click()')
    assert.equal(await evaluate('prompts'),2)
    assert.equal(await evaluate('calls.length'),3)
    assert.equal(await evaluate('localStorage.getItem("shang.otaKey:"+calls[2].baseUrl)'),'custom')
  })
})

test('OTA: invalid signatures show a retry, never an install action',async () => {
  await boot({mode:'third_party',status:'otaBadSignature'},async evaluate => {
    assert.match(await evaluate('document.getElementById("otaBanner").textContent'),/签名无效.*重试/)
    await evaluate('document.getElementById("otaBanner").click()')
    assert.equal(await evaluate('calls.length'),4)
    assert.equal(await evaluate('document.getElementById("otaRestart").hidden'),true)
    assert.equal(await evaluate('calls.includes("reload")'),false)
  })
})

test('OTA: rollback protection directs the user to an in-place APK upgrade',async () => {
  await boot({mode:'official',status:'otaRollback'},async evaluate => {
    assert.match(await evaluate('document.getElementById("otaBanner").textContent'),/已拦截.*覆盖安装/)
    assert.equal(await evaluate('document.getElementById("otaRestart").hidden'),true)
    assert.equal(await evaluate('document.getElementById("otaBanner").click(); calls.at(-1)'),'https://nai.shangworlds.com/downloads/')
  })
})
