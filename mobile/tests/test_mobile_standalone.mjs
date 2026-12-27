import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { deflateSync } from 'node:zlib'
import { checkImagePipeline, chunk, zip } from './novelai.test.mjs'
import './ai.test.mjs'
import './codex-picker.test.mjs'
import './quicktag.test.mjs'
import { readFileSync, readdirSync } from 'node:fs'
import { withChrome } from './chrome.mjs'
import { adjust } from '../web/tag-chips.js'
import { LEXICON, lookup, suggest, related } from '../web/tag-lexicon.js'

test('Studio: neutral brand, empty canvas, ten grid plates and no fixed layers', () => {
  const root = new URL('../web/', import.meta.url)
  const read = name => readFileSync(new URL(name,root),'utf8')
  const all = readdirSync(root,{withFileTypes:true}).filter(file => file.isFile()).map(file => read(file.name)).join('\n')
  assert.doesNotMatch(all, /#(?:e27a62|dc5f4a|f0856e)|atelier|data-icon="flower"|background-attachment:\s*fixed|\uFFFD/i)
  assert.match(read('twilight.svg'),/^<svg [^>]*\/>\s*$/)
  const plates = read('artist-plates.svg')
  assert.equal(plates.match(/<radialGradient /g).length,10)
  assert.equal(plates.match(/fill="url\(#grid\)"/g).length,10)
  assert.doesNotMatch(plates,/<(?:image|circle|polygon|text|use)\b|<path d="[^"]*[ACQST]/i)
  assert.match(read('style.css'),/stroke:currentColor; stroke-width:1\.5;/)
})

test('Offline lexicon: eight categories, bilingual prefixes and related words', () => {
  assert.equal(LEXICON.length,623)
  assert.deepEqual([...new Set(LEXICON.map(entry => entry.cat))].sort(),
    ['camera','effect','hair_eye','lighting','outfit','pose','scene','style'])
  assert.equal(new Set(LEXICON.map(entry => entry.en.toLowerCase())).size, LEXICON.length)
  for (const entry of LEXICON) {
    assert.ok(entry.en.trim() && entry.zh.trim())
    assert.equal(lookup(entry.en),entry)
    const neighbors = related(entry.en)
    assert.ok(neighbors.length >= 5 && neighbors.length <= 8)
    assert.ok(neighbors.every(other => other.cat === entry.cat && other.en !== entry.en))
  }
  for (const [query,tag] of Object.entries({
    仰视:'from below', 逆光:'backlighting', 银发:'silver hair', 水彩:'watercolor (medium)', 女仆:'maid',
    'from ':'from below', backl:'backlighting', silver:'silver hair'
  })) assert.ok(suggest(query).some(item => item.en === tag),query)
  assert.equal(lookup('SILVER_HAIR').zh,'银发')
})

test('Tag weights: standard and numeric syntax', () => {
  assert.equal(adjust('bloom', 1), '{bloom}')
  assert.equal(adjust('[bloom]', 1), 'bloom')
  assert.equal(adjust('{bloom}', -1), 'bloom')
  assert.equal(adjust('1.2::bloom::', -1), '1.1::bloom::')
})

// Real decodable, compressible portrait with a transparent margin and NovelAI metadata.
function portrait() {
  const width = 832, height = 1216
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8,6],8)
  const pixels = Buffer.alloc(height * (1 + width * 4))
  for (let y = 0; y < height; y++) {
    const start = y * (width * 4 + 1) + 1
    pixels.fill(Buffer.from([85,126,223,255]),start + 256,start + width * 4 - 256)
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('tEXt',Buffer.from('Comment\0{"prompt":"lake, masterpiece","uc":"fog","seed":42}')),
    chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))
  ])
}

