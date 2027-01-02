import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {t as label} from '../web/i18n.js'
import {generate, generationQuote, subscription, resumeRelayImages, augment, upscale} from '../web/novelai-client.js'
import {
  DEFAULT_RELAY, getRelayConfig, saveRelayConfig, normalizeRelayUrl, paymentUrl, hasRelaySession, logoutRelay,
  relay, lastRelayJob, setQuoteApproval, economyEstimates, parseThirdPartyPaste,
  saveThirdProfile, switchThirdProfile, deleteThirdProfile
} from '../web/relay-client.js'

const draft = {model:'nai-diffusion-4-5-full',prompt:'landscape',negative:'',characters:[],
  width:832,height:1216,steps:28,scale:5,sampler:'k_euler',seed:12}
const png = Buffer.from('89504e470d0a1a0a','hex')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const login = {username:'test',password:'offline-only'}
const credentials = {user_id:6,access_token:'access',refresh_token:'refresh',expires_in:3600}
const site = 'https://relay.invalid'
const proxy = 'https://proxy.invalid/prefix'
const result = {status:'settled',claim_token:'claim',bytes:png.length,sha256:hash(png)}

function fixture(t, route) {
  const state = new Map(), calls = []
  const original = Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key => state.get(key) ?? null,setItem:(key,value) => state.set(key,value)
  }})
  globalThis.FileReader = class {
    async readAsDataURL(blob) {
      this.result = 'data:image/png;base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64')
      this.onload()
    }
  }
  t.mock.method(globalThis,'fetch',async (url,options) => {
    const {method,headers,body,signal} = options
    const path = new URL(url).pathname
    const call = {url,path,method,headers,signal,body:typeof body === 'string' ? JSON.parse(body) : body}
    calls.push(call)
    const data = await route(call)
    if (data instanceof Response) return data
    return data === png ? new Response(png) : Response.json(data)
  })
  t.after(() => {
    logoutRelay()
    saveRelayConfig({mode:'official',relayUrl:DEFAULT_RELAY,thirdUrl:'',thirdToken:''})
    if (original) Object.defineProperty(globalThis,'localStorage',original)
    else delete globalThis.localStorage
    delete globalThis.FileReader
  })
  return {calls,state}
}

test('Relay: standalone client defaults to official without storage, isolated proxy credentials and optional subscription',async t => {
  const {calls,state} = fixture(t,({url,method}) => {
    if (method === 'POST') return png
    if (url.startsWith(proxy)) return new Response(null,{status:404})
    return {active:true,tier:3,trainingStepsLeft:{fixedTrainingStepsLeft:2,purchasedTrainingSteps:4}}
  })
  assert.equal(getRelayConfig().mode,'official')
  assert.equal(getRelayConfig().relayRemember,true)
  assert.equal((await subscription('direct')).anlas,6)
  assert.equal(calls[0].url,'https://image.novelai.net/user/subscription')
  assert.equal(calls[0].headers.Authorization,'Bearer direct')
  for (const invalid of ['http://example.invalid','https://demo@localhost',site + '?key=x',
    site + '#fragment','javascript:alert(1)','https:/','https://[']) assert.throws(() => normalizeRelayUrl(invalid))
  saveRelayConfig({mode:'third_party',thirdUrl:proxy + '/',thirdToken:'proxyOnly',remember:false})
  const unavailable = await subscription('direct')
  assert.equal(unavailable.unavailable,true)
  assert.equal(generationQuote(draft,unavailable).known,false)
  assert.equal((await generate('direct',draft))[0].size,png.length)
  assert.deepEqual(calls.slice(1).map(c => c.url),[proxy + '/user/subscription',proxy + '/user/data',proxy + '/ai/generate-image'])
  assert.ok(calls.slice(1).every(c => c.headers.Authorization === 'Bearer proxyOnly'))
  saveRelayConfig({mode:'shang_relay',remember:true})
  assert.ok([...state.values()].every(text => !text.includes('proxyOnly')))
  saveRelayConfig({mode:'third_party',thirdUrl:site})
  await assert.rejects(subscription('direct'))
  assert.equal(calls.length,4)
})

