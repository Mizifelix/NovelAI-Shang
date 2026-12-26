import { initArtists } from './artist-store.js'
import { initReferences } from './reference-store.js'
import { installGestures } from './gestures.js'
import { t, translate } from './i18n.js'
import { icon } from './icons.js'
import { mountTags } from './tag-chips.js'
import { installBrush } from './paint.js'
import { base64 } from './http.js'
import { readPngMeta, writePngMeta } from './png-meta.js'
import {
  addImage, deleteImage, listFolders, listImages, saveImage,
  getImageBlob, originalUrl, releaseOriginal
} from './gallery-store.js'
import { askAI, nameImage, PRESETS, PROTOCOLS, testProvider } from './ai-client.js'
import { initModelSwitcher } from './model-switcher.js'
import {
  MODELS, SAMPLERS, EMOTIONS, subscription, generate, generationQuote, isV5, characterLimit,
  director, directorQuote, upscale, upscaleQuote
} from './novelai-client.js'

const $ = id => document.getElementById(id)
const all = selector => [...document.querySelectorAll(selector)]
const el = (tag, text) => {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  return node
}
const active = (selector, target) => {
  const buttons = all(selector)
  for (const item of buttons) {
    item.classList.toggle('active', item === target)
    item.setAttribute('aria-pressed', item === target)
  }
}
const options = (id, items) => {
  for (const [value, label] of Object.entries(items)) $(id).add(new Option(label, value))
}

let timer
function notify(message) {
  clearTimeout(timer)
  const node = $('toast')
  ;(document.querySelector('dialog[open]') || document.body).append(node)
  node.textContent = message
  node.hidden = false
  timer = setTimeout(() => node.hidden = true, 3200)
}

// Report errors at the UI boundary. Only one paid operation can run at a time.
let task
async function work(fn) {
  if (task) return notify(t('working'))
  task = new AbortController()
  const cancel = $('cancel')
  ;(document.querySelector('dialog[open]') || document.body).append(cancel)
  cancel.textContent = t('working') + ' · ' + t('cancel')
  cancel.hidden = false
  $('run').disabled = true
  try {
    await fn(task.signal)
  } catch (error) {
    if (error.name !== 'AbortError') notify(error.message === 'Empty mask' ? t('drawFirst') : error.message)
  } finally {
    task = null
    cancel.hidden = true
    $('run').disabled = false
  }
}
$('cancel').onclick = () => task.abort()

let token = localStorage.getItem('nai') || ''
let provider = JSON.parse(localStorage.getItem('provider'))
let opus = false
let usage
let page = 'write'
let choosingImage = false
let tool = 'inpaint'
let characters = []
let current = null
let detail
let chips = false
let localPrompt = false
let studioPage
const editors = all('.editor-area').map(node => mountTags(node, t, icon))
const castEditors = new WeakMap()
const resetMask = installBrush($('mask'))
const sample = { width:1200, height:620 }
const sizes = [[832,1216], [1024,1024], [1216,832]]

function setTheme(theme) {
  document.documentElement.dataset.theme = theme
  localStorage.setItem('theme', theme)
  const dark = theme === 'dark'
  active('#themes button', document.querySelector('#themes [data-theme="' + theme + '"]'))
  icon($('theme').firstElementChild, dark ? 'sun' : 'moon')
  document.querySelector('meta[name=theme-color]').content = dark ? '#09090B' : '#F6F6F7'
  window.ShangAndroid?.setSystemBars(dark)
}
$('theme').onclick = () => setTheme(localStorage.theme === 'dark' ? 'light' : 'dark')
for (const button of all('#themes button')) button.onclick = () => setTheme(button.dataset.theme)
function powerSave(enabled) {
  $('powerSave').checked = enabled
  document.documentElement.classList.toggle('power-save', enabled)
}
$('powerSave').onchange = e => {
  powerSave(e.target.checked)
  localStorage.setItem('powerSave', e.target.checked)
}
for (const type of ['focusin','focusout']) document.addEventListener(type, e => {
  if (e.target.matches('input,textarea')) document.documentElement.classList.toggle('typing', type === 'focusin')
})
function setLanguage(lang) {
  localStorage.setItem('language', lang)
  document.documentElement.lang = lang
  active('#language button', document.querySelector('#language [lang="' + lang + '"]'))
  translate()
  artists.translate()
  refs.translate()
  updateBadges()
  showProvider()
  if ($('config').open) presetLabel()
  if (choosingImage) $('gallery').querySelector('h1').textContent = t('change')
  for (const opt of $('emotion').options) opt.textContent = t('emotion_' + opt.value)
  renderCast()
  editors.forEach(show => show(chips))
  updateCounts()
  refreshTool()
  if ($('folder').options.length) $('folder').options[0].textContent = t('all')
  for (const star of all('.tile button:last-child')) star.title = t('favorites')
}
for (const button of all('#language button')) button.onclick = () => setLanguage(button.lang)

function background(bg) {
  $('preview').dataset.bg = bg
  localStorage.setItem('background', bg)
  active('#backgrounds button', document.querySelector('#backgrounds [data-bg="' + bg + '"]'))
}
for (const button of all('#backgrounds button')) button.onclick = () => background(button.dataset.bg)
for (const button of all('[data-close]')) button.onclick = () => button.closest('dialog').close()
window.__shangHandleBack = () => {
  const modal = document.querySelector('dialog[open]')
  if (modal) modal.close()
  else if (page !== 'write') showPage('write')
  else return false
  return true
}

