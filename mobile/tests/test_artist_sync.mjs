import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { withChrome } from './chrome.mjs'

async function start({send,url,errors,evalJS},page = 1) {
  const address = url + '?sync=' + page
  await send('Page.navigate',{url:address})
  for (let i=0;i<200;i++) {
    assert.deepEqual(errors,[])
    if (await evalJS('location.href === "' + address + '" && document.body?.dataset.ready')) break
    await sleep(25)
  }
  assert.equal(await evalJS('document.body?.dataset.ready'),'true')
  await evalJS('(' + setup + ')()')
}

async function setup() {
  const {encodeArtistStyle:encode,decodeArtistStyle:decode,mergeArtistStyles:merge} = await import('./artist-store.js')
  const $ = id => document.getElementById(id)
  const ok = (condition,why) => { if (!condition) throw Error(why) }
  const click = id => $(id).click()
  const wait = async test => {
    for (let n=0;n<100;n++) {
      if (test()) return
      await new Promise(resolve => setTimeout(resolve,10))
    }
    throw Error('Timeout: ' + test)
  }
  const make = async (name,text) => {
    click('artistNew')
    $('artistName').value = name
    $('artistPrompt').value = text
    click('artistSave')
    await wait(() => !$('artistEditor').open)
  }
  const open = async () => { click('artistSyncOpen'); await wait(() => $('artistSync').open) }
  const rows = async () => {
    const read = req => new Promise(resolve => {req.onsuccess = () => resolve(req.result)})
    const db = await read(indexedDB.open('NovelAI-Shang-Artists'))
    const result = await read(db.transaction('artists').objectStore('artists').getAll())
    db.close()
    return result
  }
  const edit = async remove => {
    document.querySelector('#artistGrid [data-action=edit]').click()
    if (remove) { click('artistDelete'); click('artistDelete') }
    else { $('artistPrompt').value = 'local edit'; click('artistSave') }
    await wait(() => !$('artistEditor').open)
  }
  const signIn = async (name,action) => {
    $('artistSyncUser').value = name
    $('artistSyncPass').value = 'offline sample'
    click(action)
    await wait(() => $('artistSyncAuth').hidden)
    ok(!$('artistSyncPass').value,'clear password')
  }
  const base = uid => JSON.parse(localStorage.getItem('artistSync.base.'+uid))
  const ids = () => JSON.parse(localStorage.getItem('artistSync.ids'))
  document.querySelector('nav [data-page=palette]').click()
  document.querySelector('[data-source=artists]').click()
  Object.assign(window,{$,ok,click,wait,make,edit,openSync:open,rows,signIn,base,ids,encode,decode,merge})
}

// The real WebView blocks outbound fetch. Exercise http.js through its native
// callback transport, never a remote service. Deliberately truncate 412 bodies.
function bridge() {
  const clouds = {1:{rev:0,items:[]},2:{rev:0,items:[]}}
  const calls = []
  window.ShangAndroid = {
    httpRequest(id,json) {
      const {url,method,headers,body} = JSON.parse(json)
      ok(url.startsWith('https://nai.shangworlds.com/v1/sync/'),'unexpected destination')
      const path = url.split('/').at(-1)
      const data = body && JSON.parse(body)
      const reply = (status,body) => {
        calls.push({path,method,headers,status})
        window.__shangHttpCallback(id,JSON.stringify({status,body,headers:{}}))
      }
      if (window.failStatus && method !== 'GET') return reply(window.failStatus,'{"message":"untrusted"}')
      const uid = method === 'POST' ? (data.username === 'pine' ? 1 : 2) : Number(headers.Authorization.slice(-1))
      const cloud = clouds[uid]
      const etag = () => '"' + cloud.rev + '-test"'
      const meta = () => ({etag:etag(),rev:cloud.rev,item_count:cloud.items.length})
      const snapshot = () => JSON.stringify({...meta(),items:cloud.items})
      if (method === 'POST') {
        ok(['register','login'].includes(path) && !headers.Authorization,'scope')
        return reply(200,JSON.stringify({...meta(),uid,username:data.username,token:'sync-'+uid}))
      }
      ok(path === 'styles' && headers.Authorization === 'Bearer sync-'+uid,'wrong credential')
      if (window.expired) return reply(401,'')
      if (method === 'GET') {
        ok(body === undefined,'GET body')
        return headers['If-None-Match'] === etag() ? reply(304,'') : reply(200,snapshot())
      }
      ok(method === 'PUT' && headers['If-Match'] === etag() && data.base_rev === cloud.rev,'optimistic lock')
      if (window.failWrite) return reply(503,'')
      if (window.race) {
        window.race = false
        cloud.items[0].t = 'desktop edit'
        cloud.rev++
        return reply(412,'{"rev":')
      }
      cloud.items = data.items
      cloud.rev++
      reply(200,snapshot())
    }
  }
  Object.assign(window,{clouds,calls,now:() => $('artistSyncNow').onclick()})
}

