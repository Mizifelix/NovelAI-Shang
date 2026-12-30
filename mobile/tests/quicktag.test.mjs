import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import {ARTIST_SITES, parseArtistText, parseImageUrl, resolveQuicktag, sourceKey, SITE_URL, webSourceKey} from '../web/quicktag-client.js'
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

test('Five gallery origins, localized labels, desktop-compatible keys and opt-in prompt validation', async () => {
  assert.deepEqual(ARTIST_SITES.map(({id,url,labels}) => [id,url,...labels]),[
    ['quicktag','https://novelai.quicktagcloud.com/?c=artist_nai5_personal','法典图鉴','Codex Gallery','法典図鑑'],
    ['tags_gallery','https://tags.gallery/','TAGs 见本帐','TAGs Gallery','TAGs 見本帳'],
    ['nai_bot','https://nai-bot.pages.dev/','NAI-Bot 法典','NAI-Bot Codex','NAI-Bot 法典'],
    ['taste_universe','https://taste-universe.vercel.app/','品味宇宙','Taste Universe','嗜好の宇宙'],
    ['prompt_vault','https://prompt-vault-gallery.pages.dev/','PromptVault','PromptVault','PromptVault']
  ])
  const hash = createHash('sha256').update('artist:ink,sea').digest('hex').slice(0,16)
  for (const {id} of ARTIST_SITES)
    assert.equal(await webSourceKey(id,' Artist:INK ，  sea, '),'web:' + id + ':' + hash)
  assert.deepEqual(parseArtistText('Prompt: 1.2::artist:ink::, sky\nNegative prompt: fog',true),
    {prompt:'1.2::artist:ink::, sky',negative:'fog'})
  assert.equal(parseArtistText(JSON.stringify({positive:'artist:blue'}),true).positive,'artist:blue')
  assert.equal(parseArtistText(card).url,card)
  await assert.rejects(resolveQuicktag({prompt:'artist:ink',negative:'token: invalid'}),/fields/)
  await assert.rejects(resolveQuicktag({prompt:'artist:ink',title:'https://example.invalid/'}),/fields/)
  for (const text of [card,'not a prompt','artist:ink, api_key=invalid','artist:ink, https://example.invalid/',
    'artist:ink, authorization: invalid',JSON.stringify({prompt:'artist:ink',url:card}),
    JSON.stringify({prompt:'artist:ink',password:'invalid'}),'artist:' + 'a'.repeat(32000)])
    assert.throws(() => parseArtistText(text,true))
})

// Fixed v1 database fixture, independent from the current migration code.
const legacy = [
  ['厚涂光影幻想','style','impasto, fantasy illustration, volumetric light, dramatic chiaroscuro, rich brush strokes'],
  ['透明感水彩','style','watercolor (medium), translucent color, wet-on-wet, soft edges, pastel palette'],
  ['电影感黄昏','scene','cinematic lighting, sunset, backlighting, long shadows, glowing clouds'],
  ['赛璐璐清透','style','cel shading, crisp lineart, flat color, clear sky, high contrast'],
  ['复古胶片柔光','style','retro artstyle, film grain, faded colors, soft focus, light leak'],
  ['华丽哥特蕾丝','outfit','gothic fashion, layered lace, velvet, ornate embroidery, rose ornament'],
  ['和风浮世水墨','style','sumi-e, ukiyo-e, ink wash, washi paper texture, muted colors'],
  ['赛博霓虹夜景','scene','cyberpunk, night city, neon lighting, rainy street, colorful reflections'],
  ['少年热血网点漫','style','manga (medium), monochrome, screentones, speed lines, dynamic angle'],
  ['柔光少女漫画风','style','shoujo manga, delicate lineart, soft glow, sparkles, floral border']
].map(([name,category,prompt],plate) => ({
  name,category,prompt,plate,text:prompt,negative:'',characters:[],favorite:false
}))

async function checkUpgrade(rows, expected) {
  await withChrome(async ({send,url,evalJS,errors}) => {
    await send('Page.addScriptToEvaluateOnNewDocument',{source:`
      const req = indexedDB.open('NovelAI-Shang-Artists',1)
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore('artists',{keyPath:'id',autoIncrement:true})
        for (const row of ${JSON.stringify(rows)}) store.add(row)
      }
      req.onsuccess = () => req.result.close()
    `})
    await send('Page.navigate',{url})
    for (let i=0;i<150;i++) {
      if (await evalJS('document.body?.dataset.ready')) break
      assert.deepEqual(errors,[])
      await sleep(20)
    }
    const upgraded = await evalJS(`new Promise(done => {
      const req = indexedDB.open('NovelAI-Shang-Artists')
      req.onsuccess = () => {
        const db = req.result
        const query = db.transaction('artists').objectStore('artists').getAll()
        query.onsuccess = () => done([db.version,query.result])
      }
    })`)
    assert.deepEqual(upgraded,[2,expected])
    assert.deepEqual(errors,[])
  })
}