function installMock(png,archive) {
  const $ = selector => document.querySelector(selector)
  const click = selector => $(selector).click()
  const check = (condition,why) => {
    if (!condition) throw new Error(why + ' · ' + ($('#toast')?.textContent || ''))
  }
  async function fit(label) {
    // Allow dialog MutationObservers to flush before collecting backdrop animations.
    await new Promise(resolve => requestAnimationFrame(resolve))
    const dialog = $('dialog[open]')
    // Measure the resting 44px target after sheet entry/exit and recessed backdrop spring settle.
    const animated = [...document.querySelectorAll('header,main,footer'), ...(dialog ? [dialog] : [])]
    await Promise.all(animated.flatMap(el => el.getAnimations()).map(animation => animation.finished.catch(() => {})))
    const root = document.documentElement
    const overflow = root.scrollWidth - innerWidth
    check(overflow <= 0, label + ' overflow: ' + overflow)
    if (dialog) check(dialog.scrollWidth <= dialog.clientWidth,label + ' dialog overflow')
    for (const item of (dialog || document).querySelectorAll('button,select,summary')) {
      const r = item.getBoundingClientRect()
      if (!r.width) continue
      // A rail may scroll its contents, but must itself fit inside the viewport.
      const rail = item.closest('[data-hscroll]')
      const bounds = rail && getComputedStyle(rail).overflowX === 'auto' ? rail.getBoundingClientRect() : r
      check(bounds.left >= -1 && bounds.right <= innerWidth + 1,label + ' clipped: ' + item.outerHTML.slice(0,100))
      const quick = item.closest('#quick')
      const width = item.closest('#mediaBar') && innerWidth < 388 ? 40 : 44
      const hitHeight = quick ? r.height - 2 * parseFloat(getComputedStyle(item,'::after').top) : r.height
      check(hitHeight >= 43.9 && r.width >= width - .1,
        label + ' touch target ' + r.width + ' × ' + hitHeight + ': ' + item.outerHTML.slice(0,100))
    }
  }
  const input = (selector,value,kind='input') => {
    $(selector).value = value
    $(selector).dispatchEvent(new Event(kind,{bubbles:true}))
  }
  async function until(predicate,why) {
    for (let i = 0; i < 300; i++) {
      if (predicate()) return
      await new Promise(resolve => setTimeout(resolve,10))
    }
    check(false,why)
  }
  const idle = () => until(() => $('#cancel').hidden,'Task timeout')
  const original = new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], {type:'image/png'})
  function attach(selector) {
    const list = new DataTransfer()
    list.items.add(new File([original],'test.png',{type:original.type}))
    $(selector).files = list.files
    $(selector).dispatchEvent(new Event('change'))
  }
  const calls = { save:0, share:0, cancel:0, callbacks:0 }
  const out = key => (file,data) => {
    check(file.endsWith('.png') && data === png,'Preserve exact original PNG')
    calls[key]++
    return JSON.stringify({ok:true})
  }
  const asyncOut = key => (id,file,data) => {
    const result = out(key)(file,data)
    setTimeout(() => {
      calls.callbacks++
      window.__shangActionCallback(id,result)
    },0)
  }
  window.ShangAndroid = {
    setSystemBars(dark) { calls.dark = dark },
    saveToGallery:out('save'), shareImage:out('share'),
    cancelRequest() { calls.cancel++ },
    exportJsonAsync(id,file,data) {
      check(file.endsWith('.json'),'JSON extension')
      calls.filename = file
      calls.exported = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data),c => c.charCodeAt(0))))
      window.__shangActionCallback(id,JSON.stringify({ok:true}))
    },
    httpRequest(id,payload) {
      const {url,body,headers,method} = JSON.parse(payload)
      if (url === 'https://example.invalid/cancel') return
      if (headers.authorization === 'Bearer rejected') {
        return queueMicrotask(() => window.__shangHttpCallback(id,JSON.stringify({status:401,body:''})))
      }
      const reply = result => queueMicrotask(() => window.__shangHttpCallback(id,JSON.stringify({
        status:200, body:typeof result === 'string' ? result : JSON.stringify(result)
      })))
      if (url.endsWith('/subscription')) return reply({
        tier:3,active:true,usage:{isNegative:false},trainingStepsLeft:{fixedTrainingStepsLeft:120,purchasedTrainingSteps:3}
      })
      if (url.endsWith('/generate-image')) {
        calls.last = JSON.parse(body)
        return reply(archive)
      }
      if (url === 'https://api.openai.com/v1/models') {
        check(method === 'GET' && headers.authorization === 'Bearer ai-offline','Refresh selected provider only')
        calls.listed = true
        return reply({data:[{id:'studio-test-model'},{id:'gpt-4o-mini'}]})
      }
      if (url.endsWith('/models/gemini-2.5-flash:generateContent')) {
        check(headers['x-goog-api-key'] === 'gemini-demo','Isolated Gemini connection')
        const request = JSON.parse(body)
        calls.gemini = request.generationConfig
        const text = request.contents[0].parts[0].text === 'Ping' ? 'OK' :
          JSON.stringify({prompt:'silver hair',negative:'',characters:[]})
        return reply({candidates:[{content:{parts:[{text}]}}]})
      }
      check(url === 'https://api.openai.com/v1/chat/completions','Unexpected bridge URL')
      const request = JSON.parse(body)
      if (request.messages[1].content === 'Ping') {
        check(request.max_tokens === 64 && headers.authorization === 'Bearer ai-offline','Bounded Key probe')
        calls.probed = true
        return reply({choices:[{message:{content:'OK'}}]})
      }
      const naming = request.max_tokens === 64
      if (!naming) calls.text = request.messages[1].content
      if (naming) calls.naming = request.messages[1].content
      const content = naming ? 'Blue Lake' : JSON.stringify({
        prompt:'coast',negative:'rain',characters:[{prompt:'red scarf',negative:'hood'}]
      })
      reply({choices:[{message:{content}}]})
    }
  }
  const readIDB = req => new Promise((resolve,reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  Object.assign(window, { $,click,check,input,until,idle,attach,calls,fit,readIDB })
  if (location.search !== '?case=legacy') {
    ShangAndroid.saveToGalleryAsync = asyncOut('save')
    ShangAndroid.shareImageAsync = asyncOut('share')
    return
  }
  // Queue a real v1 database before the app module opens v2. Leave only the old sync bridge.
  const canvas = document.createElement('canvas')
  canvas.width = 287
  canvas.height = 420
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#557edf'
  ctx.fillRect(22,0,243,420)
  const bytes = atob(canvas.toDataURL('image/webp',.82).split(',')[1])
  const thumb = new Blob([Uint8Array.from(bytes,c => c.charCodeAt(0))],{type:'image/webp'})
  const open = indexedDB.open('NovelAI-Shang',1)
  open.onupgradeneeded = () => {
    open.result.createObjectStore('images',{keyPath:'id',autoIncrement:true}).add({
      id:42, blob:original, thumb, title:'old', params:{prompt:'lake',seed:0}, width:832,
      height:1216, folder:'old folder', favorite:true, created:12345
    })
  }
  open.onsuccess = () => open.result.close()
}

async function checkMigration() {
  click('nav [data-page=gallery]')
  await until(() => $('.tile span')?.textContent === 'old','v1 gallery migration')
  const {listImages,getImageBlob} = await import('./gallery-store.js')
  await listImages()
  const db = await readIDB(indexedDB.open('NovelAI-Shang'))
  check(db.version === 2 && db.objectStoreNames.length === 2,'IndexedDB v2')
  const tx = db.transaction(['images','blobs'])
  const blobs = tx.objectStore('blobs')
  check(blobs.keyPath === 'id','Original key')
  const [row,original] = await Promise.all([readIDB(tx.objectStore('images').get(42)),readIDB(blobs.get(42))])
  check(!('blob' in row) && row.folder === 'old folder' && row.favorite && row.created === 12345 &&
    row.params.prompt === 'lake' && row.params.seed === 0,'Lightweight v1 metadata preserved')
  const bitmap = await createImageBitmap(row.thumb)
  check(row.thumb.type === 'image/webp' && Math.max(bitmap.width,bitmap.height) <= 320,'Migrated thumbnail')
  bitmap.close()
  const {base64} = await import('./http.js')
  check(original.blob.type === 'image/png' && await base64(await getImageBlob(42)) === await base64(original.blob),
    'Original fetched by id')
  const revoked = new Set()
  const revoke = URL.revokeObjectURL
  URL.revokeObjectURL = url => { revoked.add(url); revoke.call(URL,url) }
  const thumb = $('.tile img').src
  click('.tile button')
  click('#detail [data-out=save]')
  await idle()
  click('#detail [data-out=share]')
  await idle()
  check(calls.save === 1 && calls.share === 1 && !calls.callbacks,'Legacy bridge: exact v1 PNG')
  window.confirm = () => true
  click('#delete')
  await idle()
  await until(() => !$('.tile') && revoked.has(thumb),'Delete releases thumbnail URL')
  for (const store of ['images','blobs']) {
    check(await readIDB(db.transaction(store).objectStore(store).count()) === 0,'Delete from ' + store)
  }
  db.close()
  click('nav [data-page=write]')
  click('#settings')
  click('#powerSave')
  click('#config [data-close]')
  input('#prompt','first')
  input('#prompt','last')
  check(!localStorage.draft?.includes('last'),'No synchronous draft write on input')
  await until(() => localStorage.draft?.includes('last'),'Debounced draft stored')
}

async function setup(lang,theme,first) {
  await $('#photo').decode()
  if (first) check($('#prompt').value === 'last','Draft survived reload')
  input('#prompt','')
  input('#undesired','')
  for (const remove of document.querySelectorAll('#people>div>button')) remove.click()
  if (theme !== document.documentElement.dataset.theme) click('#theme')
  click('#language [lang="' + lang + '"]')
  check(calls.dark === (theme === 'dark') && document.documentElement.lang === lang,'Theme / language')
  const brand = { 'zh-CN':'NovelAI-Shang 工作台',en:'NovelAI-Shang Studio',ja:'NovelAI-Shang スタジオ' }[lang]
  check(document.title === brand && $('.brand span').textContent === 'SHANG','Studio name')
  check($('.brand').title === brand + ' · 2.0.142','Android version')
  check($('nav span').textContent === {'zh-CN':'创作',en:'Create',ja:'作成'}[lang],'Translation')
  check($('nav').children.length === 4 && $('#polarity').children.length === 4,'Four tabs and four editors')
  check($('#instruction').offsetWidth && !$('#advanced').open && $('#summary').textContent.includes('832×1216'),'Compact home')
  check($('#quick').children.length === 5 && [...$('#quick').children].every(button =>
    getComputedStyle(button).borderWidth === '1px' && getComputedStyle(button).borderRadius === '10px' &&
    button.offsetHeight === 32 && getComputedStyle(button).whiteSpace === 'nowrap'),'Five compact actions')
  check($('#quick').scrollWidth > $('#quick').clientWidth && $('.bar').offsetHeight === 48,'Scroll rail and header')
  check($('#quicktagShortcut').innerText.trim() && !$('#cover').hidden && $('#preview').classList.contains('empty'),'Empty preview and shortcuts')
  check($('#caption').textContent === '832 × 1216 · ' + $('#model').selectedOptions[0].textContent,'Canvas specification')
  check($('#modelBadge').textContent === $('#model').selectedOptions[0].textContent.split(' ')[0],'Model badge')
  check(getComputedStyle($('#preview')).backgroundImage === 'none' &&
    getComputedStyle($('#preview')).backgroundColor === getComputedStyle($('.editor')).backgroundColor,'Blank surface')
  check($('#run').offsetHeight === 48 && getComputedStyle($('#run')).borderRadius === '14px','Run button')
  click('#chooseBase')
  check($('#picker').open && $('#fromGallery').hidden && $('#pickReference').offsetWidth &&
    $('#picker [data-import]').offsetWidth,'Reference or base photo')
  await fit('import sheet')
  click('#picker [data-close]')
  for (const tab of ['palette','gallery','edit','write']) {
    click('nav [data-page=' + tab + ']')
    check(document.body.dataset.page === tab && $('#' + tab).offsetWidth,'Tab ' + tab)
    check(document.documentElement.classList.contains('has-run') === !$('#run').hidden,'Run dock ' + tab)
    const blurred = [...document.querySelectorAll('body *')].filter(el => el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none')
    check(blurred.length <= 2 && blurred.every(el => el.matches('header,.bottom-nav')),'At most two backdrop filters')
    if (tab === 'palette') {
      click('[data-source=references]')
      await fit('references')
      click('[data-source=artists]')
      check($('#openQuicktagBtn').offsetWidth && $('#openQuicktagBtn').innerText.trim(),'QuickTag entry')
      for (const row of document.querySelectorAll('.artist-card>div')) {
        const actions = [...row.children]
        check(actions.length === 3 && actions.every(button =>
          Math.abs(button.offsetWidth - row.clientWidth / 3) < 1 && button.scrollWidth <= button.clientWidth &&
          getComputedStyle(button).whiteSpace === 'nowrap' && getComputedStyle(button).fontSize === '12px'),
          'Three single-line artist actions')
      }
    }
    await fit(tab)
  }
  click('#settings')
  check(getComputedStyle($('#config')).animationDuration === '0.24s','Sheet arrival')
  await fit('settings')
  check($('#powerSave').checked === first,'Persist power saver on / off')
  if (!first) click('#powerSave')
  check($('#powerSave').checked && [...document.querySelectorAll('*')].every(el =>
    getComputedStyle(el).backdropFilter === 'none'),'Power saver: zero backdrop filters')
  click('#powerSave')
  input('#token','offline')
  $('#credentials').requestSubmit()
  await idle()
  check($('#balance span').textContent === '123' && $('#price').textContent.includes(' 0 '),'Opus balance')
  check($('#status').textContent === '123 Anlas · Opus','In-sheet balance')
  click('#config [data-close]')
  click('#balance')
  check($('#config').open && $('#token').value === 'offline','Balance opens connections')
  click('#config [data-close]')
  check($('.brand span').scrollWidth <= $('.brand span').clientWidth,'Studio name overflow')
  check(!localStorage.nai,'Do not remember by default')
  check($('#advanced').getBoundingClientRect().bottom < $('#run').getBoundingClientRect().top,'Summary clears dock')

  click('[data-for=positive]')
  click('[data-mode=chips]')
  const entry = '#positive .chip-box input'
  input(entry,'artist:demo,')
  input(entry,'close-up，')
  input(entry,'lake')
  $(entry).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))
  check(document.querySelectorAll('#positive .chip').length === 3,'Immediate chips')
  check($('.chip.artist') && $('.chip.camera'),'Semantic classes')
  const tint = kind => getComputedStyle($('.chip.' + kind)).borderColor
  const tints = ['artist','camera','scene'].map(tint)
  const act = action => click('#positive .tag-tools [data-action=' + action + ']')
  click('.chip.artist button')
  act('more')
  tints.push(tint('weight'))
  check($('#prompt').value.startsWith('1.1::artist:demo::'),'Weight + text sync')
  act('less')
  click('.chip.camera button')
  act('editTag')
  input(entry,'wide shot,')
  click('.chip.scene button')
  act('remove')
  check($('#prompt').value === 'artist:demo, wide shot','Edit / delete / weight')
  input(entry,'仰视')
  click('#positive .tag-suggest[data-hscroll] [data-tag="from below"]')
  const last = '#positive .chip:last-of-type'
  check($(last).dataset.cat === 'camera' && $(last + ' .chip-zh').textContent.includes('仰视'),'Translated camera chip')
  click(last + ' button')
  act('more')
  act('more')
  act('swap')
  const swaps = document.querySelectorAll('#positive .tag-related[data-hscroll] button')
  check(swaps.length >= 5 && swaps.length <= 8 && [...swaps].every(b => b.dataset.cat === 'camera'),'Camera choices')
  await fit('swap')
  const substitute = swaps[0].dataset.tag
  swaps[0].click()
  check($('#prompt').value.endsWith('1.2::' + substitute + '::') &&
    $('.chip-weight').textContent.includes('1.2'),'In-place swap preserves weight')
  act('left')
  check($('#prompt').value === 'artist:demo, 1.2::' + substitute + '::, wide shot','Move left')
  act('right')
  act('mute')
  check($('.chip.muted') && $('#prompt').value === 'artist:demo, wide shot','Skip muted tag')
  click('[data-mode=text]')
  input('#prompt','artist:demo, wide shot, 1.25::silver hair, v5::')
  click('[data-mode=chips]')
  click('.chip.muted button')
  act('mute')
  check($('#prompt').value.endsWith('1.2::' + substitute + '::, 1.25::silver hair, v5::'),'Unmute retains position after text edit')
  act('remove')
  check(document.querySelectorAll('#positive .chip').length === 3,'One tag for a weighted group')
  click('#positive .chip.weight button')
  act('more')
  check($('#prompt').value.endsWith('1.35::silver hair, v5::'),'Grouped numeric adjustment')
  act('remove')
  click('[data-for=negative]')
  input('#negative .chip-box input','haze,')
  check($('.chip.negative') && $('#undesired').value === 'haze','Negative tags')
  input('#negative .chip-box input','backl')
  click('#negative .tag-suggest [data-tag=backlighting]')
  check($('#undesired').value === 'haze, backlighting','Negative English completion')
  check(new Set([...tints,tint('negative')]).size === 5,'Five distinct glass chip rims')
  click('[data-for=positive]')
  await fit('chips')
  click('[data-mode=text]')
  click('[data-for=cast]')
  click('#addChar')
  input('#people input','scarf')
  click('[data-mode=chips]')
  input('#people [data-field=prompt] .chip-box input','银发')
  click('#people .tag-suggest [data-tag="silver hair"]')
  input('#people [data-field=negative] .chip-box input','女仆')
  click('#people [data-field=negative] .tag-suggest [data-tag=maid]')
  check($('#people [data-field=negative] .chip.negative') && $('#people .chip.person'),'Character semantics')
  await fit('cast tags')
  click('[data-mode=text]')
  check($('#people input').value === 'scarf, silver hair' && $('#people [data-field=negative]>input').value === 'maid',
    'Character chips to text')
  $('#advanced').open = true
  await fit('cast')
  input('#steps','30')
  check(!$('#price').textContent.includes(' 0 ') && $('#summary').textContent.includes('30'),'Live step quote')
  input('#steps','28')
  attach('#refImage')
  await until(() => !$('#refOptions').hidden && $('#price').textContent.includes(' 5 '),'Reference quote')
  input('#model','nai-diffusion-3')
  check($('#reference').hidden && $('#price').textContent.includes(' 0 '),'V3 disables reference')
  input('#model','nai-diffusion-4-5-full')
  click('#removeRef')
  await until(() => $('#refOptions').hidden && $('#price').textContent.includes(' 0 '),'Reference removed')
  const b = $('#positions').getBoundingClientRect()
  check(Math.abs(b.width / b.height - 832 / 1216) < .001,'Real canvas ratio')
}

