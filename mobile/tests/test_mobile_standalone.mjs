import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { deflateSync } from 'node:zlib'
import { checkImagePipeline, chunk, zip } from './novelai.test.mjs'
import './ai.test.mjs'
import './codex-picker.test.mjs'
import './quicktag.test.mjs'
import './connections.test.mjs'
import './send-filter.test.mjs'
import './series.test.mjs'
import './filter-flow.test.mjs'
import './prompt-store.test.mjs'
import './png-strip.test.mjs'
import './gallery-naming.test.mjs'
import './gallery-drag.test.mjs'
import './relay.test.mjs'
import './ota.test.mjs'
import './cloud-artists.test.mjs'
import './relay-ui.test.mjs'
import './relay-public.test.mjs'
import { stealthPng } from './meta-import.test.mjs'
import { readFileSync, readdirSync } from 'node:fs'
import { withChrome } from './chrome.mjs'
import { adjust } from '../web/tag-chips.js'
import { LEXICON, lookup, suggest, related } from '../web/tag-lexicon.js'

test('Studio: warm brand, empty canvas, no seed plates and no fixed layers', () => {
  const root = new URL('../web/', import.meta.url)
  const read = name => readFileSync(new URL(name,root),'utf8')
  const all = readdirSync(root,{withFileTypes:true}).filter(file => file.isFile()).map(file => read(file.name)).join('\n')
  assert.doesNotMatch(all, /#(?:e27a62|dc5f4a|f0856e)|atelier|data-icon="flower"|background-attachment:\s*fixed|\uFFFD/i)
  assert.match(read('twilight.svg'),/^<svg [^>]*\/>\s*$/)
  assert.doesNotMatch(all,/artist-plates\.svg|<select\b|createElement\(['"]select['"]\)|#(?:F6F6F7|EFEFF2|09090B|121216|1B1B21)/i)
  assert.doesNotMatch(all,/(?<!\d)4[×x]|\bup4\b|priceReview|生成条件已变/i)
  assert.doesNotMatch(all,/成本缓冲|渠道手续费|不重复扣点|cost buffer|channel fee|no double charge/i)
  assert.doesNotMatch(all,/\b(?:autoNameOnGenerate|organizeGenerated|autoName|nameMain|namingInput|nameImage|taskDoneName|autoNaming|nameShort)\b/)
  assert.doesNotMatch(read('i18n.js'),/^  (?:naming|named):/m)
  assert.doesNotMatch(all,/尚?中转站|经济池|付费池|第三方中转|官方直连/)
  const ids = [...read('index.html').matchAll(/\sid="([^"]+)"/g)].map(match => match[1])
  assert.ok(ids.length >= 468)
  assert.equal(new Set(ids).size,ids.length)
  assert.match(read('index.html'),/id="relayPool" hidden/)
  assert.match(read('index.html'),/name="theme-color" content="#F7F4EE"/)
  assert.match(read('style.css'),/linear-gradient\(115deg, #B9803B, #9A6529\)/)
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

// Generated fixtures are opaque and have no metadata, so the app must archive the submitted seed.
function imagePng(width,height,margin = 0,red = 85) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8,6],8)
  const pixels = Buffer.alloc(height * (1 + width * 4))
  for (let y = 0; y < height; y++) {
    const start = y * (width * 4 + 1) + 1
    pixels.fill(Buffer.from([red,126,223,255]),start + margin * 4,start + (width - margin) * 4)
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    ...(margin ? [chunk('tEXt',Buffer.from('Comment\0{"prompt":"lake, masterpiece","uc":"fog","seed":42}'))] : []),
    chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))
  ])
}
const portrait = () => imagePng(832,1216,64)

function installMock(png,archive) {
  const $ = selector => document.querySelector(selector)
  const click = selector => $(selector).click()
  const check = (condition,why) => {
    if (!condition) throw new Error(why + ' · ' + ($('#toast')?.textContent || ''))
  }
  // Wait for the spring to finish, not for the API light's infinite breathing cycle.
  async function settle() {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const pending = () => document.getAnimations().filter(a => a.effect.getComputedTiming().iterations !== Infinity)
    for (let batch = pending(); batch.length; batch = pending()) await Promise.allSettled(batch.map(a => a.finished))
  }
  function pillAligned(group) {
    const active = group.querySelector('button:is(.active,[aria-pressed=true])')
    const pill = getComputedStyle(group,'::before')
    return active && Math.abs(new DOMMatrix(pill.transform).e - active.offsetLeft) < 1 &&
      Math.abs(parseFloat(pill.width) - active.offsetWidth) < 1
  }
  function checkRange(range) {
    const css = getComputedStyle(range)
    const value = css.getPropertyValue('--val').trim()
    const percent = 100 * (range.valueAsNumber - Number(range.min)) / (Number(range.max) - Number(range.min))
    check(css.appearance === 'none' && value.endsWith('%') && Math.abs(parseFloat(value)-percent) < .1,
      'Range progress ' + (range.id || range.className) + ': ' + value + ' vs ' + percent)
  }
  async function fit(label) {
    // Allow dialog MutationObservers to flush before collecting backdrop animations.
    await new Promise(resolve => requestAnimationFrame(resolve))
    const dialog = [...document.querySelectorAll('dialog[open]')].at(-1)
    // Measure the resting 44px target after sheet entry/exit and recessed backdrop spring settle.
    const animated = [...document.querySelectorAll('header,main,footer'), ...(dialog ? [dialog] : [])]
    await Promise.all(animated.flatMap(el => el.getAnimations()).map(animation => animation.finished.catch(() => {})))
    const root = document.documentElement
    const overflow = root.scrollWidth - innerWidth
    check(overflow <= 0, label + ' overflow: ' + overflow)
    check(!$('select'),label + ' native select')
    if (dialog) check(dialog.scrollWidth <= dialog.clientWidth,label + ' dialog overflow')
    for (const range of (dialog || document).querySelectorAll('input[type=range]')) {
      if (range.offsetWidth) checkRange(range)
    }
    const targets = dialog?.id === 'seriesDialog'
      ? 'button,textarea,input:not([type=checkbox]),label:has([type=checkbox])' : 'button,summary'
    for (const item of (dialog || document).querySelectorAll(targets)) {
      const r = item.getBoundingClientRect()
      if (!r.width) continue
      // A rail may scroll its contents, but must itself fit inside the viewport.
      const rail = item.closest('[data-hscroll]')
      const bounds = rail && getComputedStyle(rail).overflowX === 'auto' ? rail.getBoundingClientRect() : r
      check(bounds.left >= -1 && bounds.right <= innerWidth + 1,label + ' clipped: ' + item.outerHTML.slice(0,100))
      // The nine compact media controls share one row; all retain full-height touch areas.
      const narrow = innerWidth > innerHeight && innerWidth >= 720
      const compact = narrow && item.closest('header,footer,#studio')
      const width = item.closest('#mediaBar') ? Math.min(40,Math.floor($('#mediaBar').clientWidth/10)) : compact ? 36 : 44
      const hitHeight = r.height
      check(hitHeight >= (compact ? 31.9 : 43.9) && r.width >= width - .1,
        label + ' touch target ' + r.width + ' × ' + hitHeight + ': ' + item.outerHTML.slice(0,100))
    }
  }
  function checkComposer() {
    const box = $('#studioComposer').getBoundingClientRect()
    const input = $('#studioInput').getBoundingClientRect()
    const run = $('#run').getBoundingClientRect()
    check(document.documentElement.scrollWidth <= innerWidth && $('#studio').scrollWidth <= $('#studio').clientWidth,
      'No horizontal canvas overflow at ' + innerWidth)
    check(box.top >= $('#preview').getBoundingClientRect().bottom && input.height >= 48 && input.top >= box.top &&
      input.bottom <= box.bottom && box.bottom <= run.top && run.height > 0 && run.bottom <= innerHeight,
      'Composer and generation button visible together: ' + [box.top,box.bottom,run.top,run.bottom,innerHeight])
    for (const el of document.querySelectorAll('#studioComposer,#studioComposer button,#studioInput')) {
      check(el.scrollWidth <= el.clientWidth && el.offsetWidth > 0,'Composer control fits: ' + el.outerHTML.slice(0,80))
    }
    check($('#studioInput').rows === 2 && $('#studioPolarity .active').dataset.value === 'positive' &&
      $('#studioInput').value === $('#prompt').value && $('#studioInput').placeholder === $('#prompt').placeholder &&
      $('#preview + #studioComposer + #exportBar') && $('#glance > #seeParams:only-child') &&
      document.querySelectorAll('#run').length === 1,'One prompt source and one generation button')
  }
  function checkQuickRail() {
    const rail = $('#studioQuickSizes')
    const buttons = [...rail.querySelectorAll('button')]
    check(buttons.length === 7 && rail.offsetHeight && getComputedStyle(rail).overflowX === 'auto' &&
      buttons.every(b => b.offsetTop === buttons[0].offsetTop && b.innerText.trim() && b.scrollWidth <= b.clientWidth+1),
      'Quick sizes: seven labelled chips in a single scrolling row')
  }
  async function checkGenerationControls() {
    check($('#advanced').open,'Expanded generation controls')
    if (document.documentElement.lang === 'zh-CN') check($('#stepsLabel').innerText === '步数 (1–50)','Explicit step label')
    const steps = $('#steps'), original = steps.value
    const buttons = [...document.querySelectorAll('#stepPresets button')]
    check(steps.min === '1' && steps.max === '50' && buttons.map(b => b.innerText).join() === '23,28,35,50',
      'Step range and quick choices')
    for (const button of buttons) {
      button.click()
      check(steps.value === button.innerText && button === $('#stepPresets .active[aria-pressed=true]'),'Step preset → input')
    }
    input('#steps','31')
    check(!$('#stepPresets .active') && !$('#stepPresets [aria-pressed=true]'),'Custom step count clears selection')
    input('#steps',original)
    check($('#stepPresets .active[aria-pressed=true]')?.innerText === original,'Step input → preset')
    click('#stepPresets [data-step="50"]')
    check($('#stepsNotice').offsetHeight && $('#summary').textContent.includes('50'),'Maximum settings and paid notice')
    await fit('single-generation step controls')
    const panel = $('#advanced').getBoundingClientRect()
    for (const item of document.querySelectorAll('#stepPresets,#stepPresets button,#steps,#scale,#seed')) {
      const box = item.getBoundingClientRect(), style = getComputedStyle(item)
      check(parseFloat(style.width) >= 44 && parseFloat(style.height) >= 44 && box.left >= panel.left && box.right <= panel.right &&
        item.scrollWidth <= item.clientWidth && box.left >= 0 && box.right <= innerWidth,
        '44px target, no clipping: ' + item.outerHTML.slice(0,100) + ' ' + box.width + ' × ' + box.height)
    }
    for (const selector of ['#advanced','#costRows','#run','#price','#summary']) {
      check($(selector).scrollWidth <= $(selector).clientWidth,selector + ' maximum step quote fits')
    }
    const seed = $('#seed')
    seed.scrollIntoView({block:'center',behavior:'instant'})
    const r = seed.getBoundingClientRect()
    check(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2) === seed,'Seed input is reachable')
    const scroller = innerWidth > innerHeight ? $('#workspace') : document.scrollingElement
    scroller.scrollTop = scroller.scrollHeight
    check(seed.getBoundingClientRect().bottom <= $('#run').getBoundingClientRect().top,'Seed clears the generation dock')
    click('#stepPresets [data-step="28"]')
    check($('#stepsNotice').hidden,'28 steps clears paid step warning')
  }
  async function fitGallery() {
    await until(() => $('#folder').childElementCount && !$('#tiles').hasAttribute('aria-busy'),'Gallery controls ready')
    check($('#gallerySort').querySelectorAll('[data-sort]').length === 3 &&
      $('#galleryCols').querySelectorAll('[data-cols]').length === 2,'Sort and density controls')
    if ($('.tile')) {
      click('#galleryMulti')
      click('.tile button')
      await until(() => $('#galleryBatchBar').offsetHeight && $('#batchCount').textContent.includes('1'),'Batch bar visible')
      await fit('batch bar')
      click('#galleryMulti')
    }
    click('#manageFolders')
    await until(() => $('#folderManagerDialog').open,'Folder manager opens')
    await fit('folder manager')
    click('#folderManagerDialog [data-close]')
  }
  async function fitSeries() {
    check($('#openSeries').offsetWidth,'Writing shortcut')
    click('#openSeries')
    check($('#seriesDialog').open && $('#seriesCount').min === '2' && $('#seriesCount').max === '50' &&
      [...document.querySelectorAll('#seriesCountPresets button')].map(b => b.dataset.count).join() === '2,4,6,8',
      'Full series sheet and frame counts')
    click('#seriesMode [data-mode=novel]')
    input('#seriesNovel','mountain, sunset\n\nriver, sunrise')
    click('#seriesSplit')
    check([...document.querySelectorAll('.series-prompt')].map(field => field.value).join('|') ===
      'mountain, sunset|river, sunrise','Offline novel splitting ignores blank lines')
    click('#seriesPreciseToggle')
    check($('#seriesRefOptions').offsetWidth && $('#seriesRefStrength').valueAsNumber === .6 &&
      $('#seriesRefFidelity').valueAsNumber === 1,'Reference defaults')
    await fit('novel, references and manual cards')
    click('#seriesClear')
    check(!$('.series-card') && $('#seriesUndo').offsetWidth,'Clear immediately with undo')
    click('#seriesUndo')
    check(document.querySelectorAll('.series-card').length === 2,'Undo restores both cards')
    click('#seriesClear')
    click('#seriesMode [data-mode=continuous]')
    click('#seriesPreciseToggle')
    click('#seriesAdd')
    check($('#seriesStory').offsetWidth && $('.series-prompt').offsetWidth,'Manual continuous frame')
    await fit('continuous planning')
    click('.series-card [data-action=delete]')
    click('#seriesDialog [data-close]')
    check(!$('#seriesDialog').open,'Dismiss series sheet')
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
  const calls = { save:0, share:0, cancel:0, callbacks:0, llm:0, catalog:[] }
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
    openPaymentUrl(url) {
      check(arguments.length === 1 && url === 'https://nai.shangworlds.com/pricing#quota-center','Official web portal only')
      calls.portal = url
      return true
    },
    setSystemBars(dark) { calls.dark = dark },
    haptic(kind) { calls.haptic = kind },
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
      if (/\/v1\/(?:products|pricing|payments|orders|cdk)(?:[/?]|$)/.test(url)) {
        calls.catalog.push(new URL(url).pathname)
        throw new Error('Unexpected in-app commerce request')
      }
      if (url.endsWith('/subscription')) return reply({
        tier:3,active:true,usage:{isNegative:false},trainingStepsLeft:{fixedTrainingStepsLeft:120,purchasedTrainingSteps:3}
      })
      if (url.endsWith('/augment-image')) return reply(archive)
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
        calls.llm++
        check(headers['x-goog-api-key'] === 'gemini-demo','Isolated Gemini connection')
        const request = JSON.parse(body)
        calls.gemini = request.generationConfig
        const text = request.contents[0].parts[0].text === 'Ping' ? 'OK' :
          JSON.stringify({prompt:'silver hair',negative:'',characters:[]})
        return reply({candidates:[{content:{parts:[{text}]}}]})
      }
      check(url === 'https://api.openai.com/v1/chat/completions','Unexpected bridge URL')
      calls.llm++
      const request = JSON.parse(body)
      if (request.messages[1].content === 'Ping') {
        check(request.max_tokens === 64 && headers.authorization === 'Bearer ai-offline','Bounded Key probe')
        calls.probed = true
        return reply({choices:[{message:{content:'OK'}}]})
      }
      calls.system = request.messages[0].content
      calls.text = request.messages[1].content
      const content = JSON.stringify({
        prompt:'coast',negative:Array.isArray(calls.text) ? 'fog' : 'rain',characters:[{prompt:'red scarf',negative:'hood'}]
      })
      reply({choices:[{message:{content}}]})
    }
  }
  const readIDB = req => new Promise((resolve,reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  Object.assign(window, { $,click,check,input,until,idle,attach,calls,fit,readIDB,settle,pillAligned,checkRange,checkComposer,checkQuickRail,fitGallery,fitSeries,checkGenerationControls })
  const previous = location.search === '?case=legacy-v2'
  if (previous) {
    localStorage.currentImageId = ''
    localStorage.nai = 'offline'
  }
  if (location.search !== '?case=legacy') {
    ShangAndroid.saveToGalleryAsync = asyncOut('save')
    ShangAndroid.shareImageAsync = asyncOut('share')
    if (!previous) return
  }
  // Queue a real v1 or v2 database before the app opens v3. Only v1 lacks the async bridge.
  const canvas = document.createElement('canvas')
  canvas.width = 287
  canvas.height = 420
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#557edf'
  ctx.fillRect(22,0,243,420)
  const bytes = atob(canvas.toDataURL('image/webp',.82).split(',')[1])
  const thumb = new Blob([Uint8Array.from(bytes,c => c.charCodeAt(0))],{type:'image/webp'})
  const open = indexedDB.open('NovelAI-Shang',previous ? 2 : 1)
  open.onupgradeneeded = () => {
    const images = open.result.createObjectStore('images',{keyPath:'id',autoIncrement:true})
    if (previous) {
      images.createIndex('folder','folder')
      images.createIndex('legacyThumb','legacyThumb')
      const blobs = open.result.createObjectStore('blobs',{keyPath:'id'})
      // One duplicated title spans two pages; the initial folder exists only on its images.
      for (let id=1;id<=30;id++) {
        images.add({id,thumb,title:id===1 ? 'Dawn' : id===2 ? 'Alpine' : 'Study',
          params:{prompt:'lake',negative:'fog',seed:id,characters:[{prompt:'hat',negative:'coat'}]},
          width:832,height:1216,folder:id<=3 ? 'Archive' : '',favorite:id===2,created:1000+id})
        blobs.add({id,blob:original})
      }
      return
    }
    images.add({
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
  check(db.version === 3 && db.objectStoreNames.length === 3,'IndexedDB v3')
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
  click('#detail [data-out=save]:not([data-clean])')
  await idle()
  click('#detail [data-out=share]:not([data-clean])')
  await idle()
  check(calls.save === 1 && calls.share === 1 && !calls.callbacks,'Legacy bridge: exact v1 PNG')
  window.confirm = () => true
  click('#delete')
  check(!$('#full').hasAttribute('src'),'Detach the detail image before deletion revokes its URL')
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

async function checkSystemPrompts(payload) {
  const { DEFAULT_SYSTEM_PROMPT, STRICT_SYSTEM_PROMPT, PURE_CHAT_SYSTEM_PROMPT } = await import('./ai-client.js')
  const { t } = await import('./i18n.js')
  const field = $('#systemPromptText')
  const active = () => $('#aiChatMode .active[aria-pressed=true]').dataset.chatMode
  check(active() === 'prompt','Initial prompt mode')
  click('#aiChatMode [data-chat-mode=strict]')
  check(calls.haptic === 'tick' && active() === 'strict','Strict mode feedback')
  click('#openSystemPrompt')
  check($('#systemPromptTabs .active').dataset.promptMode === 'strict','Open on current strict instructions')
  for (const [mode,key,original] of [
    ['strict','aiStrictPrompt',STRICT_SYSTEM_PROMPT], ['prompt','aiSystemPrompt',DEFAULT_SYSTEM_PROMPT],
    ['pure_chat','ai_free_instructions_v1',PURE_CHAT_SYSTEM_PROMPT]
  ]) {
    click('[data-prompt-mode=' + mode + ']')
    check(field.value === original && !$('#systemPromptBadge.custom'),'Official default: ' + mode)
    const value = 'Offline test · ' + mode
    input('#systemPromptText',value)
    check($('#systemPromptBadge.custom') && $('#systemPromptCount').textContent.includes(value.length) &&
      !localStorage[key],'Live count and unsaved edit: ' + mode)
    click('#saveSystemPrompt')
    check(calls.haptic === 'success' && localStorage[key] === value,'Save: ' + mode)
    input('#systemPromptText',original)
    click('#saveSystemPrompt')
    check(!(key in localStorage) && !$('#systemPromptBadge.custom'),'Saving default removes override: ' + mode)
    input('#systemPromptText',value)
    click('#saveSystemPrompt')
    click('#resetSystemPrompt')
    check(field.value === original && !$('#systemPromptBadge.custom') && !(key in localStorage),
      'Restore and remove override: ' + mode)
  }
  check(active() === 'strict','Editor tabs do not switch the chat mode')
  click('#systemPromptDialog [data-close]')
  click('[data-chat-mode=pure_chat]')
  click('#openSystemPrompt')
  check($('#systemPromptTabs .active').dataset.promptMode === 'pure_chat' &&
    field.value === PURE_CHAT_SYSTEM_PROMPT,'Free Release opens its own instructions')
  const file = $('#systemPromptFile')
  file.onclick = event => {
    event.preventDefault()
    calls.picker = true
  }
  click('#importSystemPrompt')
  check(calls.picker,'Desktop import opens the JSON picker')
  const load = async (data,message) => {
    const files = new DataTransfer()
    files.items.add(new File([JSON.stringify(data)],'settings.json',{type:'application/json'}))
    file.files = files.files
    file.dispatchEvent(new Event('change'))
    await until(() => $('#toast').textContent.includes(t(message)),message)
  }
  await load(payload,'promptImported')
  const matches = () => active() === payload.ai_chat_mode && localStorage.aiChatMode === payload.ai_chat_mode &&
    localStorage.aiSystemPrompt === payload.ai_fixed_instructions_v1 &&
    localStorage.aiStrictPrompt === payload.ai_strict_instructions_v1 &&
    localStorage.ai_free_instructions_v1 === payload.ai_free_instructions_v1
  check(matches(),'Desktop import updates all three instruction sets and selection')
  await load({ai_chat_mode:'prompt',ai_fixed_instructions_v1:'ignore',ai_strict_instructions_v1:42},'promptInvalid')
  check(matches(),'Failed import is atomic')
  click('#exportSystemPrompt')
  await until(() => calls.exported,'System prompt export')
  check(Object.keys(calls.exported).length === 4 && Object.entries(payload).every(([k,v]) => calls.exported[k] === v),
    'Export exactly the four desktop fields')
  await load({ai_chat_mode:'strict',ai_fixed_instructions_v1:payload.ai_fixed_instructions_v1},'promptImported')
  check(matches() && field.value === payload.ai_fixed_instructions_v1,
    'Partial desktop import shows supplied instructions without clearing the other set')
  click('#systemPromptDialog [data-close]')
}

async function setup(lang,theme,first,mode) {
  check(document.body.dataset.page === 'studio' && $('#studio').offsetWidth && !$('#write').offsetWidth &&
    !$('#params').offsetWidth,'Launch on independent portrait canvas')
  await $('#photo').decode()
  if (first) check($('#prompt').value === 'last' && $('#studioInput').value === 'last','Draft survived reload')
  else {
    check(localStorage.currentImageId === sessionStorage.canvasId && $('#photo').naturalHeight === 1216 &&
      $('#cover').hidden && $('#exportBar').offsetHeight,'Reload restores the last framed image')
    window.confirm = () => true
    click('#newCanvas')
    await until(() => !$('#cover').hidden,'Explicitly start a blank canvas')
  }
  input('#prompt','')
  input('#undesired','')
  for (const remove of document.querySelectorAll('#people>div>button')) remove.click()
  if (theme !== document.documentElement.dataset.theme) click('#theme')
  click('#settings')
  click('#language [lang="' + lang + '"]')
  click('#config [data-close]')
  check(calls.dark === (theme === 'dark') && document.documentElement.lang === lang,'Theme / language')
  const brand = { 'zh-CN':'NovelAI-Shang 工作台',en:'NovelAI-Shang Studio',ja:'NovelAI-Shang スタジオ' }[lang]
  check(document.title === brand && $('.brand span').textContent === 'SHANG','Studio name')
  check($('.brand').title === brand + ' · 2.0.172','Running mobile UI version')
  const pages = ['studio','write','params','palette','gallery']
  check([...$('nav').children].map(b => b.dataset.page).join() === pages.join() &&
    [...$('nav').children].every(b => Math.abs(b.offsetWidth-$('nav').clientWidth/5)<1 && b.innerText.trim()) &&
    $('#polarity').children.length === 4,'Five equal tabs and four editors')
  check($('nav span').textContent === {'zh-CN':'画布',en:'Canvas',ja:'キャンバス'}[lang],'Canvas translation')
  const face = $('#apiShortcut .api-face')
  const mid = el => el.getBoundingClientRect().top + el.offsetHeight/2
  check(face.offsetHeight === 30 && $('#apiShortcut').offsetHeight >= 40 &&
    ['.bar','#balance','#theme','#settings','#openGuide'].every(s => Math.abs(mid($(s))-mid(face)) < 1),'API pill and utility alignment')
  check(!$('#cover').hidden && $('#preview').classList.contains('empty') && !$('#exportBar').offsetHeight,'Empty preview')
  check(getComputedStyle($('#preview')).backgroundImage.includes('radial-gradient'),'Empty gradient survives a saved background')
  check($('#caption').textContent.includes('832 × 1216') &&
    $('#model .active').textContent.includes($('#caption').textContent.split(' · ').at(-1)),'Canvas specification')
  check($('#modelBadge').textContent === $('#model .active').textContent.split(' ')[0],'Model badge')
  const ratio = $('#preview').offsetHeight/innerHeight
  check(ratio >= .45 && ratio <= .61,'Portrait canvas leaves space for input: ' + ratio)
  checkComposer()
  check($('#seePrompt').innerText.trim() === {'zh-CN':'完整编辑',en:'Full editor',ja:'詳細編集'}[lang],'Full editor translation')
  checkQuickRail()
  check($('#run').offsetHeight === 48 && getComputedStyle($('#run')).borderRadius === '12px','Run button')
  click('#chooseBase')
  check($('#picker').open && $('#fromGallery').offsetWidth && $('#pickReference').offsetWidth &&
    $('#picker [data-import]').offsetWidth,'Reference or base photo')
  await fit('import sheet')
  click('#picker [data-close]')
  click('#openGuide')
  check($('#quickGuideDialog').open && [...document.querySelectorAll('#guideCards [data-jump]')].map(b => b.dataset.jump).join() === pages.join(),
    'Five guide shortcuts')
  await fit('quick guide')
  click('#guideCards [data-jump=params]')
  check(!$('#quickGuideDialog').open && $('#params').offsetWidth,'Guide opens parameters')
  click('nav [data-page=studio]')
  click('#seeParams')
  check($('#params').offsetWidth && $('#advanced').open && !$('#studio').offsetWidth,'Canvas settings jump')
  click('nav [data-page=studio]')
  click('#seePrompt')
  check($('#write').offsetWidth && !$('#studio').offsetWidth && !$('#positive').hidden,'Canvas opens the matching editor')
  await fitSeries()
  click('[data-for=ai]')
  check($('#instruction').offsetHeight >= 100 && $('#badges').children.length===4 && $('#quicktagShortcut').innerText.trim(),
    'Dedicated writing space and four shortcuts')
  check($('#quick').children.length === 4 && [...$('#quick').children].every(button =>
    getComputedStyle(button).borderWidth === '1px' && getComputedStyle(button).borderRadius === '999px' &&
    button.offsetHeight === 44 && getComputedStyle(button).whiteSpace === 'nowrap'),'Four compact actions')
  check(getComputedStyle($('#quick')).overflowX === 'auto' && $('.bar').offsetHeight === 48,'Scroll rail and header')
  if (lang === 'zh-CN') check($('#quick').scrollWidth <= $('#quick').clientWidth,'Four Chinese shortcuts fit in one row')
  for (const tab of ['studio','params','palette','gallery','write']) {
    click('nav [data-page=' + tab + ']')
    check(document.body.dataset.page === tab && $('#' + tab).offsetWidth,'Tab ' + tab)
    check(document.documentElement.classList.contains('has-run') === !$('#run').hidden &&
      !$('#run').hidden === ['studio','write','params'].includes(tab),'Run dock ' + tab)
    const blurred = [...document.querySelectorAll('body *')].filter(el => el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none')
    check(blurred.length <= 2 && blurred.every(el => el.matches('header,.bottom-nav')),'At most two backdrop filters')
    if (tab === 'palette') {
      check($('#sources').children.length === 3,'Three inspiration segments')
      click('[data-source=prompts]')
      await fit('prompts')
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
    if (tab === 'gallery') await fitGallery()
    await fit(tab)
  }
  click('#settings')
  check(getComputedStyle($('#config')).animationDuration === (first ? '0s' : '0.24s'),'Sheet arrival')
  await fit('settings')
  await until(() => pillAligned($('#themes')) && pillAligned($('#language')),'Settings segments appear aligned')
  check($('#powerSave').checked === first,'Persist power saver on / off')
  if (!first) click('#powerSave')
  check($('#powerSave').checked && [...document.querySelectorAll('*')].every(el =>
    getComputedStyle(el).backdropFilter === 'none'),'Power saver: zero backdrop filters')
  check(getComputedStyle($('#language'),'::before').transitionDuration === '0s' &&
    getComputedStyle($('#config')).animationDuration === '0s','Power saver: no sliding or sheet motion')
  check(getComputedStyle($('#powerSave')).appearance === 'none' &&
    getComputedStyle($('#powerSave'),'::before').boxShadow !== 'none' &&
    getComputedStyle($('#powerSave'),'::after').backgroundImage.includes('gradient') &&
    getComputedStyle(face,'::before').animationName === 'none','Custom switch and resting API light')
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
  click('[data-chat-mode=' + mode + ']')
  check(localStorage.aiChatMode === mode && $('#aiChatMode .active[aria-pressed=true]').dataset.chatMode === mode,
    'Persist ' + mode)
  await until(() => pillAligned($('#aiChatMode')),'Chat mode pill alignment')
  check(getComputedStyle($('#aiChatMode'),'::before').transitionDuration.includes('0.26s'),'Chat mode spring')
  click('#openSystemPrompt')
  await fit('system prompts')
  const key = {prompt:'aiSystemPrompt',strict:'aiStrictPrompt',pure_chat:'ai_free_instructions_v1'}[mode]
  check($('#systemPromptDialog').open && $('#systemPromptTabs .active[aria-pressed=true]').dataset.promptMode === mode &&
    $('#systemPromptText').value === localStorage[key] &&
    $('#systemPromptBadge.custom'),'Restore selected instructions')
  await until(() => pillAligned($('#systemPromptTabs')),'Instruction pill alignment')
  for (const button of document.querySelectorAll('#aiChatMode button,#openSystemPrompt,#systemPromptDialog button:not([data-close])')) {
    check(button.innerText.trim() && button.scrollWidth <= button.clientWidth,'Instruction control clipped: ' + button.id)
  }
  click('#systemPromptDialog [data-close]')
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
  check($('#prompt').value.startsWith('1.1::artist:demo::') && $('#studioInput').value === $('#prompt').value,
    'Weight + text + home sync')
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
  await fit('cast')
  await until(() => ['#polarity','#modes'].every(s => pillAligned($(s))),'Resting editor pills')
  click('nav [data-page=params]')
  check(!$('#write').offsetWidth && $('#advanced').open && $('#priceDetail').textContent.trim(),'Dedicated parameter sheet')
  check(!$('select') && $('#model').children.length === 6 && $('#sampler').children.length === 5 &&
    $('#noise_schedule').children.length === 4,'All model and sampling settings use buttons')
  const dimensions = () => $('#width').value + 'x' + $('#height').value
  for (const [orientation,values] of Object.entries({
    portrait:['832x1216','1024x1536','1088x1920','512x768'],
    landscape:['1216x832','1536x1024','1920x1088','768x512'],
    square:['1024x1024','1472x1472','640x640'],custom:[]
  })) {
    const before = dimensions()
    click('#sizeGroup [data-value=' + orientation + ']')
    const cards = [...$('#sizes').children].filter(b => b.offsetWidth)
    check(dimensions() === before && cards.map(b => b.dataset.value).join() === values.join(),
      'Browse ' + orientation + ' without resizing')
    for (const button of cards) {
      const value = button.dataset.value
      const [w,h] = value.split('x').map(Number)
      const shape = button.querySelector('b').getBoundingClientRect()
      check(Math.abs(shape.width/shape.height - w/h) < .06 && button.offsetHeight >= 44 &&
        button.innerText.includes(w+'×'+h) && button.scrollWidth <= button.clientWidth+1,'Visual preset ' + value)
      button.click()
      check(dimensions() === value && button.ariaPressed === 'true','Dimensions ' + value)
    }
  }
  for (const field of ['width','height']) {
    const change = delta => click('[data-dimension=' + field + '][data-delta="' + delta + '"]')
    change(64)
    check($('#'+field).value === '704','Increment ' + field)
    change(-64)
    check($('#'+field).value === '640','Decrement ' + field)
  }
  input('#width',2080)
  input('#height',1)
  for (const id of ['width','height']) $('#' + id).dispatchEvent(new Event('blur'))
  check($('#width').value === '2048' && $('#height').value === '64','Clamp size')
  input('#height',1199)
  $('#height').dispatchEvent(new Event('blur'))
  click('#swapSize')
  check(dimensions() === '1216x2048' && $('#opusSize.active'),'Swap and round with Opus warning')
  click('#opusSize')
  check(dimensions() === '832x1216' && !$('#opusSize.active') && $('#opusSize').offsetWidth,'Opus one-tap reset')
  click('#sampler [data-value=k_euler]')
  click('#noise_schedule [data-value=exponential]')
  await checkGenerationControls()
  await until(() => pillAligned($('#sizeGroup')),'Orientation pill')
  check($('#advanced').getBoundingClientRect().bottom < $('#run').getBoundingClientRect().top,'Settings clear dock')
  input('#steps','30')
  check(!$('#price').textContent.includes(' 0 ') && $('#summary').textContent.includes('30'),'Live step quote')
  input('#steps','28')
  click('nav [data-page=palette]')
  click('[data-source=references]')
  attach('#refImage')
  await until(() => !$('#refOptions').hidden && $('#price').textContent.includes(' 5 '),'Reference quote')
  click('nav [data-page=params]')
  click('#model [data-value=nai-diffusion-3]')
  check($('#reference').hidden && $('#price').textContent.includes(' 0 '),'V3 disables reference')
  click('#model [data-value=nai-diffusion-4-5-full]')
  click('nav [data-page=palette]')
  click('#removeRef')
  await until(() => $('#refOptions').hidden && $('#price').textContent.includes(' 0 '),'Reference removed')
  click('nav [data-page=write]')
  await settle()
  const b = $('#positions').getBoundingClientRect()
  check(Math.abs(b.width / b.height - 832 / 1216) < .001,'Real canvas ratio')
}

function checkMaterials(theme,solid) {
  const css = selector => getComputedStyle($(selector))
  check(!css('body').backgroundAttachment.includes('fixed'),'No fixed scrolling background')
  check(css('html').getPropertyValue('--spring').replaceAll(' ','') === 'cubic-bezier(0.22,1,0.36,1)','Spring')
  check(css('#write').animationDuration === (solid ? '0s' : '0.18s'),'Tab motion')
  const pill = getComputedStyle($('#polarity'),'::before')
  check(getComputedStyle($('.api-face'),'::before').animationIterationCount === (solid ? '1' : 'infinite'),
    'Motion preference applies to the API light')
  if (solid) check(pill.transitionDuration === '0s','Reduced segment motion')
  else {
    check(['transform','width'].every(key => pill.transitionProperty.split(', ').includes(key)) &&
      pill.transitionDuration.split(', ').every(time => time === '0.26s'),'260ms sliding and resizing pill')
    check(css('.chip button').transitionDuration.includes('0.28s') &&
      css('#run').transitionDuration.includes('0.28s'),'280ms spring release')
  }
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
    ? ['#12100E','#1A1714','#24201B','#F4EFE7','#A89C8E','#72665A','#F3EBE0','#161310','#D7A764','#151210','#201C18','#AC834E','#E57A7A']
    : ['#F7F4EE','#FFFFFF','#EFEAE1','#1E1A17','#6D6258','#9A8D80','#211B16','#FFFFFF','#96642D','#FCFBF8','#FFFDF9','#C29152','#B43B3B']
  for (const [i,name] of ['bg','surface','surface-2','ink','ink-2','ink-3','cta','cta-ink','accent','field','overlay','gold-line','danger'].entries()) {
    check(css('html').getPropertyValue('--' + name).trim() === tokens[i],theme + ' token ' + name)
  }
  check($('meta[name=theme-color]').content === tokens[0],'Browser chrome follows theme')
  check(css('body').backgroundColor === (dark ? 'rgb(18, 16, 14)' : 'rgb(247, 244, 238)'),'Gallery canvas')
  check(css('nav .active').color === (dark ? 'rgb(244, 239, 231)' : 'rgb(30, 26, 23)'),'High contrast selection')
  check(new DOMMatrix(css('nav .active i').transform).f < 0 &&
    getComputedStyle($('nav .active i'),'::before').opacity === '1' &&
    getComputedStyle($('footer'),'::after').backgroundImage.includes('gradient'),'Floating navigation and dock fade')
  check(css('#run').backgroundColor === (dark ? 'rgb(243, 235, 224)' : 'rgb(33, 27, 22)') &&
    css('#run').color === (dark ? 'rgb(22, 19, 16)' : 'rgb(255, 255, 255)'),'CTA contrast')
  const luminance = token => {
    const [r,g,b] = css('html').getPropertyValue(token).match(/[a-f\d]{2}/gi).map(hex => {
      const channel = parseInt(hex,16)/255
      return channel <= .04045 ? channel/12.92 : ((channel+.055)/1.055)**2.4
    })
    return .2126*r + .7152*g + .0722*b
  }
  for (const token of ['--cta','--selected']) {
    const pair = [luminance(token),luminance(token+'-ink')]
    check((Math.max(...pair)+.05)/(Math.min(...pair)+.05) >= 4.5, token + ' text contrast')
  }
  const group = dark ? 'rgb(26, 23, 20)' : 'rgb(255, 255, 255)'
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
  check(document.body.dataset.page === 'studio' && calls.last?.action === 'generate' &&
    localStorage.currentImageId && $('#photo').naturalHeight === 1216,'Generated PNG shown on canvas')
  check(calls.last.parameters.sampler === 'k_euler' && calls.last.parameters.noise_schedule === 'exponential','Sampler and schedule payload')
  const center = calls.last.parameters.v4_prompt.caption.char_captions[0].centers[0]
  check(calls.last.parameters.v4_prompt.caption.char_captions[0].char_caption === 'scarf, silver hair' &&
    calls.last.parameters.v4_negative_prompt.caption.char_captions[0].char_caption === 'maid','Character chips to generation')
  check(Math.abs(center.x - .72) < .02 && Math.abs(center.y - .34) < .02,'Dragged position sent')
  for (const [bg,color] of Object.entries({grid:null,white:'rgb(255, 255, 255)',black:'rgb(0, 0, 0)',gray:'rgb(181, 181, 181)'})) {
    click('#backgrounds [data-bg=' + bg + ']')
    check(localStorage.background === bg && $('#backgrounds .active').dataset.bg === bg,'Persist background ' + bg)
    for (const selector of ['#preview','#surface','#fullFrame','#pictureFrame']) {
      const frame = $(selector), style = getComputedStyle(frame)
      if (selector !== '#surface') check(frame.dataset.bg === bg,selector + ' background state')
      check(color ? style.backgroundColor === color && style.backgroundImage === 'none' :
        style.backgroundImage.includes('conic-gradient'),selector + ' computed background ' + bg)
    }
    const bar = getComputedStyle($('#mediaBar'))
    const theme = document.documentElement.dataset.theme
    check(bar.backgroundColor === (theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(26, 23, 20)') &&
      parseFloat(bar.borderTopWidth) >= 1,'Readable media controls on ' + bg)
  }
  check($('#cover').hidden && $('#photo').getBoundingClientRect().bottom <= $('#mediaBar').getBoundingClientRect().top + 1,'Art is unobstructed')
  const media = $('#mediaBar')
  const buttons = [...media.querySelectorAll('button')].filter(button => button.offsetWidth)
  check($('#mediaBar #quickUpscale').offsetWidth && $('#quickUpscale').innerText === '2×' &&
    media.scrollWidth <= media.clientWidth && media.offsetHeight <= 48 &&
    buttons.every(button => Math.abs(button.getBoundingClientRect().top - buttons[0].getBoundingClientRect().top) < 1),
    'Inline upscale and single-row media controls')
  await fit('image controls')
  checkComposer()
  check($('#exportBar').offsetWidth && $('#exportBar').scrollWidth <= $('#exportBar').clientWidth &&
    document.querySelectorAll('#exportBar [data-out]').length === 4 && document.querySelectorAll('#exportBar [data-clean]').length === 2,
    'Four visible canvas export actions')
  click('#photo')
  await until(() => $('#lightbox').open && $('#pictures img')?.naturalHeight === 1216,'Canvas opens full image')
  check($('#pictureFrame').offsetHeight && getComputedStyle($('#pictures')).backgroundColor === 'rgba(0, 0, 0, 0)',
    'Lightbox image layer reveals the selected frame')
  click('#lightbox [data-close]')
  const src = $('#photo').src
  click('#quickUpscale')
  const card = $('#factor button:only-child[data-value="2"][aria-pressed=true]')
  check($('#upscale').offsetWidth && card && card.offsetWidth === $('#factor').clientWidth && $('#photo').src === src,
    'Single full-width upscale card')
  check(card.innerText.includes('2×') && card.innerText.includes('1664×2432') && card.innerText.includes('1 Anlas') &&
    $('#quote').textContent.includes('1664 × 2432') && $('#price').textContent.includes('1'),'2× one-call quote')
  click('#backStudio')
  check(document.body.dataset.page === 'studio' && $('#toEdit').offsetWidth,'Exit standalone editing')
  click('#toEdit')
  check(document.body.dataset.page === 'edit' && $('#photo').src === src && !$('#studioComposer').offsetWidth,
    'Edit the current preview without the composer')
  click('#changeImage')
  check($('#picker').open && $('#pickReference').hidden && $('#fromGallery').offsetWidth &&
    $('#picker [data-import]').offsetWidth,'Two image sources')
  click('#picker [data-close]')
  for (const mode of ['director','upscale','image','inpaint']) {
    click('[data-tool=' + mode + ']')
    await fit(mode)
  }
  await until(() => pillAligned($('#tools')),'Edit tool pill')
  check($('#directorType').children.length === 6 && $('#saver').checked && !$('#saveAll').checked,'Director defaults')
  click('[data-tool=director]')
  click('#directorType [data-value=emotion]')
  check($('#emotion').children.length === 23 && $('#emotionSearch').offsetWidth,'23 expressions')
  input('#emotionSearch','happy')
  check([...$('#emotion').children].filter(b => !b.hidden).length === 1,'Search expression')
  input('#emotionSearch','')
  click('#emotion [data-value=playful]')
  check($('#emotion').value === 'playful','Pick expression')
  await fit('expressions')
  click('#directorType [data-value=bg-removal]')
  click('[data-tool=inpaint]')
  for (const n of [65,85,100]) {
    click('[data-strength="' + n + '"]')
    check(Number($('#strength').value) === n,'Inpainting preset ' + n)
    checkRange($('#strength'))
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

async function afterPaint(payload,mode) {
  const canvas = $('#mask')
  check(calls.moves > 0 && calls.moveReads === 0,'Brush pointermove must not read layout')
  const center = () => canvas.getContext('2d').getImageData(canvas.width/2,canvas.height/2,1,1).data[3]
  check(center() > 0,'Touch paint')
  click('#undo')
  check(!center(),'Undo mask')
  click('#redo')
  check(center() > 0,'Redo mask')
  const row = canvas.getContext('2d').getImageData(canvas.width/2-12,canvas.height/2,24,1).data
  const ink = row.filter((_,i) => i%4 === 1)
  check(Math.max(...ink)-Math.min(...ink)>120,'High contrast mask bands')
  click('#expand')
  const overlay = $('#pictures .mask-preview')
  check(overlay && !overlay.id && getComputedStyle(overlay).pointerEvents === 'none' &&
    overlay.getContext('2d').getImageData(canvas.width/2,canvas.height/2,1,1).data[3] > 0,'Zoomed mask visible')
  $('#lightbox').close()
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
  checkRange($('#noise'))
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
  check($('#config').open && document.querySelectorAll('#preset button').length === 21 && $('#protocol').children.length === 6,'21 presets / 6 protocols')
  const visibleProviders = () => [...document.querySelectorAll('#preset [data-provider]')].filter(button => button.offsetWidth)
  check(!$('#preset').value && !$('#allProviders').open && visibleProviders().map(b => b.dataset.provider).join() ===
    'deepseek,gemini,openai,claude,siliconflow,auto','Six common shortcuts and no preselected endpoint')
  check($('#key').offsetWidth && !$('#apiAdvanced').open && $('#endpoint').offsetWidth &&
    $('#fetchModels').offsetWidth && $('#modelName').offsetWidth && !$('#protocol').offsetWidth && !$('#headers').offsetWidth,
    'Address, key and models visible; advanced settings folded')
  await fit('provider')
  click('[data-provider=deepseek]')
  input('#key','offline')
  click('[data-provider=claude]')
  check(!$('#key').value && $('#protocol').value === 'claude' && $('#endpoint').value.includes('anthropic.com'),'Provider isolation')
  click('[data-provider=auto]')
  check(!$('#apiAdvanced').open && !$('#endpoint').value && $('#protocol').value === 'auto','No protocol selection needed for relays')
  click('#apiAdvanced summary')
  check($('#protocol').offsetWidth && $('#headers').offsetWidth,'Advanced options available')
  await fit('advanced')
  click('#apiAdvanced summary')
  click('[data-provider=openai]')
  input('#key','rejected')
  $('#providerForm').requestSubmit()
  await idle()
  check($('#config').open && $('#toast').textContent.includes('API') && $('#toast').textContent.includes('(401)') &&
    !localStorage.provider,'Reject failed connection')
  input('#key','ai-offline')
  click('#rememberAI')
  $('#providerForm').requestSubmit()
  await idle()
  check(calls.probed && !$('#config').open && $('#aiModel').textContent === 'gpt-4o-mini','Probe before activation')
  click('#chooseAI')
  click('#connectPlatform')
  click('[data-provider=gemini]')
  check(!$('#key').value && $('#protocol').value === 'gemini' && $('#modelName').value.includes('gemini'),'Isolated preset')
  click('#allProviders summary')
  check(visibleProviders().length === 21,'All presets available on demand')
  await fit('all 21 presets')
  click('[data-provider=groq]')
  check($('#apiDetection').textContent.includes('Groq'),'Extra provider selection visible')
  click('#config [data-close]')
  check(!localStorage.provider,'Session-only when explicitly unchecked')
  click('[data-for=positive]')
  click('[data-mode=chips]')
  click('#positive .chip button')
  click('#positive [data-action=mute]')
  click('[data-for=ai]')
  input('#instruction','海边的少年')
  click('#autoRun')
  click('[data-ai=write]')
  await idle()
  check(calls.system.includes(payload.ai_fixed_instructions_v1) === (mode === 'prompt') &&
    calls.system.includes(payload.ai_strict_instructions_v1) === (mode === 'strict') &&
    calls.system.includes(payload.ai_free_instructions_v1) === (mode === 'pure_chat'),'Isolated system instructions: ' + mode)
  check(document.body.dataset.page === 'studio' && calls.last.action === 'generate' && calls.last.input === 'coast' &&
    typeof calls.text === 'string' && !calls.text.includes('data:image'),
    'Inline AI to image')
  check($('#prompt').value === 'coast' && $('#studioInput').value === 'coast' && $('#undesired').value === 'rain' &&
    $('#people input').value === 'red scarf','Apply positive / negative / character')
  check(!$('.chip.muted') && $('#positive .chip').textContent.includes('coast') && $('#negative .chip').textContent.includes('rain') &&
    $('#people .chip').textContent.includes('red scarf'),'AI to all chip editors')
  click('nav [data-page=write]')
  click('[data-mode=text]')
  click('[data-for=ai]')
  click('#autoRun')
  attach('#vision')
  await idle()
  const reverseText = calls.text[0].text
  check(reverseText.includes('Current draft:') === (mode !== 'prompt') &&
    calls.system.includes('Describe the supplied image') === (mode === 'prompt'),'Reverse mode context: ' + mode)
  check(!$('#aiResult').hidden && $('#aiResult').offsetHeight <= 56 &&
    $('#viewPositive').offsetTop === $('#undoFill').offsetTop &&
    $('#aiResult').scrollWidth <= $('#aiResult').clientWidth,'Single-row AI result confirmation')
  click('#viewPositive')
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
  check($('#fullFrame').offsetHeight && getComputedStyle($('#full')).backgroundColor === 'rgba(0, 0, 0, 0)',
    'Detail image reveals the selected frame')
  check(document.querySelectorAll('#detail [data-out]').length === 4 && document.querySelectorAll('#detail [data-clean]').length === 2,
    'Four explicit detail exports')
  click('#full')
  await until(() => $('#lightbox').open && $('#pictures img')?.naturalHeight === 1216,'Gallery opens full image')
  click('#lightbox [data-close]')
  check($('#detail').open,'Return to detail after viewing')
  check($('#detailUpscale').innerText === {'zh-CN':'2× 放大',en:'2× Upscale',ja:'2× 拡大'}[document.documentElement.lang],
    'Translated detail shortcut')
  click('#detailUpscale')
  check(!$('#detail').open && $('#upscale').offsetWidth && $('#quote').textContent.startsWith('832×1216') &&
    $('#quote').textContent.includes('1664 × 2432') && $('#factor small').textContent.includes('1 Anlas'),'Detail → 2×')
  click('nav [data-page=gallery]')
  click('.tile button')
  click('#favorite')
  await idle()
  check($('#favorite').classList.contains('starred') && $('.tile button.starred'),'Detail favorite')
  click('#favorite')
  await idle()
  const beforeRename = calls.llm
  click('#rename')
  const title = $('#title')
  check(document.activeElement === title && title.selectionStart === 0 && title.selectionEnd === title.value.length &&
    title.value === 'test','Rename selects the local title')
  input('#title','Blue Lake')
  click('#detail [data-out=save]:not([data-clean])')
  await idle()
  click('#detail [data-out=share]:not([data-clean])')
  await idle()
  check(calls.save === 1 && calls.share === 1 && calls.callbacks === 2,'Async gallery save + share')
  input('#group','demo')
  click('#update')
  await idle()
  check(calls.llm === beforeRename && $('.tile span').textContent === 'Blue Lake','Saved locally with no AI calls')
  click('.tile button:last-child')
  await idle()
  click('#favorites')
  check(Number($('#folder [data-value=demo] small').textContent) > 0,'Folder count badge')
  click('#folder [data-value=demo]')
  input('#query','not present')
  await until(() => !$('.tile') && !$('#empty').hidden,'Search excludes all')
  input('#query','Blue Lake')
  await until(() => $('.tile button.starred') && $('#tiles').getAttribute('aria-busy') !== 'true',
    'Folder / favorites / search')
  input('#query','')
  click('#folder [data-value=""]')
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
  click('nav [data-page=studio]')
  click('#toEdit')
  click('[data-tool=inpaint]')
  click('#changeImage')
  click('#fromGallery')
  click('.tile button')
  check(document.body.dataset.page === 'edit' && !$('#detail').open && !$('#mask').hidden,'Select an edit source in one tap')
  sessionStorage.canvasId = localStorage.currentImageId
}

async function seedLargeGallery() {
  const {listImages,getImageBlob} = await import('./gallery-store.js')
  const list = await listImages()
  check(list.length === 90 && list.filter(r => r.favorite).length === 18,'IndexedDB reload persistence')
  check(list.every(r => !('blob' in r) && r.thumb.type === 'image/webp'),'No originals in image metadata')
  const [latest] = list
  const bitmap = await createImageBitmap(latest.thumb)
  check(Math.max(bitmap.width,bitmap.height) <= 320,'New thumbnail size')
  bitmap.close()
  // Extend the 90 real imports/results to 501 without duplicating the image pipeline.
  const db = await readIDB(indexedDB.open('NovelAI-Shang'))
  const blob = await getImageBlob(latest.id)
  const tx = db.transaction(['images','blobs'],'readwrite')
  const images = tx.objectStore('images'), blobs = tx.objectStore('blobs')
  for (let n = 1; n <= 501 - list.length; n++) {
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
  check($('.tile span').textContent === 'copy 411','Newest first')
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
    const page = ['studio','params','palette','gallery','write'][i%5]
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
  // Panels stay compositor-only. Button paints and the absolute segment width may transition.
  const allowed = ['transform','opacity','color','background-color','border-color','box-shadow']
  function inspect(rules) {
    for (const rule of rules) {
      if (rule instanceof CSSKeyframeRule) check([...rule.style].every(key => ['transform','opacity'].includes(key)),rule.cssText)
      if (rule.style?.transitionProperty && rule.style.transitionDuration !== '0s') {
        const properties = rule.style.transitionProperty.split(', ')
        check(properties.every(key => allowed.includes(key) ||
          (['grid-template-rows','visibility'].includes(key) && rule.selectorText.includes('#aiOptionsPanel')) ||
          (key === 'width' && rule.selectorText.includes('::before'))),rule.cssText)
        if (properties.includes('transform')) check(rule.style.transition.includes('var(--spring)'),rule.cssText)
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
  check(!cards() && !$('#artistWelcome').hidden && $('#artistWelcome').querySelectorAll('button').length === 3,'Empty library welcome')
  click('#welcomeNew')
  input('#artistName','Morning')
  input('#artistPrompt','artist:studio, petals')
  input('#artistNegative','mist')
  click('#artistStar')
  click('#artistSave')
  await until(() => cards() === 1,'Create')
  const ai = $('.artist-card [data-action=ai]'), row = ai.parentElement
  check([...row.children].map(el => el.textContent.trim()).join('|') === 'AI 填入|入画稿|混搭' &&
    row.lastElementChild.querySelector('svg') && getComputedStyle(row.lastElementChild,'::before').borderLeftWidth === '1px',
    'Integrated artist toolbar')
  check(getComputedStyle($('#mixAI')).backgroundColor === getComputedStyle($('#run')).backgroundColor,'Mixer CTA')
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
  await until(() => cards() === 2,'Round-trip + desktop import without duplicates')
  input('#artistSearch','Studio')
  click('.artist-card [data-action=draft]')
  click('#artistFull')
  check($('#prompt').value === 'artist:test, mountain' && $('#undesired').value === 'smoke' &&
    $('#people input').value === 'scarf','Full draft restored')
  click('#artistBadge')
  input('#artistSearch','Daybreak')
  click('.artist-card [data-action=draft]')
  click('#artistReplace')
  check($('#prompt').value === 'mountain, artist:studio' && $('#studioInput').value === $('#prompt').value,
    'Replace style, preserve subject and sync the canvas')
  click('#artistBadge')
  input('#artistSearch','')
  click('.artist-card [data-action=mix]')
  check(!$('#mixBoard').hidden && document.querySelectorAll('.mix-slot').length === 2,'Add to mixer')
  click('#mixCount [data-value="5"]')
  input('.mix-slot input','2.35')
  const first = $('.mix-slot [aria-pressed=true][data-value]').dataset.value
  click('.mix-lock')
  click('#mixWeights')
  click('#mixShuffle')
  check(document.querySelectorAll('.mix-slot').length === 5 && $('.mix-slot [aria-pressed=true][data-value]').dataset.value === first &&
    $('.mix-slot input').value === '2.35' && $('.mix-slot input').disabled,'Locked mixer slot')
  click('#mixBan')
  const result = $('#mixPreview').value
  check(result.endsWith('-3::artist collaboration::, -3::artist collaboration::') &&
    result.split('artist collaboration').length === 3,'Two fusion tags exactly')
  await fit('mixer')
  click('#mixSave')
  await until(() => cards() === 3,'Save mix')
  click('#mixDraft')
  click('#artistAppend')
  check($('#prompt').value.endsWith(result),'Append mix')
  click('#artistBadge')
  click('#mixAI')
  check(!$('#ai').hidden && !$('#detachArtist').hidden,'Attach mix to AI')
  click('#chooseAI')
  click('#connectPlatform')
  click('[data-provider=openai]')
  input('#key','ai-offline')
  click('#rememberAI')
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
  await until(() => document.querySelectorAll('.artist-card').length === 4,'Gallery to style')
  click('nav [data-page=palette]')
  click('[data-source=artists]')
  click('#artistExport')
  await until(() => calls.exported.length === 4,'Style with gallery cover')
  const saved = calls.exported[0]
  check(saved.cover.startsWith('data:image/webp') && saved.favorite && saved.text === 'artist:sora' &&
    saved.negative === 'rain' && saved.characters[0].prompt === 'hat','Extracted positive, artist, negative, characters and thumbnail')
  async function view(selector) {
    click(selector)
    await until(() => $('#lightbox').open && $('#pictures img')?.naturalWidth > 0,'Tap image: ' + selector)
    check(window.__shangHandleBack() && !$('#lightbox').open,'Back closes only the picture')
  }
  await view('.artist-card .artist-thumb img')
  click('.artist-card [data-action=edit]')
  input('#artistName','Temporary change')
  await view('#artistEditorCover img')
  check($('#artistEditor').open && $('#artistName').value === 'Temporary change','Retain unsaved editor behind viewer')
  click('#artistEditor [data-at-tip=close]')
  click('.artist-card [data-action=draft]')
  await view('#artistDraftCover img')
  check($('.draft-dialog').open,'Return to style choices')
  click('.draft-dialog [data-at-tip=close]')
  click('[data-source=references]')
  const count = () => document.querySelectorAll('#refOptions .reference-card').length
  const sources = () => document.querySelectorAll('#refGrid .reference-card').length
  check(sources() === 1,'Saved from detail')
  await view('#refGrid [data-ref-action=preview] img')
  check(count() === 0,'Opening a reference does not attach it')
  click('[data-ref-source=gallery]')
  await until(() => sources() === 2,'Starred gallery source')
  click('#refGrid .reference-card:nth-child(2) [data-ref-action=star]')
  await until(() => $('#refGrid .reference-card:nth-child(2) [data-ref-action=star]').ariaPressed === 'true','Save gallery ref')
  click('#refGrid [data-ref-action=toggle]')
  await until(() => count() === 1,'Attach gallery reference')
  await view('#refOptions [data-ref-action=preview] img')
  check(count() === 1,'Opening an attached reference does not remove it')
  click('.ref-type [data-value=style]')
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
  click('nav [data-page=write]')
  click('#refBadge')
  check(document.querySelectorAll('#refOptions .reference-card').length === 4 &&
    $('.ref-strength').value === '0.7' && $('.ref-fidelity').value === '0.68' &&
    $('.ref-type [aria-pressed=true]').dataset.value === 'style','Active references survive reload')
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
  click('[data-source=artists]')
  click('[data-filter=favorites]')
  check(document.querySelectorAll('.artist-card').length === 3,'Artist, mix and gallery favorites survive reload')
}

async function prepareStyleViewer() {
  click('[data-filter=all]')
  const canvas = document.createElement('canvas')
  canvas.width = 480
  canvas.height = 200
  const rows = ['Sun','Moon'].map(name => ({name:'View ' + name,text:'artist:' + name,cover:canvas.toDataURL()}))
  const files = new DataTransfer()
  files.items.add(new File([JSON.stringify(rows)],'styles.json',{type:'application/json'}))
  $('#artistImport').files = files.files
  $('#artistImport').dispatchEvent(new Event('change'))
  await until(() => document.querySelectorAll('.artist-card .artist-thumb').length === 3,'Import more covers')
  input('#artistSearch','View ')
  click('.artist-card .artist-thumb img')
  await until(() => $('#lightbox').open && $('#pictures img')?.naturalWidth === 480,'Open artist viewer')
  check($('#lightTitle').innerText === 'View Moon','Current artwork first')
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
    click('[data-provider=' + id + ']')
    input('#key',key)
    check($('#rememberAI').checked,'Remembered by default on test and enable')
    $('#providerForm').requestSubmit()
    await idle()
    check(!$('#config').open && JSON.parse(localStorage.provider).id === id,'Activate ' + id)
  }
  await connect('openai','ai-offline')
  open()
  check(!$('#thinkingRow').hidden && !$('#effortRow').hidden && $('#speedRow').hidden,'No whitelist required for thinking or effort')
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
  check($('#modelList').firstElementChild.dataset.group === 'connected' && $('#modelList').children[1].dataset.group === 'starred','Configured then pinned')
  filter('starred')
  check(document.querySelectorAll('#modelList [data-model]').length === 1,'Only starred')
  choose('starred','gpt-5-mini')
  open()
  check(!$('#thinkingRow').hidden && !$('#effortRow').hidden,'Thinking and effort supported')
  click('#modelOptions [data-effort=medium]')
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
  click('#modelsTab')
  check($('#modelName').value === 'studio-test-model' && $('#key').value === 'ai-offline','Shared connection settings')
  click('#config [data-close]')
  await connect('gemini','gemini-demo')
  open()
  click('#modelOptions [data-thinking=off]')
  check($('#effortRow').hidden,'Reasoning disabled')
  click('#modelOptions [data-thinking=on]')
  click('#modelOptions [data-effort=high]')
  await fit('model settings')
  choose('starred','gpt-5-mini')
  open()
  check($('#modelOptions [data-effort=medium]').ariaPressed === 'true','Per-model settings')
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

test('Chrome: Android confirms after render, checks once in the background and restarts only on demand',async () => {
  await withChrome(async ({evalJS,send,errors,url}) => {
    function installOta() {
      calls.ota = []
      ShangAndroid.confirmOtaReady = () => {
        check(document.body.dataset.ready === 'true','Never confirm an incomplete startup')
        calls.ota.push('ready')
      }
      ShangAndroid.applyMobileOta = (id,json) => {
        calls.ota.push(JSON.parse(json))
        const reply = calls.ota.length === 2 ? {status:'otaUnchanged'} :
          {status:'otaApplied',sequence:2,bundleVersion:'2.0.163'}
        queueMicrotask(() => window.__shangOtaCallback(id,JSON.stringify(reply)))
      }
      ShangAndroid.reloadApp = () => calls.ota.push('reload')
    }
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'(' + installMock + ')("");(' + installOta + ')()'})
    await send('Page.navigate',{url})
    await evalJS(`(async () => {
      await until(() => calls.ota.length === 2,'Startup check')
      const {DEFAULT_OTA_PUBLIC_KEY} = await import('./ota-client.js')
      const {DEFAULT_RELAY} = await import('./relay-client.js')
      const {t} = await import('./i18n.js')
      check(calls.ota[0] === 'ready' && calls.ota[1].baseUrl === DEFAULT_RELAY &&
        calls.ota[1].publicKey === DEFAULT_OTA_PUBLIC_KEY && $('#toast').hidden,'Native background check is silent')
      click('#settings')
      check($('#otaRestart').hidden,'No unverified restart')
      click('#relayCheck')
      await until(() => !$('#otaRestart').hidden && $('#cancel').hidden,'Update staged')
      check($('#relayReport').innerText === t('otaApplied').replace('{n}','2.0.163') &&
        calls.ota.length === 3 && calls.ota[2].baseUrl === DEFAULT_RELAY,'Native result and version')
      click('#otaRestart')
      check(calls.ota.length === 4 && calls.ota[3] === 'reload','Explicit restart only')
    })()`)
    assert.deepEqual(errors,[])
  })
})

test('Chrome: pure-local account and model tabs fit all phone widths and languages without sharing credentials', async () => {
  await withChrome(async ({evalJS,send,errors,url}) => {
    const call = fn => evalJS('(' + fn + ')()')
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'(' + installMock + ')("")'})
    await send('Page.navigate',{url})
    for (let i=0;i<150 && !await evalJS('document.body?.dataset.ready');i++) await sleep(20)
    for (const [width,height] of [[360,720],[390,844],[430,932]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,mobile:true,deviceScaleFactor:1})
      await call(async () => {
        const {t} = await import('./i18n.js')
        calls.catalog.length = 0
        click('#settings')
        await until(() => $('#token').offsetWidth,'Official token field on account page')
        await fit('Pure local account ' + innerWidth)
        check(!calls.catalog.length && !$('#relayShop,#relayOrderList,#relayPayment,#relayCdk,.relay-product'),'No storefront or catalog requests')
        check($('#connectRelay').hidden && !$('#relayPanel').offsetWidth && !$('#relayPricingShortcut').offsetWidth &&
          $('#channels [data-channel=shang_relay]').hidden && !$('#providerForm').offsetWidth,'Pure-local hides retired relay UI')
        const secret = crypto.randomUUID()
        input('#token',secret)
        for (const lang of ['zh-CN','en','ja']) {
          click('#language [lang="' + lang + '"]')
          await fit('Account ' + innerWidth + ' ' + lang)
          check($('#channelChip').textContent === t('officialChip'),'Localized official channel identity')
          click('#channels [data-channel=third_party]')
          check($('#thirdCredentials').offsetWidth && !$('#relayPanel').offsetWidth,'Custom endpoint tab works')
          await fit('Third-party ' + innerWidth + ' ' + lang)
          click('#channels [data-channel=official]')
          click('#modelsTab')
          check($('#providerForm').offsetWidth && !$('#channels').offsetWidth && !$('#relayPricingShortcut').offsetWidth &&
            !$('#key').value,'Only model credentials on the model page')
          await fit('Model tab ' + innerWidth + ' ' + lang)
          click('#accountTab')
          check($('#token').offsetWidth && !$('#providerForm').offsetWidth,'Account tab after model page')
          for (const el of document.querySelectorAll('#thirdCredentials,#accountTab,#modelsTab')) {
            check(el.scrollWidth <= el.clientWidth,'Account overflow: ' + lang + ' ' + (el.id || el.className))
          }
        }
        check(!JSON.stringify([localStorage,sessionStorage]).includes(secret) &&
          !document.body.innerText.includes(secret) && !calls.catalog.length,'Three locales, no credential leak or store requests')
        input('#token','')
        click('#config [data-close]')
      })
      assert.deepEqual(errors,[])
    }
  })
})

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
    await call(async () => {
      const home = $('#studioInput')
      home.dispatchEvent(new CompositionEvent('compositionstart'))
      input('#studioInput','hu')
      input('#prompt','old draft')
      check(home.value === 'hu','Editor refresh cannot overwrite an active IME composition')
      home.value = '湖面'
      home.dispatchEvent(new CompositionEvent('compositionend'))
      check($('#prompt').value === '湖面','Commit the composed prompt')
      click('#seePrompt')
      click('[data-mode=chips]')
      click('nav [data-page=studio]')
      input('#studioInput','lake, mist')
      click('#seePrompt')
      check($('#positive .chips').childElementCount === 2 && $('#positive .chip').textContent.includes('lake'),
        'Typing on the canvas refreshes existing chips')
      click('[data-mode=text]')
      input('#prompt','lake, rain')
      click('nav [data-page=studio]')
      check(home.value === 'lake, rain','Editor text reflected on canvas')
      click('#saveStudioPrompt')
      input('#promptTitle','Lake')
      click('#promptSave')
      await until(() => !$('#promptEditor').open,'Save from the canvas')
      click('#studioPolarity [data-value=ai]')
      input('#studioInput','雾气')
      click('#seePrompt')
      check($('#instruction').value === '雾气' && $('#instruction').offsetHeight,'Open the matching AI editor')
      click('#promptBadge')
      click('[data-prompt-action=load]')
      check(!$('#instruction').value && home.value === 'lake, rain' && $('#studioPolarity').value === 'positive',
        'Prompt library switches back to the loaded prompt')
      click('#newPrompt')
    })
    await evalJS("click('nav [data-page=params]')")
    await send('Emulation.setDeviceMetricsOverride',{width:430,height:932,mobile:true,deviceScaleFactor:1})
    await call(() => until(() => pillAligned($('nav')) && pillAligned($('#sizeGroup')),'Segment resize'))
    await evalJS("click('nav [data-page=write]')")
    await send('Emulation.setDeviceMetricsOverride',{width:360,height:720,mobile:true,deviceScaleFactor:1})
    await call(() => until(() => pillAligned($('nav')) && pillAligned($('#polarity')),'Segment resize back'))
    async function swipe(selector,dx,dy,page,view) {
      const at = await call(async (target,dx) => {
        // Retargeting a pill cancels its previous transition.
        await settle()
        if (!$(target).closest('dialog')) $(target).scrollIntoView({block:'center'})
        const box = $(target).getBoundingClientRect()
        check(box.width && box.height,'Visible swipe target ' + target)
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
    await evalJS(`click('#language [lang=en]')`)
    await swipe('#quick',-164,0,'write')
    await call(() => until(() => $('#quick').scrollLeft > 0 || $('#quick').scrollWidth <= $('#quick').clientWidth,
      'All four actions fit or scroll horizontally'))
    await evalJS(`click('#language [lang=zh-CN]')`)
    await evalJS("click('[data-for=positive]'); click('[data-mode=chips]'); input('#positive .chip-box input','from ')")
    await swipe('#positive .tag-suggest',-128,0,'write')
    await call(() => until(() => $('#positive .tag-suggest').scrollLeft > 0,'Scroll tag choices'))
    await evalJS("input('#positive .chip-box input',''); click('[data-mode=text]'); click('[data-for=ai]'); scrollTo(0,0)")
    await evalJS("click('#chooseAI')")
    await swipe('#modelFilters',-145,0,'write')
    await call(() => check($('#modelFilters').childElementCount === 3,'No unconfigured providers in rail'))
    await swipe('#modelTitle',0,126,'write','#modelSwitcher')
    await call(() => until(() => !$('#modelSwitcher').open,'Dismiss switcher'))
    await evalJS("click('#openSystemPrompt')")
    await swipe('#systemPromptDialog > :first-child',0,245,'write','#systemPromptDialog')
    await call(() => until(() => !$('#systemPromptDialog').open,'Dismiss system prompts by dragging'))
    await evalJS("click('nav [data-page=studio]')")
    await swipe('#studioInput',-144,0,'studio')
    await swipe('#preview',-90,86,'studio')
    await swipe('#preview',-26,0,'studio','main')
    await swipe('#preview',-146,8,'write','main')
    await swipe('#polarity',-146,8,'params','main')
    await swipe('#sizeLabel',-146,8,'palette','main')
    await call(async () => {
      await until(() => pillAligned($('nav')) && pillAligned($('#sources')),'Navigation and style pill alignment')
      click('[data-source=references]')
      await until(() => pillAligned($('#sources')) && pillAligned($('#refSources')),'Reference pill alignment')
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
    await swipe('#gallery h1',-118,0,'gallery','main')
    await evalJS("click('.tile button'); click('#retouch'); click('[data-tool=inpaint]')")
    await swipe('#brushSize',-81,0,'edit')
    await swipe('#tools',140,0,'studio','main')
    await evalJS("click('nav [data-page=gallery]'); click('.tile button')")
    const tapTarget = await call(async () => {
      await settle()
      await $('#full').decode()
      const box = $('#full').getBoundingClientRect()
      const x=box.x+box.width/2, y=box.y+box.height/2
      check(document.elementFromPoint(x,y) === $('#full'),'Tap target: ' + document.elementFromPoint(x,y).id)
      return {x,y}
    })
    for (const type of ['mousePressed','mouseReleased']) {
      await send('Input.dispatchMouseEvent',{type,...tapTarget,button:'left',clickCount:1})
    }
    await call(() => until(() => $('#lightbox').open,'A trusted click on gallery art opens the viewer'))
    await evalJS("click('#lightbox [data-close]'); click('#detail [data-close]')")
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
    await call(prepareStyleViewer)
    await swipe('#pictures',-150,0,'palette','#pictures')
    assert.equal(await evalJS("$('#lightTitle').innerText"),'View Sun')
    await swipe('#pictures',150,0,'palette','#pictures')
    assert.equal(await evalJS("$('#lightTitle').innerText"),'View Moon')
    await swipe('#pictures',0,135,'palette','#lightbox')
    await call(() => until(() => !$('#lightbox').open,'Dismiss artist viewer'))
    t.diagnostic('Configured models: selection to updated layout max ' + await call(switchModels) + ' ms')
    await start('model-reload')
    await call(() => {
      click('nav [data-page=write]')
      click('#chooseAI')
      check($('#aiModel').textContent === 'gemini-2.5-flash' && $('#modelOptions [data-thinking=on]').ariaPressed === 'true' &&
        $('#modelOptions [data-effort=high]').ariaPressed === 'true' &&
        $('#aiInlineOptions [data-effort=high]').ariaPressed === 'true','Active model survives reload')
      check(document.querySelectorAll('[data-group=recent] [data-model]').length === 5,'History survives reload')
      click('[data-group=starred] [data-star="gpt-5-mini"]')
      check(!$('#modelList [data-group=starred]') && !JSON.parse(localStorage.modelStars).length,'Unpin after reload')
      click('[data-group=recent] [data-model="gpt-5-mini"]')
      click('#settings')
      click('#modelsTab')
      check($('#key').value === 'ai-offline','Restore isolated remembered provider')
      click('#forgetAI')
      check(JSON.parse(localStorage.provider).id === 'gemini' && !localStorage.providers.includes('ai-offline'),'Forget removes stored key and falls back')
    })
    assert.deepEqual(errors,[])
    t.diagnostic('Models: search, filters, pinned, five recent selections, refresh, settings, request, reload, forget')
    t.diagnostic('Touch: angle lock, rebound, excluded controls, five pages, gallery + artist swipes, lightbox and sheet dismissal')
    t.diagnostic('IndexedDB: empty library, CRUD, JSON, 5-slot mix, exact ×2, gallery to favorites, 4 refs +20, recent 12, reload')
  })
})

test('Chrome: import hidden metadata, reuse, undo blank canvas, organize offline and via a dedicated mock provider', async t => {
  const png = stealthPng({Comment:{
    model:'nai-diffusion-4-5-full', seed:0, steps:24, scale:6.5, sampler:'k_euler',
    v4_prompt:{caption:{base_caption:'lake, best quality', char_captions:[
      {name:'Aster',char_caption:'blue coat',centers:[{x:.24,y:.62}]},{name:'Fern',char_caption:'red hat'}
    ]}},
    v4_negative_prompt:{caption:{base_caption:'fog',char_captions:[{char_caption:'hood'},{char_caption:'gloves'}]}}
  }})
  await withChrome(async ({evalJS,send,url,errors}) => {
    const call = (fn,...args) => evalJS('('+fn+')(...'+JSON.stringify(args)+')')
    const resize = (width,height) => send('Emulation.setDeviceMetricsOverride',{width,height,mobile:true,deviceScaleFactor:1})
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'('+installMock+')("'+png.toString('base64')+'","'+
      zip([['output.png',8,png]]).toString('base64')+'")'})
    const open = async stage => {
      await send('Page.navigate',{url:url+'?'+stage})
      for (let i=0;i<200;i++) {
        await sleep(20)
        if (await evalJS('location.search === "?'+stage+'" && document.body?.dataset.ready')) return
        assert.deepEqual(errors,[])
      }
      assert.fail(stage+' launch')
    }
    await resize(360,780)
    await open('local')
    await call(async () => {
      const {getImage} = await import('./gallery-store.js')
      attach('#upload')
      await idle()
      check($('#toast').textContent.includes('含提示词信息 1 张') && !$('#viewImported').hidden,'Canvas import shortcut')
      const id = Number(localStorage.currentImageId)
      const {params} = await getImage(id)
      check(params.metaSource === 'stealth' && params.characters[1].negative === 'gloves','Persisted hidden data')
      click('#viewImported')
      const info = $('#metaSummary').innerText
      check($('#metaInfo').open && $('#metaBadge').textContent.includes('隐写') &&
        ['147 × 113','V4.5 Full','0.24','0.62','blue coat','hood','gloves','fog','Steps 24','Seed 0'].every(v => info.includes(v)),
        'Complete original metadata')
      const previous = [$('#width').value,$('#height').value,$('#model').value,$('#seed').value]
      click('#reuseWords')
      check($('#prompt').value === params.prompt && $('#undesired').value === 'fog' && $('#people').childElementCount === 2 &&
        previous.join() === [$('#width').value,$('#height').value,$('#model').value,$('#seed').value].join(),'Words only')
      click('nav [data-page=studio]')
      click('#viewImported')
      click('#reuse')
      check($('#width').value === '128' && $('#height').value === '128' && $('#steps').value === '24' &&
        $('#scale').value === '6.5' && $('#seed').value === '0' && $('#sampler').value === 'k_euler' &&
        $('#model').value === params.model && JSON.parse(localStorage.draft).characters[0].x === .24,'Aligned full draft')
      click('nav [data-page=studio]')
      click('#viewImported')
      click('#reuseAI')
      await idle()
      check(!$('#aiReference').hidden && $('#styleSummary').textContent.includes('red hat') &&
        !$('#aiAttachImage').checked && !$('#detachArtist img').hidden,'AI reference without implicit upload')
      input('#instruction','autumn')
      click('nav [data-page=studio]')
      check($('#studioInput').value === 'autumn','AI reference uses the instruction field')
      const saved = localStorage.draft
      let confirmations = 0
      window.confirm = () => {
        confirmations++
        return false
      }
      for (let i=0;i<2;i++) {
        click('#newCanvas')
        check(confirmations === 0 && localStorage.currentImageId === '' &&
          !$('#prompt').value && !$('#studioInput').value && $('#studioPolarity').value === 'positive' &&
          !$('#people').childElementCount && $('#aiReference').hidden,'New canvas starts with empty tags and zero confirm')
        click('#toastUndo')
        check(localStorage.currentImageId === String(id) && saved === localStorage.draft &&
          !$('#aiReference').hidden && $('#instruction').value === 'autumn' && $('#studioInput').value === 'autumn',
          'Restore image, prompts, input mode, cast and reference')
        await until(() => $('#photo').naturalWidth === 147,'Undo restores original')
      }
      click('nav [data-page=write]')
      click('#newPrompt')
      check(confirmations === 0 && !$('#prompt').value && !$('#instruction').value && $('#aiReference').hidden,'New draft clears immediately with zero confirm')
      click('#toastUndo')
      check(saved === localStorage.draft && $('#instruction').value === 'autumn','Undo restores draft from write tab')
      click('nav [data-page=gallery]')
      // Exercise the displayed thumbnail, not a lazy request still starting as its URL is revoked.
      await until(() => $('.tile .tile-delete') && $('.tile img').naturalWidth,'Gallery quick delete ready')
      const beforeDelete = $('#tiles').childElementCount
      click('.tile .tile-delete')
      await until(() => $('#tiles').childElementCount === beforeDelete - 1 && !$('#toast').hidden && $('#toastUndo'),'Quick delete removes immediately with undo')
      check(confirmations === 0,'Quick delete requires zero confirm')
      click('#toastUndo')
      await until(() => $('#tiles').childElementCount === beforeDelete && localStorage.currentImageId === String(id),'Quick delete undo restores tile and canvas')
      check((await (await import('./gallery-store.js')).getImageBlob(id)).size > 0,'Quick delete undo restores PNG blob')
      click('#galleryMulti')
      check(getComputedStyle($('.tile .tile-delete')).display === 'none','Quick delete hidden in multi-select')
      click('#galleryMulti')
      const files = new DataTransfer()
      const clean = await new Promise(resolve => document.createElement('canvas').toBlob(resolve))
      files.items.add(new File([clean],'plain.png',{type:'image/png'}))
      files.items.add(new File([await (await import('./gallery-store.js')).getImageBlob(id)],'study.png',{type:'image/png'}))
      $('#upload').files = files.files
      $('#upload').dispatchEvent(new Event('change'))
      await idle()
      check($('#toast').textContent.includes('已导入 2 张（含提示词信息 1 张）'),'Batch recognition count')
      click('#galleryOrganize')
      check(!$('#autoNameOnGenerate') && $('#namingNotice').textContent.includes('不调用 AI API'),'Manual, free by default')
      click('#namingMode [data-value=ai]')
      check($('#namingNotice').textContent.includes('尚未接入') && !$('#connectNaming').hidden &&
        $('#startOrganize').disabled,'No platform')
      click('#connectNaming')
      check($('#config').open,'One-step setup')
      click('#config [data-close]')
      click('#namingMode [data-value=local]')
      click('#startOrganize')
      await until(() => $('#stopOrganize').hidden,'Local batch')
      const row = await getImage(id)
      check(row.folder === 'Aster' && row.title.includes('Aster、Fern') && $('#folder [data-value=Aster] small').textContent === '2',
        'Multi-character title and one folder')
      await until(() => [...document.querySelectorAll('.tile img')].every(img => img.naturalWidth),
        'Organized thumbnails loaded before pagehide releases their blob URLs')
      localStorage.nai = 'offline'
      localStorage.autoNameOnGenerate = 'true'
      const main = {id:'gemini',model:'gemini-2.5-flash',baseUrl:'https://generativelanguage.googleapis.com/v1beta',
        key:'gemini-demo',protocol:'gemini'}
      localStorage.provider = JSON.stringify(main)
      localStorage.providers = JSON.stringify({gemini:main,openai:{id:'openai',model:'demo',key:'ai-offline',
        baseUrl:'https://api.openai.com/v1',protocol:'openai'}})
    })
    t.diagnostic('Imported, restored and organized in local mode')
    await open('provider')
    await call(async () => {
      const {getImage} = await import('./gallery-store.js')
      const original = ShangAndroid.httpRequest
      let count = 0
      ShangAndroid.httpRequest = (id,json) => {
        const {url,body} = JSON.parse(json)
        if (!url.endsWith('/chat/completions')) return original(id,json)
        check(JSON.parse(body).model === 'demo' && body.includes('data:image/jpeg;base64,') && !body.includes('gloves'),'Vision payload')
        count++
        if (count === 2) return
        const content = count === 4 ? 'I cannot help with this request.' :
          JSON.stringify({title:'Vision '+count,role:'Harbor'})
        window.__shangHttpCallback(id,JSON.stringify({status:200,body:JSON.stringify({choices:[{message:{content}}]})}))
      }
      click('nav [data-page=gallery]')
      await until(() => $('.tile'),'Reloaded images')
      click('#galleryOrganize')
      click('#namingMode [data-value=ai]')
      check($('#namingProviders').childElementCount === 2 && $('#namingNotice').textContent.includes('gemini-2.5-flash'),'Follow active provider')
      click('#namingProviders [data-value=openai]')
      check(localStorage.galleryNamingProviderId === 'openai' && JSON.parse(localStorage.provider).id === 'gemini' &&
        $('#namingNotice').textContent.includes('448px'),'Independent naming provider')
      click('#namingScope [data-value=all]')
      click('#startOrganize')
      await until(() => count === 2 && $('#organizeProgress').textContent.includes('2 / 3'),'Interruptible progress')
      click('#stopOrganize')
      await until(() => $('#stopOrganize').hidden,'Batch stopped')
      check((await getImage(1)).title === 'Vision 1' && (await getImage(2)).title === 'plain' && calls.cancel === 1,'Durable partial result')
      click('#namingScope [data-value=selected]')
      click('.tile button')
      click('#startOrganize')
      await until(() => $('#stopOrganize').hidden,'Selected mock AI batch')
      check((await getImage(3)).folder === 'Harbor' && $('.tile span').textContent === 'Vision 3','AI archive refreshed')
      click('nav [data-page=studio]')
      click('#run')
      await idle()
      click('nav [data-page=gallery]')
      await until(() => $('.tile[data-id="4"]'),'Generated archive')
      const generated = await getImage(4)
      check(localStorage.autoNameOnGenerate === 'true' && count === 3 && calls.llm === 0 &&
        generated.title.startsWith('生成图片 · ') && !generated.folder && generated.params.seed === 0,
        'Legacy preference ignored after reload, even with a dedicated AI provider')
      click('#namingScope [data-value=selected]')
      click('.tile[data-id="4"] button')
      click('#startOrganize')
      await until(() => $('#stopOrganize').hidden && $('#toast').textContent.includes('拒绝'),'Manual AI refusal handled')
      check(count === 4 && (await getImage(4)).title === generated.title,'Refusal leaves the original title intact')
      click('#namingMode [data-value=local]')
      click('nav [data-page=studio]')
      click('#run')
      await idle()
      click('nav [data-page=gallery]')
      await until(() => $('.tile[data-id="5"]'),'Second generated archive')
      const local = await getImage(5)
      check(count === 4 && !local.folder && local.title.startsWith('生成图片 · ') &&
        local.params.characters[0].name === 'Aster','No implicit local filing, original cast preserved')
      click('#namingMode [data-value=ai]')
    })
    t.diagnostic('Manual batches, stop and refusal verified; legacy auto-naming ignored in both modes')
    for (const [width,height] of [[360,780],[780,360]]) {
      await resize(width,height)
      for (const lang of ['zh-CN','en','ja']) for (const theme of ['light','dark']) {
        await call(async (lang,theme) => {
          click('#settings')
          click('#language [lang="'+lang+'"]')
          click('#config [data-close]')
          if (theme !== document.documentElement.dataset.theme) click('#theme')
          await fit('Naming '+lang+' '+theme)
          click('.tile button')
          $('#metaInfo').open = true
          await fit('Metadata '+lang+' '+theme)
          click('#detail [data-close]')
        },lang,theme)
        assert.deepEqual(errors,[])
      }
    }
    t.diagnostic('Organizer and metadata: both orientations × three languages × two themes')
  })
})

test('Chrome: one-shot shortcuts, DeepSeek preference and ten walkthrough panels in three languages', async () => {
  function setup() {
    localStorage.provider = JSON.stringify({id:'openai',protocol:'openai',model:'deepseek-chat',
      baseUrl:'https://api.openai.com/v1',key:'ai-offline'})
    // Only this isolated fixture tests the genuine first-launch path.
    if (location.search !== '?automation') Object.defineProperty(navigator,'webdriver',{value:false})
  }
  async function shortcuts() {
    check(!$('#walkthrough').open,'Webdriver does not trigger the tour')
    click('nav [data-page=write]')
    click('[data-for=ai]')
    click('#aiQuickFold')
    check($('#deepseekOptimization').checked,'DeepSeek default on')
    const armed = () => [...document.querySelectorAll('#quick .is-on[aria-pressed=true]')].map(b => b.dataset.ai).join()
    for (const mode of ['optimize','angle','style']) {
      const button = '[data-ai=' + mode + ']'
      click(button)
      check(armed() === mode && !$('#instruction').value && calls.llm === 0,'Toggle only: ' + mode)
      click(button)
      check(!armed() && $(button).ariaPressed === 'false','Toggle off: ' + mode)
    }
    click('[data-ai=optimize]')
    click('[data-ai=angle]')
    click('[data-ai=style]')
    check(armed() === 'optimize,angle,style' && !$('#instruction').value && !calls.llm,'Empty composer with three shortcuts')
    click('[data-ai=write]')
    await idle()
    check(calls.llm === 1 && calls.system.includes('V5: close each') && /Refine.*\nChoose.*\nChange/.test(calls.text) &&
      !armed() && !$('#instruction').value && $('#prompt').value === 'coast','Send built-ins, optimize and reset')
    click('#deepseekOptimization')
    input('#instruction','夜晚下雪')
    click('[data-ai=style]')
    check($('#instruction').value === '夜晚下雪','Keep the handwritten text')
    click('[data-ai=write]')
    await idle()
    check(calls.llm === 2 && !calls.system.includes('V5: close each') && calls.text.includes('夜晚下雪') &&
      calls.text.includes('never copy reference') && !armed(),'Send a supplementary request with DeepSeek disabled')
    click('[data-ai=angle]')
    click('#clearQuick')
    check(!armed() && $('#instruction').value === '夜晚下雪','Clear modes without clearing text')
    click('[data-ai=optimize]')
    click('[data-chat-mode=pure_chat]')
    click('[data-ai=style]')
    check(armed() === 'style' && calls.llm === 2,'Free Release accepts a new short intent')
    click('[data-ai=write]')
    await idle()
    check(calls.llm === 3 && !armed() && calls.text.startsWith('Change the art style.\n夜晚下雪') &&
      !calls.text.includes('never copy reference') && !calls.system.includes('Danbooru'),'Minimal free shortcut')
    click('[data-chat-mode=prompt]')
  }
  async function tour() {
    const overlay = $('#walkthrough')
    const key = key => overlay.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}))
    check(overlay.open && !$('#deepseekOptimization').checked,'First launch and persistent optimizer switch')
    const draft = $('#prompt').value
    const lang = document.documentElement.lang
    const labels = {'zh-CN':'🎯 能做什么|✅ 推荐|💡 提示',en:'🎯 Goal|✅ Try|💡 Tip',ja:'🎯 できること|✅ おすすめ|💡 ヒント'}
    const steps = [['studio','#preview'],['write','#aiChatMode,#quick'],['write','#polarity,#modes'],
      ['params','#model,#sizeGroup,#sizes'],['params','#stepPresets,#steps'],['params','#scale,#seed'],
      ['palette','#artistSites,#artistAuto,#openQuicktagBtn'],['gallery','#gallery .filters,#compare'],
      ['studio','#tourTools #tools,#tourTools #refBadge'],['params','#config #channels,#config #relayCheck']]
    const advanced = $('#advanced').open
    for (const [i,[tab,id]] of steps.entries()) {
      if (i === 1) key('ArrowRight')
      else if (i === 2) {
        key('Enter')
        key('ArrowLeft')
        check(overlay.dataset.step === '2' && !$('#ai').hidden,'Back to the real editor')
        click('#tourNext')
      } else if (i) click('#tourNext')
      await settle()
      const box = $('#tourCard').getBoundingClientRect(), ring = $('.tour-focus').getBoundingClientRect()
      const text = $('#tourTip').innerText
      check($('nav .active').dataset.page === tab && document.body.dataset.page === tab &&
        $('#tourCount').textContent === (i+1) + ' / 10','Walkthrough step ' + (i+1))
      const rows = [...document.querySelectorAll('#tourTip p')]
      check(rows.map(row => row.firstElementChild.innerText).join('|') === labels[lang] &&
        rows.every(row => row.offsetHeight && row.lastElementChild.innerText.trim()),'Three localized rows '+lang+' '+i)
      check(ring.width && ring.height && $('#tourTitle').textContent &&
        box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,'On-screen card ' + i)
      for (const selector of id.split(',')) {
        const r = $(selector).getBoundingClientRect()
        check(r.width && r.height && r.top >= ring.top-1 && r.left >= ring.left-1 && r.right <= ring.right+1 &&
          r.bottom <= ring.bottom+1,'Spotlight on '+selector+' '+lang)
        check(box.left >= r.right || box.right <= r.left || box.top >= r.bottom || box.bottom <= r.top,
          'Card clears '+selector+' '+lang)
      }
      if (i === 1) check(text.includes({'zh-CN':'自由释放',en:'Free Release',ja:'フリー解放'}[lang]),'Free Release')
      if (i === 3) check(['V5 Full','V4.5','1 MP'].every(word => text.includes(word)),'Models and cost limit')
      if (i === 4) check(text.includes('23–28') && $('#tourHint').innerText.includes('28'),'Paid steps')
      if (i === 5) {
        check(text.includes('5.0–6.5'),'Scale range')
        for (const control of ['steps','scale','sizeGroup','seed','sampler']) {
          const hint = document.getElementById($('#'+control).getAttribute('aria-describedby'))
          check(hint.offsetHeight && hint.innerText.trim() && hint.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(hint).lineHeight)),
            'Single-line parameter hint '+control)
        }
      }
      if (i === 6) check($('#artistSites').children.length === 5 && $('#codexAutoSave').offsetWidth,'Five sites and auto-save')
      if (i === 8) check($('[data-tool=director]').offsetWidth,'Reference and Director')
      if (i === 9) check($('#config').open && $('#config .tour-start').offsetWidth && $('#model').offsetWidth,'Settings and model')
    }
    click('#tourNext')
    check(!document.querySelector('dialog[open]') && document.body.dataset.page === 'studio' &&
      $('#prompt').value === draft && $('#edit #tools') && $('#badges #refBadge') && !calls.llm && !calls.catalog.length &&
      $('#relayUtilities #relayCheck') && $('#advanced').open === advanced &&
      localStorage.walkthrough === 'completed','Restore controls, without a catalog request or a new draft')
  }
  async function reopen() {
    check(!$('#walkthrough').open,'Completed state suppresses auto-start')
    click('#openGuide')
    click('#quickGuideDialog .tour-start')
    click('#tourNext')
    click('#tourSkip')
    check(!document.querySelector('dialog[open]') && document.body.dataset.page === 'studio' &&
      localStorage.walkthrough === 'skipped','Manual replay and skip')
    click('#settings')
    click('#config [data-tour-auto]')
    check(!localStorage.walkthrough && localStorage.autoWalkthrough === 'true','Rearm on next launch')
  }
  const png = portrait()
  await withChrome(async ({send,evalJS,errors,url}) => {
    await send('Page.addScriptToEvaluateOnNewDocument',{source:
      '(' + installMock + ')("' + png.toString('base64') + '","");(' + setup + ')()'})
    await send('Emulation.setDeviceMetricsOverride',{width:360,height:740,mobile:true,deviceScaleFactor:1})
    for (const [search,check] of [['automation',shortcuts],['first',tour],['done',reopen]]) {
      await send('Page.navigate',{url:url+'?'+search})
      for (let i=0;i<150 && !await evalJS('location.search === "?'+search+'" && document.body?.dataset.ready');i++) await sleep(20)
      assert.deepEqual(errors,[])
      await evalJS('(' + check + ')()')
    }
    await send('Page.navigate',{url})
    for (let i=0;i<150 && !await evalJS('!location.search && document.body?.dataset.ready');i++) await sleep(20)
    await evalJS(`check($('#walkthrough').open,'Rearmed')
      click('#tourNever')
      check(localStorage.autoWalkthrough === 'false' && !$('#walkthrough').open,'Never auto-open')
      click('#settings')
      click('#config .tour-start')
      check($('#walkthrough').open,'Manual start from Settings')
      $('#walkthrough').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))
      check(!document.querySelector('dialog[open]') && document.body.dataset.page === 'studio','Escape cleanup')`)
    for (const [lang,width,height] of [['en',320,568],['ja',812,375]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,mobile:true,deviceScaleFactor:1})
      await evalJS(`localStorage.language = '${lang}'`)
      await send('Page.navigate',{url:url+'?'+lang})
      for (let i=0;i<150 && !await evalJS('location.search === "?'+lang+'" && document.body?.dataset.ready');i++) await sleep(20)
      await evalJS(`$('#advanced').open = false
        click('#openGuide')
        click('#quickGuideDialog .tour-start')
        check(document.documentElement.lang === '${lang}','Tour language')
        ;(${tour})()`)
    }
    assert.deepEqual(errors,[])
  })
})

test('Chrome: delayed AI across tabs, single paid generation, cancellation and 2× editing', async t => {
  function arrange(double) {
    localStorage.nai = 'offline'
    localStorage.provider = JSON.stringify({id:'openai',protocol:'openai',model:'demo',
      baseUrl:'https://api.openai.com/v1',key:'ai-offline'})
    const respond = ShangAndroid.httpRequest
    calls.images = []
    calls.tools = []
    ShangAndroid.httpRequest = (id,json) => {
      const {url,body} = JSON.parse(json)
      const reply = body => window.__shangHttpCallback(id,JSON.stringify({status:200,body}))
      if (url.endsWith('/chat/completions')) {
        calls.answer = (prompt,count) => {
          const characters = Array.from({length:count},(_,i) => ({prompt:'scarf '+i,negative:'hat'}))
          const content = JSON.stringify({prompt,negative:'rain',characters})
          calls.answer = null
          reply(JSON.stringify({choices:[{message:{content}}]}))
        }
        return
      }
      if (url.endsWith('/generate-image')) {
        calls.images.push(JSON.parse(body))
        if (calls.hold) {
          check(!calls.release,'Only one image request in flight')
          calls.release = (status = 200) => {
            calls.release = null
            if (status === 200) respond(id,json)
            else window.__shangHttpCallback(id,JSON.stringify({status,body:'{}'}))
          }
          return
        }
      }
      if (url.endsWith('/upscale') || url.endsWith('/augment-image')) {
        calls.tools.push(new URL(url).pathname)
        if (url.endsWith('/upscale')) return reply(double)
      }
      respond(id,json)
    }
  }
  async function checkAuto() {
    await until(() => $('#balance span').textContent === '123','Offline Opus balance')
    click('nav [data-page=params]')
    click('#model [data-value=nai-diffusion-4-5-full]')
    for (const page of ['gallery','params','studio','edit','palette']) {
      const before = calls.images.length, src = $('#photo').src, id = localStorage.currentImageId
      click('nav [data-page=write]')
      click('[data-for=ai]')
      input('#instruction','draw '+page)
      const auto = page === 'params' || page === 'edit'
      if ($('#autoRun').checked !== auto) click('#autoRun')
      click(auto ? '[data-ai=write]' : '#run')
      await until(() => calls.answer,'Writing request held for '+page)
      if (page === 'params') input('#instruction','another description')
      click('nav [data-page='+(page === 'edit' ? 'studio' : page)+']')
      if (page === 'params') click('#stepPresets [data-step="50"]')
      if (page === 'edit') {
        click('#toEdit')
        input('#editPrompt','do not send')
      }
      check(document.body.dataset.page === page && !$('#cancel').hidden,'Changed tab while AI pending: '+page)
      calls.answer('coast '+page,page === 'palette' ? 7 : 1)
      await idle()
      const request = calls.images.at(-1)
      check(calls.images.length === before + 1 && request.action === 'generate' && request.input === 'coast '+page &&
        !request.parameters.image && request.parameters.steps === (page === 'gallery' ? 28 : 50),
        'Exactly one text-to-image submission after switch to '+page)
      if (page === 'palette') check(request.model === 'nai-diffusion-5-full' &&
        request.parameters.v4_prompt.caption.char_captions.length === 7,'Seven roles automatically switch to V5')
      await $('#photo').decode()
      check(document.body.dataset.page === 'studio' && $('#photo').offsetHeight && $('#photo').naturalHeight === 1216 &&
        $('#photo').src !== src && localStorage.currentImageId !== id && $('#aiLiveStatus').dataset.state === 'done',
        'New image replaces canvas after '+page)
      click('nav [data-page=gallery]')
      await until(() => $('.tile')?.dataset.id === localStorage.currentImageId,'New image is immediately in gallery')
    }
  }
  async function checkSingle() {
    const {listImages} = await import('./gallery-store.js')
    const {generationQuote} = await import('./novelai-client.js')
    click('nav [data-page=write]')
    click('#newPrompt')
    click('[data-for=positive]')
    input('#prompt','ocean')
    click('nav [data-page=params]')
    click('#stepPresets [data-step="50"]')
    input('#seed','100')
    const {cost} = generationQuote({width:832,height:1216,model:$('#model').value,steps:50},JSON.parse(localStorage.naiAccount))
    check(cost > 0 && $('#priceDetail').textContent.includes('超过 28 步'),'Paid step warning')
    for (const selector of ['#price','#priceDetail','#summary','#seeParams','#costRows']) {
      check($(selector).textContent.includes(cost+' 点'),selector+' shows single image cost '+cost)
    }
    calls.hold = true
    const previous = (await listImages()).length, start = calls.images.length
    click('#run')
    await until(() => calls.release,'Single image requested')
    click('#taskAlertStop')
    await idle()
    calls.release() // A late response after cancellation must not be archived.
    check(calls.cancel === 1 && $('#aiLiveStatus').dataset.state === 'stopped' &&
      (await listImages()).length === previous,'Single stop aborts the in-flight image')
    click('#run')
    await until(() => calls.release,'New single image request')
    calls.release(402)
    await idle()
    check($('#aiLiveStatus').dataset.state === 'error' && calls.images.length === start+2,'No automatic payment retry')
    calls.hold = false
    click('#retryTask')
    await idle()
    const rows = await listImages()
    check(calls.images.length === start+3 && calls.images.slice(start).every(({parameters:p}) =>
      p.seed === 100 && p.n_samples === 1 && p.steps === 50),'One explicit retry, fixed seed and 50 steps')
    check($('#taskAlert').dataset.state === 'done' && rows.length === previous+1 && rows[0].params.seed === 100 &&
      String(rows[0].id) === localStorage.currentImageId,'One completed image saved and shown')
    click('#toEdit')
    click('[data-tool=inpaint]')
    $('#mask').getContext('2d').fillRect(0,0,30,30)
    click('#run')
    await idle()
    check(calls.images.length === start+4 && calls.images.at(-1).parameters.mask,'Single inpaint with mask')
    click('[data-tool=director]')
    click('#directorType [data-value=sketch]')
    click('#run')
    await idle()
    click('#quickUpscale')
    click('#run')
    await idle()
    await $('#photo').decode()
    check(calls.tools.join() === '/ai/augment-image,/ai/upscale' && $('#photo').naturalWidth === 1664 &&
      $('#photo').naturalHeight === 2432,'Director and 2× each run just once')
  }
  const png = imagePng(832,1216)
  const archive = image => zip([['output.png',8,image]]).toString('base64')
  await withChrome(async ({send,evalJS,errors,url}) => {
    await send('Page.addScriptToEvaluateOnNewDocument',{source:
      '(' + installMock + ')("' + png.toString('base64') + '","' + archive(png) + '");(' + arrange + ')("' +
      archive(imagePng(1664,2432)) + '")'})
    await send('Emulation.setDeviceMetricsOverride',{width:360,height:720,mobile:true,deviceScaleFactor:1})
    await send('Page.navigate',{url})
    for (let i=0;i<150 && !await evalJS('document.body?.dataset.ready');i++) await sleep(20)
    assert.deepEqual(errors,[])
    await evalJS('(' + checkAuto + ')()')
    assert.deepEqual(errors,[])
    t.diagnostic('AI → image after gallery/settings/canvas/edit/inspiration switches; seven-role V5 promotion')
    await evalJS('(' + checkSingle + ')()')
    assert.deepEqual(errors,[])
    t.diagnostic('50 steps, stop during a single request, explicit retry; single inpaint, director and upscale jobs')
  })
})

test('Chrome: AI storyboard, precise sources, stop after current frame and resume without double billing', async t => {
  function arrange(archives) {
    localStorage.nai = 'offline'
    localStorage.provider = JSON.stringify({id:'openai',protocol:'openai',model:'gpt-5',effort:'low',
      baseUrl:'https://api.openai.com/v1',key:'ai-offline'})
    const respond = ShangAndroid.httpRequest
    calls.images = []
    ShangAndroid.httpRequest = (id,json) => {
      const {url,body} = JSON.parse(json)
      const reply = (status,body) => window.__shangHttpCallback(id,JSON.stringify({status,body}))
      if (url.endsWith('/chat/completions')) {
        calls.plan = JSON.parse(body)
        calls.answer = content => {
          calls.answer = null
          reply(200,JSON.stringify({choices:[{message:{content}}]}))
        }
      } else if (url.endsWith('/generate-image')) {
        check(!calls.release,'Only one frame in flight')
        calls.images.push(JSON.parse(body))
        calls.release = (index,status = 200) => {
          calls.release = null
          reply(status,status === 200 ? archives[index] : '{}')
        }
      } else respond(id,json)
    }
  }
  async function plan() {
    await until(() => $('#balance span').textContent === '123','Opus subscription')
    input('#seed','100')
    input('#prompt','artist:keel, red ribbon, 1.5::mist::')
    input('#undesired','{hail}')
    click('#addChar')
    input('#people [data-field=prompt] > input','[silver_hair]')
    input('#people [data-field=negative] > input','-2::glasses::')
    click('#sendFilter')
    click('#filterSettings')
    input('#rule-scenePositive','mist')
    input('#rule-characterNegative','glasses')
    click('[data-scope=draft]')
    input('#rule-sceneNegative','hail')
    input('#rule-characterPositive','silver hair')
    click('#filterSheet [data-close]')
    attach('#refImage')
    await until(() => $('#refCost').textContent.startsWith('+5'),'Attach paid main draft reference')
    click('nav [data-page=write]')
    click('#openSeries')
    check($('#seriesDialog').open && $('#seriesStyleLock').checked && $('#seriesInherit').checked &&
      !$('#seriesAttach').checked && !$('#seriesPreciseToggle').checked && $('#seriesRefOptions').hidden,
      'Style and character inheritance on; both reference modes off')
    click('#seriesImportStyle')
    check($('#seriesStyle').value.includes('artist:keel'),'Extract current artist')
    click('#seriesStyleLock')
    click('#seriesStyleLock')
    input('#seriesStyle','artist:keel, watercolor')
    input('#seriesStory','渡口出发，驶过桥下，穿过 mist 抵达港口')
    input('#seriesCount','3')
    click('#seriesPlan')
    await until(() => calls.answer,'AI planning requested')
    check(calls.plan.model === 'gpt-5' && calls.plan.reasoning_effort === 'low' &&
      typeof calls.plan.messages[1].content === 'string' && calls.plan.messages[1].content.includes('渡口') &&
      ['#aiLiveStatus','#taskAlert'].every(s => $(s).dataset.state === 'running'),'Current text-only AI settings and live progress')
    check(!/mist|hail|silver_hair|glasses/.test(JSON.stringify(calls.plan)) &&
      calls.plan.messages[1].content.includes('red ribbon'),'Filter all four regions plus story before AI planning')
    const frames = [
      {title:'启程',scene:'渡口远景',prompt:'ferry, wide shot',negative:'fog'},
      {title:'过桥',scene:'桥下仰视',prompt:'bridge, from below',characters:[{prompt:'blue eyes',negative:'hat'}]},
      {title:'抵达',scene:'港口俯瞰',prompt:'harbor, aerial view, watercolor'}
    ]
    calls.answer('```json\n' + JSON.stringify(frames) + '\n```')
    await idle()
    const cards = [...document.querySelectorAll('.series-card')]
    check(cards.length === 3 && cards.every((card,i) => card.offsetWidth && card.innerText.includes(frames[i].title) &&
      card.innerText.includes(frames[i].scene) && card.querySelector('.series-prompt').value.includes(frames[i].prompt.split(',')[0]) &&
      card.querySelector('.series-prompt').value.includes('1.5::mist::')),
      'Three editable, distinct AI shots')
    click('#taskAlertClose')
    input('.series-card:nth-child(2) .series-prompt','stone arch, low angle')
    input('.series-card:nth-child(2) .series-negative','glare')
    check($('#seriesQuote').textContent.includes('预计 0 点'),'Main draft reference excluded from default quote')
    click('#seriesPreciseToggle')
    click('#seriesRefSource [data-source=canvas]')
    check($('#seriesStart').disabled && $('#seriesDialog').innerText.includes('画布'),'No canvas: do not allow generation')
    click('#seriesRefSource [data-source=initial]')
    check($('#seriesRefType .active').dataset.type === 'character&style','Default precise type')
    check(!calls.images.length,'Planning and edits never start a paid request')
  }
  async function run(mode) {
    const {listImages,getImageBlob} = await import('./gallery-store.js')
    const {readPngMeta} = await import('./png-meta.js')
    const {prepareGeneration} = await import('./novelai-client.js')
    const stored = () => JSON.parse(localStorage.seriesDraft)
    const before = await listImages(), start = calls.images.length
    if (mode === 'off') click('#seriesPreciseToggle')
    else click('#seriesRefSource [data-source='+mode+']')
    const cost = mode === 'off' ? 0 : mode === 'canvas' ? 15 : 10
    for (const s of ['#seriesQuote','#seriesStart']) {
      const text = $(s).innerText
      check(text.includes('3 张') && text.includes('预计 '+cost+' 点') && (!cost || text.includes('+'+cost+' 点')),
        mode+' total on '+s+': '+text)
    }
    check($('#seriesBalance').innerText.includes(String(123-cost)),'Predicted balance for '+mode)
    click('#seriesStart')
    for (let i=0;i<3;i++) {
      await until(() => calls.release,mode+' request '+(i+1))
      const progress = '第 '+(i+1)+' / 3 张'
      for (const s of ['#taskAlert','#seriesStatus']) {
        check($(s).offsetWidth && $(s).innerText.includes(progress),s+' live progress '+progress)
      }
      if (mode === 'initial' && i === 0) {
        check($('#seriesStop').offsetWidth && $('#seriesStop').innerText.includes('停止后续'),'Visible stop control')
        click('#seriesStop')
        calls.release(i)
        await idle()
        const first = (await listImages())[0]
        check(calls.images.length === 1 && calls.cancel === 0 && stored().cards[0].imageId === first.id &&
          stored().cards[0].status === 'done','Stop after saving this frame, not mid-payment')
        click('#seriesDialog [data-close]')
        click('#openSeriesCanvas')
        check($('#seriesStart').innerText.includes('继续剩余') && $('#seriesStart').innerText.includes('第 2 张') &&
          $('#openSeriesCanvas').textContent.includes('3'),'Resume from frame two after reopening')
        click('#seriesStart')
      } else calls.release(i)
    }
    await idle()
    const sent = calls.images.slice(start), rows = await listImages()
    const shots = rows.slice(0,3).reverse()
    check(sent.length === 3 && new Set(sent.map(r => r.input)).size === 3 &&
      sent.map(r => r.parameters.seed).join() === '100,101,102','Three distinct requests and incremental seeds')
    check(rows.length === before.length+3 && stored().preciseRefMode === mode &&
      stored().cards.every((card,i) => card.status === 'done' && card.imageId === shots[i].id) &&
      !/blob:|data:image|iVBORw0KGgo/.test(localStorage.seriesDraft),'Persist gallery IDs only, no PNGs')
    check(sent[0].parameters.negative_prompt.includes('fog') && sent[1].parameters.negative_prompt.includes('glare') &&
      sent[1].parameters.v4_prompt.caption.char_captions[0].char_caption.includes('blue eyes'),'Frame negatives and cast')
    const referenceBytes = async row => {
      // Compare the exact privacy-stripped, aspect-bucketed PNG required by the API, not a metadata-bearing original.
      const reference = {image:await getImageBlob(row.id),type:'character&style',strength:.6,fidelity:1}
      const {parameters} = await prepareGeneration({...row.params,reference})
      return parameters.director_reference_images[0]
    }
    const refs = mode === 'canvas' ? [await referenceBytes(before[0])] : []
    if (mode === 'initial' || mode === 'previous') {
      refs.push(await referenceBytes(shots[0]),await referenceBytes(shots[1]))
      check(refs[0] !== refs[1],'Fixtures produce distinct normalized reference PNGs')
    }
    for (const [i,{input,parameters:p}] of sent.entries()) {
      check(input.includes(['ferry','stone arch','harbor'][i]) && input.includes('red ribbon') &&
        ['artist:keel','watercolor'].every(tag => input.split(tag).length === 2),'Locked style once and edited shot '+i)
      check(input.includes('1.5::mist::') && p.negative_prompt.includes('{hail}') &&
        p.v4_prompt.caption.char_captions[0].char_caption.includes('[silver_hair]') &&
        p.v4_negative_prompt.caption.char_captions[0].char_caption.includes('-2::glasses::'),
        'Four-region weighted restoration on frame '+i)
      const expected = mode === 'canvas' ? refs[0] : i ? refs[mode === 'initial' ? 0 : i-1] : undefined
      if (!expected) check(!p.director_reference_images && !p.reference_image_multiple,'No draft reference on '+mode+' '+i)
      else check(p.director_reference_images.length === 1 && p.director_reference_images[0] === expected &&
        p.director_reference_descriptions[0].caption.base_caption === 'character&style' &&
        p.director_reference_strength_values[0] === .6 && p.director_reference_secondary_strength_values[0] === 0,
        'Exact '+mode+' reference bytes and controls on frame '+i)
      const meta = await readPngMeta(await getImageBlob(shots[i].id))
      check(meta.seed === p.seed && meta.prompt === input && meta.negative === p.negative_prompt &&
        shots[i].title.includes((i+1)+'/3'),'Gallery title and PNG metadata for frame '+i)
    }
    await $('#photo').decode()
    check(String(shots[2].id) === localStorage.currentImageId && $('#photo').naturalHeight === 1216 &&
      $('#refCost').textContent.startsWith('+5'),'Latest canvas, main draft reference untouched')
    await until(() => [...document.querySelectorAll('.series-card[data-state=done] img')].filter(img => img.naturalWidth).length === 3,
      'Three completed thumbnails')
    check($('#taskAlert').offsetWidth && $('#taskAlert').dataset.state === 'done' &&
      $('#taskAlert').innerText.includes('连续出图已完成 · 共 3 张') && $('#seriesStart').innerText.includes('重新再跑') &&
      ['#taskAlertView','#taskAlertClose','#taskAlertMute'].every(s => $(s).offsetWidth),'Visible completion and explicit rerun')
    click('#taskAlertClose')
  }
  async function manualRetry() {
    const {listImages} = await import('./gallery-store.js')
    click('#openSeriesCanvas')
    const completed = JSON.stringify(JSON.parse(localStorage.seriesDraft).cards)
    for (const attach of [false,true]) {
      if (attach) click('#seriesAttach')
      click('#seriesPlan')
      await until(() => calls.answer,'Plan with a canvas available')
      const content = calls.plan.messages[1].content
      check(attach ? content[1].image_url.url.startsWith('data:image/jpeg;') : typeof content === 'string',
        'Send a canvas JPEG only after explicit opt-in')
      calls.answer('Sorry, I cannot help with this request.')
      await idle()
      check(completed === JSON.stringify(JSON.parse(localStorage.seriesDraft).cards),'Refusal preserves completed frames')
      click('#taskAlertClose')
    }
    input('#seed','')
    click('#seriesClear')
    input('#seriesStory','market, street level\nfield, high angle')
    click('#seriesSplit')
    click('.series-card [data-action=down]')
    check($('.series-prompt').value.startsWith('field'),'Manual reorder')
    click('#seriesStart')
    await until(() => calls.release,'Manual first frame')
    calls.release(0)
    await until(() => calls.release,'Manual second frame')
    calls.release(1,402)
    await idle()
    check(calls.images.length === 2 && $('#seriesStart').innerText.includes('继续剩余') &&
      $('.series-card[data-state=failed]') && (await listImages()).length === 13,'Failed payment preserves first frame, no automatic retry')
    click('#seriesStart')
    await until(() => calls.release,'Retry outstanding frame')
    calls.release(1)
    await idle()
    check(calls.images.length === 3 && calls.images[0].input.includes('field') &&
      calls.images[1].input === calls.images[2].input && calls.images[0].parameters.seed !== calls.images[1].parameters.seed &&
      (await listImages()).length === 14,'Random seeds; only failed frame resubmitted')
    click('#taskAlertClose')
    click('.series-card [data-action=rerun]')
    await until(() => calls.release,'Individual rerun')
    calls.release(2)
    await idle()
    check(calls.images.length === 4 && calls.images[3].input === calls.images[0].input &&
      (await listImages()).length === 15,'Individual rerun archives just the selected frame')
  }
  const png = imagePng(832,1216)
  const archives = [32,128,224].map(red => zip([['output.png',8,imagePng(832,1216,0,red)]]).toString('base64'))
  await withChrome(async ({send,evalJS,errors,url}) => {
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'(' + installMock + ')("' + png.toString('base64') +
      '");(' + arrange + ')(' + JSON.stringify(archives) + ')'})
    await send('Emulation.setDeviceMetricsOverride',{width:360,height:720,mobile:true,deviceScaleFactor:1})
    const load = async query => {
      await send('Page.navigate',{url:url+query})
      for (let i=0;i<150 && !await evalJS('location.search === "'+query+'" && document.body?.dataset.ready');i++) await sleep(20)
      assert.deepEqual(errors,[])
    }
    await load('?plan')
    await evalJS('(' + plan + ')()')
    for (const mode of ['initial','previous','canvas','off']) {
      await evalJS('(' + run + ')("' + mode + '")')
      assert.deepEqual(errors,[],mode)
      t.diagnostic(mode+': 3 unique submissions, exact reference PNGs, metadata, thumbnails and latest canvas')
    }
    await load('?restore')
    await evalJS(`(async () => {
      click('#openSeriesCanvas')
      await until(() => document.querySelectorAll('.series-card[data-state=done]').length === 3,'Reload completed storyboard')
      check($('.series-card:nth-child(2) .series-prompt').value === 'stone arch, low angle' &&
        !$('#seriesPreciseToggle').checked && !calls.images.length,'Edits restored without restarting a paid task')
      click('#seriesDialog [data-close]')
      click('nav [data-page=gallery]')
      await until(() => document.querySelectorAll('.tile').length === 12 &&
        $('.tile').dataset.id === localStorage.currentImageId,'All twelve completed frames in gallery, newest first')
      click('nav [data-page=studio]')
    })()`)
    await evalJS('(' + manualRetry + ')()')
    t.diagnostic('Reload, opt-in planning JPEG, refusal, manual reorder, interrupted payment, single-frame rerun')
    const anchor = await evalJS(`(async () => {
      click('#taskAlertView')
      click('#seriesMode [data-mode=novel]')
      input('#seriesNovel','风掠过芦苇。船驶向星空。')
      input('#seriesGuide','从近景切换到远景')
      click('#seriesAutoCount')
      click('#seriesAttach')
      click('#seriesPlan')
      await until(() => calls.answer,'Novel request')
      const text = calls.plan.messages[1].content
      check(text.includes('芦苇') && text.includes('切换到远景') && $('#seriesCount').disabled,'Novel guidance and automatic count')
      calls.answer(JSON.stringify({reason:'两个时间点',frames:['reeds, close-up','boat, stars, wide shot']}))
      await idle()
      check($('#seriesReason').innerText.includes('两个时间点') && document.querySelectorAll('.series-card').length === 2,'Automatic count reason')
      click('#taskAlertClose')
      click('#seriesPreciseToggle')
      click('#seriesRefSource [data-source=canvas]')
      click('#seriesRefType [data-type=style]')
      input('#seriesRefStrength','0.4')
      input('#seriesRefFidelity','0.75')
      const id = Number(localStorage.currentImageId)
      click('#seriesStart')
      await until(() => calls.release,'First canvas shot')
      click('#taskAlertStop')
      calls.release(0)
      await idle()
      const saved = JSON.parse(localStorage.seriesDraft)
      check(saved.cards[0].status === 'done' && saved.cards[1].status === 'pending' &&
        saved.checkpoint.canvasId === id && Number(localStorage.currentImageId) !== id,'Pin original canvas before reload')
      return id
    })()`)
    await load('?checkpoint')
    await evalJS(`(async () => {
      const {getImage,getImageBlob} = await import('./gallery-store.js')
      const {prepareGeneration} = await import('./novelai-client.js')
      const original = await getImage(${anchor})
      click('#openSeriesCanvas')
      click('#seriesRefSource [data-source=canvas]')
      check(!calls.images.length && $('#seriesStart').innerText.includes('第 2 张') &&
        $('#seriesQuote').innerText.includes('预计 5 点'),'Resume cost covers only the remaining frame')
      click('#seriesStart')
      await until(() => calls.release,'Resume after reload')
      const p = calls.images[0].parameters
      const reference = {image:await getImageBlob(original.id),type:'style',strength:.4,fidelity:.75}
      const expected = await prepareGeneration({...original.params,reference})
      check(p.director_reference_images[0] === expected.parameters.director_reference_images[0] &&
        p.director_reference_descriptions[0].caption.base_caption === 'style' &&
        p.director_reference_strength_values[0] === .4 && p.director_reference_secondary_strength_values[0] === .25,
        'Reload uses original canvas, chosen type and slider values')
      calls.release(1)
      await idle()
      check(calls.images.length === 1 && !JSON.parse(localStorage.seriesDraft).checkpoint,'Checkpoint cleared only after completion')
      click('#taskAlertView')
      click('.series-card [data-action=preview]')
      await until(() => $('#lightbox').open && $('#pictures img').naturalWidth,'Series thumbnail opens lightbox')
    })()`)
    t.diagnostic('Novel auto-count and rationale, frozen canvas across restart, type, sliders, reminder and thumbnail preview')
    assert.deepEqual(errors,[])
  })
})