test('Artists: v2 removes only pristine v1 styles and retains manual duplicates, saved and edited rows', async () => {
  const rows = [...legacy,legacy[0],{...legacy[1],name:'My own style'}]
  await checkUpgrade(rows,rows.slice(10).map((row,i) => ({...row,id:i+11})))
  const edited = [{favorite:true},{cover:'data:image/webp;base64,AA=='},{negative:'mist'},
    {characters:[{prompt:'scarf'}]},{text:'edited'},{category:'artist'},{source_key:'codex:album/style.png'},
    {name:'edited'},{prompt:'new tags'}]
  const changed = legacy.map((row,i) => ({...row,...edited[i]}))
  await checkUpgrade(changed,changed.slice(0,9).map((row,i) => ({...row,id:i+1})))
})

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
  assert.equal(picked.sourceKey,'codex:artist_nai5_personal/sample.jpg')
  assert.deepEqual(picked.sourceAliases,['codex:artist_nai5_personal/sample.png','codex:artist_nai5_personal/sample.webp'])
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
  assert.equal(sourceKey(url),sourceKey('https://novelai.quicktagcloud.com/r2/community/img/album/scene.preview-q80.webp?v=2'))
  assert.notEqual(sourceKey(url),sourceKey(url.replace('album','different')))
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
  check(db.version === 2 && !(await styles()).length,'Fresh database has no styles')
  check(!$('#artistWelcome').hidden && $('#artistWelcome').querySelectorAll('button').length === 3,'Welcome actions')
  check(!document.querySelector('select'),'No native menus in dynamic editors')
  const sheet = $('#quicktagSheet')
  click('nav [data-page=write]')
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
  const canvas = document.createElement('canvas')
  canvas.width = 960
  canvas.height = 540
  const preview = await new Promise(done => canvas.toBlob(done,'image/png'))
  window.fetch = async url => url.endsWith('.jpg') ? new Response(preview) : Response.json(files[url])
  click('#quicktagShortcut')
  $('#quicktagInput').value = card
  click('#quicktagAI')
  await until(() => !sheet.open,'Fill via browser URL')
  window.fetch = original
  check($('#artistBadge').textContent === 'Silver study','Resolved browser URL')
  check($('#detachArtist img').src.startsWith('data:image/webp;'),'Browser reference includes sample')

  let opened, imageRequest, sent, state
  const reply = (id,body,status=200) => window.__shangHttpCallback(id,JSON.stringify({status,body}))
  window.ShangAndroid = {
    syncCodexState(json) { state = JSON.parse(json) },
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
  await until(() => opened === site && !sheet.open,'Open native browser')
  check(!state.keys.length && state.badge === '＋ 收藏','Initial bridge state')
  const pick = (action,url = card) => window.__shangCodexPick(JSON.stringify({action,url}))
  await Promise.all([pick('save'),pick('save')])
  check((await styles()).length === 2 && state.keys.includes('codex:artist_nai5_personal/sample.webp'),'Concurrent saves deduplicated')
  let item = (await styles()).at(-1)
  check(item.favorite && item.text === '1.3::artist:sora::' && item.prompt.endsWith('coast') &&
    item.negative === 'fog' && item.characters[0].prompt === 'scarf' && !item.cover,'Commit before image')
  check(imageRequest.url.endsWith('/images/artist_nai5_personal/sample.jpg'),'Full preview not card')
  click('.artist-card [data-action=edit]')
  $('#artistName').value = 'While downloading'
  click('#artistSave')
  await until(() => !$('#artistEditor').open,'Edit pending preview')
  reply(imageRequest.id,canvas.toDataURL().split(',')[1])
  await until(() => $('.artist-card .artist-thumb'),'Display real thumbnail')
  item = (await styles()).at(-1)
  check(item.cover.startsWith('data:image/webp;base64,') && item.name === 'While downloading','WebP preserves newer edits')
  const image = new Image()
  image.src = item.cover
  await image.decode()
  check(image.width === 480 && image.height === 270,'Proportional WebP size')
  await pick('save',card.replace('cards','originals').replace('webp','png'))
  check((await styles()).length === 2 && (await styles()).at(-1).name === 'While downloading','Original deduplicated without overwriting edits')
  await pick('save',card.replace('sample','plain'))
  reply(imageRequest.id,'',504)
  await until(() => $('#toast').textContent.includes('例图不可用'),'Failed thumbnail')
  check((await styles()).at(-1).prompt === 'cover','Text survives failed preview')
  await pick('draft')
  check($('#prompt').value === item.prompt && $('#undesired').value === item.negative &&
    $('#people [data-field=prompt] input').value === 'scarf' &&
    $('#people [data-field=negative] input').value === 'hat','Draft receives scene and both character fields')
  await pick('ai')
  check($('#detachArtist img').src === item.cover,'AI receives cached reference preview')
  check(['coast','fog','scarf','hat'].every(s => $('#styleSummary').textContent.includes(s)),'Review both scene and role captions locally')
  check(document.body.dataset.page === 'write' && !$('#detachArtist').hidden && !sent,'No automatic request')
  check(!$('#aiAttachImage').checked,'Covers are local-only by default')
  click('[data-ai=write]')
  await until(() => sent && $('#cancel').hidden,'Explicit offline AI request')
  check(typeof sent === 'string' && ['artist:sora','coast','fog','scarf','hat'].every(s => sent.includes(s)) &&
    !sent.includes('data:image'),'Complete AI text reference, without sending the cover')
  click('[data-for=ai]')
  click('#aiQuickFold')
  click('#aiAttachImage')
  click('[data-ai=write]')
  await until(() => Array.isArray(sent) && $('#cancel').hidden,'Explicitly attach cover')
  const [description,picture] = sent
  check(description.text.includes('artist:sora') && picture.image_url.url.startsWith('data:image/jpeg;base64,'),
    'Reference image is re-encoded, never the original WebP')
  const attached = new Image()
  attached.src = picture.image_url.url
  await attached.decode()
  check(attached.naturalWidth === image.width && attached.naturalHeight === image.height,'Correct cover dimensions')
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
    await evalJS("document.querySelector('nav [data-page=write]').click()")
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
    await send('Page.reload')
    for (let n=0;n<150;n++) {
      await sleep(20)
      if (await evalJS('document.body?.dataset.ready && !window.ShangAndroid')) break
    }
    assert.equal(await evalJS("document.querySelector('#aiAttachImage').checked"),true,'Explicit image opt-in persists')
    const keys = await evalJS(`new Promise(resolve => {
      window.ShangAndroid = {
        syncCodexState(json) { resolve(JSON.parse(json).keys) },
        openCodexBrowser() {}
      }
      document.querySelector('nav [data-page=write]').click()
      document.querySelector('#quicktagShortcut').click()
    })`)
    assert.ok(keys.includes(sourceKey(card)),'Reopening the app restores saved gallery identities')
    assert.deepEqual(errors,[])
  })
})

