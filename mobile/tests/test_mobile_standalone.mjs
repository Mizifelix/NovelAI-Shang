import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { deflateSync } from 'node:zlib'
import { checkImagePipeline, chunk, zip } from './novelai.test.mjs'
import './ai.test.mjs'
import { withChrome } from './chrome.mjs'
import { adjust } from '../web/tag-chips.js'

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
    const dialog = $('dialog[open]')
    // Measure the resting 44px target, after the sheet's entry scale (0.98 → 1).
    if (dialog) await Promise.all(dialog.getAnimations().map(animation => animation.finished))
    const root = document.documentElement
    const overflow = root.scrollWidth - innerWidth
    check(overflow <= 0, label + ' overflow: ' + overflow)
    if (dialog) check(dialog.scrollWidth <= dialog.clientWidth,label + ' dialog overflow')
    for (const item of document.querySelectorAll('button,select,summary')) {
      const r = item.getBoundingClientRect()
      if (!r.width) continue
      check(r.left >= -1 && r.right <= innerWidth + 1,label + ' clipped: ' + item.outerHTML.slice(0,100))
      check(r.height >= 39.9 && r.width >= 39.9,label + ' touch size: ' + item.outerHTML.slice(0,100))
      check(r.height >= 43.9 && r.width >= 43.9,label + ' HIG touch target: ' + item.outerHTML.slice(0,100))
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
    httpRequest(id,payload) {
      const {url,body,headers} = JSON.parse(payload)
      if (url === 'https://example.invalid/cancel') return
      if (headers.authorization === 'Bearer rejected') {
        return queueMicrotask(() => window.__shangHttpCallback(id,JSON.stringify({status:401,body:''})))
      }
      const reply = result => queueMicrotask(() => window.__shangHttpCallback(id,JSON.stringify({
        status:200, body:typeof result === 'string' ? result : JSON.stringify(result)
      })))
      if (url.endsWith('/subscription')) return reply({
        tier:3,active:true,trainingStepsLeft:{fixedTrainingStepsLeft:120,purchasedTrainingSteps:3}
      })
      if (url.endsWith('/generate-image')) {
        calls.last = JSON.parse(body)
        return reply(archive)
      }
      check(url === 'https://api.openai.com/v1/chat/completions','Unexpected bridge URL')
      const request = JSON.parse(body)
      if (request.messages[1].content === 'Ping') {
        check(request.max_tokens === 64 && headers.authorization === 'Bearer ai-offline','Bounded Key probe')
        calls.probed = true
        return reply({choices:[{message:{content:'OK'}}]})
      }
      const naming = request.max_tokens === 64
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
  for (const remove of document.querySelectorAll('#people button')) remove.click()
  if (theme !== document.documentElement.dataset.theme) click('#theme')
  click('#language [lang="' + lang + '"]')
  check(calls.dark === (theme === 'dark') && document.documentElement.lang === lang,'Theme / language')
  const brand = { 'zh-CN':'NovelAI-Shang 工作台',en:'NovelAI-Shang Studio',ja:'NovelAI-Shang スタジオ' }[lang]
  check(document.title === brand && $('.brand span').textContent === brand,'Studio name')
  check($('.brand').title === brand + ' · 2.0.139','Android version')
  check($('nav span').textContent === {'zh-CN':'创作',en:'Create',ja:'作成'}[lang],'Translation')
  check($('nav').children.length === 3 && $('#polarity').children.length === 4,'Three tabs and four editors')
  check($('#instruction').offsetWidth && !$('#advanced').open && $('#summary').textContent.includes('832×1216'),'Compact home')
  for (const tab of ['gallery','edit','write']) {
    click('nav [data-page=' + tab + ']')
    check(document.body.dataset.page === tab && $('#' + tab).offsetWidth,'Tab ' + tab)
    check(document.documentElement.classList.contains('has-run') === !$('#run').hidden,'Run dock ' + tab)
    const blurred = [...document.querySelectorAll('body *')].filter(el => el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none')
    check(blurred.length <= 2 && blurred.every(el => el.matches('header,.bottom-nav')),'At most two backdrop filters')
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
  const tints = ['artist','camera','normal'].map(tint)
  click('.chip.artist button:nth-child(3)')
  tints.push(tint('weight'))
  check($('#prompt').value.startsWith('{artist:demo}'),'Weight + text sync')
  click('.chip.weight button')
  click('.chip.camera button:nth-child(2)')
  input(entry,'wide shot,')
  click('.chip.normal button:last-child')
  check($('#prompt').value === 'artist:demo, wide shot','Edit / delete / weight')
  click('[data-for=negative]')
  input('#negative .chip-box input','haze,')
  check($('.chip.negative') && $('#undesired').value === 'haze','Negative tags')
  check(new Set([...tints,tint('negative')]).size === 5,'Five distinct glass chip rims')
  click('[data-for=positive]')
  await fit('chips')
  click('[data-mode=text]')
  click('[data-for=cast]')
  click('#addChar')
  input('#people input','scarf')
  $('#advanced').open = true
  await fit('cast')
  input('#steps','30')
  check(!$('#price').textContent.includes(' 0 ') && $('#summary').textContent.includes('30'),'Live step quote')
  input('#steps','28')
  attach('#refImage')
  check(!$('#refOptions').hidden && $('#price').textContent.includes(' 5 '),'Reference quote')
  input('#model','nai-diffusion-3')
  check($('#reference').hidden && $('#price').textContent.includes(' 0 '),'V3 disables reference')
  input('#model','nai-diffusion-4-5-full')
  click('#removeRef')
  check($('#refOptions').hidden && $('#price').textContent.includes(' 0 '),'Reference removed')
  const b = $('#positions').getBoundingClientRect()
  check(Math.abs(b.width / b.height - 832 / 1216) < .001,'Real canvas ratio')
}

function checkMaterials(theme,solid) {
  const css = selector => getComputedStyle($(selector))
  check(!css('body').backgroundAttachment.includes('fixed'),'No fixed scrolling background')
  check(css('html').getPropertyValue('--spring').replaceAll(' ','') === 'cubic-bezier(0.32,0.72,0,1)','Spring')
  check(css('#write').animationDuration === (solid ? '0s' : '0.18s'),'Tab motion')
  check(getComputedStyle($('#polarity'),'::before').transitionDuration === (solid ? '0s' : '0.24s'),'Segment motion')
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
  check(css('body').backgroundColor === (dark ? 'rgb(21, 19, 16)' : 'rgb(248, 246, 241)'),'Ambient canvas')
  check(css('nav .active').color === (dark ? 'rgb(255, 203, 123)' : 'rgb(118, 70, 4)'),'Amber accent')
  const group = dark ? 'rgba(37, 32, 28, 0.8)' : 'rgba(255, 255, 255, 0.84)'
  for (const s of ['.editor','#people>div','.filters']) {
    check(css(s).backgroundColor === group && css(s).backdropFilter === 'none',s + ' grouped material')
  }
  for (const s of ['#price','#balance','#steps','#seed']) check(css(s).fontVariantNumeric === 'tabular-nums',s + ' digits')
  check(css('.bottom-nav').borderRadius === '999px' && css('#modes .active').boxShadow !== 'none','Floating controls')
}

async function generateAndEdit() {
  click('#run')
  await idle()
  await until(() => $('#photo').naturalHeight === 1216,'Original replaces thumbnail')
  await $('#photo').decode()
  check(calls.last?.action === 'generate' && $('#photo').naturalHeight === 1216,'Generated PNG shown')
  const center = calls.last.parameters.v4_prompt.caption.char_captions[0].centers[0]
  check(Math.abs(center.x - .72) < .02 && Math.abs(center.y - .34) < .02,'Dragged position sent')
  for (const [bg,color] of Object.entries({grid:null,white:'rgb(255, 255, 255)',black:'rgb(0, 0, 0)',gray:'rgb(181, 181, 181)'})) {
    click('#backgrounds [data-bg=' + bg + ']')
    const style = getComputedStyle($('#preview'))
    check(localStorage.background === bg,'Persist background')
    check(color ? style.backgroundColor === color : style.backgroundImage.includes('gradient'),'Background ' + bg)
  }
  const src = $('#photo').src
  click('#toEdit')
  check(document.body.dataset.page === 'edit' && $('#photo').src === src,'Edit the current preview directly')
  click('#changeImage')
  check($('#picker').open && $('#fromGallery').offsetWidth && $('#picker [data-import]').offsetWidth,'Two image sources')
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
  click('[data-provider=gemini]')
  check(!$('#key').value && $('#protocol').value === 'gemini' && $('#modelName').value.includes('gemini'),'Isolated preset')
  input('#preset','groq','change')
  check($('.more span').textContent.includes('Groq'),'Extra provider selection visible')
  click('#config [data-close]')
  check(!localStorage.provider,'Key not saved by default')
  input('#instruction','海边的少年')
  click('#autoRun')
  click('[data-ai=write]')
  await idle()
  check(document.body.dataset.page === 'write' && calls.last.action === 'generate' && calls.last.input === 'coast',
    'Inline AI to image')
  check($('#prompt').value === 'coast' && $('#undesired').value === 'rain' &&
    $('#people input').value === 'red scarf','Apply positive / negative / character')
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
    const page = ['gallery','edit','write'][i%3]
    const start = performance.now()
    tab(page)
    check($('#' + page).offsetWidth > 0,'Layout ready: ' + page)
    timings.push(performance.now() - start)
  }
  const p95 = timings.sort((a,b) => a-b)[Math.ceil(timings.length * .95)-1]
  check(p95 < 16,'Tab P95: ' + p95 + ' ms')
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
  inspect(document.styleSheets[0].cssRules)
  check([...document.querySelectorAll('*')].every(el => !getComputedStyle(el).backgroundAttachment.includes('fixed')),
    'No fixed background')
}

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
    t.diagnostic('501 records: 24 → 48 → 72 tiles, 0 original reads browsing, clean tab / URL reuse and 6-entry LRU')
  })
})