test('Chrome: timeout after AI fill preserves both prompts and cast, direct retry sends only the image', async () => {
  function arrange() {
    localStorage.nai = 'offline'
    localStorage.provider = JSON.stringify({id:'openai',protocol:'openai',model:'demo',
      baseUrl:'https://api.openai.com/v1',key:'ai-offline'})
    const respond = ShangAndroid.httpRequest
    calls.posts = []
    calls.queries = 0
    ShangAndroid.httpRequest = (id,json) => {
      const {method,url} = JSON.parse(json)
      if (method === 'POST') calls.posts.push(new URL(url).pathname)
      const subscription = method === 'GET' && url.endsWith('/subscription')
      if ((subscription && ++calls.queries === 1) || (url.endsWith('/generate-image') && calls.posts.length === 2)) {
        window.__shangHttpCallback(id,JSON.stringify({error:'SocketTimeoutException: private',
          errorKind:'timeout',host:'image.novelai.net'}))
      } else respond(id,json)
    }
  }
  async function checkRetry() {
    await until(() => !$('#balanceHint').hidden,'Startup network diagnosis')
    check($('#balanceHint').textContent.includes('连接 image.novelai.net 超时') &&
      $('#price').textContent.includes('刷新余额后估算'),'Unknown account never shows a paid quote')
    click('#studioPolarity [data-value=ai]')
    input('#studioInput','autumn coast')
    check($('#instruction').value === 'autumn coast','Home instruction is the AI input')
    check($('#run span').textContent === 'AI 写词并生成','Canvas CTA uses pending writing request')
    click('#run')
    click('nav [data-page=gallery]')
    await idle()
    const text = $('#livePhase').textContent
    check($('#aiLiveStatus').dataset.state === 'error' && text.includes('AI 已成功填入提示词，生图时遇到：') &&
      text.includes('连接 image.novelai.net 超时') && text.includes('代理') && !/private|Exception/.test(text),'Actionable timeout')
    check($('#retryTask').innerText.includes('直接重试生图') && $('#retryTask').offsetWidth &&
      $('#taskAlertRetry').innerText === $('#retryTask').innerText,'Direct retry button')
    const draft = JSON.parse(localStorage.draft)
    check(draft.prompt === 'coast' && $('#studioInput').value === draft.prompt &&
      draft.negative === 'rain' && draft.characters[0].prompt === 'red scarf' &&
      draft.characters[0].negative === 'hood' && $('#run span').textContent === '生成图片','Save all AI fields before generating')
    await fit('Network error actions')
    check(calls.posts.join() === '/v1/chat/completions,/ai/generate-image','No silent POST retry')
    click('#retryTask')
    await idle()
    check(calls.posts.join() === '/v1/chat/completions,/ai/generate-image,/ai/generate-image' &&
      calls.last.input === draft.prompt && calls.last.parameters.negative_prompt === draft.negative &&
      calls.last.parameters.v4_prompt.caption.char_captions[0].char_caption === draft.characters[0].prompt &&
      calls.last.parameters.v4_negative_prompt.caption.char_captions[0].char_caption === draft.characters[0].negative,
      'Retry only generation with filled data')
    await until(() => $('#balanceHint').hidden && $('#balance span').textContent === '123','Refresh balance after success')
    check($('#aiLiveStatus').dataset.state === 'done' && calls.queries === 2,'Done and archived')
    check(!$('#taskAlert').hidden && $('#taskAlert').dataset.state === 'done' &&
      $('#taskAlertTitle').textContent.includes('图片生成已完成'),'Prominent completion alert after generation')
    await fit('Generation completion alert')
    click('#taskAlertClose')
    check($('#taskAlert').hidden,'Dismiss completion alert freely')
    click('nav [data-page=write]')
    input('#instruction','moonlit harbor')
    click('[data-ai=write]')
    await idle()
    check(!$('#taskAlert').hidden && $('#taskAlert').dataset.state === 'done' &&
      $('#taskAlertTitle').textContent.includes('AI 写词已完成'),'Prominent completion alert after AI writing')
    await fit('AI write completion alert')
    click('#taskAlertView')
    check($('#taskAlert').hidden && !$('#positive').hidden,'View button jumps to written prompt and closes alert')
    click('#draftTools [data-alert-toggle]')
    check(localStorage.taskAlerts === 'false' && $('#taskAlerts').checked === false &&
      [...document.querySelectorAll('[data-alert-toggle]')].every(b => b.getAttribute('aria-pressed') === 'false' &&
        b.textContent.includes('关')),'Prominent toggle turns off task alerts everywhere')
    input('#instruction','quiet harbor')
    click('[data-ai=write]')
    await idle()
    check($('#taskAlert').hidden && $('#aiLiveStatus').dataset.state === 'done','Task alert suppressed when turned off')
    click('#draftTools [data-alert-toggle]')
    check(localStorage.taskAlerts === 'true' && $('#taskAlerts').checked === true &&
      [...document.querySelectorAll('[data-alert-toggle]')].every(b => b.getAttribute('aria-pressed') === 'true' &&
        b.textContent.includes('开')),'Re-enable task alerts cleanly')
  }
  const png = portrait()
  const archive = zip([['output.png',8,png]])
  await withChrome(async ({send,evalJS,errors,url}) => {
    await send('Page.addScriptToEvaluateOnNewDocument',{source:
      '(' + installMock + ')("' + png.toString('base64') + '","' + archive.toString('base64') + '");(' + arrange + ')()'})
    await send('Emulation.setDeviceMetricsOverride',{width:360,height:705,mobile:true,deviceScaleFactor:1})
    await send('Page.navigate',{url})
    for (let i=0;i<150 && !await evalJS('document.body?.dataset.ready');i++) await sleep(20)
    assert.deepEqual(errors,[])
    await evalJS('(' + checkRetry + ')()')
    assert.deepEqual(errors,[])
  })
})

