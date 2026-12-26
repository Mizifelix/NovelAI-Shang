import assert from 'node:assert/strict'
import test from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import {parseImageUrl, resolveQuicktag, SITE_URL} from '../web/quicktag-client.js'
import {withChrome} from './chrome.mjs'

const host = 'https://assets.quicktagcloud.com'
const release = 'data/v2/releases/offline/'
const sample = {
  styleArtistTitle:'Silver study', tags:'wrong cover', negative:'smoke',
  images:[{path:'sample.jpg',original:'sample.png',rawTag:'1.3::artist:sora::, coast',negative:'fog',
    characterPrompts:[{label:'A',prompt:'scarf',negative:'hat'}]}]
}
const files = {
  [host + '/data/v2/current.json']:{manifest:release + 'manifest.json'},
  [host + '/' + release + 'codexes.json']:[{id:'artist_nai5_personal',aliases:['classic']}],
  [host + '/' + release + 'artist_nai5_personal.json']:{entries:[
    sample, {...sample,assetCodexId:'classic',styleArtistTitle:'Alias'},
    {tags:'cover',image:'plain.jpg',original:'plain.png'},
    {tags:'cover',images:[{path:'empty.jpg',rawTag:'',negative:'',characterPrompts:[]}]}
  ]}
}
const card = host + '/cards/artist_nai5_personal/sample.webp?v=2'

function mockCatalog(t,resources) {
  const calls = []
  t.mock.method(globalThis,'fetch',async (url,options) => {
    calls.push(url)
    assert.equal(options.method,'GET')
    assert.equal(options.credentials,'omit')
    assert.equal(options.redirect,'error')
    assert.equal(options.headers,undefined)
    return new Response(JSON.stringify(resources[url]),{status:Object.hasOwn(resources,url) ? 200 : 404})
  })
  return calls
}

test('QuickTag: untrusted image URLs and release paths cannot redirect lookups', async t => {
  const pointer = host + '/data/v2/current.json'
  const index = host + '/' + release + 'codexes.json'
  const resources = {[pointer]:{manifest:'data/v2/releases/../manifest.json'}}
  const calls = mockCatalog(t,resources)
  for (const url of [card.replace('https:','http:'),card.replace('.com/','.com.invalid/'),
    card.replace('/cards/','@remote.invalid/cards/'),card.replace('sample','../sample'),card+'#fragment',
    card.replace('sample','%2Fsample'),'https://prompt-vault-gallery.pages.dev/other/image.jpg']) {
    assert.throws(() => parseImageUrl(url))
    await assert.rejects(resolveQuicktag({url,prompt:'invalid'}))
  }
  assert.deepEqual(calls,[])
  await assert.rejects(resolveQuicktag(card),/release/)
  resources[pointer] = files[pointer]
  resources[index] = [{id:'../escape',aliases:['artist_nai5_personal']}]
  await assert.rejects(resolveQuicktag(card),/catalog/)
  assert.deepEqual(calls,[pointer,pointer,index])
})

test('QuickTag: cards, previews, originals, aliases, moved catalogs and image overrides', async t => {
  const calls = mockCatalog(t,{...files,
    [host + '/' + release + 'artist_nai45_personal.json']:{entries:[{...sample,assetCodexId:'mengshen_pack'}]},
    [host + '/' + release + 'nai5_community_pack.json']:{entries:[]},
    [host + '/' + release + 'nai45_community_pack.json']:{entries:[{...sample,assetCodexId:'nai5_community_pack'}]}
  })
  const picked = await resolveQuicktag(card)
  assert.equal(picked.name,'Silver study')
  assert.equal(picked.prompt,'1.3::artist:sora::, coast')
  assert.equal(picked.negative,'fog')
  assert.equal(picked.characters[0].name,'A')
  assert.equal(picked.characters[0].negative,'hat')
  assert.equal(picked.preview,host + '/images/artist_nai5_personal/sample.jpg')
  assert.deepEqual(await resolveQuicktag(picked.preview),picked)
  assert.deepEqual(await resolveQuicktag(host + '/originals/artist_nai5_personal/sample.png'),picked)
  assert.equal((await resolveQuicktag(host + '/originals/artist_nai5_personal/plain.png')).prompt,'cover')
  assert.equal((await resolveQuicktag(host + '/images/artist_nai5_personal/empty.jpg')).prompt,'')
  assert.equal((await resolveQuicktag(host + '/cards/classic/sample.webp')).name,'Alias')
  for (const pack of ['mengshen_pack','nai5_community_pack']) {
    assert.equal((await resolveQuicktag(host + '/cards/' + pack + '/sample.webp')).preview,
      host + '/images/' + pack + '/sample.jpg')
  }
  assert.ok(calls.includes(host + '/' + release + 'nai45_community_pack.json'))
  assert.equal(calls.filter(url => url.endsWith('current.json')).length,1)
})