const pages = all('nav button').map(tab => tab.dataset.page)
function turnPage(step) {
  const target = pages[pages.indexOf(page) + step]
  if (!target) return false
  showPage(target)
  return true
}
function showPage(name) {
  if (page === name) return window.scrollTo(0,0)
  if (page === 'gallery') {
    choosingImage = false
    $('gallery').removeAttribute('data-choosing')
    $('gallery').querySelector('h1').textContent = t('library')
  }
  $(page).hidden = true
  page = document.body.dataset.page = name
  $(page).hidden = false
  if (page === 'palette' && !$('references').hidden) refs.refreshGallery().catch(e => notify(e.message))
  active('nav button', document.querySelector('nav [data-page="' + name + '"]'))
  const visible = name === 'write' || name === 'edit'
  $('run').hidden = $('studio').hidden = !visible
  document.documentElement.classList.toggle('has-run', visible)
  if (name === 'edit' && !localPrompt) $('editPrompt').value = $('prompt').value
  if (name === 'gallery' && galleryDirty) refreshGallery().catch(error => notify(error.message))
  if (visible) {
    if (page !== studioPage) refreshStudio()
    if (previewPending) loadPhoto().catch(error => notify(error.message))
  }
  window.scrollTo(0,0)
}
for (const tab of all('nav button')) tab.onclick = () => showPage(tab.dataset.page)
$('toEdit').onclick = () => showPage('edit')
$('chooseBase').onclick = $('changeImage').onclick = () => {
  const create = page === 'write'
  const picker = $('picker')
  picker.querySelector('h2').textContent = t(create ? 'importBase' : 'change')
  picker.querySelector('[data-import] span').textContent = t(create ? 'baseImage' : 'pickPhoto')
  $('pickReference').hidden = !create
  $('fromGallery').hidden = create
  picker.showModal()
}
$('pickReference').onclick = () => {
  $('picker').close()
  $('refBadge').click()
  $('addRef').click()
}
$('fromGallery').onclick = () => {
  $('picker').close()
  if (compare) $('compare').click()
  choosingImage = true
  $('gallery').dataset.choosing = ''
  $('gallery').querySelector('h1').textContent = t('change')
  showPage('gallery')
}

function openSettings() {
  $('token').value = token
  $('status').hidden = false
  $('remember').checked = !!localStorage.nai
  selectProvider(provider?.id || 'deepseek')
  $('config').showModal()
  $('config').scrollTop = 0
}
$('settings').onclick = $('balance').onclick = openSettings
$('token').oninput = () => { $('status').hidden = $('token').value.trim() !== token }
function showBalance(status) {
  opus = !!status?.opus
  usage = status?.usage
  $('balance').lastElementChild.textContent = status
    ? Intl.NumberFormat('en', { notation:'compact' }).format(status.anlas) : '—'
  $('status').textContent = status ? status.anlas + ' Anlas' + (opus ? ' · Opus' : '') : ''
  $('status').hidden = false
  $('balance').title = $('status').textContent || 'Anlas'
  refreshPrice()
}
async function balance(signal) {
  showBalance(await subscription(token, signal))
}
$('credentials').onsubmit = e => {
  e.preventDefault()
  const candidate = $('token').value.trim()
  const remember = $('remember').checked
  work(async signal => {
    const status = candidate ? await subscription(candidate, signal) : null
    token = candidate
    if (remember && token) localStorage.setItem('nai', token)
    else localStorage.removeItem('nai')
    showBalance(status)
  })
}

for (const button of all('#polarity button')) button.onclick = () => {
  active('#polarity button', button)
  for (const area of all('.pane')) area.hidden = area.id !== button.dataset.for
  $('modes').hidden = !$('ai').hidden
}
for (const button of all('#modes button')) button.onclick = () => {
  active('#modes button', button)
  chips = button.dataset.mode === 'chips'
  editors.forEach(show => show(chips))
  for (const character of characters) {
    for (const editor of castEditors.get(character)) editor.show(chips)
  }
}
$('editPrompt').oninput = () => { localPrompt = true }

function layout() {
  const w = Number($('width').value), h = Number($('height').value)
  $('positions').style.aspectRatio = w + '/' + h
  $('positions').style.width = 'min(calc(100% - 36px),' + (300 * w / h) + 'px)'
  all('#sizes button').forEach((button, i) =>
    button.classList.toggle('active', w === sizes[i][0] && h === sizes[i][1]))
  refreshPrice()
}
for (const [width,height] of sizes) {
  const button = el('button')
  const shape = el('b')
  shape.style.width = width / 55 + 'px'
  shape.style.height = height / 55 + 'px'
  button.append(shape, width + ' × ' + height)
  button.onclick = () => {
    $('width').value = width
    $('height').value = height
    layout()
    scheduleDraft()
  }
  $('sizes').append(button)
}
options('model', MODELS)
options('sampler', SAMPLERS)
for (const id of EMOTIONS) $('emotion').add(new Option(id,id))
$('write').oninput = e => {
  const field = e.target
  if (field.matches('[type=range]')) field.nextElementSibling.value = field.value
  if (field.closest('#advanced')) refreshPrice()
  if (!field.closest('#ai')) scheduleDraft(e)
}
$('write').onchange = e => {
  if (e.target.matches('textarea[hidden], [data-field]>input[hidden]')) scheduleDraft()
}

function characterEditor(character, field) {
  const root = el('div')
  root.dataset.field = field
  const input = el('input')
  input.dataset.p = field === 'prompt' ? 'charPrompt' : 'charNegative'
  input.placeholder = t(input.dataset.p)
  input.value = character[field] ?? ''
  input.oninput = input.onchange = () => { character[field] = input.value }
  root.append(input)
  return { root, show:mountTags(root,t,icon) }
}