test('Relay: use auto even after an upgrade, preserving the connection and its credentials',async t => {
  const {state,calls} = fixture(t,() => assert.fail('Unexpected startup request'))
  const fresh = await import('../web/relay-client.js?fresh')
  const {mode,poolMode,relayUrl} = fresh.getRelayConfig()
  assert.deepEqual([mode,poolMode,relayUrl],['official','auto',DEFAULT_RELAY])
  assert.equal(fresh.getRelayConfig().relayRemember,true)
  const token = crypto.randomUUID(), key = crypto.randomUUID()
  state.set('nai',token)
  const legacy = await import('../web/relay-client.js?legacy')
  assert.equal(legacy.getRelayConfig().mode,'official')
  legacy.saveRelayConfig({mode:'third_party',thirdUrl:proxy,thirdToken:key,remember:true})
  const saved = JSON.parse(state.get('shang.relay.v1'))
  saved.config.poolMode = 'paid'
  state.set('shang.relay.v1',JSON.stringify(saved))
  const restored = await import('../web/relay-client.js?restored')
  assert.equal(restored.getRelayConfig().mode,'third_party')
  assert.equal(restored.getRelayConfig().poolMode,'auto')
  restored.saveRelayConfig({mode:'shang_relay',poolMode:'economy',remember:false})
  const activated = await import('../web/relay-client.js?activated')
  // Pure local mode automatically coerces legacy shang_relay saved mode back to official.
  assert.equal(activated.getRelayConfig().mode,'official')
  assert.equal(activated.getRelayConfig().poolMode,'auto')
  assert.equal(activated.getRelayConfig().relayRemember,false)
  assert.equal(activated.getRelayConfig().thirdToken,key)
  assert.equal(state.get('nai'),token)
  assert.equal(calls.length,0)
})

test('Relay: restoring a blank URL hides the default host on network failure',async t => {
  fixture(t,() => { throw new TypeError('offline') })
  saveRelayConfig({mode:'shang_relay',relayUrl:site})
  await assert.rejects(relay.products(),error => error.message.includes('relay.invalid'))
  assert.equal(saveRelayConfig({relayUrl:'  '}).relayUrl,DEFAULT_RELAY)
  await assert.rejects(relay.products(),error => error.message.includes('Shang 云端') &&
    !error.message.includes(new URL(DEFAULT_RELAY).host))
})

test('Relay: paste splits only one pair, strips endpoints and repeated Bearer without sending', t => {
  const {calls} = fixture(t,() => assert.fail('No network when pasting'))
  const url = proxy + '/nai', token = crypto.randomUUID()
  for (const text of [
    JSON.stringify({nested:{base_url:url + '/ai/generate-image',api_key:token}}),
    'export BASE_URL="' + url + '/"\nAPI_KEY=Bearer Bearer ' + token,
    '服务器地址：' + url + '/user/subscription，密钥：' + token,
    'Base URL: ' + url + ' / API Key: ' + token,
    url + '\nBearer ' + token
  ]) assert.deepEqual(parseThirdPartyPaste(text),{url,token})
  assert.deepEqual(parseThirdPartyPaste('Bearer ' + token),{token,url:undefined})
  assert.deepEqual(parseThirdPartyPaste(url),{url,token:undefined})
  for (const text of [url + ' ' + site, 'token=a\nkey=b', '{"key":"a","key":"b"}',
    'http://proxy.invalid',url + '?key=x','{"key":','']) assert.throws(() => parseThirdPartyPaste(text))
  assert.equal(calls.length,0)
})