async function galleryFlow(sites) {
  const $ = selector => document.querySelector(selector)
  const click = selector => $(selector).click()
  const check = (ok,label) => { if (!ok) throw new Error(label) }
  const until = async (fn,label) => {
    for (let i=0;i<150;i++) {
      if (fn()) return
      await new Promise(done => setTimeout(done,10))
    }
    throw new Error(label)
  }
  click('#artistBadge')
  const pills = () => [...document.querySelectorAll('#artistSites button')]
  for (const [i,lang] of ['zh-CN','en','ja'].entries()) {
    click('#language [lang="' + lang + '"]')
    check(pills().length === 5 && pills().every((button,j) => button.dataset.site === sites[j].id &&
      button.textContent === sites[j].labels[i] && button.scrollWidth <= button.clientWidth),lang + ' gallery pills')
    check($('#artistAuto span').textContent === ['⚡ 复制自动收藏','⚡ Auto-save on copy','⚡ コピーで自動保存'][i],
      lang + ' copy toggle')
    check($('#artistSites').scrollWidth <= $('#artistSites').clientWidth,lang + ' rail fits')
  }
  click('#language [lang="zh-CN"]')
  const sheet = $('#quicktagSheet')
  const input = $('#quicktagInput')
  let opened,reads = 0,clip = 'artist:sea, ink'
  window.open = (...args) => { opened = args }
  Object.defineProperty(navigator,'clipboard',{value:{readText:async () => { reads++; return clip }}})
  for (const pill of pills()) {
    pill.click()
    const site = sites.find(site => site.id === pill.dataset.site)
    check(sheet.open && opened[0] === site.url && opened[1] === '_blank' && opened[2] === 'noopener,noreferrer' &&
      $('#quicktagTitle').textContent === site.labels[0],'Open isolated gallery ' + site.id)
    window.dispatchEvent(new Event('focus'))
    sheet.close()
  }
  check(!reads && !$('#codexAutoSave').checked,'No unsolicited clipboard access')
  click('#codexAutoSave')
  click('[data-site=tags_gallery]')
  check($('#quicktagAutoSave').checked,'Copy switch mirrors the shelf')
  window.dispatchEvent(new Event('focus'))
  await until(() => $('.artist-origin'),'Preview copy saved')
  window.dispatchEvent(new Event('focus'))
  check(reads === 1 && input.value === clip && $('.artist-origin').textContent === '⚡ TAGs 见本帐',
    'Only the return from the selected gallery imports')
  sheet.close()
  click('[data-site=nai_bot]')
  clip = 'artist:dark, password: invalid'
  window.dispatchEvent(new Event('focus'))
  await until(() => $('#toast').textContent.includes('无法解析'),'Reject unrelated clipboard')
  check(!input.value,'No private data in the paste field')
  const transfer = new DataTransfer()
  transfer.setData('text/plain','artist:moon, sky')
  input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,cancelable:true}))
  const count = () => document.querySelectorAll('.artist-card').length
  await until(() => count() === 2,'Explicit browser paste auto-saved')
  sheet.close()
  let state
  window.ShangAndroid = {
    syncCodexState(json) { state = JSON.parse(json) },
    openCodexBrowser(url) { opened = url; return true }
  }
  for (const pill of pills()) {
    await pill.onclick()
    check(opened === sites.find(site => site.id === pill.dataset.site).url,'Native site shortcut')
    check(state.autoSave && !state.keys.length,'Do not broadcast local prompt fingerprints')
  }
  const pick = (site,clipboard,auto=true) => __shangCodexPick(JSON.stringify({site,clipboard,auto,action:'save'}))
  await pick('unknown','artist:unknown')
  await pick('quicktag','non-prompt')
  await pick('taste_universe','artist:sky, token: invalid')
  __shangCodexAutoSave(false)
  await pick('taste_universe','artist:quiet')
  check(count() === 2 && !$('#codexAutoSave').checked,'Reject invalid, private or disabled captures')
  await pick('prompt_vault','artist:manual',false)
  check(count() === 3 && $('.artist-origin').textContent === 'PromptVault','Manual capture remains available')
  __shangCodexAutoSave(true)
  await Promise.all([pick('taste_universe','artist:river, blue'),pick('taste_universe','Artist:River ， BLUE')])
  const star = () => $('.artist-card [data-action=favorite]')
  check(count() === 4 && star().textContent === '★','Concurrent copies deduplicated and starred')
  await star().onclick()
  check(star().textContent === '☆','Unstarred')
  click('[data-filter=favorites]')
  check(count() === 3 && $('[data-filter=favorites]').textContent === '⭐ 收藏','Favorites only')
  await pick('taste_universe','artist:river,blue')
  check(count() === 4 && star().textContent === '★','Re-copy restores a star without a duplicate')
  await star().onclick()
}