function checkMaterials(theme,solid) {
  const css = selector => getComputedStyle($(selector))
  check(!css('body').backgroundAttachment.includes('fixed'),'No fixed scrolling background')
  check(css('html').getPropertyValue('--spring').replaceAll(' ','') === 'cubic-bezier(0.22,1,0.36,1)','Spring')
  check(css('#write').animationDuration === (solid ? '0s' : '0.18s'),'Tab motion')
  check(getComputedStyle($('#polarity'),'::before').transitionDuration === (solid ? '0s' : '0.22s'),'Segment motion')
  check(css('.chip button').transitionDuration === '0s','Static satin tags')
  check(css('#config').getPropertyValue('border-top-left-radius') === '26px','Rounded sheet')
  check(getComputedStyle($('#config'),'::before').width === '36px' && getComputedStyle($('#config'),'::before').height === '4px','Handle')
  for (const s of ['header','.bottom-nav','#run','#expand','#mediaBar','#brushes','dialog','#toast','.chip']) {
    const style = css(s)
    const filter = !solid && ['header','.bottom-nav'].includes(s) ? 'blur(10px) saturate(1.35)' : 'none'
    check(style.backdropFilter === filter,s + ' backdrop ' + filter)
    if (solid) {
      check(!style.backgroundImage.includes('gradient') && !/rgba|\//.test(style.backgroundColor),s + ' opaque')
      check(style.transitionDuration === '0s',s + ' reduced motion')
    }
  }
  check([...document.querySelectorAll('.chip,.chip *,#cover > *')].every(el =>
    getComputedStyle(el).backdropFilter === 'none'),'No blur on chips or preview controls')
  if (solid) {
    check(css('.editor').backgroundColor.startsWith('rgb('),'Opaque grouped material')
    return
  }
  const dark = theme === 'dark'
  const tokens = dark
    ? ['#09090B','#121216','#1B1B21','#F5F5F7','#9898A3','#686872','#F5F5F7','#09090B','#C9A472']
    : ['#F6F6F7','#FFFFFF','#EFEFF2','#111113','#5C5C66','#8E8E98','#141416','#FFFFFF','#9A7448']
  for (const [i,name] of ['bg','surface','surface-2','ink','ink-2','ink-3','cta','cta-ink','accent'].entries()) {
    check(css('html').getPropertyValue('--' + name).trim() === tokens[i],theme + ' token ' + name)
  }
  check(css('body').backgroundColor === (dark ? 'rgb(9, 9, 11)' : 'rgb(246, 246, 247)'),'Gallery canvas')
  check(css('nav .active').color === (dark ? 'rgb(245, 245, 247)' : 'rgb(17, 17, 19)'),'High contrast selection')
  check(css('#run').backgroundColor === (dark ? 'rgb(245, 245, 247)' : 'rgb(20, 20, 22)') &&
    css('#run').color === (dark ? 'rgb(9, 9, 11)' : 'rgb(255, 255, 255)'),'CTA contrast')
  const group = dark ? 'rgb(18, 18, 22)' : 'rgb(255, 255, 255)'
  for (const s of ['.editor','#people>div','.filters']) {
    check(css(s).backgroundColor === group && css(s).backdropFilter === 'none',s + ' grouped material')
  }
  for (const s of ['#price','#balance','#steps','#seed']) check(css(s).fontVariantNumeric === 'tabular-nums',s + ' digits')
  check(css('.bottom-nav').borderRadius === '0px' && $('nav').offsetHeight === 56 &&
    getComputedStyle($('nav'),'::before').height === '2px' && getComputedStyle($('nav'),'::before').bottom === '2px' &&
    getComputedStyle($('nav'),'::before').backgroundImage.includes('gradient') &&
    getComputedStyle($('#modes'),'::before').boxShadow !== 'none','Full-width dock and sliding segments')
}

async function generateAndEdit() {
  click('#run')
  await idle()
  await until(() => $('#photo').naturalHeight === 1216,'Original replaces thumbnail')
  await $('#photo').decode()
  check(calls.last?.action === 'generate' && $('#photo').naturalHeight === 1216,'Generated PNG shown')
  const center = calls.last.parameters.v4_prompt.caption.char_captions[0].centers[0]
  check(calls.last.parameters.v4_prompt.caption.char_captions[0].char_caption === 'scarf, silver hair' &&
    calls.last.parameters.v4_negative_prompt.caption.char_captions[0].char_caption === 'maid','Character chips to generation')
  check(Math.abs(center.x - .72) < .02 && Math.abs(center.y - .34) < .02,'Dragged position sent')
  for (const [bg,color] of Object.entries({grid:null,white:'rgb(255, 255, 255)',black:'rgb(0, 0, 0)',gray:'rgb(181, 181, 181)'})) {
    click('#backgrounds [data-bg=' + bg + ']')
    const style = getComputedStyle($('#surface'))
    check(localStorage.background === bg,'Persist background')
    check(color ? style.backgroundColor === color : style.backgroundImage.includes('gradient'),'Background ' + bg)
  }
  check($('#cover').hidden && $('#photo').getBoundingClientRect().bottom <= $('#mediaBar').getBoundingClientRect().top + 1,'Art is unobstructed')
  const src = $('#photo').src
  click('#toEdit')
  check(document.body.dataset.page === 'edit' && $('#photo').src === src,'Edit the current preview directly')
  click('#changeImage')
  check($('#picker').open && $('#pickReference').hidden && $('#fromGallery').offsetWidth &&
    $('#picker [data-import]').offsetWidth,'Two image sources')
  click('#picker [data-close]')
  for (const mode of ['director','upscale','image','inpaint']) {
    click('[data-tool=' + mode + ']')
    await fit(mode)
  }
  check($('#directorType').options.length === 6 && $('#saver').checked && !$('#saveAll').checked,'Director defaults')
  for (const n of [65,85,100]) {
    click('[data-strength="' + n + '"]')
    check(Number($('#strength').value) === n,'Inpainting preset ' + n)
  }
  input('#editPrompt','local repair')
  const mask = $('#mask')
  const a = mask.getBoundingClientRect(), b = $('#photo').getBoundingClientRect()
  check(a.width === b.width && a.height === b.height && a.left === b.left,'Brush aligned')
  check(mask.height === 1024 && Math.abs(mask.width - 1024 * 832 / 1216) < 1,'Capped mask ratio')
  // Bracket the already-installed pointermove handler, excluding down, resize and the CDP drag helper.
  const measure = mask.getBoundingClientRect.bind(mask)
  let moving = false
  calls.moves = calls.moveReads = 0
  mask.addEventListener('pointermove',() => { moving = true; calls.moves++ },true)
  mask.addEventListener('pointermove',() => { moving = false })
  mask.getBoundingClientRect = () => {
    if (moving) calls.moveReads++
    return measure()
  }
}

function checkErase() {
  const canvas = $('#mask')
  const center = () => canvas.getContext('2d').getImageData(canvas.width/2,canvas.height/2,1,1).data[3]
  check(!center(),'Touch eraser')
  click('#undo')
  check(center() > 0,'Undo eraser')
  click('#brush')
}

async function afterPaint() {
  const canvas = $('#mask')
  check(calls.moves > 0 && calls.moveReads === 0,'Brush pointermove must not read layout')
  const center = () => canvas.getContext('2d').getImageData(canvas.width/2,canvas.height/2,1,1).data[3]
  check(center() > 0,'Touch paint')
  click('#undo')
  check(!center(),'Undo mask')
  click('#redo')
  check(center() > 0,'Redo mask')
  click('#run')
  await idle()
  check(calls.last.action === 'infill' && calls.last.parameters.mask && calls.last.parameters.strength === 1 &&
    calls.last.input === 'local repair' && $('#prompt').value !== calls.last.input,'Isolated inpaint prompt and preset')
  click('[data-tool=image]')
  for (const n of [30,55,80]) {
    click('[data-strength="' + n + '"]')
    check(Number($('#strength').value) === n,'Img2img preset ' + n)
  }
  input('#noise','35')
  click('#run')
  await idle()
  check(calls.last.action === 'img2img' && !calls.last.parameters.mask &&
    calls.last.parameters.strength === .8 && calls.last.parameters.noise === .35,'Img2img submitted')
  click('[data-tool=inpaint]')
  for (let i = 0; i < 31; i++) click('#clear')
  for (const button of ['#undo','#redo']) {
    for (let i = 0; i < 30; i++) {
      check(!$(button).disabled,'History step ' + i)
      click(button)
    }
    check($(button).disabled,'History limited to 30')
  }
  click('nav [data-page=write]')
  click('[data-for=ai]')
  click('#chooseAI')
  check($('#modelSwitcher').open && $('#modelFilters[data-hscroll]'),'Dedicated model sheet')
  await fit('model switcher')
  click('#connectPlatform')
  check($('#config').open && $('#preset').length === 21 && $('#protocol').length === 6,'21 presets / 6 protocols')
  check(document.querySelectorAll('[data-provider]').length === 12 && $('#preset').value === 'deepseek','Provider shortcuts')
  check($('#key').offsetWidth && !$('#apiAdvanced').open && !$('#endpoint').offsetWidth &&
    !$('#modelName').offsetWidth && !$('#headers').offsetWidth,'Single Key form')
  await fit('provider')
  input('#key','offline')
  click('[data-provider=claude]')
  check(!$('#key').value && $('#protocol').value === 'claude' && $('#endpoint').value.includes('anthropic.com'),'Provider isolation')
  click('[data-provider=auto]')
  check($('#apiAdvanced').open && !$('#endpoint').value && $('#protocol').value === 'auto','Custom relay needs an address')
  await fit('advanced')
  input('#preset','openai','change')
  input('#key','rejected')
  $('#providerForm').requestSubmit()
  await idle()
  check($('#config').open && $('#toast').textContent === 'HTTP 401' && !localStorage.provider,'Reject failed connection')
  input('#key','ai-offline')
  $('#providerForm').requestSubmit()
  await idle()
  check(calls.probed && !$('#config').open && $('#aiModel').textContent === 'gpt-4o-mini','Probe before activation')
  click('#chooseAI')
  click('#connectPlatform')
  click('[data-provider=gemini]')
  check(!$('#key').value && $('#protocol').value === 'gemini' && $('#modelName').value.includes('gemini'),'Isolated preset')
  input('#preset','groq','change')
  check($('.more span').textContent.includes('Groq'),'Extra provider selection visible')
  click('#config [data-close]')
  check(!localStorage.provider,'Key not saved by default')
  click('[data-for=positive]')
  click('[data-mode=chips]')
  click('#positive .chip button')
  click('#positive [data-action=mute]')
  click('[data-for=ai]')
  input('#instruction','海边的少年')
  click('#autoRun')
  click('[data-ai=write]')
  await idle()
  check(document.body.dataset.page === 'write' && calls.last.action === 'generate' && calls.last.input === 'coast',
    'Inline AI to image')
  check($('#prompt').value === 'coast' && $('#undesired').value === 'rain' &&
    $('#people input').value === 'red scarf','Apply positive / negative / character')
  check(!$('.chip.muted') && $('#positive .chip').textContent.includes('coast') && $('#negative .chip').textContent.includes('rain') &&
    $('#people .chip').textContent.includes('red scarf'),'AI to all chip editors')
  click('[data-mode=text]')
  click('[data-for=ai]')
  click('#autoRun')
  attach('#vision')
  await idle()
  check(!$('#positive').hidden && $('#prompt').value === 'coast','Reverse fills the same editor')
  click('nav [data-page=gallery]')
  attach('#upload')
  await idle()
  await until(() => $('.tile span')?.textContent === 'test','PNG import')
  await fit('library')
  check([...document.querySelectorAll('#tiles *')].every(el => getComputedStyle(el).backdropFilter === 'none'),
    'No backdrop sampling on gallery cards or controls')
  click('.tile button')
  await fit('detail')
  click('#favorite')
  await idle()
  check($('#favorite').classList.contains('starred') && $('.tile button.starred'),'Detail favorite')
  click('#favorite')
  await idle()
  click('#rename')
  await idle()
  check($('#title').value === 'Blue Lake','AI title')
  const [hint,image] = calls.naming
  check(hint.text === 'lake','No quality/negative data')
  const preview = new Image()
  preview.src = image.image_url.url
  await preview.decode()
  check(preview.src.startsWith('data:image/jpeg;') && Math.max(preview.width,preview.height) === 448,'448 px JPEG')
  click('#detail [data-out=save]')
  await idle()
  click('#detail [data-out=share]')
  await idle()
  check(calls.save === 1 && calls.share === 1 && calls.callbacks === 2,'Async gallery save + share')
  input('#group','demo')
  click('#update')
  await idle()
  click('.tile button:last-child')
  await idle()
  click('#favorites')
  input('#folder','demo','change')
  input('#query','not present')
  await until(() => !$('.tile') && !$('#empty').hidden,'Search excludes all')
  input('#query','Blue Lake')
  await until(() => $('.tile button.starred') && $('#tiles').getAttribute('aria-busy') !== 'true',
    'Folder / favorites / search')
  input('#query','')
  input('#folder','','change')
  click('#favorites')
  await until(() => $('.tile:nth-child(2)') && $('#tiles').getAttribute('aria-busy') !== 'true','Clear filters')
  click('#compare')
  click('.tile button')
  click('.tile:nth-child(2) button')
  await until(() => $('#lightbox').open && $('#pictures').childElementCount === 2,'A/B')
  await fit('A/B')
  check(window.__shangHandleBack() && !$('#lightbox').open,'Back closes dialog')
  click('#compare')
  click('.tile button')
  click('#reuse')
  check($('#seed').value === '42' && $('#prompt').value === 'lake, masterpiece' && $('#undesired').value === 'fog','Reuse PNG metadata')
  await fit('restored')
  click('#toEdit')
  click('#changeImage')
  click('#fromGallery')
  click('.tile button')
  check(document.body.dataset.page === 'edit' && !$('#detail').open && !$('#mask').hidden,'Select an edit source in one tap')
}

async function seedLargeGallery() {
  const {listImages,getImageBlob} = await import('./gallery-store.js')
  const list = await listImages()
  check(list.length === 60 && list.filter(r => r.favorite).length === 12,'IndexedDB reload persistence')
  check(list.every(r => !('blob' in r) && r.thumb.type === 'image/webp'),'No originals in image metadata')
  const [latest] = list
  const bitmap = await createImageBitmap(latest.thumb)
  check(Math.max(bitmap.width,bitmap.height) <= 320,'New thumbnail size')
  bitmap.close()
  // Extend the 60 real imports/results to 501 without duplicating the image pipeline.
  const db = await readIDB(indexedDB.open('NovelAI-Shang'))
  const blob = await getImageBlob(latest.id)
  const tx = db.transaction(['images','blobs'],'readwrite')
  const images = tx.objectStore('images'), blobs = tx.objectStore('blobs')
  for (let n = 1; n <= 441; n++) {
    const id = latest.id + n
    images.add({...latest,id,title:'copy ' + n,favorite:false,folder:'',created:latest.created + n})
    blobs.add({id,blob})
  }
  await new Promise((resolve,reject) => {
    tx.oncomplete = resolve
    tx.onabort = () => reject(tx.error)
  })
  db.close()
}

async function checkPaging() {
  const objectStore = IDBTransaction.prototype.objectStore
  let originals = 0
  IDBTransaction.prototype.objectStore = function(name) {
    if (name === 'blobs') originals++
    return objectStore.call(this,name)
  }
  const count = () => document.querySelectorAll('.tile').length
  click('nav [data-page=gallery]')
  await until(() => count() === 24,'First 24 thumbnails')
  const first = $('.tile'), url = $('.tile img').src
  check($('.tile span').textContent === 'copy 441','Newest first')
  click('nav [data-page=write]')
  click('nav [data-page=gallery]')
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  check(count() === 24 && first === $('.tile') && $('.tile img').src === url,'Clean tab reuses DOM and URL')
  for (const n of [48,72]) {
    window.scrollTo(0,document.documentElement.scrollHeight)
    await until(() => count() === n,'Scroll appends to ' + n)
    check(first === $('.tile'),'Append preserves old tiles')
  }
  const thumbs = [...document.querySelectorAll('.tile img')]
  check(new Set(thumbs.map(img => img.src)).size === 72 &&
    thumbs.every(img => img.loading === 'lazy' && img.decoding === 'async'),'Lazy async thumbnails')
  check([...document.querySelectorAll('#tiles *')].every(el => getComputedStyle(el).backdropFilter === 'none'),
    'No backdrop filters in paged gallery')
  for (let n = 72; n < 501; n += 24) {
    window.scrollTo(0,document.documentElement.scrollHeight)
    await until(() => count() === Math.min(n + 24,501),'Append thumbnails after ' + n)
  }
  check(count() === 501 && originals === 0,'No original reads through the last tile')
  const revoked = new Set(), revoke = URL.revokeObjectURL
  URL.revokeObjectURL = url => { revoked.add(url); revoke.call(URL,url) }
  input('#query','copy 100')
  await until(() => count() === 1 && $('.tile span').textContent === 'copy 100','Search beyond loaded pages')
  check(thumbs.slice(24).every(img => revoked.has(img.src)) && !revoked.has(url),'Release off-page thumbnails')
  URL.revokeObjectURL = revoke
  input('#query','')
  await until(() => count() === 24 && $('.tile img').src === url,'Reset paging and reuse thumbnail URL')
  check(originals === 0,'No original reads while browsing or searching')
  await fit('paged gallery')

  const {listImages,getImageBlob} = await import('./gallery-store.js')
  const ids = (await listImages({limit:7})).map(row => row.id)
  for (const id of ids.slice(0,6)) await getImageBlob(id)
  await getImageBlob(ids[0])
  check(originals === 6,'Six cached originals and a cache hit')
  await getImageBlob(ids[6])
  await getImageBlob(ids[0])
  check(originals === 7,'Most recent original retained')
  await getImageBlob(ids[1])
  check(originals === 8,'Least recent original evicted')
  IDBTransaction.prototype.objectStore = objectStore
}

// Measure input-to-layout, not the display refresh interval or compositor time.
async function tabLatency() {
  const tab = page => click('nav [data-page=' + page + ']')
  tab('write')
  click('[data-for=positive]')
  input('#undesired','')
  input('#prompt',Array.from({length:40},(_,i) => 'tag ' + i).join(', '))
  click('[data-mode=chips]')
  check(document.querySelectorAll('.chip').length === 40,'40 mounted tags')
  const timings = []
  for (let i=0; i<36; i++) {
    await new Promise(requestAnimationFrame)
    const page = ['palette','gallery','edit','write'][i%4]
    const start = performance.now()
    tab(page)
    check($('#' + page).offsetWidth > 0,'Layout ready: ' + page)
    timings.push(performance.now() - start)
  }
  const p95 = timings.sort((a,b) => a-b)[Math.ceil(timings.length * .95)-1]
  check(p95 < 10,'Tab P95: ' + p95 + ' ms')
  return p95.toFixed(2)
}

function checkMotion() {
  const allowed = ['transform','opacity']
  function inspect(rules) {
    for (const rule of rules) {
      if (rule instanceof CSSKeyframeRule) check([...rule.style].every(key => allowed.includes(key)),rule.cssText)
      if (rule.style?.transitionDuration && rule.style.transitionDuration !== '0s') {
        check(rule.style.transitionProperty.split(', ').every(key => allowed.includes(key)),rule.cssText)
        check(rule.style.transition.includes('var(--spring)'),rule.cssText)
      }
      if (rule.cssRules) inspect(rule.cssRules)
    }
  }
  for (const sheet of document.styleSheets) inspect(sheet.cssRules)
  check([...document.querySelectorAll('*')].every(el => !getComputedStyle(el).backgroundAttachment.includes('fixed')),
    'No fixed background')
}

async function artistFlow() {
  const cards = () => document.querySelectorAll('.artist-card').length
  check(cards() === 10,'10 built-in studies')
  const ai = $('.artist-card [data-action=ai]'), row = ai.parentElement
  check([...row.children].map(el => el.textContent.trim()).join('|') === 'AI 填入|入画稿|混搭' &&
    row.lastElementChild.querySelector('svg') && getComputedStyle(row.lastElementChild).borderLeftWidth === '1px',
    'Integrated artist toolbar')
  check(getComputedStyle($('#mixAI')).backgroundColor === getComputedStyle($('#run')).backgroundColor,'Mixer CTA')
  click('#artistNew')
  input('#artistName','Morning')
  input('#artistPrompt','artist:studio, petals')
  input('#artistNegative','mist')
  click('#artistStar')
  click('#artistSave')
  await until(() => cards() === 11,'Create')
  click('[data-filter=favorites]')
  check(cards() === 1,'Favorite filter')
  click('.artist-card [data-action=favorite]')
  await until(() => !cards(),'Remove favorite')
  click('[data-filter=all]')
  input('#artistSearch','Morning')
  click('.artist-card [data-action=edit]')
  input('#artistName','Daybreak')
  click('#artistSave')
  await until(() => !cards(),'Edit and re-filter')
  input('#artistSearch','Daybreak')
  click('.artist-card [data-action=favorite]')
  await until(() => $('.artist-card [data-action=favorite]').ariaPressed === 'true','Star')
  click('#artistExport')
  await until(() => calls.exported,'Export through Android document callback')
  const sample = calls.exported.find(item => item.name === 'Daybreak')
  check(sample.text === 'artist:studio' && sample.negative === 'mist' && sample.favorite,'Export data')
  click('.artist-card [data-action=edit]')
  click('#artistDelete')
  click('#artistDelete')
  await until(() => !cards(),'Delete')
  const files = new DataTransfer()
  files.items.add(new File([JSON.stringify([...calls.exported, {name:'Studio',text:'artist:test',
    prompt_data:{positive:'artist:test, mountain',negative:'smoke',characters:[{positive:'scarf'}]}}])],
    'styles.json',{type:'application/json'}))
  $('#artistImport').files = files.files
  $('#artistImport').dispatchEvent(new Event('change'))
  await until(() => cards() === 12,'Round-trip + desktop import without duplicates')
  input('#artistSearch','Studio')
  click('.artist-card [data-action=draft]')
  click('#artistFull')
  check($('#prompt').value === 'artist:test, mountain' && $('#undesired').value === 'smoke' &&
    $('#people input').value === 'scarf','Full draft restored')
  click('#artistBadge')
  input('#artistSearch','Daybreak')
  click('.artist-card [data-action=draft]')
  click('#artistReplace')
  check($('#prompt').value === 'mountain, artist:studio','Replace style, preserve subject')
  click('#artistBadge')
  input('#artistSearch','')
  click('.artist-card [data-action=mix]')
  check(!$('#mixBoard').hidden && document.querySelectorAll('.mix-slot').length === 2,'Add to mixer')
  input('#mixCount','5','change')
  input('.mix-slot input','2.35')
  const first = $('.mix-slot select').value
  click('.mix-lock')
  click('#mixWeights')
  click('#mixShuffle')
  check(document.querySelectorAll('.mix-slot').length === 5 && $('.mix-slot select').value === first &&
    $('.mix-slot input').value === '2.35' && $('.mix-slot input').disabled,'Locked mixer slot')
  click('#mixBan')
  const result = $('#mixPreview').value
  check(result.endsWith('-3::artist collaboration::, -3::artist collaboration::') &&
    result.split('artist collaboration').length === 3,'Two fusion tags exactly')
  await fit('mixer')
  click('#mixSave')
  await until(() => cards() === 13,'Save mix')
  click('#mixDraft')
  click('#artistAppend')
  check($('#prompt').value.endsWith(result),'Append mix')
  click('#artistBadge')
  click('#mixAI')
  check(!$('#ai').hidden && !$('#detachArtist').hidden,'Attach mix to AI')
  click('#chooseAI')
  click('#connectPlatform')
  input('#preset','openai','change')
  input('#key','ai-offline')
  $('#providerForm').requestSubmit()
  await idle()
  input('#instruction','sky')
  click('[data-ai=write]')
  await idle()
  check(calls.text.includes(result),'AI receives exact mix')
  click('[data-for=ai]')
  click('#detachArtist')
  check($('#detachArtist').hidden,'Detach AI reference')
}

async function referenceFlow() {
  click('#saveRef')
  await idle()
  click('#saveArtist')
  await until(() => document.querySelectorAll('.artist-card').length === 14,'Gallery to style')
  click('#artistBadge')
  click('#artistExport')
  await until(() => calls.exported.length === 14,'Style with gallery cover')
  const saved = calls.exported[0]
  check(saved.cover.startsWith('data:image/webp') && saved.favorite && saved.text === 'artist:sora' &&
    saved.negative === 'rain' && saved.characters[0].prompt === 'hat','Extracted positive, artist, negative, characters and thumbnail')
  click('[data-source=references]')
  const count = () => document.querySelectorAll('#refOptions .reference-card').length
  const sources = () => document.querySelectorAll('#refGrid .reference-card').length
  check(sources() === 1,'Saved from detail')
  click('[data-ref-source=gallery]')
  await until(() => sources() === 2,'Starred gallery source')
  click('#refGrid .reference-card:nth-child(2) [data-ref-action=star]')
  await until(() => $('#refGrid .reference-card:nth-child(2) [data-ref-action=star]').ariaPressed === 'true','Save gallery ref')
  click('#refGrid [data-ref-action=toggle]')
  await until(() => count() === 1,'Attach gallery reference')
  input('.ref-type','style')
  input('.ref-fidelity','.68')
  click('[data-ref-action=minus]')
  check($('.ref-strength').value === '0.9','Reduce by 0.1')
  click('[data-ref-action=plus]')
  check($('.ref-strength').value === '1','Increase by 0.1')
  input('.ref-strength','.7')
  click('#refOptions [data-ref-action=pause]')
  await until(() => $('#refCost').textContent.startsWith('+0'),'Pause')
  click('#refOptions [data-ref-action=pause]')
  await until(() => $('#refCost').textContent.startsWith('+5'),'Enable')
  click('[data-ref-source=saved]')
  check(sources() === 2,'Two saved references')
  for (let i=2; i<=4; i++) {
    attach('#refImage')
    await until(() => count() === i,'Attach from photos')
  }
  check($('#refCost').textContent.startsWith('+20'),'4 × 5 Anlas')
  attach('#refImage')
  await until(() => $('#toast').textContent.includes('4'),'Reject fifth reference')
  check(count() === 4,'4 reference limit')
  await fit('four active references')
  check([...document.querySelectorAll('.artist-card,.reference-card,.tile,.chip')].every(el =>
    getComputedStyle(el).backdropFilter === 'none'),'No blur on cards')
  click('nav [data-page=write]')
  click('#settings')
  input('#token','offline')
  $('#credentials').requestSubmit()
  await idle()
  click('#config [data-close]')
  check($('#price').textContent.includes(' 20 ') && $('#refBadge').textContent.includes('4'),'Studio quote and badge')
  click('#run')
  await idle()
  const params = calls.last.parameters
  check(params.director_reference_images.length === 4 &&
    params.director_reference_descriptions[0].caption.base_caption === 'style' &&
    params.director_reference_strength_values[0] === .7 &&
    Math.abs(params.director_reference_secondary_strength_values[0] - .32) < .001,'Precise Reference sent')
}

async function persistence() {
  click('#refBadge')
  check(document.querySelectorAll('#refOptions .reference-card').length === 4 &&
    $('.ref-strength').value === '0.7' && $('.ref-fidelity').value === '0.68' &&
    $('.ref-type').value === 'style','Active references survive reload')
  click('#refClear')
  await until(() => $('#refOptions').hidden,'Clear references')
  click('#refGrid [data-ref-action=toggle]')
  await until(() => !$('#refOptions').hidden,'Reuse favorite')
  click('#refGrid [data-ref-action=toggle]')
  await until(() => $('#refOptions').hidden,'Detach favorite')
  click('[data-ref-source=recent]')
  for (let i=0; i<10; i++) {
    attach('#refImage')
    await until(() => !$('#refOptions').hidden,'Add recent')
    click('#removeRef')
    await until(() => $('#refOptions').hidden,'Remove recent')
  }
  check(document.querySelectorAll('#refGrid .reference-card').length === 12,'Keep 12 recent')
  click('[data-ref-source=saved]')
  click('#refExport')
  await until(() => calls.filename === 'SHANG-references.json','Reference JSON download')
  const saved = calls.exported.find(row => row.type === 'style')
  check(saved.image.startsWith('data:image/png;base64,') && saved.strength === .7 &&
    saved.fidelity === .68 && !('id' in saved),'Portable image and reference settings')
  const files = new DataTransfer()
  files.items.add(new File([JSON.stringify([{...saved,title:'Import'}])],'ref.json',{type:'application/json'}))
  $('#refFile').files = files.files
  $('#refFile').dispatchEvent(new Event('change'))
  await until(() => document.querySelectorAll('#refGrid .reference-card').length === 3,'Import favorite')
  check($('#refOptions').hidden,'Import does not enable paid references')
  click('#artistBadge')
  click('[data-filter=favorites]')
  check(document.querySelectorAll('.artist-card').length === 3,'Artist, mix and gallery favorites survive reload')
}

async function switchModels() {
  const timings = []
  click('nav [data-page=write]')
  click('[data-for=ai]')
  const open = () => click('#chooseAI')
  const filter = id => click('#modelFilters [data-filter=' + id + ']')
  const choose = (group,model) => {
    const start = performance.now()
    click('[data-group=' + group + '] [data-model="' + model + '"]')
    check(!$('#modelSwitcher').open && $('#aiModel').textContent === model && $('#aiModel').offsetWidth,'One tap: ' + model)
    timings.push(performance.now()-start)
  }
  async function connect(id,key) {
    open()
    click('#connectPlatform')
    input('#preset',id,'change')
    input('#key',key)
    click('#rememberAI')
    $('#providerForm').requestSubmit()
    await idle()
    check(!$('#config').open && JSON.parse(localStorage.provider).id === id,'Activate ' + id)
  }
  await connect('openai','ai-offline')
  open()
  check($('#thinkingRow').hidden && $('#effortRow').hidden,'Unsupported controls hidden')
  check(!$('#modelList details').open,'Empty providers collapsed')
  input('#modelSearch','dEePsEeK')
  check($('[data-model="deepseek-chat"]') && !$('[data-group=openai]'),'Provider search')
  input('#modelSearch','GPT-5-MINI')
  check($('[data-id=openai][data-model="gpt-5-mini"]') && !$('[data-model="gpt-4o"]'),'Model search')
  input('#modelSearch','')
  filter('openai')
  check(!$('#modelList [data-id=responses]'),'Isolated provider filter')
  click('[data-star="gpt-5-mini"]')
  filter('all')
  check($('#modelList').firstElementChild.dataset.group === 'starred','Pinned at top')
  filter('starred')
  check(document.querySelectorAll('#modelList [data-model]').length === 1,'Only starred')
  choose('starred','gpt-5-mini')
  open()
  check($('#thinkingRow').hidden && !$('#effortRow').hidden,'Effort supported')
  click('[data-effort=medium]')
  for (const name of ['gpt-4o','gpt-4.1','gpt-5','o3','o4-mini']) {
    choose('openai',name)
    open()
  }
  filter('recent')
  const order = [...document.querySelectorAll('#modelList [data-model]')].map(b => b.dataset.model)
  check(order.join() === 'o4-mini,o3,gpt-5,gpt-4.1,gpt-4o','Five most recent, newest first')
  filter('openai')
  click('[data-refresh=openai]')
  await idle()
  check(calls.listed && $('[data-model="studio-test-model"]'),'Explicit refresh')
  choose('openai','studio-test-model')
  click('#settings')
  check($('#modelName').value === 'studio-test-model' && $('#key').value === 'ai-offline','Shared connection settings')
  click('#config [data-close]')
  await connect('gemini','gemini-demo')
  open()
  click('[data-thinking=off]')
  check($('#effortRow').hidden,'Reasoning disabled')
  click('[data-thinking=on]')
  click('[data-effort=high]')
  await fit('model settings')
  choose('starred','gpt-5-mini')
  open()
  check($('[data-effort=medium]').ariaPressed === 'true','Per-model settings')
  choose('recent','gemini-2.5-flash')
  const current = JSON.parse(localStorage.modelRecent)[0]
  check(current.id === 'gemini' && current.effort === 'high' && current.thinking === 'on','Restore a complete selection')
  for (const name of ['modelStars','modelRecent','modelOptions']) {
    check(!/ai-offline|gemini-demo/.test(localStorage[name]),'No key in ' + name)
  }
  input('#instruction','银发')
  click('[data-ai=write]')
  await idle()
  check(calls.gemini.thinkingConfig.thinkingBudget === 4096 && $('#prompt').value === 'silver hair','Active model parameters sent')
  check(Math.max(...timings) < 1000,'Switch within one second')
  return Math.max(...timings).toFixed(2)
}

test('SHANG: touch gestures, style library, mixer, gallery and Precise Reference', async t => {
  const png = portrait()
  const archive = zip([['output.png',8,png]])
  await withChrome(async ({evalJS, send, errors, url}) => {
    const call = (fn,...args) => evalJS('(' + fn + ')(...' + JSON.stringify(args) + ')')
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source:'(' + installMock + ')("' + png.toString('base64') + '","' + archive.toString('base64') + '")'
    })
    await send('Emulation.setTouchEmulationEnabled',{enabled:true})
    await send('Emulation.setDeviceMetricsOverride',{width:360,height:720,mobile:true,deviceScaleFactor:1})
    async function start(id) {
      await send('Page.navigate',{url:url+'?case='+id})
      for (let i=0;i<150;i++) {
        await sleep(20)
        if (await evalJS('location.search === "?case='+id+'" && document.body?.dataset.ready')) return
        assert.deepEqual(errors,[])
      }
      assert.fail('SHANG did not start')
    }
    await start('studio')
    await call(() => {
      window.pillAligned = selector => {
        const group = $(selector), active = group.querySelector('button.active')
        const matrix = new DOMMatrix(getComputedStyle(group,'::before').transform)
        return Math.abs(matrix.e - active.offsetLeft) < .5 && Math.abs(matrix.a*100 - active.offsetWidth) < .5
      }
    })
    async function swipe(selector,dx,dy,page,view) {
      const at = await call(async (target,dx) => {
        // Retargeting a pill cancels its previous transition.
        while (document.getAnimations().length) await Promise.allSettled(document.getAnimations().map(a => a.finished))
        const box = $(target).getBoundingClientRect()
        return {x:box.x + box.width * (dx < 0 ? .78 : dx > 0 ? .22 : .5), y:box.y + box.height/2}
      },selector,dx)
      const touch = (type,touchPoints) => send('Input.dispatchTouchEvent',{type,touchPoints})
      await touch('touchStart',[at])
      await touch('touchMove',[{x:at.x+dx,y:at.y+dy}])
      await evalJS('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
      if (view) assert.match(await evalJS('$("'+view+'").style.transform'),/^translate3d/,selector + ' follows touch')
      else assert.equal(await evalJS('$("main").style.transform'),'','Excluded gesture: '+selector)
      await touch('touchEnd',[])
      assert.equal(await evalJS('document.body.dataset.page'),page,selector)
    }
    await swipe('#instruction',-144,0,'write')
    await swipe('#quick',-164,0,'write')
    await call(() => until(() => $('#quick').scrollLeft > 0,'Scroll all five actions'))
    await evalJS("click('[data-for=positive]'); click('[data-mode=chips]'); input('#positive .chip-box input','from ')")
    await swipe('#positive .tag-suggest',-128,0,'write')
    await call(() => until(() => $('#positive .tag-suggest').scrollLeft > 0,'Scroll tag choices'))
    await evalJS("input('#positive .chip-box input',''); click('[data-mode=text]'); click('[data-for=ai]'); scrollTo(0,0)")
    await evalJS("click('#chooseAI')")
    await swipe('#modelFilters',-145,0,'write')
    await call(() => until(() => $('#modelFilters').scrollLeft > 0,'Scroll models by provider'))
    await swipe('#modelTitle',0,126,'write','#modelSwitcher')
    await call(() => until(() => !$('#modelSwitcher').open,'Dismiss switcher'))
    await swipe('#surface',-90,86,'write')
    await swipe('#surface',-26,0,'write','main')
    await swipe('#surface',-146,8,'palette','main')
    await call(async () => {
      await until(() => pillAligned('nav') && pillAligned('#sources'),'Navigation and style pill alignment')
      click('[data-source=references]')
      await until(() => pillAligned('#sources'),'Reference pill alignment')
      click('[data-source=artists]')
    })
    await call(artistFlow)
    await call(async () => {
      const {addImage,saveImage} = await import('./gallery-store.js')
      const img = $('#photo')
      await img.decode()
      const c = document.createElement('canvas')
      c.width = 320; c.height = 165
      c.getContext('2d').drawImage(img,0,0,320,165)
      const png = await new Promise(resolve => c.toBlob(resolve))
      for (const title of ['A','B']) {
        const row = await addImage(png,title,{prompt:'sky, artist:sora',negative:'rain',characters:[{prompt:'hat'}]})
        await saveImage({...row,favorite:true})
      }
      click('#artistBadge')
      click('#artistMixer')
    })
    await swipe('#sources',-136,0,'gallery','main')
    await call(() => until(() => $('.tile:nth-child(2)'),'Gallery loaded'))
    await swipe('#gallery h1',-118,0,'edit','main')
    await swipe('#brushSize',-81,0,'edit')
    await swipe('#tools',140,0,'gallery','main')
    await evalJS("click('.tile button'); click('#detailExpand')")
    await swipe('#full',-150,2,'gallery','#full')
    assert.equal(await evalJS('$("#title").value'),'A')
    await swipe('#full',150,0,'gallery','#full')
    assert.equal(await evalJS('$("#title").value'),'B')
    await swipe('#full',0,124,'gallery','#detail')
    await call(() => until(() => !$('#detail').open,'Swipe down lightbox'))
    await evalJS("click('#settings')")
    await swipe('#config h2',0,120,'gallery','#config')
    await call(() => until(() => !$('#config').open,'Dismiss settings sheet'))
    await evalJS("click('.tile button')")
    await call(referenceFlow)
    await start('restore')
    await call(persistence)
    t.diagnostic('Configured models: selection to updated layout max ' + await call(switchModels) + ' ms')
    await start('model-reload')
    await call(() => {
      click('#chooseAI')
      check($('#aiModel').textContent === 'gemini-2.5-flash' && $('[data-thinking=on]').ariaPressed === 'true' &&
        $('[data-effort=high]').ariaPressed === 'true','Active model survives reload')
      check(document.querySelectorAll('[data-group=recent] [data-model]').length === 5,'History survives reload')
      click('[data-group=starred] [data-star="gpt-5-mini"]')
      check(!$('#modelList [data-group=starred]') && !JSON.parse(localStorage.modelStars).length,'Unpin after reload')
      click('[data-group=recent] [data-model="gpt-5-mini"]')
      click('#settings')
      check($('#key').value === 'ai-offline','Restore isolated remembered provider')
      click('#forgetAI')
      check(!localStorage.provider && !localStorage.providers.includes('ai-offline'),'Forget removes stored key')
    })
    assert.deepEqual(errors,[])
    t.diagnostic('Models: search, filters, pinned, five recent selections, refresh, settings, request, reload, forget')
    t.diagnostic('Touch: angle lock, rebound, excluded controls, four pages, gallery swipes, lightbox and sheet dismissal')
    t.diagnostic('IndexedDB: 10 styles, CRUD, JSON, 5-slot mix, exact ×2, gallery to favorites, 4 refs +20, recent 12, reload')
  })
})