test('Relay: migrate legacy credentials, edit locally and purge every persisted profile on opt-out',async t => {
  const {state,calls} = fixture(t,() => assert.fail('Local operations only'))
  const key = 'shang.relay.v1', token = crypto.randomUUID(), other = crypto.randomUUID()
  state.set(key,JSON.stringify({config:{mode:'third_party',thirdUrl:proxy,thirdToken:token,
    thirdRemember:true,obsolete:other}}))
  const client = await import('../web/relay-client.js?profiles')
  const first = client.getRelayConfig().thirdActiveId
  assert.ok(first && !state.get(key).includes(other))
  client.saveThirdProfile({name:'Two',url:site,token:other},true)
  const second = client.getRelayConfig().thirdActiveId
  client.switchThirdProfile(first)
  assert.equal(client.getRelayConfig().thirdToken,token)
  assert.throws(() => client.deleteThirdProfile(first))
  client.saveThirdProfile({id:second,name:'New',url:site,token:other},true)
  assert.equal(client.getRelayConfig().thirdProfiles.length,2)
  client.saveRelayConfig({remember:false})
  client.saveRelayConfig({mode:'official'})
  for (const literal of [token,other,site,proxy,'thirdProfiles','thirdToken','thirdActiveId']) {
    assert.ok(!state.get(key).includes(literal),literal)
  }
  client.switchThirdProfile(first)
  assert.equal(client.getRelayConfig().thirdToken,token)
  client.deleteThirdProfile(second)
  assert.equal(client.getRelayConfig().thirdProfiles.length,1)
  const restart = await import('../web/relay-client.js?forgotten')
  assert.equal(restart.getRelayConfig().thirdProfiles.length,0)
  assert.equal(calls.length,0)
})

test('Relay: public products and pricing omit credentials before and after login, using only full economy rates',async t => {
  const rates = [
    {name:'V5 Medium',credits:11},{name:'V5 Full / Curated',credits:47},
    {name:'Reference',credits:3},{name:'V4.5 Full / Curated',credits:17}
  ]
  const products = {items:[{sku:'pack_std_10',price_fen:1000}],channels:{afdian_enabled:true}}
  const {calls} = fixture(t,({path}) => {
    if (path.endsWith('/login')) return credentials
    return path.endsWith('/products') ? products : {rates}
  })
  saveRelayConfig({mode:'shang_relay',relayUrl:site + '/shop/'})
  const {signal} = new AbortController()
  for (const signedIn of [false,true]) {
    if (signedIn) await relay.login(login)
    assert.equal(hasRelaySession(),signedIn)
    for (const [path,expected] of [['products',products],['pricing',{rates}]]) {
      assert.deepEqual(await relay[path](signal),expected)
      const request = calls.at(-1)
      assert.equal(request.url,site + '/shop/v1/' + path)
      assert.equal(request.method,'GET')
      assert.equal(request.body,undefined)
      assert.equal(request.headers.Authorization,undefined)
      assert.equal(request.signal,signal)
    }
  }
  assert.equal(calls.length,5)
  assert.equal(economyEstimates(rates,1500),'V4.5 ~88 · V5 ~31')
  rates[1].credits = 0
  assert.equal(economyEstimates(rates,1500),'V4.5 ~88')
  rates[3].credits = 1.5
  assert.equal(economyEstimates(rates,1500),'')
})