test('Five galleries: localized controls, browser return and Android copy, deduplication and persistent stars', () =>
  withChrome(async ({send,url,evalJS,errors}) => {
    await send('Emulation.setDeviceMetricsOverride',{width:320,height:740,mobile:true,deviceScaleFactor:2})
    const ready = async () => {
      for (let i=0;i<150;i++) {
        await sleep(20)
        if (await evalJS('document.body?.dataset.ready && !window.ShangAndroid')) return
        assert.deepEqual(errors,[])
      }
      assert.fail('Studio did not load')
    }
    await send('Page.navigate',{url})
    await ready()
    await evalJS('(' + galleryFlow + ')(' + JSON.stringify(ARTIST_SITES) + ')')
    await send('Page.reload')
    await ready()
    assert.deepEqual(await evalJS(`(() => {
      document.querySelector('#artistBadge').click()
      const list = () => [...document.querySelectorAll('.artist-origin')].map(el => el.textContent)
      const all = list()
      document.querySelector('[data-filter=favorites]').click()
      return [document.querySelector('#codexAutoSave').checked, all, list()]
    })()`),[true,['⚡ 品味宇宙','PromptVault','⚡ NAI-Bot 法典','⚡ TAGs 见本帐'],
      ['PromptVault','⚡ NAI-Bot 法典','⚡ TAGs 见本帐']])
    assert.deepEqual(errors,[])
  }))