function androidShell() {
  localStorage.autoWalkthrough = 'false'
  localStorage.setItem('shang.relay.v1',JSON.stringify({config:{mode:'shang_relay'}}))
  window.boot = []
  window.ShangAndroid = {
    setSystemBars(){}, haptic(){},
    getAppInfo:() => JSON.stringify({version:'2.0.172'}),
    confirmOtaReady(){ boot.push('confirm:' + document.body.dataset.ready) },
    getOtaStatus(){
      boot.push('status')
      return JSON.stringify({bundleVersion:'2.0.178',sequence:17})
    },
    applyMobileOta(id){
      boot.push('check')
      queueMicrotask(() => window.__shangOtaCallback(id,JSON.stringify({status:'otaUnchanged'})))
    },
    httpRequest(id,json){ boot.push(new URL(JSON.parse(json).url).pathname) },
    openPaymentUrl(){ boot.push('portal') }
  }
}

test('Android 2.0.172: confirm the running UI after paint, never activate legacy login', () => withChrome(async browser => {
  const {send,evalJS,errors} = browser
  await send('Page.addScriptToEvaluateOnNewDocument',{source:'(' + androidShell + ')()'})
  await start(browser)
  await evalJS(`(async () => {
    await wait(() => boot.includes('check'))
    click('settings')
    ok($('mobileOtaVersion').innerText.includes('2.0.178') && document.querySelector('.brand').title.includes('2.0.178'),'running version')
    for (const channel of ['official','third_party']) {
      const button = document.querySelector('[data-channel=' + channel + ']')
      ok(button.checkVisibility(),channel)
      button.click()
      for (const id of ['connectRelay','relayPanel','relaySignIn','relayTabs','relayRegistration','relayPricingShortcut']) {
        ok(!$(id).checkVisibility(),id)
      }
      ok(!document.querySelector('[data-channel=shang_relay]').checkVisibility(),'retired tab')
    }
    $('relayUser').value = 'offline'
    $('relayPassword').value = 'offline sample'
    $('relayAuth').requestSubmit()
    click('relayPricingShortcut')
    $('config').close()
    await openSync()
    ok($('artistSyncLogin').checkVisibility() && $('artistSyncRegister').checkVisibility(),'style login')
  })()`)
  assert.deepEqual(await evalJS('boot'),['confirm:true','status','check'])
  assert.deepEqual(errors,[])
}))

test('Sync errors: localized status, no echoed response, repeated 412 preserves local data', () => withChrome(async browser => {
  await start(browser)
  await browser.evalJS('(' + bridge + ')()')
  await browser.evalJS(`(async () => {
    await make('pine','artist:pine')
    await openSync()
    const status = $('artistSyncStatus')
    for (const [code,action,hint] of [[400,'Register','用户名'],[401,'Login','账号或密码'],[409,'Register','已被使用'],
      [429,'Login','过于频繁'],[404,'Login','同步接口不可用']]) {
      window.failStatus = code
      $('artistSyncUser').value = 'pine'
      $('artistSyncPass').value = 'offline sample'
      click('artistSync'+action)
      await wait(() => ! $('artistSyncAuth').inert)
      ok(status.innerText.includes(hint) && status.innerText.endsWith('('+code+')') && !status.innerText.includes('untrusted'),code)
    }
    window.failStatus = 0
    await signIn('pine','artistSyncLogin')
    window.failStatus = 400
    await now()
    ok(status.innerText.includes('画师串数据无效'),'invalid styles')
    window.failStatus = 412
    await now()
    ok(calls.filter(c => c.status === 412).length === 3 && status.innerText.includes('重新同步'),'conflict')
    ok((await rows())[0].text === 'artist:pine' && !clouds[1].items.length,'local data retained')
  })()`)
  assert.deepEqual(browser.errors,[])
}))

