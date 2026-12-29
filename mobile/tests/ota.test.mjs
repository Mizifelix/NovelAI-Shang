import assert from 'node:assert/strict'
import test from 'node:test'
import { checkOta, DEFAULT_OTA_PUBLIC_KEY } from '../web/ota-client.js'

const baseUrl = 'https://relay.invalid/suite'
const manifest = {
  algorithm:'ed25519', channel:'stable', bundle_version:'1.3.0', sequence:12, min_shell_version:'2.0.162',
  files:{'index.html':{sha256:'a'.repeat(64), size:1}}
}

test('OTA: verify exact bytes, reject bad signatures and enforce the per-site sequence and shell version', async t => {
  const storage = new Map()
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {configurable:true, value:{
    getItem:key => storage.get(key) ?? null,
    setItem:(key,value) => storage.set(key,value)
  }})
  globalThis.FileReader = class {
    async readAsDataURL(blob) {
      this.result = 'data:;base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64')
      this.onload()
    }
  }
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved)
    else delete globalThis.localStorage
    delete globalThis.FileReader
  })
  const pair = await crypto.subtle.generateKey('Ed25519', false, ['sign','verify'])
  const publicKey = Buffer.from(await crypto.subtle.exportKey('raw',pair.publicKey)).toString('base64')
  const check = options => checkOta({baseUrl, publicKey, ...options})
  let bytes, signature
  async function publish(metadata) {
    bytes = Buffer.from(JSON.stringify({...manifest, ...metadata}, null, 2) + '\n')
    signature = Buffer.from(await crypto.subtle.sign('Ed25519', pair.privateKey, bytes)).toString('base64')
  }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url,options) => {
    calls.push(url)
    assert.equal(options.method, 'GET')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.deepEqual(options.headers, {'Cache-Control':'no-cache'})
    if (url.endsWith('/manifest.sig')) return new Response(signature)
    return new Response(bytes)
  })

  await publish()
  assert.equal(DEFAULT_OTA_PUBLIC_KEY,'fG6bE3fzxfJVINjG3xyWEPSF7FepF2CatYKfQfdTcFs=')
  assert.equal((await check({publicKey:'invalid'})).status,'otaBadKey')
  await assert.rejects(check({baseUrl:'http://relay.invalid'}))
  await assert.rejects(check({signal:AbortSignal.abort()}),{name:'AbortError'})
  assert.deepEqual(calls,[])
  assert.equal((await checkOta({baseUrl})).status,'otaBadSignature')
  assert.deepEqual(calls,[baseUrl + '/v1/ota/mobile/manifest', baseUrl + '/v1/ota/mobile/manifest.sig'])
  bytes = Buffer.concat([bytes,Buffer.from(' ')])
  assert.equal((await check()).status,'otaBadSignature')
  signature = 'invalid'
  assert.equal((await check()).status,'otaBadSignature')
  for (const invalid of [{sequence:0}, {sequence:1.5}, {sequence:'15'}, {min_shell_version:'2.x.0'},
    {algorithm:'hmac-sha256'}, {channel:'beta'}]) {
    await publish(invalid)
    assert.equal((await check()).status,'otaInvalid')
  }
  await publish({sequence:20, min_shell_version:'2.0.163'})
  assert.deepEqual(await check(),{status:'otaShellOld', minShellVersion:'2.0.163'})
  assert.equal(storage.size,0)
  await publish()
  assert.deepEqual(await check(),{status:'otaVerified', sequence:12, bundleVersion:'1.3.0'})
  assert.equal((await check({baseUrl:baseUrl + '/'})).status,'otaUnchanged')
  await publish({bundle_version:'1.3.1'})
  assert.equal((await check()).status,'otaRollback')
  await publish({sequence:11})
  assert.equal((await check()).status,'otaRollback')
  assert.equal((await check({baseUrl:'https://other.invalid'})).status,'otaVerified')
  await publish({sequence:13})
  assert.equal((await check()).status,'otaVerified')
})

test('OTA: native verifier owns downloads; callbacks bind to the request and ignore cancelled checks',async t => {
  const calls = []
  globalThis.ShangAndroid = {applyMobileOta(id,json) { calls.push({id,options:JSON.parse(json)}) }}
  t.after(() => { delete globalThis.ShangAndroid })
  t.mock.method(globalThis,'fetch',() => assert.fail('Native updates must not use browser fetch'))
  t.mock.method(crypto.subtle,'importKey',() => assert.fail('Native verification must not depend on Web Crypto'))
  const publicKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')
  const first = checkOta({baseUrl:baseUrl+'/'})
  const second = checkOta({baseUrl,publicKey})
  assert.deepEqual(calls.map(c => c.options),[{baseUrl,publicKey:DEFAULT_OTA_PUBLIC_KEY},{baseUrl,publicKey}])
  assert.notEqual(calls[0].id,calls[1].id)
  const reply = (index,status) => globalThis.__shangOtaCallback(calls[index].id,JSON.stringify(status))
  const applied = {status:'otaApplied',sequence:15,bundleVersion:'2.0.163'}
  reply(1,applied)
  reply(0,{status:'otaBadSignature'})
  assert.deepEqual(await first,{status:'otaBadSignature'})
  assert.deepEqual(await second,applied)
  const controller = new AbortController()
  const cancelled = checkOta({baseUrl,signal:controller.signal})
  controller.abort()
  await assert.rejects(cancelled,{name:'AbortError'})
  reply(2,applied)
})

test('OTA: old WebView cannot claim a successful check', async t => {
  t.mock.method(crypto.subtle,'importKey',async () => { throw new DOMException('','NotSupportedError') })
  const fetch = t.mock.method(globalThis,'fetch',() => assert.fail('unsupported WebView must not fetch'))
  assert.deepEqual(await checkOta({baseUrl}),{status:'otaUnsupported'})
  assert.equal(fetch.mock.callCount(),0)
})

test('OTA: no published manifest is distinct from a successful check or a network failure', async t => {
  t.mock.method(globalThis,'fetch',async () => new Response('',{status:404}))
  assert.deepEqual(await checkOta({baseUrl}),{status:'otaNotPublished'})
})
