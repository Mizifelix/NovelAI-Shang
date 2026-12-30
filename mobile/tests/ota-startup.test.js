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

function install({mode,status,pendingVersion,conflict}) {
  localStorage.clear()
  localStorage.setItem('shang.relay.v1',JSON.stringify({config:{mode,relayUrl:'https://custom.invalid'}}))
  if (conflict) localStorage.setItem('shang.otaKey:' + conflict,'custom')
  window.calls = []
  window.ShangAndroid = {
    setSystemBars(){}, haptic(){},
    confirmOtaReady(){ calls.push('ready') },
    getOtaStatus(){ calls.push('status'); return JSON.stringify({pendingVersion}) },
    applyMobileOta(id,json){
      calls.push(JSON.parse(json))
      if (status === 'offline') throw new Error('offline')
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
      assert.equal(await evaluate('document.querySelector("header #otaBanner").innerText'),'新版本 2.0.164 已就绪 · 点此重启生效')
      assert.equal(await evaluate('document.getElementById("otaBanner").click(); calls.at(-1)'),'reload')
    })
  })
}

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