test('Relay: OTP/registration, 401 rotation, account, payment proof, redemption, keys and soft errors',async t => {
  const email = ['demo','test.invalid'].join('@')
  const {calls,state} = fixture(t,({path,headers,body}) => {
    switch (path) {
      case '/v1/auth/email/otp':
        return body.email === email ? {cooldown_seconds:60} :
          Response.json({error:'MAIL_NOT_CONFIGURED',message:login.password},{status:503})
      case '/v1/auth/email/register': return {user_id:credentials.user_id}
      case '/v1/auth/login': return credentials
      case '/v1/auth/refresh': return {...credentials,access_token:'new',refresh_token:'rotated'}
      case '/v1/account/summary':
        return headers.Authorization === 'Bearer access' ? Response.json({error:'TOKEN_EXPIRED'},{status:401})
          : {balance:75,available:70,reserved:5,daily_remaining:2}
      case '/v1/cdk/redeem':
        if (body.code === 'spent') return Response.json({error:'CDK_INVALID_OR_USED',message:'Bearer rotated'},{status:409})
        return {balance:80}
      case '/v1/api-keys': return body ? {key:['sk','shang','test'].join('-')} : {items:[]}
      default: return {}
    }
  })
  saveRelayConfig({mode:'shang_relay',relayUrl:site,remember:true})
  await assert.rejects(relay.otp('unavailable'),e => e.status === 503 && /邮件/.test(e.message) && !e.message.includes(login.password))
  assert.equal((await relay.otp(email)).cooldown_seconds,60)
  await relay.register({...login,email,otp_code:'012345'})
  assert.ok(hasRelaySession())
  assert.equal(calls[2].body.platform,'android')
  assert.equal(calls[2].body.device_id,calls[3].body.device_id)
  assert.equal(calls[2].body.otp_code,'012345')
  const account = await subscription('direct')
  assert.equal(account.credits,70)
  assert.equal(account.summary.daily_remaining,2)
  assert.equal(calls[5].path,'/v1/auth/refresh')
  assert.deepEqual(calls[5].body,{refresh_token:'refresh'})
  await relay.products()
  await relay.createOrder({sku:'pack_std_10',channel:'manual'})
  await relay.orders()
  await relay.proof('ord_1',{proof_note:'demo',proof_ref:'receipt'})
  await relay.createOrder({sku:'pack_std_10',channel:'epay'})
  await relay.createOrder({sku:'pack_std_10',channel:'afdian'})
  assert.throws(() => relay.createOrder({sku:'pack_std_10',channel:'unknown'}))
  assert.equal((await relay.redeem('valid')).balance,80)
  await assert.rejects(relay.redeem('spent'),e => e.status === 409 && /兑换码/.test(e.message) && !/rotated/.test(e.message))
  await relay.keys()
  const {key} = await relay.createKey('mobile',undefined,5000,240)
  await relay.revokeKey('key_3')
  assert.deepEqual(calls.slice(7).map(c => [c.method,c.path.slice(4),c.body]),[
    ['GET','products',undefined],['POST','payments/orders',{sku:'pack_std_10',channel:'manual'}],
    ['GET','payments/orders',undefined],['POST','payments/orders/ord_1/proof',{proof_note:'demo',proof_ref:'receipt'}],
    ['POST','payments/orders',{sku:'pack_std_10',channel:'epay'}],['POST','payments/orders',{sku:'pack_std_10',channel:'afdian'}],
    ['POST','cdk/redeem',{code:'valid'}],
    ['POST','cdk/redeem',{code:'spent'}],['GET','api-keys',undefined],['POST','api-keys',{name:'mobile',credit_limit:5000,daily_credit_limit:240}],
    ['POST','api-keys/key_3/revoke',{}]
  ])
  assert.equal(calls[7].headers.Authorization,undefined)
  assert.ok(calls.slice(6).filter(c => c.path !== '/v1/products').every(c => c.headers.Authorization === 'Bearer new'))
  assert.ok([...state.values()].every(value => !value.includes(login.password) && !value.includes(key)))
  assert.ok([...state.values()].some(value => value.includes('rotated')))
  saveRelayConfig({relayUrl:DEFAULT_RELAY})
  assert.equal(hasRelaySession(),false)
  await assert.rejects(relay.summary())
  assert.ok([...state.values()].every(value => !value.includes('rotated')))
  await relay.artists(9)
  assert.equal(calls.at(-1).url,DEFAULT_RELAY + '/v1/artists/sync?since=9')
  assert.equal(calls.at(-1).headers.Authorization,undefined)
})

test('Relay AI: normalize model prices, respect thinking permissions and reject invalid catalogs',async t => {
  const config = {enabled:true,ai_paid_credits:50,max_output_tokens:512,thinking_allowed:true,models:[
    {id:'flash',typical_range_credits:{min:1,max:3},thinking_allowed:false},
    {id:'v4-pro',typical_range_credits:[3,5],thinking_range_credits:{min:4,max:7},max_output_tokens:1024},
    {id:'closed',enabled:false}
  ]}
  fixture(t,({path}) => path.endsWith('/login') ? credentials : config)
  saveRelayConfig({relayUrl:site})
  await relay.login(login)
  const {models} = await relay.aiConfig()
  assert.deepEqual(models.map(m => [m.id,m.typical_range_credits,m.thinking_allowed,m.max_output_tokens]),
    [['flash',[1,3],false,512],['v4-pro',[3,5],true,1024]])
  assert.deepEqual(models[1].thinking_range_credits,[4,7])
  config.models[1].thinking_allowed = true
  config.thinking_allowed = false
  assert.ok((await relay.aiConfig()).models.every(m => !m.thinking_allowed))
  config.typical_range_credits = {min:2,max:6}
  config.models = ['standard']
  assert.deepEqual((await relay.aiConfig()).models[0].typical_range_credits,[2,6])
  for (const invalid of [[],['same','same'],[{}],[{id:'a',typical_range_credits:[5,1]}]]) {
    config.models = invalid
    await assert.rejects(relay.aiConfig(),{message:label('invalidReply')})
  }
})