test('Chrome: Android bridge, image processing, touch UI and IndexedDB', async t => {
  const png = portrait()
  const archive = zip([['output.png',8,png]])
  await withChrome(async ({ evalJS,send,errors,url }) => {
    const call = (fn,...args) => evalJS('(' + fn + ')(...' + JSON.stringify(args) + ')')
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: '(' + installMock + ')("' + png.toString('base64') + '","' + archive.toString('base64') + '")'
    })
    await send('Emulation.setTouchEmulationEnabled',{ enabled:true })
    async function navigate(id) {
      const address = url + '?case=' + id
      await send('Page.navigate',{url:address})
      for (let i = 0; i < 150; i++) {
        await sleep(20)
        if (await evalJS('location.href === "' + address + '" && document.body?.dataset.ready')) return
        assert.deepEqual(errors,[])
      }
      assert.fail('Studio did not start')
    }
    async function drag(selector,from,to) {
      const rect = await call(async selector => {
        await Promise.all(document.getAnimations().map(animation => animation.finished))
        const target = $(selector)
        target.scrollIntoView({ block:'center' })
        return target.getBoundingClientRect().toJSON()
      },selector)
      const point = ([x,y]) => ({ x:rect.x + rect.width * x, y:rect.y + rect.height * y })
      const dispatch = (type,touchPoints) => send('Input.dispatchTouchEvent',{type,touchPoints})
      await dispatch('touchStart',[point(from)])
      await dispatch('touchMove',[point(to)])
      await dispatch('touchEnd',[])
      await evalJS('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
    }
    await navigate('legacy')
    await call(checkMotion)
    await call(checkMigration)
    assert.deepEqual(errors,[])
    t.diagnostic('IndexedDB v1 → v2: preserved metadata and PNG, resized WebP, sync bridge and deletion verified')
    let total = 0
    for (const [width,height] of [[390,844],[360,720]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,mobile:true,deviceScaleFactor:1})
      for (const theme of ['light','dark']) {
        for (const lang of ['zh-CN','en','ja']) {
          const label = [width + '×' + height,theme,lang].join(' · ')
          await navigate(++total)
          assert.deepEqual(await evalJS('[innerWidth,innerHeight]'),[width,height])
          if (total > 1) assert.equal(await evalJS('$("#preview").dataset.bg'),'gray')
          await call(setup,lang,theme,total === 1)
          await call(checkMaterials,theme,false)
          if (lang === 'zh-CN') {
            await send('Emulation.setSafeAreaInsetsOverride',{insets:{top:24,bottom:32}})
            for (const [name,value] of [['prefers-reduced-transparency','reduce'],['prefers-contrast','more']]) {
              await send('Emulation.setEmulatedMedia',{features:[{name,value},{name:'prefers-reduced-motion',value:'reduce'}]})
              await call(checkMaterials,theme,true)
            }
            await send('Emulation.setEmulatedMedia',{features:[]})
            await call(() => {
              window.scrollTo(0,document.documentElement.scrollHeight)
              const rect = selector => $(selector).getBoundingClientRect()
              check(rect('.bar').top >= 24 && rect('nav').bottom <= innerHeight - 32,'System insets')
              check(rect('#seed').bottom < rect('#run').top,'Last field clears the generation dock')
            })
            await send('Emulation.setSafeAreaInsetsOverride',{insets:{}})
          }
          await drag('#positions',[.5,.5],[.72,.34])
          await call(generateAndEdit)
          await drag('#mask',[.35,.5],[.65,.5])
          if (total === 1) {
            await evalJS("click('#eraser')")
            await drag('#mask',[.35,.5],[.65,.5])
            await call(checkErase)
          }
          await call(afterPaint)
          assert.deepEqual(errors,[],label)
          t.diagnostic(label + ': 0 JS errors, 0 horizontal overflow, 0 brush pointermove rect reads')
        }
      }
    }
    assert.equal(total,12)
    assert.equal(await call(checkImagePipeline),true)
    await call(async () => {
      const {request} = await import('./http.js')
      const controller = new AbortController()
      const pending = request({url:'https://example.invalid/cancel',method:'GET',signal:controller.signal})
      controller.abort()
      const result = await Promise.allSettled([pending])
      check(result[0].reason.name === 'AbortError' && calls.cancel === 1,'Bridge cancellation')
    })
    await call(seedLargeGallery)
    await navigate('paging')
    await call(checkPaging)
    t.diagnostic('36 tab changes, 501 records, 40 tags: click-to-layout P95 ' + await call(tabLatency) + ' ms')
    assert.deepEqual(errors,[])
    t.diagnostic('501 records: 24 → 48 → 72 → 501 tiles, 0 original reads browsing, clean tab / URL reuse and 6-entry LRU')
  })
})
