import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { t } from '../web/i18n.js'

const root = new URL('../web/',import.meta.url)
const source = file => readFileSync(new URL(file,root),'utf8')

test('Relay: all three locales have the same labels, statuses and placeholders', tCase => {
  const definitions = [...source('i18n.js').matchAll(/^  (\w+)(?:: |,$)/gm)].map(match => match[1])
  const keys = new Set(definitions)
  for (const key of ['cloudArtists','otaNotPublished','relayGallery','relayGalleryHint','relayCredits','quotaPortal','relayAdvanced','hostedRate']) {
    assert.ok(keys.has(key),key)
  }
  const html = source('index.html')
  for (const id of ['accountTab','modelsTab','relayPricingShortcut']) assert.ok(html.includes('id="'+id+'"'),id)
  assert.doesNotMatch(html,/id="(?:relayConnection|relayEdit|relayPaidCredits|relayMembership|relayReserved|relayLimit|relayShop|relayOrderList|relayVoucher|relayPayment|relayWaiting|relayPendingTopup)"/)
  assert.doesNotMatch(source('app.js'),/\brelay\.(?:products|pricing|createOrder|checkOrder|orders|redeem|proof)\(/)
  for (const [,key] of source('index.html').matchAll(/data-(?:i|tip|p)="(\w+)"/g)) keys.add(key)
  for (const file of ['app.js','http.js','ota-client.js','relay-client.js','novelai-client.js']) {
    for (const [,key] of source(file).matchAll(/'((?:relay|ota)[A-Z]\w*)'/g)) {
      if (file !== 'app.js' || definitions.includes(key)) keys.add(key)
    }
  }
  const original = globalThis.document
  tCase.after(() => {
    if (original) globalThis.document = original
    else delete globalThis.document
  })
  for (const key of keys) {
    const texts = ['zh-CN','en','ja'].map(lang => {
      globalThis.document = {documentElement:{lang}}
      const text = t(key)
      assert.ok(text?.trim(),key + ' · ' + lang)
      return text
    })
    if (key === 'chatPure') assert.deepEqual(texts,['自由释放','Free Release','フリー解放'])
    if (key === 'freeTip' || key === 'freeHint') for (const text of texts) assert.match(text,/GPT \/ Gemini \/ Claude/)
    if (key === 'shang_relay') assert.deepEqual(texts,['Shang 云端','Shang Cloud','Shang クラウド'])
    if (key === 'relayDefaultHost') assert.deepEqual(texts,['Shang 云端（默认）','Shang Cloud (Default)','Shang クラウド（デフォルト）'])
    if (key === 'third_party') assert.deepEqual(texts,['自定义服务','Custom Endpoint','カスタム接続'])
    if (key === 'official') assert.deepEqual(texts,['官方账号','Official Account','公式アカウント'])
    if (key === 'relayGallery') assert.deepEqual(texts,['画风图鉴','Style gallery','画風図鑑'])
    const params = text => [...text.matchAll(/\{\w+\}/g)].map(match => match[0]).sort()
    assert.deepEqual(params(texts[1]),params(texts[0]),key)
    assert.deepEqual(params(texts[2]),params(texts[0]),key)
  }
  tCase.diagnostic(keys.size + ' labels checked in zh-CN, en and ja')
})

test('Public mobile: no embedded secrets, personal addresses, machine paths or private relay hosts', () => {
  const forbidden = /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:sk[-]shang-|pst[-]|Bearer\s+)[\w.-]{20,}|[\w.%+-]+@[\w.-]+\.[a-z]{2,}|[a-z]:[\\/]+(?:Users|Documents and Settings|Codex)|\/(?:home|Users)\/[^/\s]+\/|\uFFFD/i
  for (const file of readdirSync(root)) assert.equal(forbidden.test(source(file)),false,file)
  const relay = ['relay-client.js','ota-client.js','novelai-client.js','http.js','app.js','index.html','i18n.js']
  const hosts = new Set(relay.flatMap(file =>
    [...source(file).matchAll(/https?:\/\/([\w.-]+)/gi)].map(match => match[1])))
  assert.deepEqual(hosts,new Set(['image.novelai.net','nai.shangworlds.com']))
})