test('Relay AI: session-only quote and capped chat isolate inputs and reuse the key only on 401',async t => {
  const config = {enabled:true,ai_paid_credits:27,typical_range_credits:[2,5],max_output_tokens:512}
  const quote = {eligible:true,max_credits:8,ai_paid_credits:27}
  const result = {content:'dawn',billing:{charged_credits:3,paid_balance_after:24}}
  const {calls,state} = fixture(t,({path,headers}) => {
    switch (path) {
      case '/v1/auth/login': return credentials
      case '/v1/ai/config': return config
      case '/v1/ai/quote': return quote
      case '/v1/auth/refresh': return {...credentials,access_token:'new'}
      case '/v1/ai/chat': return headers.Authorization === 'Bearer access' ? new Response(null,{status:401}) : result
    }
  })
  saveRelayConfig({mode:'official',relayUrl:site})
  await assert.rejects(relay.aiConfig(),{message:label('relaySession')})
  await relay.login(login)
  const {signal} = new AbortController()
  assert.deepEqual(await relay.aiConfig(signal),config)
  const input = {action:'optimize',text:'sunrise',draft:{prompt:'hills'},mode:'strict',max_output_tokens:512,
    model:'v4-pro',thinking:true}
  const extra = {language:'ja',key:'private',headers:'local',image:'local',systemPrompt:'local'}
  const approved = await relay.aiQuote({...input,...extra},signal)
  assert.deepEqual(approved,quote)
  const chat = {...input,language:'ja',max_approved_credits:approved.max_credits}
  assert.deepEqual(await relay.aiChat({...chat,...extra},signal),result)
  await relay.aiChat(chat,signal)
  const [get,post,first,refresh,replay,next] = calls.slice(1)
  assert.deepEqual([get.method,get.url,get.body],['GET',site + '/v1/ai/config',undefined])
  assert.deepEqual([post.method,post.url,post.body],['POST',site + '/v1/ai/quote',input])
  assert.deepEqual(refresh.body,{refresh_token:credentials.refresh_token})
  for (const call of [get,post,first,replay,next]) {
    assert.equal(call.signal,signal)
    assert.equal(call.headers.Authorization,[replay,next].includes(call) ? 'Bearer new' : 'Bearer access')
    if (call === get || call === post) assert.equal(call.headers['Idempotency-Key'],undefined)
    else {
      assert.deepEqual([call.method,call.url,call.body],['POST',site + '/v1/ai/chat',chat])
      assert.ok(call.headers['Idempotency-Key'])
    }
  }
  assert.equal(first.headers['Idempotency-Key'],replay.headers['Idempotency-Key'])
  assert.notEqual(next.headers['Idempotency-Key'],first.headers['Idempotency-Key'])
  assert.ok([...state.values()].every(value => !value.includes(input.text)))
})

test('Relay AI: reject malformed prices and billing, localize insufficient funds, never retry I/O',async t => {
  const denied = {eligible:false,ai_paid_credits:0,reason:'insufficient'}
  const replies = [{enabled:false},{enabled:'true'},denied,{eligible:true,max_credits:-1,ai_paid_credits:5},
    {content:'dawn',billing:{charged_credits:3,paid_balance_after:-1}},
    {content:'dawn',billing:{charged_credits:7,paid_balance_after:1}},
    Response.json({message:login.password},{status:402})]
  const {calls} = fixture(t,({path}) => {
    if (path.endsWith('/login')) return credentials
    if (replies.length) return replies.shift()
    throw new TypeError('network error')
  })
  saveRelayConfig({relayUrl:site})
  await relay.login(login)
  const invalid = {message:label('invalidReply')}
  const input = {action:'write',text:'dawn',draft:{},mode:'prompt',max_output_tokens:512}
  const chat = {...input,language:'en',max_approved_credits:6}
  assert.deepEqual(await relay.aiConfig(),{enabled:false})
  await assert.rejects(relay.aiConfig(),invalid)
  assert.deepEqual(await relay.aiQuote(input),denied)
  await assert.rejects(relay.aiQuote(input),invalid)
  await assert.rejects(relay.aiChat(input),invalid)
  await assert.rejects(relay.aiChat(chat,AbortSignal.abort()),{name:'AbortError'})
  await assert.rejects(relay.aiChat(chat),invalid)
  await assert.rejects(relay.aiChat(chat),invalid)
  await assert.rejects(relay.aiChat(chat),{status:402,message:label('hostedInsufficient')})
  await assert.rejects(relay.aiChat(chat),{errorKind:'io'})
  assert.equal(calls.filter(c => c.path === '/v1/ai/chat').length,4)
})