test('Chrome: cached quote before startup GET, refresh, token replacement and clearing', async () => {
  function setupAccount() {
    localStorage.nai = 'offline'
    localStorage.naiAccount = JSON.stringify({anlas:27,opus:true,active:true,tier:3,usage:{isNegative:false},updatedAt:1})
    window.gets = []
    window.ShangAndroid = {
      setSystemBars() {},
      httpRequest(id,json) {
        const {url,method} = JSON.parse(json)
        if (!url.endsWith('/subscription') || method !== 'GET') throw Error('Unexpected request')
        gets.push(id)
      }
    }
    window.answerBalance = (i,n,spent) => window.__shangHttpCallback(gets[i],JSON.stringify({
      status:200,body:JSON.stringify({active:true,tier:3,usage:{isNegative:spent},
        trainingStepsLeft:{fixedTrainingStepsLeft:n,purchasedTrainingSteps:0}})
    }))
  }
  await withChrome(async ({send,evalJS,errors,url}) => {
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'(' + setupAccount + ')()'})
    await send('Page.navigate',{url})
    for (let i=0;i<150 && !await evalJS('document.body?.dataset.ready');i++) await sleep(20)
    const state = () => evalJS(`[gets.length, document.querySelector('#balance span').innerText,
      document.querySelector('#price').textContent, document.querySelector('#run').disabled]`)
    assert.deepEqual(await state(),[1,'27','· 0 点 · V5 额度内',false])
    await evalJS('answerBalance(0,45,true)')
    assert.deepEqual(await state(),[1,'45','· 30 点 · V5 额度已耗尽',false])
    const cache = await evalJS('JSON.parse(localStorage.naiAccount)')
    assert.ok(cache.updatedAt > 1)
    assert.deepEqual({...cache,updatedAt:1},{anlas:45,active:true,opus:true,tier:3,usage:{isNegative:true},updatedAt:1})
    await evalJS(`document.getElementById('balance').click()
      document.getElementById('token').value='replacement'
      document.getElementById('credentials').requestSubmit()
      answerBalance(2,66,false)`)
    await evalJS('answerBalance(1,99,true)')
    assert.deepEqual(await state(),[3,'66','· 0 点 · V5 额度内',false])
    assert.equal(await evalJS('JSON.parse(localStorage.naiAccount).anlas'),66)
    await evalJS(`document.getElementById('token').value=''
      document.getElementById('credentials').requestSubmit()`)
    assert.equal(await evalJS('!localStorage.naiAccount && !localStorage.nai'),true)
    assert.deepEqual(await state(),[3,'—','· 刷新余额后估算',false])
    assert.deepEqual(errors,[])
  })
})