test('Desktop compact codec: weighted tags, roles, favorites, categories and privacy', () => withChrome(async browser => {
  await start(browser)
  await browser.evalJS('(' + codec + ')()')
  assert.deepEqual(browser.errors,[])
}))
function codec() {
  const weighted = '1.2::artist:z, [artist:a]::, {clouds}'
  const desktop = {i:'0123456789abcdef01234567',n:'朝',t:weighted,p:weighted+', landscape',
    u:'blur',r:[{n:'Lin',p:'blue',u:'mist',x:0,y:1}],c:'style',f:true}
  const card = decode(desktop)
  ok(card.syncId === desktop.i && card.prompt === desktop.p && card.characters[0].x === 0,'desktop decode')
  Object.assign(card,{id:77,sourceSite:'private',galleryId:20,cover:'data:image/png;base64,AAAA'})
  card.characters[0].file = 'local'
  ok(JSON.stringify(encode(card)) === JSON.stringify(desktop),'exact whitelist round trip')
  for (const [raw,wire] of [['v5_style','style'],['v5_scene','scene'],['v5_clothing','outfit']]) {
    card.category = raw
    ok(decode(encode(card)).category === wire && card.category === raw,'category '+raw)
  }
  const blank = {i:'zero0001',n:'zero',t:weighted,p:''}
  ok(encode(decode(blank)).p === '','explicit blank positive')
  for (const text of ['data:image/png;base64,AA','C:/tmp/a','Bearer private','pst-example','sk-example']) {
    let rejected = false
    try { encode(decode({...desktop,t:text})) } catch { rejected = true }
    ok(rejected,'unsafe text')
  }
  const original = {i:'00112233',n:'a',t:'a'}
  const left = {...original,t:'L'}, right = {...original,t:'R'}
  const both = merge([original],[left],[right],[])
  ok(both.length === 2 && both[0].i !== both[1].i,'keep both')
  ok(!merge([original],[],[original],[original.i]).length,'delete vs unchanged')
  ok(merge([original],[],[right],[original.i])[0].t === 'R','edit wins vs delete')
  ok(merge([original],[left],[],[])[0].t === 'L','reverse conflict')
  ok(!merge([original],[original],[],[]).length,'remote deletion')
}

test('Phone UI: three sizes, explicit merge, no legacy account or pricing controls', () => withChrome(async browser => {
  const {send,evalJS,errors} = browser
  await start(browser)
  for (const [width,height] of [[360,800],[390,844],[412,915]]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height,mobile:true,deviceScaleFactor:2})
    await evalJS('(' + fit + ')()')
  }
  assert.deepEqual(errors,[])
}))
async function fit() {
  await openSync()
  const dialog = $('artistSync')
  ok(dialog.scrollWidth <= dialog.clientWidth && document.documentElement.scrollWidth <= innerWidth,'overflow')
  ok(!/中转|付费|会员|点数|API Key/i.test(dialog.textContent),'private labels')
  for (const button of [$('artistSyncOpen'),...dialog.querySelectorAll('button')]) {
    if (button.offsetWidth) ok(button.offsetWidth >= 44 && button.offsetHeight >= 44,'touch '+button.id)
  }
  dialog.close()
  click('settings')
  for (const id of ['relayPanel','relayPricingShortcut','relayKeys']) ok($(id).hidden && !$(id).offsetWidth,id)
  $('config').close()
}

test('Offline IDB: 96-bit ID survives reload, 304, 412, conflict copies, account isolation and tombstones', () =>
  withChrome(async browser => {
    const {evalJS,errors} = browser
    await start(browser)
    await evalJS("make('Pine','ink')")
    const first = await evalJS('ids()[1].syncId')
    assert.match(first,/^[a-f0-9]{24}$/)
    await start(browser,2)
    assert.equal(await evalJS('ids()[1].syncId'),first)
    await evalJS('(' + bridge + ')()')
    await evalJS('(' + syncFlow + ')()')
    assert.deepEqual(errors,[])
  }))
async function syncFlow() {
  await openSync()
  await signIn('pine','artistSyncRegister')
  ok(calls.length === 1 && !$('artistSyncAsk').hidden,'confirm first merge')
  const original = ids()[1].syncId
  await now()
  ok(clouds[1].items[0].i === original && base(1).sync_base_rev === 1,'first upload')
  await now()
  ok(calls.length === 4 && calls.at(-1).status === 304,'unchanged GET only')
  $('artistSync').close()
  await edit(false)
  await openSync()
  window.race = true
  await now()
  ok(calls.slice(-4).map(c=>c.status).join() === '304,412,200,200','retry after conflict')
  const both = await rows()
  ok(both.length === 2 && both[0].text === 'local edit' && both[1].text === 'desktop edit','two versions')
  ok(ids()[1].syncId === original && ids()[2].syncId !== original,'preserve local ID')
  click('artistSyncOut')
  await signIn('birch','artistSyncLogin')
  await now()
  ok(base(2).sync_base_rev === 0 && !clouds[2].items.length && !calls.at(-1).headers['If-None-Match'],'separate account')
  click('artistSyncOut')
  $('artistSync').close()
  await edit(true)
  ok(base(1).sync_tombstones.length === 1 && !base(2).sync_tombstones.length,'offline tombstone')
  await openSync()
  await signIn('pine','artistSyncLogin')
  window.failWrite = true
  await now()
  ok(base(1).sync_tombstones.length === 1 && clouds[1].items.length === 2,'failed write keeps tombstone')
  window.failWrite = false
  await now()
  ok(!base(1).sync_tombstones.length && clouds[1].items.length === 1,'ack clears tombstone')
  window.expired = true
  await now()
  ok(!$('artistSyncAuth').hidden && !sessionStorage.getItem('artistSync.session') && (await rows()).length === 1,'expired session')
}