test('Relay: order check posts only to the selected station and requires a boolean payment result',async t => {
  const replies = [{paid:false},{paid:true},{paid:'false'},{paid:true,order_id:'ord_4'},
    {paid:true,granted_credits:-1},Response.json({message:login.password},{status:404})]
  const {calls} = fixture(t,({path}) => path.endsWith('/login') ? credentials : replies.shift())
  saveRelayConfig({mode:'shang_relay',relayUrl:site + '/shop/'})
  await relay.login(login)
  await assert.rejects(relay.checkOrder('../ord_3'),{message:label('invalidReply')})
  await assert.rejects(relay.checkOrder('ord_3',AbortSignal.abort()),{name:'AbortError'})
  assert.equal(calls.length,1)
  const {signal} = new AbortController()
  assert.deepEqual(await relay.checkOrder('ord_3',signal),{paid:false})
  assert.deepEqual(await relay.checkOrder('ord_3',signal),{paid:true})
  for (let i=0;i<3;i++) await assert.rejects(relay.checkOrder('ord_3',signal),{message:label('invalidReply')})
  await assert.rejects(relay.checkOrder('ord_3',signal),{status:404,message:label('relayUnavailable') + ' (404)'})
  assert.equal(calls.length,7)
  for (const call of calls.slice(1)) {
    assert.equal(call.url,site + '/shop/v1/payments/orders/ord_3/check')
    assert.equal(call.method,'POST')
    assert.deepEqual(call.body,{})
    assert.equal(call.headers.Authorization,'Bearer ' + credentials.access_token)
    assert.equal(call.signal,signal)
  }
})

test('Relay: external checkout preserves order parameters and blocks credentials and echoed sessions',async t => {
  fixture(t,() => credentials)
  saveRelayConfig({mode:'shang_relay',relayUrl:site})
  await relay.login(login)
  const checkout = 'https://pay.invalid/checkout?order=ord_1&sign=a%2Bb%3D'
  assert.equal(paymentUrl(checkout),checkout)
  for (const url of ['http://pay.invalid','https://u' + ':p' + '@pay.invalid','javascript:void(0)',
    checkout + '&extra=' + credentials.access_token,checkout + '#' + credentials.refresh_token,checkout + '&extra=%61ccess']) {
    assert.throws(() => paymentUrl(url))
  }
})

test('Relay: simultaneous expiry shares one refresh; cancelling a waiter leaves its sibling active',async t => {
  const rotated = Promise.withResolvers()
  const {calls,state} = fixture(t,({path}) => {
    if (path.endsWith('/login')) return {...credentials,expires_in:1}
    if (path.endsWith('/refresh')) return rotated.promise
    return {balance:2}
  })
  saveRelayConfig({mode:'shang_relay',relayUrl:site,remember:false})
  await relay.login(login)
  const controller = new AbortController()
  const first = relay.summary(controller.signal)
  const second = relay.summary()
  controller.abort()
  await assert.rejects(first,{name:'AbortError'})
  rotated.resolve({...credentials,access_token:'new'})
  assert.deepEqual(await second,{balance:2})
  assert.equal(calls.filter(c => c.path.endsWith('/refresh')).length,1)
  assert.equal(calls.at(-1).headers.Authorization,'Bearer new')
  assert.ok([...state.values()].every(value => !value.includes(credentials.refresh_token)))
})