test('Chrome: quick sizes, gallery v2 upgrade, folders, batch actions and editable archives', async t => {
  const png = portrait()
  await withChrome(async ({send,evalJS,errors,url}) => {
    const call = fn => evalJS('(' + fn + ')()')
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'(' + installMock + ')("' + png.toString('base64') + '")'})
    await send('Emulation.setDeviceMetricsOverride',{width:360,height:720,mobile:true,deviceScaleFactor:1})
    async function load(id) {
      await send('Page.navigate',{url:url+'?case='+id})
      for (let i=0;i<150;i++) {
        await sleep(20)
        assert.deepEqual(errors,[])
        if (await evalJS('location.search === "?case='+id+'" && document.body?.dataset.ready')) return
      }
      assert.fail('Studio did not start: ' + id)
    }
    await load('legacy-v2')
    await call(async () => {
      const {generationQuote} = await import('./novelai-client.js')
      await until(() => $('#balance span').textContent === '123','Offline Opus balance')
      checkQuickRail()
      const size = () => $('#width').value + 'x' + $('#height').value
      const active = group => $(group+' .active[aria-pressed=true]')?.dataset.value
      for (const [width,height] of [[832,1216],[1216,832],[1024,1024],[1024,1536],[1088,1920]]) {
        const value = width+'x'+height
        calls.haptic = ''
        click('#studioQuickSizes [data-width="'+width+'"][data-height="'+height+'"]')
        check(document.body.dataset.page === 'studio' && size() === value && calls.haptic === 'tick',
          'Quick choice without navigation: '+value)
        check(active('#studioQuickSizes') === value && active('#sizes') === value &&
          active('#sizeGroup') === (width === height ? 'square' : width > height ? 'landscape' : 'portrait'),
          'Parameter and canvas selections in sync: '+value)
        const {cost} = generationQuote({width,height,model:$('#model').value,steps:Number($('#steps').value)},
          JSON.parse(localStorage.naiAccount))
        check(!$('#cover').hidden && $('#caption').textContent.includes(width+' × '+height) &&
          $('#seeParams').textContent.includes(width+'×'+height) && Number($('#price').textContent.match(/\d+/)[0]) === cost,
          'Canvas and quote refreshed: '+value)
      }
      click('#quickSwap')
      check(size() === '1920x1088' && active('#sizes') === size() && !active('#studioQuickSizes') &&
        calls.haptic === 'tick','Swap to landscape wallpaper, no misleading chip')
      click('#moreSizes')
      check(document.body.dataset.page === 'params' && $('#sizes .active').offsetWidth,'Jump to visual presets')
      click('#sizes [data-value="1216x832"]')
      click('nav [data-page=studio]')
      check(active('#studioQuickSizes') === '1216x832','Parameter choice reflected on canvas')
      click('#quickSwap')
      await until(() => JSON.parse(localStorage.draft || '{}').width === 832,'Quick dimensions persisted')
    })
    await call(async () => {
      const {listFolders,getImage} = await import('./gallery-store.js')
      const counts = await listFolders()
      check(counts.get('Archive') === 3 && counts.get(null) === 27 && counts.get('') === 30 &&
        (await getImage(2)).favorite,'v2 image-only folders, counts and favorite survive v3')
      const ids = () => [...document.querySelectorAll('.tile')].map(tile => Number(tile.dataset.id))
      const cols = () => getComputedStyle($('#tiles')).gridTemplateColumns.split(' ').length
      click('nav [data-page=gallery]')
      await until(() => ids().length === 24,'First page of migrated rows')
      for (const [sort,first] of [['oldest',1],['latest',30],['name',2]]) {
        click('#gallerySort [data-sort='+sort+']')
        await until(() => !$('#tiles').hasAttribute('aria-busy') && ids()[0] === first,'Order: '+sort)
        check(localStorage.gallerySort === sort,'Persist sort: '+sort)
      }
      for (const n of [3,2,3]) {
        click('#galleryCols [data-cols="'+n+'"]')
        check(cols() === n && localStorage.galleryCols === String(n),'Density: '+n)
      }
      await fit('three columns')
      window.scrollTo(0,document.documentElement.scrollHeight)
      await until(() => ids().length === 30,'Second page ordered by title')
      check(ids().join() === [2,1,...Array.from({length:28},(_,i)=>i+3)].join(),'Stable pagination across identical titles')
      window.scrollTo(0,0)
      click('#manageFolders')
      input('#folderName','Trips')
      click('#createFolder')
      await until(() => $('#folder [data-value=Trips] small')?.textContent === '0','Empty folder in gallery rail')
      if ($('#folderManagerDialog').open) click('#folderManagerDialog [data-close]')
      click('#folder [data-value=Trips]')
      await until(() => !$('.tile') && !$('#empty').hidden,'Select a new empty folder')
      click('#folder [data-value=""]')
      await until(() => $('.tile[data-id="2"]'),'Back to all images')
      click('.tile[data-id="2"] button')
      await until(() => $('#full').naturalHeight === 1216,'Migrated original decodes')
      check($('#detailPrompt').value === 'lake' && $('#detailNegative').value === 'fog','Initial archive fields')
      click('#folders [data-value=Trips]')
      check($('#group').value === 'Trips','Pick a folder from the chips')
      input('#group','Leaf')
      input('#title','Canvas sample')
      input('#detailPrompt','sunlit lake, sky')
      input('#detailNegative','clouds, snow')
      click('#update')
      await idle()
      await until(() => !$('#detail').open && $('#folder [data-value=Leaf] small')?.textContent === '1',
        'Archive save creates a new folder')
      const row = await getImage(2)
      check(row.params.seed === 2 && row.params.characters[0].negative === 'coat' && row.favorite,
        'Archive editing preserves seed, cast and favorite')
    })
    await load('gallery-reload')
    await call(async () => {
      const {listFolders,listImages,getImage} = await import('./gallery-store.js')
      const tile = id => '.tile[data-id="'+id+'"] button'
      const folder = name => '[data-folder-name="'+name+'"]'
      const action = (name,kind) => click(folder(name)+' [data-folder-action='+kind+']')
      const selectPair = async () => {
        await until(() => $(tile(1)) && $(tile(2)) && !$('#tiles').hasAttribute('aria-busy'),'Two gallery items')
        click('#galleryMulti')
        click(tile(2))
        click(tile(1))
        click(tile(1))
        check($('#batchCount').textContent.includes('1') && !$('#detail').open,'Selection toggles, never opens detail')
        click(tile(1))
        check($('#batchCount').textContent.includes('2'),'Selected two pictures')
      }
      const manager = async name => {
        if (!$('#folderManagerDialog').open) click('#manageFolders')
        await until(() => $(folder(name)),'Manage '+name)
      }
      click('nav [data-page=gallery]')
      await until(() => $(tile(2)),'Reload sorted gallery')
      check($('.tile').dataset.id === '2' && getComputedStyle($('#tiles')).gridTemplateColumns.split(' ').length === 3 &&
        (await listFolders()).get('Trips') === 0,'Sort, density and empty folder survive reload')
      input('#prompt','daybreak')
      click(tile(2))
      await until(() => $('#full').naturalHeight === 1216,'Reloaded original')
      check($('#title').value === 'Canvas sample' && $('#group').value === 'Leaf' &&
        $('#detailPrompt').value === 'sunlit lake, sky' && $('#detailNegative').value === 'clouds, snow',
        'Reload archived title, folder and both prompts')
      click('#setRef')
      await idle()
      check($('#refOptions .reference-card'),'Set a gallery image as an active reference')
      click('#setMain')
      await until(() => document.body.dataset.page === 'studio' && localStorage.currentImageId === '2' &&
        $('#photo').naturalHeight === 1216,'Set gallery image as canvas')
      check($('#prompt').value === 'daybreak' && !$('#undesired').value,'Setting the canvas does not replace the draft')
      click('nav [data-page=gallery]')
      click(tile(2))
      await until(() => $('#full').naturalHeight === 1216,'Original ready to reuse')
      click('#reuse')
      check($('#prompt').value === 'sunlit lake, sky' && $('#undesired').value === 'clouds, snow','Reuse edited archive')
      click('nav [data-page=gallery]')
      await selectPair()
      click('#batchMove')
      await until(() => $('#folderPicker').open,'Batch move targets')
      await fit('folder picker')
      click('#folderPicker [data-target-folder=Trips]')
      await idle()
      await until(() => $('#folder [data-value=Trips] small')?.textContent === '2','Moved two pictures')
      await manager('Trips')
      action('Trips','rename')
      input(folder('Trips')+' input','Treks')
      action('Trips','rename')
      await idle()
      await until(() => $('#folder [data-value=Treks] small')?.textContent === '2','Folder rename')
      check(!(await listFolders()).has('Trips') && (await getImage(2)).folder === 'Treks','Rename updates image records')
      await manager('Treks')
      action('Treks','merge')
      await until(() => $('#folderPicker').open,'Folder merge targets')
      click('#folderPicker [data-target-folder=Archive]')
      await idle()
      await until(() => $('#folderManagerDialog').open,'Back to the folder manager')
      await until(() => $('#folder [data-value=Archive] small')?.textContent === '3','Merge into a nonempty folder')
      check(!(await listFolders()).has('Treks') && (await getImage(1)).folder === 'Archive','Merged label removed')
      await manager('Archive')
      window.confirm = () => true
      action('Archive','delete')
      await idle()
      await until(() => !$('#folder [data-value=Archive]'),'Remove folder label')
      if ($('#folderManagerDialog').open) click('#folderManagerDialog [data-close]')
      check((await listFolders()).get(null) === 30 && (await listImages()).every(r=>r.folder===''),
        'Delete folder, keep all images as unfiled')
      click('#folder [data-value=""]')
      input('#query','Study')
      await until(() => $('.tile span')?.textContent === 'Study' && !$('#tiles').hasAttribute('aria-busy'),'Filtered gallery')
      check(document.querySelectorAll('.tile').length === 24,'One page mounted before selecting all')
      click('#galleryMulti')
      click('#batchAll')
      await idle()
      await until(() => $('#batchCount').textContent.includes('28'),'Select all filtered rows beyond the first page')
      click('#batchFavorite')
      await idle()
      await until(() => $('.tile button.starred'),'Batch favorite')
      check((await listImages()).every(r => r.favorite === (r.id !== 1)),'Only filtered images were starred')
      input('#query','')
      await selectPair()
      const saves = []
      ShangAndroid.saveToGalleryAsync = (id,filename,data) => {
        saves.push({filename,bytes:atob(data)})
        window.__shangActionCallback(id,JSON.stringify({ok:true}))
      }
      click('#batchSave')
      await idle()
      check(saves.length === 2 && new Set(saves.map(row=>row.filename)).size === 2 &&
        saves.every(({filename,bytes})=>!filename.includes('Canvas sample') && bytes.startsWith('\x89PNG') &&
          !bytes.includes('Comment') && !bytes.includes('masterpiece')),'Batch saves stripped images with neutral names')
      let confirmations = 0
      window.confirm = () => ++confirmations === 2
      click('#batchDelete')
      await idle()
      check(confirmations === 1 && (await listFolders()).get('') === 30,'Reject batch deletion')
      click('#batchDelete')
      await idle()
      await until(() => !$(tile(2)) && localStorage.currentImageId === '30','Deleting selected canvas frames newest remaining picture')
      check(confirmations === 2 && (await listFolders()).get('') === 28 && !(await getImage(1)) && !(await getImage(2)),
        'Confirmed batch deletes selected metadata only')
      const db = await readIDB(indexedDB.open('NovelAI-Shang'))
      const keys = await readIDB(db.transaction('blobs').objectStore('blobs').getAllKeys())
      db.close()
      check(keys.length === 28 && !keys.includes(1) && !keys.includes(2),'Confirmed batch deletes matching original blobs')
    })
    assert.deepEqual(errors,[])
    t.diagnostic('v2 → v3, dual-view sizing, 30 rows, two-page name order, empty folders, edited prompts, safe bulk operations')
  })
})