test('QuickTag: approved community album identity and external data; pasted entries stay local', async t => {
  const external = 'https://prompt-vault-gallery.pages.dev'
  const calls = mockCatalog(t,{
    'https://novelai.quicktagcloud.com/api/community':{entries:[
      {title:'Pending',status:'pending',images:['sample.png']},
      {title:'Record',status:'approved',prompt:'portrait',images:[{file:'/r2/community/img/album/scene.preview-q80.webp'}]}
    ]},
    [external + '/data/prompt-vault.json']:{entries:[{title:'Vault',image:'/images/scene.jpg',tags:'landscape'}]}
  })
  assert.equal((await resolveQuicktag('{artist:studio}, night')).prompt,'{artist:studio}, night')
  assert.equal((await resolveQuicktag({artist:'artist:studio',prompt:''})).prompt,'artist:studio')
  assert.equal((await resolveQuicktag(JSON.stringify({positive:'ink',characters:[{positive:'scarf'}]}))).characters[0].prompt,'scarf')
  assert.deepEqual(calls,[])
  const url = 'https://novelai-strings.quicktagcloud.com/community/protected-img/album/scene.orig.png'
  assert.equal((await resolveQuicktag(url)).name,'Record')
  await assert.rejects(resolveQuicktag(url.replace('album','wrong')),/not found/)
  await assert.rejects(resolveQuicktag('https://pub-a66b6b5ffa0d44a89eb7dd6fa1070b58.r2.dev/images/strings/sample.png'))
  assert.equal((await resolveQuicktag(external + '/images/scene.jpg?v=1')).prompt,'landscape')
  const partial = await resolveQuicktag({url:host + '/images/unavailable/a.jpg',artist:'artist:ink',prompt:'coast',negative:'fog'})
  assert.ok(partial.unverified && partial.text === 'artist:ink' && partial.negative === 'fog')
})