test('Relay: translated email errors take precedence over generic 503 hints and never echo server text',async t => {
  const replies = [
    ['MAIL_NOT_CONFIGURED',503,'relayMailNotConfigured'],
    ['RESEND_NOT_CONFIGURED',500,'relayMailNotConfigured'],
    ['MAIL_FAILED',503,'relayMailFailed'],
    ['MAIL_FAILED',502,'relayMailFailed'],
    ['UNKNOWN',503,'relayOtpDisabled']
  ]
  let response
  fixture(t,() => response)
  globalThis.document = {documentElement:{}}
  t.after(() => {delete globalThis.document})
  for (const [lang,hint] of [['zh-CN',/邮件/],['en',/email/i],['ja',/メール/]]) {
    document.documentElement.lang = lang
    assert.notEqual(label('relayMailNotConfigured'),label('relayMailFailed'))
    for (const [error,status,key] of replies) {
      response = Response.json({error,message:login.password},{status})
      assert.match(label(key),hint)
      await assert.rejects(relay.otp('demo'),{
        status,code:error === 'UNKNOWN' ? undefined : error,message:label(key) + ' (' + status + ')'
      })
    }
  }
})

test('Relay: revoked sessions are not replayed',async t => {
  const {calls} = fixture(t,({path}) => {
    if (path.endsWith('/login')) return credentials
    return Response.json({error:'SESSION_REVOKED',message:login.password},{status:403})
  })
  saveRelayConfig({mode:'shang_relay',relayUrl:site,remember:true})
  await relay.login(login)
  await assert.rejects(relay.summary(),{status:403,code:'SESSION_REVOKED'})
  assert.equal(hasRelaySession(),false)
  assert.equal(calls.length,2)
})

