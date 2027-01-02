import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { generateKeyPairSync, sign } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { withChrome } from './chrome.mjs'

async function openPureLocal({send,evalJS,url,errors}, otaFixture) {
  await send('Page.navigate',{url})
  for (let i=0;i<200;i++) {
    if (await evalJS('document.body?.dataset.ready')) break
    assert.deepEqual(errors,[])
    await sleep(20)
  }
  assert.equal(await evalJS('document.body.dataset.ready'),'true')
  if (otaFixture) {
    await evalJS(`((ota) => {
      const toB64 = text => btoa(unescape(encodeURIComponent(text)))
      window.ShangAndroid = {
        haptic() {}, setSystemBars() {}, cancelRequest() {},
        getAppInfo: () => JSON.stringify({version:'2.0.178'}),
        getOtaStatus: () => JSON.stringify({
          supported:true, activeSlot:'bundled', activeVersion:'2.0.178', activeSequence:0,
          publicKey:ota.publicKey, manifestUrl:'https://nai.shangworlds.com/ota-mobile/manifest.json'
        }),
        httpRequest(id, json) {
          const {url} = JSON.parse(json)
          const send = (body, status = 200) => setTimeout(() => window.__shangHttpCallback(id, JSON.stringify({
            status, body, headers: {'content-type':'application/json'}
          })), 0)
          if (url.endsWith('/manifest')) return send(ota.manifest)
          if (url.endsWith('/manifest.sig')) return send(ota.sig)
          send('{}', 404)
        }
      }
    })(${JSON.stringify(otaFixture)})`)
  }
}

test('Pure local mobile: defaults to official, hides retired relay UI, supports home positive/negative & quick params', () =>
  withChrome(async browser => {
    const {send,evalJS,errors} = browser
    await openPureLocal(browser)
    for (const width of [360,390,430]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:844,mobile:true,deviceScaleFactor:2})
      await evalJS(`(async () => {
        const $ = s => document.querySelector(s)
        const check = (ok, why) => { if (!ok) throw new Error(why) }
        check(document.documentElement.scrollWidth <= innerWidth, 'No horizontal overflow at ' + innerWidth)
        check($('#connectRelay').hidden && !$('#connectRelay').offsetWidth, 'Retired Shang Cloud hero CTA hidden')
        check(!$('#connectNovel').hidden && $('#connectNovel').offsetWidth > 0, 'Official Token CTA visible')
        check(!$('#connectThird').hidden && $('#connectThird').offsetWidth > 0, 'Custom endpoint CTA visible')
        const tabs = [...document.querySelectorAll('#studioPolarity button')].map(b => b.dataset.value)
        check(tabs.join(',') === 'positive,negative,ai', 'Home composer has positive, negative and AI tabs')
        // Positive / Negative bidirectional sync
        $('#studioPolarity [data-value=positive]').click()
        $('#studioInput').value = '1girl, cherry blossoms'
        $('#studioInput').dispatchEvent(new Event('input', {bubbles:true}))
        check($('#prompt').value === '1girl, cherry blossoms', 'Positive synced to #prompt')
        $('#studioPolarity [data-value=negative]').click()
        $('#studioInput').value = 'lowres, bad anatomy'
        $('#studioInput').dispatchEvent(new Event('input', {bubbles:true}))
        check($('#undesired').value === 'lowres, bad anatomy', 'Negative synced to #undesired')
        $('#studioPolarity [data-value=positive]').click()
        check($('#studioInput').value === '1girl, cherry blossoms', 'Positive restored on tab switch')
        // Home Quick-Params Bar bidirectional sync & 44px touch targets
        const v45 = $('#studioQuickModels [data-value="nai-diffusion-4-5-full"]')
        check(!!v45, 'V4.5 Full pill present in #studioQuickModels')
        v45.click()
        check($('#model').value === 'nai-diffusion-4-5-full', 'Quick model pill updates #model')
        const s35 = $('#studioQuickTune [data-qstep="35"]')
        s35.click()
        check($('#steps').value === '35', 'Quick step pill updates #steps')
        const c6 = $('#studioQuickTune [data-qscale="6"]')
        c6.click()
        check($('#scale').value === '6', 'Quick CFG pill updates #scale')
        for (const btn of document.querySelectorAll('#studioQuickParams button')) {
          const r = btn.getBoundingClientRect()
          if (!r.width) continue
          check(r.height >= 43.9 && r.width >= 43.9, 'Quick param touch target >= 44px: ' + btn.textContent + ' ' + r.width + 'x' + r.height)
        }
        // Reset back to defaults
        $('#studioQuickModels [data-value="nai-diffusion-5-full"]')?.click()
        $('#studioQuickTune [data-qstep="28"]')?.click()
        $('#studioQuickTune [data-qscale="5"]')?.click()
        // Settings dialog hides Shang Relay & pricing shortcut
        $('#settings').click()
        check($('#channels [data-channel=shang_relay]').hidden, 'Relay channel button hidden')
        check($('#relayPanel').hidden && !$('#relayPanel').offsetWidth, 'Relay panel hidden')
        check(!$('#relayPricingShortcut').offsetWidth, 'Pricing shortcut hidden')
        check(!$('#writeHostedAI')?.offsetWidth, 'Hosted AI hidden')
        $('#config [data-close]').click()
      })()`)
      assert.deepEqual(errors,[])
    }
  }))

test('Pure local mobile: signed OTA manifest verification works without cloud login', () =>
  withChrome(async browser => {
    const {evalJS,errors} = browser
    const pair = generateKeyPairSync('ed25519')
    const manifest = Buffer.from(JSON.stringify({algorithm:'ed25519',channel:'stable',sequence:14,
      min_shell_version:'2.0.162',bundle_version:'2.0.178'}))
    const fixture = {
      publicKey:Buffer.from(pair.publicKey.export({format:'jwk'}).x,'base64url').toString('base64'),
      manifest:manifest.toString('base64'),sig:sign(null,manifest,pair.privateKey).toString('base64')
    }
    await openPureLocal(browser, fixture)
    await evalJS(`(async () => {
      const {checkOta} = await import('./ota-client.js')
      const result = await checkOta({baseUrl:'https://nai.shangworlds.com', publicKey:${JSON.stringify(fixture.publicKey)}})
      if (!result || result.status !== 'otaVerified' || result.sequence !== 14 || result.bundleVersion !== '2.0.178') {
        throw new Error('Unexpected OTA result: ' + JSON.stringify(result))
      }
    })()`)
    assert.deepEqual(errors,[])
  }))

test('Cloud account: localized labels and Android ships the exact web files', async () => {
  const {t} = await import('../web/i18n.js')
  for (const file of ['app.js','i18n.js','index.html','style.css']) {
    const synced = new URL('../android/app/src/main/assets/web/'+file,import.meta.url)
    if (existsSync(synced)) {
      assert.deepEqual(readFileSync(new URL('../web/'+file,import.meta.url)), readFileSync(synced))
    }
  }
  const saved = globalThis.document
  try {
    for (const key of ['official','third_party','stepsLabel','positive','negative']) {
      const texts = ['zh-CN','en','ja'].map(lang => {
        globalThis.document = {documentElement:{lang}}
        return t(key)
      })
      for (const text of texts) {
        assert.ok(text.trim())
        assert.deepEqual(text.match(/\{\w+\}/g),texts[0].match(/\{\w+\}/g))
      }
    }
  } finally {
    if (saved) globalThis.document = saved
    else delete globalThis.document
  }
})