async function browserPicks(files,card,site) {
  const $ = selector => document.querySelector(selector)
  const check = (condition,why) => { if (!condition) throw new Error(why + ': ' + $('#toast').textContent) }
  const click = selector => $(selector).click()
  async function until(predicate,why) {
    for (let n=0; n<200; n++) {
      if (await predicate()) return
      await new Promise(resolve => setTimeout(resolve,10))
    }
    check(false,why)
  }
  const read = req => new Promise(resolve => { req.onsuccess = () => resolve(req.result) })
  const db = await read(indexedDB.open('NovelAI-Shang-Artists'))
  const styles = () => read(db.transaction('artists').objectStore('artists').getAll())
  const sheet = $('#quicktagSheet')
  click('#quicktagShortcut')
  check(sheet.open && $('#quicktagExternal').href === site && sheet.scrollWidth <= sheet.clientWidth,'Browser sheet')
  $('#quicktagInput').value = 'artist:paper, rain'
  click('#quicktagSave')
  await until(() => !sheet.open,'Save pasted words')
  check((await styles()).at(-1).text === 'artist:paper','Weighted artist extraction')
  click('#artistBadge')
  click('#openQuicktagBtn')
  $('#quicktagInput').value = JSON.stringify({title:'Full cast',positive:'ink',
    characters:Array.from({length:22},(_,i) => ({positive:'role ' + i}))})
  click('#quicktagAI')
  await until(() => !sheet.open,'Fill from desktop JSON')
  check(!$('#detachArtist').hidden && $('#artistBadge').textContent === 'Full cast','AI reference attached')
  // A pasted image link uses the browser branch of http.js. No network is allowed.
  const original = window.fetch
  window.fetch = async url => Response.json(files[url])
  click('#quicktagShortcut')
  $('#quicktagInput').value = card
  click('#quicktagAI')
  await until(() => !sheet.open,'Fill via browser URL')
  window.fetch = original
  check($('#artistBadge').textContent === 'Silver study','Resolved browser URL')

  let opened, imageRequest, sent
  const reply = (id,body,status=200) => window.__shangHttpCallback(id,JSON.stringify({status,body}))
  window.ShangAndroid = {
    openCodexBrowser(url) { opened = url; return true },
    httpRequest(id,json) {
      const {url,responseType,body} = JSON.parse(json)
      if (url === 'https://offline.invalid/v1/chat/completions') {
        sent = JSON.parse(body).messages[1].content
        const content = JSON.stringify({prompt:'ink',negative:'',characters:[]})
        return reply(id,JSON.stringify({choices:[{message:{content}}]}))
      }
      if (responseType === 'base64') { imageRequest = {id,url}; return }
      const data = JSON.stringify(files[url])
      // Exercise the module worker with a valid, large catalog.
      reply(id,data + ' '.repeat(300000))
    }
  }
  click('#artistBadge')
  click('#openQuicktagBtn')
  check(opened === site && !sheet.open,'Open native browser')
  const pick = action => window.__shangCodexPick(JSON.stringify({action,url:card}))
  await pick('save')
  let item = (await styles()).at(-1)
  check(item.favorite && item.text === '1.3::artist:sora::' && item.prompt.endsWith('coast') &&
    item.negative === 'fog' && item.characters[0].prompt === 'scarf' && !item.cover,'Commit before image')
  check(imageRequest.url.endsWith('/images/artist_nai5_personal/sample.jpg'),'Full preview not card')
  click('.artist-card [data-action=edit]')
  $('#artistName').value = 'While downloading'
  click('#artistSave')
  await until(() => !$('#artistEditor').open,'Edit pending preview')
  const canvas = document.createElement('canvas')
  canvas.width = 960
  canvas.height = 540
  reply(imageRequest.id,canvas.toDataURL().split(',')[1])
  await until(() => $('.artist-card .artist-thumb'),'Display real thumbnail')
  item = (await styles()).at(-1)
  check(item.cover.startsWith('data:image/webp;base64,') && item.name === 'While downloading','WebP preserves newer edits')
  const image = new Image()
  image.src = item.cover
  await image.decode()
  check(image.width === 480 && image.height === 270,'Proportional WebP size')
  await pick('save')
  reply(imageRequest.id,'',504)
  await until(() => $('#toast').textContent.includes('例图不可用'),'Failed thumbnail')
  check((await styles()).at(-1).prompt === item.prompt,'Text survives failed preview')
  await pick('ai')
  check(document.body.dataset.page === 'write' && !$('#detachArtist').hidden && !sent,'No automatic request')
  click('[data-ai=write]')
  await until(() => sent,'Explicit offline AI request')
  check(['artist:sora','coast','fog','scarf','hat'].every(s => sent.includes(s)),'Complete AI reference')
  db.close()
}

test('QuickTag: browser and native picks, IndexedDB, delayed WebP, failed preview and explicit AI send', async () => {
  await withChrome(async ({send,url,evalJS,errors}) => {
    const provider = {id:'openai',protocol:'openai',baseUrl:'https://offline.invalid/v1',model:'test',key:'offline'}
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'localStorage.provider = ' + JSON.stringify(JSON.stringify(provider))})
    const size = width => send('Emulation.setDeviceMetricsOverride',{width,height:844,mobile:true,deviceScaleFactor:2})
    await size(320)
    await send('Page.navigate',{url})
    for (let n=0;n<150;n++) {
      if (await evalJS('document.body?.dataset.ready')) break
      assert.deepEqual(errors,[])
      await sleep(20)
    }
    assert.equal(await evalJS(`['ja','en','zh-CN'].every(lang => {
      document.querySelector('#language [lang="'+lang+'"]').click()
      document.querySelector('#quicktagShortcut').click()
      const sheet = document.querySelector('#quicktagSheet')
      const fits = sheet.scrollWidth <= sheet.clientWidth && [...sheet.querySelectorAll('button span')].every(
        label => label.offsetHeight < 24 && label.scrollWidth <= label.clientWidth)
      sheet.close()
      return fits
    })`),true,'Single-line sheet controls at 320 px')
    await size(390)
    await evalJS('(' + browserPicks + ')(...' + JSON.stringify([files,card,SITE_URL]) + ')')
    assert.deepEqual(errors,[])
  })
})