test('Relay: reference and base PNG deduplication, quote caps, raw upload, result claim and resume',async t => {
  const {calls} = fixture(t,({path,method,body}) => {
    if (path.endsWith('/login')) return credentials
    if (path.endsWith('/quote')) return {pool_mode:'paid',quoted_credits:90}
    if (path.endsWith('/resolve')) return {assets:body.assets.map(({sha256}) => ({
      sha256,asset_id:'asset_1',status:calls.filter(c => c.method === 'PUT').length ? 'ready' : 'upload_required'
    }))}
    if (method === 'PUT') return new Response(null,{status:204})
    if (path === '/v1/jobs') return {job_id:'job_1'}
    if (path === '/v1/jobs/job_1') return result
    if (path.endsWith('/result')) return png
  })
  // Deterministic canvas encoder: every source/reference has identical PNG bytes.
  globalThis.document = {documentElement:{lang:'zh-CN'},createElement:() => ({
    getContext() {
      return {canvas:this,fillRect(){},drawImage(){},putImageData(){},
        getImageData:() => ({data:new Uint8ClampedArray([0,0,0,255])})}
    },
    toBlob(done) { done(new Blob([png])) }
  })}
  globalThis.createImageBitmap = async blob => {
    const multiple = blob instanceof Blob ? 2 : 1
    return {width:832*multiple,height:1216*multiple,close(){}}
  }
  t.after(() => {delete globalThis.document; delete globalThis.createImageBitmap})
  saveRelayConfig({mode:'shang_relay',relayUrl:site,poolMode:'economy',remember:true})
  await relay.login(login)
  const approvals = []
  setQuoteApproval(async quote => { approvals.push(quote); return true })
  const ref = {image:{},type:'style',strength:.6,fidelity:1}
  const job = {...draft,image:{},strength:.5,reference:[ref,ref]}
  assert.equal((await generate('direct',job))[0].size,png.length)
  assert.equal(lastRelayJob(),'job_1')
  assert.deepEqual(approvals,[{operation:'img2img',pool_mode:'paid',quoted_credits:90}])
  assert.deepEqual(calls[2].body,{assets:[{sha256:hash(png),size:png.length,mime:'image/png'}]})
  const put = calls.find(c => c.method === 'PUT')
  assert.equal(put.path,'/v1/assets/asset_1')
  assert.deepEqual(Buffer.from(put.body),png)
  const submission = calls.find(c => c.path === '/v1/jobs').body
  assert.equal(submission.pool_mode,'auto')
  assert.equal(submission.max_approved_credits,90)
  assert.equal(submission.parameters.ref_count,2)
  assert.deepEqual(submission.asset_ids,['asset_1'])
  assert.ok(submission.idempotency_key)
  assert.deepEqual(submission.upstream_payload.parameters.image,{$asset:'asset_1'})
  assert.deepEqual(submission.upstream_payload.parameters.director_reference_images,[{$asset:'asset_1'},{$asset:'asset_1'}])
  assert.ok(!JSON.stringify(submission).includes(png.toString('base64')))
  assert.deepEqual(calls.at(-1).headers,{'X-Claim-Token':'claim'})
  assert.equal((await resumeRelayImages())[0].size,png.length)
  assert.equal(calls.filter(c => c.path === '/v1/jobs').length,1)
  await augment('direct',{}, {tool:'line-art',saver:true})
  await upscale('direct',{},2)
  assert.deepEqual(approvals.map(c => c.operation),['img2img','director','upscale'])
  assert.equal(calls.filter(c => c.method === 'PUT').length,1)
  const jobs = calls.filter(c => c.path === '/v1/jobs').map(c => c.body)
  assert.equal(new Set(jobs.map(c => c.idempotency_key)).size,3)
  assert.equal(jobs[1].parameters.req_type,'lineart')
  assert.deepEqual(jobs[2].parameters,{width:832,height:1216})
  await generate('direct',{...job,mask:{}})
  const infill = calls.filter(c => c.path === '/v1/jobs').at(-1).body
  assert.equal(infill.operation,'infill')
  assert.equal(infill.model,draft.model)
  assert.equal(infill.upstream_payload.model,draft.model + '-inpainting')
  assert.deepEqual(infill.upstream_payload.parameters.mask,{$asset:'asset_1'})
  for (const path of ['/v1/jobs/quote','/v1/jobs']) {
    const requests = calls.filter(c => c.path === path).map(c => c.body)
    assert.deepEqual(requests.map(r => r.operation),['img2img','director','upscale','infill'])
    assert.ok(requests.every(r => r.pool_mode === 'auto'))
  }
  setQuoteApproval(async () => false)
  await assert.rejects(generate('direct',job),{name:'AbortError'})
  assert.equal(calls.at(-1).path,'/v1/jobs/quote')
  logoutRelay()
  assert.equal(lastRelayJob(),'')
})

test('Relay: polling abort preserves job; resume checks integrity without a new charge',async t => {
  const queued = Promise.withResolvers()
  let status = {status:'queued'}
  const {calls} = fixture(t,({path}) => {
    if (path.endsWith('/login')) return credentials
    if (path.endsWith('/quote')) return {pool_mode:'economy',quoted_credits:50}
    if (path === '/v1/jobs') return {job_id:'job_2'}
    if (path.endsWith('/result')) return png
    queued.resolve()
    return status
  })
  saveRelayConfig({mode:'shang_relay',relayUrl:site})
  await relay.login(login)
  setQuoteApproval(async () => true)
  const controller = new AbortController()
  const task = generate('',draft,controller.signal)
  await queued.promise
  for (const path of ['/v1/jobs/quote','/v1/jobs']) {
    const {operation,pool_mode} = calls.find(c => c.path === path).body
    assert.deepEqual([operation,pool_mode],['generate','auto'])
  }
  await new Promise(resolve => setImmediate(resolve))
  controller.abort()
  await assert.rejects(task,{name:'AbortError'})
  assert.equal(lastRelayJob(),'job_2')
  status = {status:'FAILED',error_code:'NO_PAID_CONNECTION',error_message:credentials.refresh_token}
  await assert.rejects(resumeRelayImages(),e => /服务繁忙/.test(e.message) && !e.message.includes(credentials.refresh_token))
  status = {...result,sha256:hash('corrupt')}
  await assert.rejects(resumeRelayImages(),/返回数据格式错误/)
  status = result
  assert.equal((await resumeRelayImages())[0].size,png.length)
  assert.equal(calls.filter(c => c.path === '/v1/jobs').length,1)
})