function renderCast() {
  const board = $('positions')
  board.replaceChildren()
  $('people').replaceChildren()
  $('count').textContent = characters.length
  for (const option of $('model').options) option.disabled = characters.length > characterLimit(option.value)
  board.hidden = $('dragHint').hidden = !characters.length
  characters.forEach((character, i) => {
    const row = el('div')
    row.append(el('strong', i + 1))
    // Reuse both editors when adding/removing a neighbour, including temporarily muted tags.
    if (!castEditors.has(character)) {
      castEditors.set(character, ['prompt','negative'].map(field => characterEditor(character,field)))
    }
    for (const editor of castEditors.get(character)) {
      row.append(editor.root)
      editor.show(chips)
    }
    const remove = el('button')
    icon(remove,'close')
    remove.title = t('remove')
    remove.onclick = () => { characters.splice(i,1); renderCast(); scheduleDraft() }
    row.append(remove)
    $('people').append(row)

    const pin = el('button', i + 1)
    function place() {
      pin.style.left = character.x * 100 + '%'
      pin.style.top = character.y * 100 + '%'
      pin.title = character.x.toFixed(2) + ', ' + character.y.toFixed(2)
    }
    let rect
    pin.onpointerdown = e => {
      rect = board.getBoundingClientRect()
      pin.setPointerCapture(e.pointerId)
    }
    pin.onlostpointercapture = scheduleDraft
    pin.onpointermove = e => {
      if (!pin.hasPointerCapture(e.pointerId)) return
      const pos = n => Math.max(.03, Math.min(.97, Math.round(n * 100) / 100))
      character.x = pos((e.clientX - rect.left) / rect.width)
      character.y = pos((e.clientY - rect.top) / rect.height)
      place()
    }
    place()
    board.append(pin)
  })
}
const slots = Array.from({length:25}, (_,i) => [(i % 5 + .5) / 5, (Math.floor(i / 5) + .5) / 5])
const distance = ([x,y]) => (x - .5) ** 2 + (y - .5) ** 2
slots.sort((a,b) => distance(a) - distance(b))
$('addChar').onclick = () => {
  const limit = characterLimit($('model').value)
  if (characters.length >= limit) return notify(t('limit').replace('{n}',limit))
  const [x,y] = slots.find(([x,y]) => !characters.some(c => c.x === x && c.y === y))
  characters.push({ prompt:'', negative:'', x, y })
  renderCast()
  scheduleDraft()
}

function restore(params, showPrompt = true) {
  if (params.characters?.length > 22) return notify(t('limit').replace('{n}',22))
  $('prompt').value = params.prompt ?? ''
  $('undesired').value = params.negative ?? ''
  characters = (params.characters ?? []).map((c,i,rows) => {
    const [x,y] = rows.length > 6 ? slots[i] : [(i + 1) / (rows.length + 1), .5]
    return {x,y,...c}
  })
  for (const id of ['steps','scale','width','height','seed']) {
    if (id in params) $(id).value = params[id]
  }
  if (Object.hasOwn(MODELS,params.model)) $('model').value = params.model
  if (characters.length > characterLimit($('model').value)) {
    $('model').value = 'nai-diffusion-5-full'
    notify(t('castV5'))
  }
  if (Object.hasOwn(SAMPLERS,params.sampler)) $('sampler').value = params.sampler
  if (showPrompt) document.querySelector('[data-for=positive]').click()
  editors.forEach(show => show(chips,true))
  localPrompt = false
  renderCast()
  layout()
  showPage('write')
  scheduleDraft()
  return true
}

function dimensions(edit) {
  if (edit) {
    const {width,height} = current || sample
    const scale = Math.min(1, Math.sqrt(1048576 / (width * height)))
    const fit = n => Math.min(2048, Math.max(64, Math.round(n * scale / 64) * 64))
    return { width:fit(width), height:fit(height), strength:$('strength').value / 100,
      noise:tool === 'image' ? $('noise').value / 100 : 0 }
  }
  return { width:Number($('width').value), height:Number($('height').value) }
}
function draft(edit = page === 'edit') {
  return {
    model:$('model').value, sampler:$('sampler').value, seed:$('seed').value,
    prompt:$(edit ? 'editPrompt' : 'prompt').value.trim(), negative:$('undesired').value.trim(),
    characters:structuredClone(characters),
    steps:Number($('steps').value), scale:Number($('scale').value),
    ...dimensions(edit)
  }
}
let draftTimer
let sizeDirty = false
function scheduleDraft(event) {
  if (event?.target === $('width') || event?.target === $('height')) sizeDirty = true
  clearTimeout(draftTimer)
  draftTimer = setTimeout(flushDraft, 180)
}
function flushDraft() {
  if (!draftTimer) return
  clearTimeout(draftTimer)
  draftTimer = null
  const params = draft(false)
  if (draftStyle && !$('prompt').value.includes(draftStyle.text)) draftStyle = null
  params.prompt = $('prompt').value
  params.negative = $('undesired').value
  localStorage.setItem('draft', JSON.stringify(params))
  updateCounts()
  if (sizeDirty) layout()
  else refreshPrice()
  sizeDirty = false
}
function updateCounts() {
  for (const id of ['positive','negative']) {
    const text = $(id).querySelector('textarea').value
    const length = [...text].length
    const ascii = text.replace(/[^\x00-\x7f]/g, '').length
    $(id).title = length + ' ' + t('chars') + ' · ≈ ' + Math.ceil(length - ascii * .75) + ' tokens'
  }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) flushDraft() })