test('Chrome: rotate the live canvas and draft through both landscape workspaces', async t => {
  const sizes = [[720,360],[844,390],[932,430]]
  async function checkLandscape(lang,theme) {
    if (theme !== document.documentElement.dataset.theme) click('#theme')
    click('#settings')
    click('#language [lang="' + lang + '"]')
    click('#config [data-close]')
    await until(() => $('#write').offsetWidth,'Landscape defaults to writing beside the canvas')
    checkQuickRail()
    await fitSeries()
    const rect = selector => $(selector).getBoundingClientRect()
    for (const page of ['studio','write','params','palette','gallery','edit']) {
      click(page === 'edit' ? '#toEdit' : 'nav [data-page=' + page + ']')
      await fit('landscape ' + page)
      const left = rect('#studio'), right = rect('#workspace')
      const share = left.width / (left.width + right.width)
      check(document.body.dataset.page === page && !$('#studioComposer').offsetWidth &&
        left.right < right.left && share >= .50 && share <= .55 &&
        [...$('#workspace').children].filter(el => el.offsetWidth).map(el => el.id).join() ===
          (page === 'studio' ? 'write' : page),'Two independent panels on ' + page)
      for (const el of document.querySelectorAll('.bar>*,nav,#studio,#workspace,#run')) {
        const box = el.getBoundingClientRect()
        if (box.width) check(box.left >= 24 && box.right <= innerWidth - 16,'Landscape safe areas: ' + (el.id || el.className))
      }
      check(left.top >= rect('.bar').bottom && left.bottom <= rect('footer').top &&
        rect('#exportBar').bottom <= left.bottom + 1 && rect('#mediaBar').height > 0 &&
        $('#photo').naturalHeight === 1216,'Canvas and controls visible beside ' + page)
      for (const pane of [$('#studio'),$('#workspace')]) {
        check(pane.scrollWidth <= pane.clientWidth,page + ' clips ' + pane.id)
      }
      if (page === 'params') {
        const top = rect('#photo').top
        $('#workspace').scrollTop = 150
        check($('#workspace').scrollTop > 0 && rect('#photo').top === top,'Independent parameter scrolling')
        await checkGenerationControls()
      }
      if (page === 'gallery') {
        await fitGallery()
        click('.tile button')
        await until(() => $('#full').naturalHeight === 1216,'Landscape detail image')
        await fit('landscape detail')
        click('#detail [data-close]')
      }
    }
    click('#backStudio')
    check($('#instruction').value === 'sunlit lake' && window.canvasId === localStorage.currentImageId,
      'Draft and image preserved across rotations')
  }
  const png = portrait()
  await withChrome(async ({send,evalJS,errors,url}) => {
    const call = (fn,...args) => evalJS('(' + fn + ')(...' + JSON.stringify(args) + ')')
    const resize = (width,height) => send('Emulation.setDeviceMetricsOverride',{width,height,mobile:true,deviceScaleFactor:1})
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'(' + installMock + ')("' + png.toString('base64') + '")'})
    await resize(390,844)
    await send('Page.navigate',{url})
    for (let i=0;i<150 && !await evalJS('document.body?.dataset.ready');i++) await sleep(20)
    for (const [width,height] of sizes) {
      await resize(width,height)
      await call(async () => {
        await until(() => $('#write').offsetWidth,'Two panels on empty canvas')
        for (const theme of ['light','dark']) for (const lang of ['zh-CN','en','ja']) {
          if (theme !== document.documentElement.dataset.theme) click('#theme')
          click('#language [lang="' + lang + '"]')
          check(!$('#cover').hidden && !$('#studioComposer').offsetWidth && $('#run').offsetHeight &&
            $('#run').getBoundingClientRect().bottom <= innerHeight &&
            document.documentElement.scrollWidth <= innerWidth &&
            ['#studio','#workspace'].every(s => $(s).scrollWidth <= $(s).clientWidth),
            'Empty landscape canvas fits: ' + [innerWidth,lang,theme])
        }
      })
    }
    await resize(390,844)
    await call(async () => {
      await until(() => $('#studioComposer').offsetWidth,'Portrait composer restored')
      attach('#upload')
      await idle()
      await $('#photo').decode()
      window.canvasId = localStorage.currentImageId
      click('nav [data-page=write]')
      input('#instruction','sunlit lake')
      click('nav [data-page=studio]')
    })
    for (const [width,height] of sizes) {
      await resize(width,height)
      await send('Emulation.setSafeAreaInsetsOverride',{insets:{left:24,right:16}})
      for (const theme of ['light','dark']) {
        for (const lang of ['zh-CN','en','ja']) {
          await call(checkLandscape,lang,theme)
          assert.deepEqual(errors,[])
          t.diagnostic(width + '×' + height + ' · ' + theme + ' · ' + lang + ': empty + image, two panels, 44px parameters and series, 0 JS errors, 0 horizontal overflow, 0 native selects')
        }
      }
      await send('Emulation.setSafeAreaInsetsOverride',{insets:{}})
      await resize(390,844)
      await call(async () => {
        await until(() => !$('#workspace').offsetWidth,'Single canvas after rotating back')
        check($('#photo').naturalHeight === 1216 && $('#instruction').value === 'sunlit lake','Portrait recovery')
      })
    }
    assert.deepEqual(errors,[])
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
        await settle()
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
    t.diagnostic('IndexedDB v1 → v3: preserved metadata and PNG, resized WebP, sync bridge and deletion verified')
    const payload = {ai_chat_mode:'strict',ai_fixed_instructions_v1:'示例 · Lake',ai_strict_instructions_v1:'例 · Forest',
      ai_free_instructions_v1:'Free · clouds'}
    await call(checkSystemPrompts,payload)
    let previous = payload.ai_chat_mode
    let total = 0
    for (const [width,height] of [[360,720],[430,932],[390,844]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,mobile:true,deviceScaleFactor:1})
      for (const theme of ['light','dark']) {
        for (const lang of ['zh-CN','en','ja']) {
          const label = [width + '×' + height,theme,lang].join(' · ')
          await navigate(++total)
          assert.deepEqual(await evalJS('[innerWidth,innerHeight]'),[width,height])
          if (total > 1) assert.equal(await evalJS('$("#preview").dataset.bg'),'gray')
          assert.equal(await evalJS("$('#aiChatMode .active').dataset.chatMode"),previous,'Restore mode after reload')
          const mode = {'zh-CN':'prompt',en:'strict',ja:'pure_chat'}[lang]
          await call(setup,lang,theme,total === 1,mode)
          previous = mode
          await call(checkMaterials,theme,false)
          if (lang === 'zh-CN') {
            await send('Emulation.setSafeAreaInsetsOverride',{insets:{top:24,bottom:32}})
            for (const [name,value] of [['prefers-reduced-transparency','reduce'],['prefers-contrast','more']]) {
              await send('Emulation.setEmulatedMedia',{features:[{name,value},{name:'prefers-reduced-motion',value:'reduce'}]})
              await call(checkMaterials,theme,true)
            }
            await send('Emulation.setEmulatedMedia',{features:[]})
            await call(() => {
              click('nav [data-page=params]')
              window.scrollTo(0,document.documentElement.scrollHeight)
              const rect = selector => $(selector).getBoundingClientRect()
              check(rect('.bar').top >= 24 && rect('nav').bottom <= innerHeight - 32,'System insets')
              check(rect('#seed').bottom < rect('#run').top,'Last field clears the generation dock')
              click('nav [data-page=write]')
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
          await call(afterPaint,payload,mode)
          assert.deepEqual(errors,[],label)
          t.diagnostic(label + ': empty + image with composer and run visible, 44px parameters and series, 0 JS errors, 0 horizontal overflow, 0 native selects, 0 brush pointermove rect reads')
        }
      }
    }
    assert.equal(total,18)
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

test('Edit a generated large image: matching base and mask, repeat and resume, no silent full redraw', async () => {
  function init(){
    localStorage.nai='offline'
    window.events=[]
    window.confirms=[]
    window.confirm=text=>{confirms.push(text);return true}
    window.ShangAndroid={
      setSystemBars(){},haptic(){},confirmOtaReady(){},cancelRequest(){},
      httpRequest(id,raw){
        const {url,body}=JSON.parse(raw)
        const reply=data=>queueMicrotask(()=>window.__shangHttpCallback(id,JSON.stringify({status:200,body:data})))
        if(url.endsWith('/subscription'))return reply(JSON.stringify({tier:3,active:true,usage:{isNegative:false},trainingStepsLeft:{fixedTrainingStepsLeft:20,purchasedTrainingSteps:3}}))
        if(!url.endsWith('/generate-image'))throw Error('Unexpected HTTP operation in mock')
        const {action,input,parameters:p}=JSON.parse(body)
        const dim=encoded=>{
          if(!encoded)return ''
          const bytes=Uint8Array.from(atob(encoded.slice(0,40)),c=>c.charCodeAt(0))
          const v=new DataView(bytes.buffer)
          return v.getUint32(16)+'x'+v.getUint32(20)
        }
        events.push({action,text:input,size:p.width+'x'+p.height,base:dim(p.image),mask:dim(p.mask),seed:p.seed,scale:p.scale})
        const c=document.createElement('canvas')
        c.width=action==='generate'?1024:p.width;c.height=action==='generate'?1536:p.height
        const ctx=c.getContext('2d')
        ctx.fillStyle=action==='generate'?'#efab45':'#6677aa'
        ctx.fillRect(0,0,c.width,c.height)
        reply(c.toDataURL().split(',')[1])
      }
    }
  }
  async function check(){
    const $=id=>document.getElementById(id)
    const click=id=>$(id).click()
    const tool=x=>document.querySelector('[data-tool="'+x+'"]').click()
    const input=(id,v)=>{$(id).value=v;$(id).dispatchEvent(new Event('input',{bubbles:true}))}
    const idle=async()=>{
      for(let i=0;i<300;i++){
        await new Promise(r=>setTimeout(r,20))
        if(!$('run').hasAttribute('aria-busy'))return
      }
      throw Error('Task timeout')
    }
    const run=async()=>{click('run');await idle()}
    const ok={}
    input('prompt','blue sky')
    input('width',1024);input('height',1536)
    await run()
    ok.initial=events[0]?.action==='generate'&&$('photo').naturalWidth===1024
    click('toEdit')
    await new Promise(r=>setTimeout(r,450))
    const tools=$('tools').getBoundingClientRect()
    ok.tools=tools.top>=0&&tools.bottom<=document.querySelector('footer').getBoundingClientRect().top&&
      $('tools').contains(document.elementFromPoint(tools.left+tools.width*.4,tools.top+tools.height*.5))
    input('editPrompt','green sky')
    const confirmBefore=confirms.length
    tool('inpaint')
    await run()
    ok.empty=confirms.length===confirmBefore+1&&events.length===1&&$('mask').hidden&&$('editPrompt').value==='green sky'
    tool('inpaint')
    $('mask').getContext('2d').fillRect(50,50,32,32)
    click('eraser')
    await run()
    const patch=events.at(-1)
    ok.patch=patch?.action==='infill'&&patch.base==='832x1216'&&patch.mask===patch.base&&patch.text==='green sky'&&$('photo').naturalWidth===832
    ok.brush=$('brush').classList.contains('active')
    click('backStudio');click('quickUpscale');click('backStudio')
    input('prompt','')
    click('toEdit')
    ok.reenter=!$('painting').hidden&&$('editPrompt').value==='green sky'
    tool('image');input('editPrompt','moon')
    $('width').value='997'
    const n=events.length
    await run()
    ok.hiddenSize=events.length===n+1&&events.at(-1).action==='img2img'&&!events.at(-1).mask
    $('width').value='832';$('scale').value='5.25'
    const n2=events.length
    await run()
    ok.cfg=events.length===n2+1&&events.at(-1).scale===5.25
    return {ok,events:events.map(x=>[x.action,x.size,x.base,x.mask]),dialogCount:confirms.length}
  }
  await withChrome(async({url,send,evalJS:js,errors})=>{
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,mobile:true,deviceScaleFactor:1})
    await send('Emulation.setTouchEmulationEnabled',{enabled:true})
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'('+init+')()'})
    await send('Page.navigate',{url})
    for(let i=0;i<150&&!await js('document.body?.dataset.ready==="true"');i++)await sleep(35)
    assert.equal(await js('document.body?.dataset.ready'), 'true')
    const result=await js('('+check+')()')

    assert.deepEqual(errors,[])
    assert.ok(Object.values(result.ok).every(Boolean),JSON.stringify(result))
  })
})