window.addEventListener('pagehide', flushDraft)
function directorOptions() {
  return {
    tool:$('directorType').value, emotion:$('emotion').value, saver:$('saver').checked,
    saveAll:$('saveAll').checked, defry:Number($('defry').value), prompt:$('directorPrompt').value
  }
}
let aiStyle, draftStyle
const refs = initReferences({ changed:refreshPrice, notify, exportJSON })
const artists = initArtists({ apply:applyStyle, notify, exportJSON })
function updateBadges() {
  const style = aiStyle || draftStyle
  const count = refs.count()
  $('artistBadge').lastElementChild.textContent = style ? style.name : t('artists')
  $('artistBadge').classList.toggle('active', !!style)
  $('refBadge').lastElementChild.textContent = t('refs') + (count ? ' · ' + count : '')
  $('refBadge').classList.toggle('active', count > 0)
  $('detachArtist').hidden = !aiStyle
  $('detachArtist').title = t('detach')
  if (aiStyle) $('detachArtist').querySelector('span').textContent = aiStyle.name
}
$('detachArtist').onclick = () => { aiStyle = null; updateBadges() }
function applyStyle(style, mode) {
  if (mode === 'ai') {
    aiStyle = style
    document.querySelector('[data-for=ai]').click()
    showPage('write')
  } else {
    if (mode === 'full') restore(style)
    else {
      let prompt = $('prompt').value
      if (mode === 'replace') {
        if (draftStyle) prompt = prompt.replace(draftStyle.text,'')
        prompt = prompt.split(',').map(tag => tag.trim())
          .filter(tag => tag && !/^(?:[\[\{]|-?[\d.]+::)*(?:artist:|by |@)/i.test(tag)).join(', ')
      }
      $('prompt').value = [prompt,style.text].filter(Boolean).join(', ')
      editors.forEach(show => show(chips))
      document.querySelector('[data-for=positive]').click()
      localPrompt = false
      scheduleDraft()
      showPage('write')
    }
    draftStyle = style
  }
  updateBadges()
}
for (const button of all('#sources button')) button.onclick = () => {
  active('#sources button', button)
  const reference = button.dataset.source === 'references'
  $('artists').hidden = reference
  $('references').hidden = !reference
  if (page !== 'palette') showPage('palette')
  else {
    if (reference) refs.refreshGallery().catch(e => notify(e.message))
    window.scrollTo(0,0)
  }
}
$('artistBadge').onclick = () => document.querySelector('[data-source=artists]').click()
$('refBadge').onclick = () => document.querySelector('[data-source=references]').click()

function refreshPrice() {
  const model = $('model').value
  const name = MODELS[model]
  const badge = name.split(' ')[0]
  if ($('modelBadge').textContent !== badge) $('modelBadge').textContent = badge
  const spec = $('width').value + ' × ' + $('height').value + ' · ' + name
  if ($('caption').textContent !== spec) $('caption').textContent = spec
  refs.syncModel()
  updateBadges()
  if ($('studio').hidden) {
    studioPage = null
    return
  }
  const {width,height} = current || sample
  const edit = page === 'edit'
  let q
  if (edit && tool === 'director') q = directorQuote(width,height,$('directorType').value,$('saver').checked,opus)
  else if (edit && tool === 'upscale') q = upscaleQuote(width,height,Number($('factor').value))
  else {
    const size = dimensions(edit)
    q = { ...size, ...generationQuote({
      ...size, model, steps:Number($('steps').value), image:edit, referenceCount:refs.count(), usage
    },opus) }
  }
  let quote = q.width + ' × ' + q.height + ' px'
  if (edit && tool === 'upscale') quote += ' · ' + q.cost + ' ' + t('calls')
  if (edit && tool === 'inpaint' && isV5(model) && refs.count()) quote += ' · ' + t('inpaintRef')
  let price = '· ' + q.cost + t('points')
  if (!edit) {
    const summary = name + ' · ' + q.width + '×' + q.height + ' · ' +
      $('steps').value + t('stepUnit') + ' ' + price
    if ($('summary').textContent !== summary) $('summary').textContent = summary
    if (q.note) price += ' · ' + t(q.note)
  }
  const label = edit && tool === 'director'
    ? $('directorType').selectedOptions[0].textContent : t(edit ? tool : 'generate')
  const action = $('run').querySelector('span')
  if ($('quote').textContent !== quote) $('quote').textContent = quote
  if ($('price').textContent !== price) $('price').textContent = price
  if (action.textContent !== label) action.textContent = label
}
const strengths = { inpaint:65, image:55 }
function selectStrength() {
  for (const button of all('[data-strength]')) {
    const match = button.dataset.strength === $('strength').value &&
      (!button.hasAttribute('data-noise') || button.dataset.noise === $('noise').value)
    button.classList.toggle('active', match)
  }
}
for (const button of all('[data-strength]')) button.onclick = () => {
  if (tool === 'image') $('noise').value = button.dataset.noise
  strengths[tool] = button.dataset.strength
  refreshTool()
}
function refreshTool() {
  const brush = tool === 'inpaint'
  $('strength').max = brush ? 100 : 99
  if (brush || tool === 'image') $('strength').value = strengths[tool]
  $('noiseRow').hidden = $('imagePresets').hidden = tool !== 'image'
  $('inpaintPresets').hidden = !brush
  $('editPrompt').placeholder = t(brush ? 'localPrompt' : 'prompt')
  selectStrength()
  $('painting').hidden = !(brush || tool === 'image')
  $('paintingTools').hidden = !brush
  $('painting').querySelector('p').hidden = !brush
  $('director').hidden = tool !== 'director'
  $('upscale').hidden = tool !== 'upscale'
  $('saveAllRow').hidden = $('directorType').value !== 'bg-removal'
  $('emotion').hidden = $('directorType').value !== 'emotion'
  $('directorExtra').hidden = !['colorize','emotion'].includes($('directorType').value)
  for (const range of all('#edit [type=range]')) range.nextElementSibling.value = range.value
  refreshStudio()
}
function refreshStudio() {
  studioPage = page
  $('mask').hidden = page !== 'edit' || tool !== 'inpaint'
  const edit = page === 'edit'
  $('changeImage').hidden = !edit
  $('toEdit').hidden = edit
  $('cover').hidden = !!current || edit
  $('preview').classList.toggle('empty', !current)
  for (const button of all('#mediaBar [data-out]')) button.disabled = !current
  refreshPrice()
}
for (const button of all('[data-tool]')) button.onclick = () => {
  tool = button.dataset.tool
  active('[data-tool]',button)
  refreshTool()
}
$('edit').oninput = e => {
  if (e.target.type === 'range') {
    e.target.nextElementSibling.value = e.target.value
    if (e.target.id === 'strength') {
      strengths[tool] = e.target.value
      refreshPrice()
    }
    selectStrength()
  } else if (e.target.matches('select,[type=checkbox]')) refreshTool()
}

let previewPending = false
function loadPhoto() {
  previewPending = false
  return showOriginal($('photo'),current)
}
function setImage(record) {
  current = record
  localPrompt = false
  const {width,height} = record || sample
  $('surface').style.setProperty('--ratio',width / height)
  $('photo').style.aspectRatio = width + '/' + height
  resetMask(width,height)
  refreshStudio()
  if (!record || !$('studio').hidden) return loadPhoto()
  clearOriginal($('photo'))
  previewPending = true
}
function rasterPNG(source, width, height) {
  const canvas = el('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d').drawImage(source, 0, 0, width, height)
  return new Promise((resolve,reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('PNG encoding failed')), 'image/png'))
}

$('run').onclick = () => work(runGeneration)
async function runGeneration(signal) {
  if (!token) return openSettings()
  const edit = page === 'edit'
  const params = draft()
  const action = edit ? tool : 'generate'
  if (['generate','image','inpaint'].includes(action) &&
    all('#advanced input').some(input => !input.validity.valid)) return notify(t('badSize'))
  if (!edit && !params.prompt && !characters.length) return notify(t('nothing'))
  if (action === 'upscale') {
    const {width,height} = current || sample
    const {cost} = upscaleQuote(width,height,Number($('factor').value))
    if (cost > 1 && !confirm(t('upConfirm') + '\n' + $('quote').textContent + ' · ' + $('price').textContent)) return
  }
  const image = edit ? (current ? await getImageBlob(current.id) : await rasterPNG($('photo'),sample.width,sample.height)) : undefined
  let results
  if (action === 'director') {
    params.director = directorOptions()
    results = await director(token, image, params.director, signal)
  } else if (action === 'upscale') {
    params.upscale = Number($('factor').value)
    results = await upscale(token, image, params.upscale, signal)
  } else {
    if (params.seed === '') params.seed = crypto.getRandomValues(new Uint32Array(1))[0]
    const mask = action === 'inpaint' ? $('mask') : undefined
    const reference = !edit || isV5(params.model) ? await refs.payload() : undefined
    results = await generate(token, { ...params, image, mask, reference }, signal)
  }
  let first
  for (const png of results) {
    const { blob, meta } = isV5(params.model) && !params.director && !params.upscale
      ? await writePngMeta(png,params)
      : { blob:png, meta:await readPngMeta(png) }
    const snapshot = action === 'director' || action === 'upscale'
      ? { ...current?.params, [action]:params[action] }
      : { ...params, action }
    const record = await addImage(blob, t(action) + ' · ' + new Date().toLocaleTimeString(), { ...snapshot, ...meta })
    galleryDirty = true
    first ??= record
  }
  await setImage(first)
  showPage(edit ? 'edit' : 'write')
  notify(t('saved'))
  await balance(signal)
}

// Probe only the selected provider, with no draft, images or NovelAI credentials.
const models = initModelSwitcher({
  provider, openAPI, notify, work,
  onChange(config) {
    provider = config
    showProvider()
  }
})
options('preset', Object.fromEntries(PRESETS.map(p => [p.id,p.label])))
options('protocol', Object.fromEntries(PROTOCOLS.map(id => [id,id.toUpperCase()])))
const popular = {
  deepseek:'DeepSeek', gemini:'Gemini', openai:'OpenAI', claude:'Claude', grok:'Grok',
  siliconflow:'', dashscope:'', ark:'', glm:'', kimi:'Kimi', openrouter:'OpenRouter', auto:''
}
for (const [id,label] of Object.entries(popular)) {
  const button = el('button',label)
  button.type = 'button'
  button.dataset.provider = id
  if (!label) button.dataset.i = id === 'auto' ? 'relay' : id
  button.onclick = () => {
    if ($('preset').value !== id) selectProvider(id)
  }
  $('providers').append(button)
}
function showProvider() {
  $('aiModel').textContent = provider?.model || t('keyFirst')
  showTestNote()
}
function showTestNote() {
  const model = $('modelName').value.trim()
  $('providerLabel').textContent = (model ? model + ' · ' : '') + t('testNote')
}
$('modelName').oninput = showTestNote
function presetLabel() {
  const preset = PRESETS[$('preset').selectedIndex]
  document.querySelector('.more span').textContent = Object.hasOwn(popular,preset.id)
    ? t('providers') : preset.label + ' ▾'
}
function showFields(p) {
  $('preset').value = p.id
  presetLabel()
  for (const button of all('[data-provider]')) {
    const match = button.dataset.provider === p.id
    button.classList.toggle('active', match)
    button.setAttribute('aria-pressed', match)
  }
  $('protocol').value = p.protocol
  $('modelName').value = p.model
  showTestNote()
  $('endpoint').value = p.baseUrl
  $('key').value = p.key || ''
  $('key').required = !!PRESETS[$('preset').selectedIndex].baseUrl
  $('headers').value = p.headers || ''
  $('rememberAI').checked = models.remembered(p.id)
  $('forgetAI').hidden = !models.get(p.id)
  $('apiAdvanced').open = !p.baseUrl || !p.model
}
function selectProvider(id) {
  showFields(models.get(id) || PRESETS.find(p => p.id === id))
}
function openAPI(preset) {
  openSettings()
  if (preset) showFields(preset)
  $('providerForm').scrollIntoView({block:'nearest'})
}
$('preset').onchange = e => selectProvider(e.target.value)
$('apiAdvanced').addEventListener('invalid', () => { $('apiAdvanced').open = true }, true)
$('forgetAI').onclick = () => {
  models.forget($('preset').value)
  selectProvider($('preset').value)
}
$('providerForm').onsubmit = e => {
  e.preventDefault()
  const config = {
    ...PRESETS[$('preset').selectedIndex], protocol:$('protocol').value, model:$('modelName').value.trim(),
    baseUrl:$('endpoint').value.trim(), key:$('key').value.trim(), headers:$('headers').value.trim()
  }
  const remember = $('rememberAI').checked
  work(async signal => {
    await testProvider(config,signal)
    models.connect(config, remember)
    $('config').close()
    notify(config.model)
  })
}

function ask(action,image) {
  if (!provider) return openAPI()
  let text = $('instruction').value.trim()
  if (!['write','reverse'].includes(action)) {
    const {prompt,negative,characters} = draft()
    if (prompt || characters.length) text += '\n' + JSON.stringify({ prompt, negative, characters })
  }
  if (aiStyle && action === 'write') {
    text += '\nStyle reference (preserve weights and repetitions): ' + aiStyle.text
    const {prompt, negative, characters} = aiStyle
    if (prompt !== aiStyle.text || negative || characters?.length) {
      text += '\nReference draft: ' + JSON.stringify({prompt, negative, characters})
    }
  }
  if (!image && !text) return notify(t('nothing'))
  const auto = action === 'write' && $('autoRun').checked
  if (auto && !token) return openSettings()
  const selectedModel = $('model').value
  work(async signal => {
    const answer = await askAI(provider,{action,text,image,signal})
    // A cast that forced an upgrade to V5 needs a new price review before billing.
    if (restore(answer) && auto && $('model').value === selectedModel) await runGeneration(signal)
  })
}
for (const button of all('[data-ai]')) button.onclick = () => ask(button.dataset.ai)
$('reverse').onclick = () => provider ? $('vision').click() : openAPI()
$('vision').onchange = e => {
  const [image] = e.target.files
  e.target.value = ''
  if (image) ask('reverse',image)
}

function autoName(record) {
  if (!record) return notify(t('noPhoto'))
  if (!provider) {
    $('detail').close()
    return openAPI()
  }
  work(async signal => {
    const title = await nameImage(provider, {
      image:await getImageBlob(record.id), prompt:record.params.prompt || '', lang:document.documentElement.lang, signal
    })
    record.title = title
    await updateRecord(record)
    if ($('detail').open) $('title').value = title
    notify(title)
  })
}
$('nameMain').onclick = () => autoName(current)
$('rename').onclick = () => autoName(detail)

// Only mounted views own original URLs. A late decode must never replace a newer selection.
const thumbUrlCache = new Map()
const previews = new WeakMap()
function thumbUrl(record) {
  if (!thumbUrlCache.has(record.id)) thumbUrlCache.set(record.id, URL.createObjectURL(record.thumb))
  return thumbUrlCache.get(record.id)
}
window.addEventListener('pagehide', e => {
  if (e.persisted) return
  for (const url of thumbUrlCache.values()) URL.revokeObjectURL(url)
  thumbUrlCache.clear()
  for (const img of all('#photo,#full,#pictures img')) clearOriginal(img)
})
function clearOriginal(img) {
  const old = previews.get(img)
  if (old?.url) releaseOriginal(old.id, old.url)
  if (old?.thumb) URL.revokeObjectURL(old.thumb)
  previews.delete(img)
  img.removeAttribute('src')
}
async function showOriginal(img, record) {
  clearOriginal(img)
  if (!record) {
    img.src = 'twilight.svg'
    return
  }
  const view = { id:record.id }
  // Newly generated photos need no permanent entry in the tile cache.
  if (!thumbUrlCache.has(record.id)) view.thumb = URL.createObjectURL(record.thumb)
  img.src = view.thumb || thumbUrlCache.get(record.id)
  previews.set(img, view)
  const url = await originalUrl(record.id)
  if (previews.get(img) !== view) return releaseOriginal(record.id, url)
  view.url = url
  const decoded = new Image()
  decoded.src = url
  try {
    await decoded.decode()
    if (previews.get(img) === view) img.src = url
  } catch (error) {
    if (previews.get(img) !== view) return // closed during decode
    releaseOriginal(record.id, url)
    previews.delete(img)
    throw error
  } finally {
    if (view.thumb) {
      URL.revokeObjectURL(view.thumb)
      delete view.thumb
    }
  }
}

let compare = false
let picked = []
let galleryDirty = true
let generation = 0
let before, matches, searchTimer
const batch = 24
const tiles = $('tiles')
const tail = el('div')
tiles.after(tail)
const more = new IntersectionObserver(entries => {
  if (entries.some(entry => entry.isIntersecting) && page === 'gallery' && !galleryDirty && !tiles.hasAttribute('aria-busy')) {
    renderGallery(true).catch(error => notify(error.message))
  }
}, { rootMargin:'240px 0px' })

async function updateFolders() {
  const folders = await listFolders()
  const folder = $('folder').value
  $('folder').replaceChildren(new Option(t('all'),''))
  $('folders').replaceChildren()
  for (const name of folders) {
    $('folder').add(new Option(name,name))
    $('folders').append(new Option(name,name))
  }
  if (folders.includes(folder)) $('folder').value = folder
  return folder !== $('folder').value
}
async function refreshGallery() {
  galleryDirty = false
  try {
    await updateFolders()
    await renderGallery()
  } catch (error) {
    galleryDirty = true
    throw error
  }
}
function filterImages() {
  const query = $('query').value.toLowerCase()
  const group = $('folder').value
  const favorites = $('favorites').classList.contains('active')
  return record => {
    if (favorites && !record.favorite || group && record.folder !== group) return false
    if (!query) return true
    const words = [record.title,record.params.prompt,record.params.negative,
      ...(record.params.characters || []).map(c => c.prompt)].join(' ')
    return words.toLowerCase().includes(query)
  }
}
function resetPicked() {
  picked = []
  for (const tile of tiles.querySelectorAll('.selected')) tile.classList.remove('selected')
}
const tileRecords = new WeakMap()
function createTile(record) {
  if (current?.id === record.id) current = record
  const tile = el('div')
  tileRecords.set(tile,record)
  tile.className = 'tile glass'
  tile.dataset.id = record.id
  tile.classList.toggle('selected',picked.some(item => item.id === record.id))
  const open = el('button')
  const thumb = el('img')
  thumb.loading = 'lazy'
  thumb.decoding = 'async'
  thumb.alt = ''
  thumb.src = thumbUrl(record)
  open.append(thumb,el('span',record.title))
  open.onclick = () => {
    if (choosingImage) return retouch(record)
    if (!compare) return inspect(record)
    const index = picked.findIndex(item => item.id === record.id)
    if (index >= 0) picked.splice(index,1)
    else picked.push(record)
    tile.classList.toggle('selected',index < 0)
    if (picked.length === 2) {
      lightbox('A / B',picked)
      resetPicked()
    }
  }
  const star = el('button')
  star.title = t('favorites')
  icon(star,'star')
  star.classList.toggle('starred',record.favorite)
  star.onclick = () => work(async () => {
    record.favorite = !record.favorite
    await updateRecord(record)
  })
  tile.append(open,star)
  return tile
}
async function renderGallery(append = false) {
  const version = ++generation
  more.disconnect()
  tiles.setAttribute('aria-busy','true')
  if (!append) {
    matches = filterImages()
    before = undefined
  }
  try {
    const rows = await listImages({ before, limit:batch, matches })
    if (version !== generation) return
    const fragment = document.createDocumentFragment()
    for (const row of rows) fragment.append(createTile(row))
    if (append) tiles.append(fragment)
    else {
      // Keep one page warm when filtering; release all other unmounted tiles.
      const keep = new Set(rows.map(row => row.id))
      for (let i = 0; i < Math.min(batch,tiles.childElementCount); i++) keep.add(Number(tiles.children[i].dataset.id))
      tiles.replaceChildren(fragment)
      for (const [id,url] of thumbUrlCache) {
        if (keep.has(id)) continue
        URL.revokeObjectURL(url)
        thumbUrlCache.delete(id)
      }
    }
    $('empty').hidden = !!tiles.childElementCount
    if (rows.length !== batch) before = undefined
    if (rows.length === batch) {
      before = rows.at(-1).id
      more.observe(tail)
    }
  } finally {
    if (version === generation) tiles.removeAttribute('aria-busy')
  }
}
function filterGallery() {
  clearTimeout(searchTimer)
  renderGallery().catch(error => notify(error.message))
}
$('query').oninput = () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(filterGallery,180)
}
$('folder').onchange = filterGallery
$('favorites').onclick = () => { $('favorites').classList.toggle('active'); filterGallery() }
$('compare').onclick = () => {
  compare = $('compare').classList.toggle('active')
  resetPicked()
  $('pickTwo').hidden = !compare
}
let enlarged
function lightbox(title,records) {
  enlarged = records.length === 1 ? records[0] : null
  $('lightTitle').textContent = title
  const images = records.map(record => {
    const img = el('img')
    showOriginal(img,record).catch(error => notify(error.message))
    return img
  })
  $('pictures').replaceChildren(...images)
  $('lightbox').showModal()
  $('lightbox').onclose = () => {
    images.forEach(clearOriginal)
    if (!$('lightbox').open) $('pictures').replaceChildren()
  }
}
$('expand').onclick = () => lightbox(current?.title || t('sample'),[current])
// Only the newly selected picture requests a full-resolution Blob.
function turnImage(step) {
  if ($('lightbox').open && enlarged) {
    const origin = enlarged
    const direction = step === 1 ? {before:origin.id} : {after:origin.id}
    listImages({...direction,limit:1}).then(([next]) => {
      if (!next || !$('lightbox').open || origin !== enlarged) return
      enlarged = next
      $('lightTitle').textContent = next.title
      return showOriginal($('pictures').firstElementChild,next)
    }).catch(e => notify(e.message))
    return true
  }
  if (!$('detail').open) return false
  const tile = tiles.querySelector('[data-id="' + detail.id + '"]')
  if (!tile) return false
  const adjacent = step === 1 ? tile.nextElementSibling : tile.previousElementSibling
  if (adjacent) {
    inspect(tileRecords.get(adjacent))
    return true
  }
  if (step === 1 && before === detail.id && !tiles.hasAttribute('aria-busy')) {
    const selected = detail
    renderGallery(true).then(() => {
      if ($('detail').open && detail === selected && tile.nextElementSibling) inspect(tileRecords.get(tile.nextElementSibling))
    }).catch(e => notify(e.message))
    return true
  }
  return false
}
$('saveArtist').onclick = () => {
  $('detail').close()
  artists.saveGallery(detail).catch(e => notify(e.message))
}
$('saveRef').onclick = () => work(async () => {
  await refs.saveGallery(detail)
  notify(t('saved'))
})
function inspect(record) {
  detail = record
  $('favorite').classList.toggle('starred',record.favorite)
  $('favorite').setAttribute('aria-pressed',record.favorite)
  showOriginal($('full'),record).catch(error => notify(error.message))
  $('title').value = record.title
  $('group').value = record.folder
  $('time').textContent = record.width + ' × ' + record.height + ' · ' + new Date(record.created).toLocaleString(document.documentElement.lang)
  if (!$('detail').open) $('detail').showModal()
  $('detail').scrollTop = 0
}
$('favorite').onclick = () => work(async () => {
  detail.favorite = !detail.favorite
  await updateRecord(detail)
  $('favorite').classList.toggle('starred',detail.favorite)
  $('favorite').setAttribute('aria-pressed',detail.favorite)
})
$('detail').onclose = () => {
  if ($('detail').open) return
  clearOriginal($('full'))
  $('detail').classList.remove('immersive')
  $('detailExpand').setAttribute('aria-pressed',false)
}
$('detailExpand').onclick = $('full').onclick = () => {
  const zoom = $('detail').classList.toggle('immersive')
  $('detailExpand').setAttribute('aria-pressed',zoom)
  $('detail').scrollTop = 0
}
async function updateRecord(record) {
  await saveImage(record)
  if (current?.id === record.id) current = record
  const tile = tiles.querySelector('[data-id="' + record.id + '"]')
  if (!tile) return
  if (!matches(record)) tile.remove()
  else {
    tile.querySelector('span').textContent = record.title
    tile.lastElementChild.classList.toggle('starred',record.favorite)
  }
  $('empty').hidden = !!tiles.childElementCount
}
$('update').onclick = () => work(async () => {
  const previous = detail.folder
  detail.title = $('title').value.trim()
  detail.folder = $('group').value.trim()
  await updateRecord(detail)
  if (previous !== detail.folder && await updateFolders()) await renderGallery()
  $('detail').close()
})
$('reuse').onclick = () => {
  if (!Object.keys(detail.params).length) return notify(t('noMeta'))
  $('detail').close()
  setImage(detail)
  restore(detail.params)
}
function retouch(record) {
  setImage(record)
  if (record.params.prompt !== undefined) restore(record.params)
  showPage('edit')
}
$('retouch').onclick = () => {
  $('detail').close()
  retouch(detail)
}
$('delete').onclick = () => {
  if (!confirm(t('removeConfirm'))) return
  work(async () => {
    const { id, folder } = detail
    await deleteImage(id)
    if (current?.id === id) await setImage(null)
    $('detail').close()
    resetPicked()
    URL.revokeObjectURL(thumbUrlCache.get(id))
    thumbUrlCache.delete(id)
    tiles.querySelector('[data-id="' + id + '"]')?.remove()
    $('empty').hidden = !!tiles.childElementCount
    if (folder && await updateFolders()) await renderGallery()
  })
}
for (const button of all('[data-import]')) button.onclick = () => {
  if ($('picker').open) $('picker').close()
  $('upload').click()
}
$('upload').onchange = e => {
  const files = [...e.target.files]
  e.target.value = ''
  work(async signal => {
    let last
    for (const file of files) {
      signal.throwIfAborted()
      let blob = file
      if (file.type !== 'image/png') {
        const image = await createImageBitmap(file)
        blob = await rasterPNG(image,image.width,image.height)
        image.close()
      }
      const params = await readPngMeta(blob)
      last = await addImage(blob,file.name.replace(/\.[^.]+$/, ''),params)
      galleryDirty = true
    }
    if (last) await setImage(last)
    if (last && page === 'edit') $('editPrompt').value = last.params.prompt || $('prompt').value
    if (page === 'gallery') await refreshGallery()
    notify(t('imported') + ' · ' + files.length)
  })
}
const actions = new Map()
let actionId = 0
window.__shangActionCallback = (id, json) => actions.get(id)(json)
async function nativeExport(method,filename,blob) {
  const bridge = window.ShangAndroid
  const data = await base64(blob)
  const asyncMethod = method + 'Async'
  if (!bridge[asyncMethod]) return bridge[method](filename,data)
  const id = String(++actionId)
  return new Promise(resolve => {
    actions.set(id,resolve)
    bridge[asyncMethod](id,filename,data)
  }).finally(() => actions.delete(id))
}
function download(filename,blob) {
  const link = el('a')
  link.download = filename
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href),1000)
}
async function exportJSON(text,filename) {
  const blob = new Blob([text],{type:'application/json'})
  if (!window.ShangAndroid) return download(filename,blob)
  const result = JSON.parse(await nativeExport('exportJson',filename,blob))
  if (!result.cancelled) notify(result.ok ? t('saved') : result.error)
}
async function exportImage(record,share) {
  if (!record) return notify(t('noPhoto'))
  const filename = record.title + '.png'
  const blob = await getImageBlob(record.id)
  if (window.ShangAndroid) {
    const result = JSON.parse(await nativeExport(share ? 'shareImage' : 'saveToGallery',filename,blob))
    if (!result.ok) throw new Error(result.error)
  } else if (share) {
    const files = [new File([blob],filename,{type:'image/png'})]
    if (!navigator.canShare?.({files})) return notify(t('unsupported'))
    await navigator.share({files})
  } else download(filename,blob)
  notify(t(share ? 'shared' : 'saved'))
}
for (const button of all('[data-out]')) button.onclick = () =>
  work(() => exportImage($('detail').open ? detail : current,button.dataset.out === 'share'))

powerSave(localStorage.powerSave === 'true')
setTheme(localStorage.theme || 'light')
setLanguage(localStorage.language || 'zh-CN')
background(localStorage.background || 'grid')
resetMask(sample.width,sample.height)
if (localStorage.draft) restore(JSON.parse(localStorage.draft), false)
else layout()
installGestures({turnPage,turnImage})
await Promise.all([artists.ready, refs.ready])
if (token) work(balance)
document.body.dataset.ready = 'true'
