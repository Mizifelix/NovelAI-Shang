import { initArtists } from './artist-store.js'
import { initPrompts } from './prompt-store.js'
import { initReferences } from './reference-store.js'
import { haptic, installGestures, paintRange } from './gestures.js'
import { t, translate } from './i18n.js'
import { icon } from './icons.js'
import { mountTags } from './tag-chips.js'
import { installBrush } from './paint.js'
import { asDataUrl, base64 } from './http.js'
import { readPngMeta, writePngMeta, stripPngMeta, alignDimension as snap } from './png-meta.js'
import { localOrganizeRecord, orderedFolders, changedOrder } from './gallery-naming.js'
import { setupGalleryDrag } from './gallery-drag.js'
import {
  addImage, listFolders, listImages, saveImage, matchingIds, batchImages, createFolder, changeFolder,
  getImage, getImageBlob, originalUrl, releaseOriginal, restoreImage
} from './gallery-store.js'
import {
  askAI, planSeries, nameImage, organizeImage, PRESETS, testProvider, smartParseAPIInput, detectProviderFromInput, presetModels, listModels,
  DEFAULT_SYSTEM_PROMPT, STRICT_SYSTEM_PROMPT, parseSystemPromptImport, exportSystemPromptPayload
} from './ai-client.js'
import {
  FILTER_FIELDS, FILTER_PRESETS, defaultFilter, draftFilter, ruleCount, prepareSend, filterText,
  parseFilterImport, exportFilterPayload
} from './send-filter.js'
import { initModelSwitcher, isRelaySlot, providerName } from './model-switcher.js'
import {
  MODELS, SAMPLERS, SCHEDULES, EMOTIONS, fitsUpscale, subscription, generate, generationQuote, characterLimit,
  director, directorQuote, upscale, upscaleQuote, supportsReference
} from './novelai-client.js'
import { seriesSend, parseSeriesPlan, frameDraft, checkPrompts, referenceId, extractStyle } from './series-store.js'
import { mountSeries } from './series-ui.js'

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
function choose(id,value) {
  const group = $(id)
  group.value = String(value)
  for (const button of group.querySelectorAll('button')) {
    const selected = button.dataset.value === group.value
    button.classList.toggle('active',selected)
    button.setAttribute('aria-pressed',selected)
  }
}

function choice(value,label) {
  const button = el('button',label)
  button.type = 'button'
  button.dataset.value = value
  return button
}

function choices(id,items,changed) {
  for (const [value,label] of Object.entries(items)) {
    const button = choice(value,label)
    button.onclick = () => {
      choose(id,value)
      changed(value)
    }
    $(id).append(button)
  }
  choose(id,Object.keys(items)[0])
}

let timer
function notify(message,undo) {
  clearTimeout(timer)
  const node = $('toast')
  ;(document.querySelector('dialog[open]') || document.body).append(node)
  node.textContent = message
  if (undo) {
    const button = el('button',t('undo'))
    button.id = 'toastUndo'
    button.onclick = () => {
      node.hidden = true
      button.remove()
      undo()
    }
    node.append(button)
  }
  node.hidden = false
  timer = setTimeout(() => {
    node.hidden = true
    node.querySelector('button')?.remove()
  }, undo ? 7500 : 3200)
}

const live = $('aiLiveStatus')
const cancel = $('cancel')
const taskAlert = $('taskAlert')
let task, started, waitingSince, ticker
let taskAlertsEnabled = localStorage.taskAlerts !== 'false'
let taskAlertHidden = false
let taskKind = 'generate'
let taskActionLabel = ''
let taskSubjectLabel = ''
let taskPhaseLabel = ''
const seconds = () => ((performance.now() - started) / 1000).toFixed(1) + 's'
function syncTaskAlertUI() {
  $('taskAlerts').checked = taskAlertsEnabled
  for (const button of all('[data-alert-toggle]')) {
    button.setAttribute('aria-pressed', String(taskAlertsEnabled))
    icon(button.querySelector('i'), taskAlertsEnabled ? 'bell' : 'bellOff')
    button.querySelector('span').textContent = t(taskAlertsEnabled ? 'taskAlertOn' : 'taskAlertOff')
  }
}
function setTaskAlerts(on, announce = false) {
  taskAlertsEnabled = !!on
  localStorage.setItem('taskAlerts', String(taskAlertsEnabled))
  syncTaskAlertUI()
  if (!taskAlertsEnabled) hideTaskAlert()
  if (announce) notify(t(taskAlertsEnabled ? 'taskAlertEnabled' : 'taskAlertDisabled'))
}
for (const button of all('[data-alert-toggle]')) button.onclick = () => {
  haptic('tick')
  setTaskAlerts(!taskAlertsEnabled, true)
}
$('taskAlerts').onchange = e => setTaskAlerts(e.target.checked, true)
function playCompletionChime() {
  if (!taskAlertsEnabled) return
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const now = ctx.currentTime
    for (const [freq, offset, dur] of [[523.25, 0, 0.14], [783.99, 0.11, 0.22]]) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now + offset)
      gain.gain.setValueAtTime(0.0001, now + offset)
      gain.gain.exponentialRampToValueAtTime(0.07, now + offset + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + offset)
      osc.stop(now + offset + dur + 0.02)
    }
    setTimeout(() => ctx.close?.().catch?.(() => {}), 500)
  } catch {}
}
function hideTaskAlert() {
  taskAlert.hidden = true
  $('taskAlertView').onclick = null
  $('taskAlertRetry').onclick = null
}
function showTaskAlert(state, title, meta, { onView, onRetry } = {}) {
  if (!taskAlertsEnabled) return hideTaskAlert()
  if (state === 'running' && taskAlertHidden) return
  const host = document.querySelector('dialog[open]') || document.body
  if (taskAlert.parentNode !== host) host.append(taskAlert)
  taskAlert.dataset.state = state
  $('taskAlertTitle').textContent = title
  $('taskAlertMeta').textContent = meta
  $('taskAlertStop').hidden = state !== 'running'
  $('taskAlertView').hidden = state !== 'done' || !onView
  $('taskAlertRetry').hidden = state !== 'error' || !onRetry
  $('taskAlertView').onclick = onView ? () => { hideTaskAlert(); onView() } : null
  $('taskAlertRetry').onclick = onRetry ? () => { hideTaskAlert(); onRetry() } : null
  taskAlert.hidden = false
}
$('taskAlertClose').onclick = () => {
  if (task && taskAlert.dataset.state === 'running') taskAlertHidden = true
  hideTaskAlert()
}
$('taskAlertStop').onclick = stopTask
$('taskAlertMute').onclick = () => setTaskAlerts(false, true)

function tick() {
  const elapsed = seconds()
  $('liveTimer').textContent = t('waited') + elapsed
  $('liveHint').hidden = !waitingSince || performance.now() - waitingSince < 12000
  if (task && !taskAlert.hidden && taskAlert.dataset.state === 'running') {
    $('taskAlertMeta').textContent = taskMeta(elapsed)
  }
}
function taskMeta(elapsed) {
  return taskSubjectLabel + ' · ' + (taskKind === 'series' ? '' : taskPhaseLabel + ' · ') + t('waited') + elapsed
}
function stage(subject, message, action, waiting = false, kind) {
  if (kind) taskKind = kind
  taskSubjectLabel = subject
  taskPhaseLabel = message
  taskActionLabel = action
  $('liveSubject').textContent = subject
  $('livePhase').textContent = message
  $('run').querySelector('span').textContent = action + '…'
  waitingSince = waiting ? performance.now() : 0
  tick()
  $('taskAlertStop').textContent = taskKind === 'series' ? '停止后续' : t('stop')
  if (taskKind === 'series' || taskKind === 'plan') seriesUI.status(message)
  showTaskAlert('running', taskKind === 'series' ? message : action + '…', taskMeta(seconds()))
}
// Yield to the UI between stages, including when a gateway returns immediately.
async function paintStage(signal) {
  await new Promise(resolve => setTimeout(resolve,50))
  signal.throwIfAborted()
}
function doneHeadline(generated) {
  if (taskKind === 'upscale') return t('taskDoneUpscale')
  if (taskKind === 'director') return t('taskDoneDirector')
  if (taskKind === 'edit') return t('taskDoneEdit')
  if (taskKind === 'name') return t('taskDoneName')
  if (generated || taskKind === 'generate') return t('taskDoneGenerate')
  return t('taskDoneWrite')
}
function finish(state, message, generated = false) {
  const sequence = taskKind === 'series' || taskKind === 'plan'
  if (sequence) seriesUI.status(message)
  live.dataset.state = state
  const elapsed = seconds()
  $('liveTimer').textContent = t('elapsed') + elapsed
  $('livePhase').textContent = message
  $('liveHint').hidden = true
  $('liveActions').hidden = state !== 'error'
  if (state !== 'error') $('retryTask').onclick = null
  if ($('detail').open) $('detail').append(live)
  else if (generated || page === 'edit' || page === 'studio') $('studio').append(live)
  else if (page !== 'write') $(page).prepend(live)
  else $('ai').after(live)
  if (sequence && $('seriesDialog').open) live.hidden = true
  else if (generated) $('preview').scrollIntoView({block:'start'})
  else live.scrollIntoView({block:'nearest'})
  if (state === 'done') {
    taskAlertHidden = false
    const onView = generated || taskKind === 'generate' || taskKind === 'edit' || taskKind === 'upscale' || taskKind === 'director'
      ? () => {
        showPage(taskKind === 'edit' || taskKind === 'upscale' || taskKind === 'director' ? 'edit' : 'studio')
        $('preview').scrollIntoView({block:'start'})
      }
      : taskKind === 'name'
        ? () => { if (!$('detail').open) showPage('gallery') }
        : () => {
          showPage('write')
          document.querySelector('[data-for=positive]').click()
        }
    showTaskAlert('done', sequence ? message : doneHeadline(generated),
      $('liveSubject').textContent + ' · ' + t('elapsed') + elapsed + (sequence ? '' : ' · ' + message.replace(/^✓\s*/, '')),
      { onView:sequence ? seriesUI.view : onView })
    playCompletionChime()
  } else if (state === 'error') {
    taskAlertHidden = false
    $('taskAlertRetry').dataset.i = $('retryTask').dataset.i
    $('taskAlertRetry').textContent = $('retryTask').textContent
    showTaskAlert('error', t('taskFailedTitle'), message, { onRetry: () => $('retryTask').click() })
  } else {
    hideTaskAlert()
  }
}
function failure(error) {
  if (error.message === 'Empty mask') return t('drawFirst')
  if (error instanceof SyntaxError) return t('invalidReply')
  return error.message
}
// Only the active operation owns the stop button and the elapsed timer.
async function work(fn, retry) {
  if (task) return notify(t('working'))
  task = new AbortController()
  const parent = document.querySelector('dialog[open]') || document.body
  if (retry) {
    taskAlertHidden = false
    parent.append(live)
    live.querySelector('.live-head').append(cancel)
    started = performance.now()
    live.hidden = false
    live.dataset.state = 'running'
    $('liveActions').hidden = true
    $('retryTask').onclick = retry
    $('retryTask').removeAttribute('data-generation')
    $('retryTask').dataset.i = 'retry'
    $('retryTask').textContent = t('retry')
    $('aiResult').hidden = true
    $('run').setAttribute('aria-busy','true')
    ticker = setInterval(tick,250)
  } else parent.append(cancel)
  cancel.textContent = retry ? t('stop') : t('working') + ' · ' + t('cancel')
  cancel.hidden = false
  $('again').disabled = $('run').disabled = true
  try {
    await fn(task.signal)
  } catch (error) {
    if (error.name === 'AbortError') {
      if (retry) finish('stopped',t('stopped'))
    } else {
      haptic('error')
      if (retry) {
        let message = failure(error)
        if ($('retryTask').hasAttribute('data-generation')) message = t('filledGenerationError') + message
        if (['timeout','io'].includes(error.errorKind)) message += ' · ' + t('uncertainPost')
        finish('error',message)
      } else notify(failure(error))
    }
  } finally {
    if (retry) {
      clearInterval(ticker)
      ticker = null
      $('run').removeAttribute('aria-busy')
      if (live.dataset.state === 'running') {
        live.hidden = true
        hideTaskAlert()
      }
    }
    task = null
    cancel.hidden = true
    $('again').disabled = false
    refreshPrice()
  }
}
cancel.onclick = stopTask
$('checkApi').onclick = () => {
  if ($('detail').open) $('detail').close()
  if ($('liveSubject').textContent.startsWith('NovelAI ·')) openSettings()
  else openAPI(provider)
}

let token = localStorage.getItem('nai') || ''
let provider = JSON.parse(localStorage.getItem('provider'))
let account = token ? JSON.parse(localStorage.getItem('naiAccount')) : null
let balanceRequest = 0
let page = 'studio'
let choosingImage = false
let tool = 'inpaint'
let characters = []
let current = null
let detail
let chips = false
let localPrompt = false
const editors = all('.editor-area').map(node => mountTags(node, t, icon))
const castEditors = new WeakMap()
const resetMask = installBrush($('mask'))
const sample = { width:1200, height:620 }
const sizes = {
  portrait:[[832,1216,'standardSize'],[1024,1536,'largeSize'],[1088,1920,'phoneSize'],[512,768,'quickSize']],
  landscape:[[1216,832,'standardSize'],[1536,1024,'largeSize'],[1920,1088,'desktopSize'],[768,512,'quickSize']],
  square:[[1024,1024,'standardSize'],[1472,1472,'largeSize'],[640,640,'quickSize']],
  custom:[]
}
let filters = JSON.parse(localStorage.getItem('sendFilter')) || defaultFilter()
let localRules = draftFilter()
let beforeAI
let filledInstruction = ''
function needsWriting() {
  const text = $('instruction').value.trim()
  return page !== 'edit' && !$('ai').hidden && !!text &&
    (text !== filledInstruction || (!$('prompt').value.trim() && !characters.length))
}
$('instruction').oninput = () => {
  filledInstruction = ''
  refreshPrice()
}
$('autoRun').onchange = () => {
  const label = document.querySelector('[data-ai=write] span')
  label.dataset.i = $('autoRun').checked ? 'aiGenerate' : 'compose'
  label.textContent = t(label.dataset.i)
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme
  localStorage.setItem('theme', theme)
  const dark = theme === 'dark'
  active('#themes button', document.querySelector('#themes [data-theme="' + theme + '"]'))
  icon($('theme').firstElementChild, dark ? 'sun' : 'moon')
  document.querySelector('meta[name=theme-color]').content = dark ? '#12100E' : '#F7F4EE'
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
  prompts.translate()
  refs.translate()
  updateBadges()
  showReference()
  showProvider()
  updateFilters()
  if (beforeAI) showFill()
  if (choosingImage) $('gallery').querySelector('h1').textContent = t('change')
  $('emotionSearch').oninput()
  renderCast()
  editors.forEach(show => show(chips))
  updateCounts()
  refreshTool()
  updateBatchBar()
  syncTaskAlertUI()
  for (const star of all('.tile .tile-star')) star.title = t('favorites')
  for (const del of all('.tile .tile-delete')) {
    del.title = t('quickDelete')
    del.setAttribute('aria-label', del.title)
  }
}
for (const button of all('#language button')) button.onclick = () => setLanguage(button.lang)

function background(bg) {
  for (const node of [$('preview'),$('fullFrame'),$('pictureFrame')]) node.dataset.bg = bg
  localStorage.setItem('background', bg)
  active('#backgrounds button', document.querySelector('#backgrounds [data-bg="' + bg + '"]'))
}
for (const button of all('#backgrounds button')) button.onclick = () => background(button.dataset.bg)
for (const button of all('[data-close]')) button.onclick = () => button.closest('dialog').close()
window.__shangHandleBack = () => {
  const modal = $('lightbox').open ? $('lightbox') : document.querySelector('dialog[open]')
  if (modal) modal.close()
  else if (page !== 'studio') showPage('studio')
  else return false
  return true
}

const pages = all('nav button').map(tab => tab.dataset.page)
const pageAt = step => page === 'edit' ? (step === -1 ? 'studio' : null) : pages[pages.indexOf(page) + step]
const wide = matchMedia('(min-width: 720px) and (orientation: landscape), (min-width: 860px), (min-width: 680px) and (max-height: 380px)')
function placePanels() {
  const panel = wide.matches && page === 'studio' ? 'write' : page
  for (const section of $('workspace').children) section.hidden = section.id !== panel
  $('workspace').hidden = panel === 'studio'
  $('studio').hidden = !wide.matches && page !== 'studio' && page !== 'edit'
  $('backStudio').hidden = page !== 'edit'
  document.querySelector('.brand').hidden = page === 'edit'
  $('run').hidden = page === 'palette' || page === 'gallery'
  document.documentElement.classList.toggle('has-run',!$('run').hidden)
  if (!$('studio').hidden && previewPending) loadPhoto().catch(error => notify(error.message))
}
wide.addEventListener('change',placePanels)
function scrollHome() {
  window.scrollTo(0,0)
  $('workspace').scrollTop = 0
}
function showPage(name) {
  if (page === name) return scrollHome()
  if (!task && !taskAlert.hidden) hideTaskAlert()
  if (page === 'gallery') {
    if (multi) setMulti(false)
    choosingImage = false
    $('gallery').removeAttribute('data-choosing')
    $('gallery').querySelector('h1').textContent = t('library')
  }
  page = document.body.dataset.page = name
  placePanels()
  if (page === 'palette' && !$('references').hidden) refs.refreshGallery().catch(e => notify(e.message))
  active('nav button', document.querySelector('nav [data-page="' + (page === 'edit' ? 'studio' : page) + '"]'))
  if (name === 'edit' && !localPrompt) $('editPrompt').value = $('prompt').value
  if (name === 'gallery' && galleryDirty) refreshGallery().catch(error => notify(error.message))
  refreshStudio()
  scrollHome()
  haptic('tick')
}
for (const tab of all('nav button')) tab.onclick = () => showPage(tab.dataset.page)
$('backStudio').onclick = () => showPage('studio')
$('seePrompt').onclick = () => showPage('write')
$('seeParams').onclick = () => showPage('params')
$('openGuide').onclick = () => {
  $('quickGuideDialog').showModal()
  $('quickGuideDialog').scrollTop = 0
}
for (const tab of all('nav button')) {
  const id = tab.dataset.page
  const card = el('button'), words = el('span'), title = el('strong'), hint = el('small')
  card.dataset.jump = title.dataset.i = id
  hint.dataset.i = 'guide' + id[0].toUpperCase() + id.slice(1)
  words.append(title,hint)
  const arrow = el('i')
  icon(arrow,'chevron')
  card.append(tab.firstElementChild.cloneNode(true),words,arrow)
  card.onclick = () => { $('quickGuideDialog').close(); showPage(id) }
  $('guideCards').append(card)
}
$('toEdit').onclick = () => showPage('edit')
$('chooseBase').onclick = $('changeImage').onclick = () => {
  const create = !current
  const picker = $('picker')
  picker.querySelector('h2').textContent = t(create ? 'importBase' : 'change')
  picker.querySelector('[data-import] span').textContent = t(create ? 'baseImage' : 'pickPhoto')
  $('pickReference').hidden = !create
  $('fromGallery').hidden = false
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
  choosingImage = page === 'edit' ? 'edit' : 'studio'
  $('gallery').dataset.choosing = ''
  $('gallery').querySelector('h1').textContent = t('change')
  showPage('gallery')
}

function openSettings() {
  $('token').value = token
  $('status').hidden = false
  $('remember').checked = !!localStorage.nai
  $('allProviders').open = $('apiAdvanced').open = false
  showFields(provider || blankProvider)
  $('config').showModal()
  $('config').scrollTop = 0
}
$('settings').onclick = openSettings
$('balance').onclick = () => {
  openSettings()
  if (token) refreshBalance()
}
$('apiShortcut').onclick = () => openAPI(provider)
$('connectNovel').onclick = () => {
  openSettings()
  $('token').focus()
}
$('connectGuide').onclick = $('addAPI').onclick = () => openAPI()
$('token').oninput = () => { $('status').hidden = $('token').value.trim() !== token }
function showBalance(status) {
  account = status
  if ($('seriesDialog').open) seriesUI.update()
  $('balance').lastElementChild.textContent = status
    ? Intl.NumberFormat('en', { notation:'compact' }).format(status.anlas) : '—'
  $('status').textContent = status ? status.anlas + ' Anlas' + (status.opus ? ' · Opus' : '') : ''
  $('status').hidden = $('config').open && $('token').value.trim() !== token
  $('balance').classList.remove('stale')
  $('balanceHint').hidden = true
  $('balance').title = $('status').textContent || 'Anlas'
  refreshPrice()
}
function saveBalance(status) {
  const next = status && {...status,updatedAt:Date.now()}
  if (next && localStorage.nai === token) localStorage.naiAccount = JSON.stringify(next)
  else localStorage.removeItem('naiAccount')
  showBalance(next)
}
// A late startup response must not overwrite a new token or a post-generation balance.
async function refreshBalance() {
  const request = ++balanceRequest
  let status
  try {
    status = await subscription(token)
  } catch (error) {
    if (request !== balanceRequest) return
    if (error.status === 401) saveBalance(null)
    $('balance').classList.add('stale')
    const message = t('staleBalance') + ' · ' + failure(error)
    $('balance').title = $('status').textContent = $('balanceHint').textContent = message
    $('balanceHint').hidden = false
    return
  }
  if (request === balanceRequest) saveBalance(status)
}
$('credentials').onsubmit = e => {
  e.preventDefault()
  const candidate = $('token').value.trim()
  const remember = $('remember').checked
  work(async signal => {
    const status = candidate ? await subscription(candidate, signal) : null
    ++balanceRequest
    if (candidate !== token) localStorage.removeItem('naiAccount')
    token = candidate
    updateAccess()
    if (remember && token) localStorage.setItem('nai', token)
    else localStorage.removeItem('nai')
    saveBalance(status)
    if (status) haptic('success')
  })
}

for (const button of all('#polarity button')) button.onclick = () => {
  active('#polarity button', button)
  for (const area of all('.pane')) area.hidden = area.id !== button.dataset.for
  $('modes').hidden = !$('ai').hidden
  refreshPrice()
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
  const selected = w + 'x' + h
  const preset = document.querySelector('#sizes [data-value="' + selected + '"]')
  selectSizeGroup(preset ? preset.dataset.group : 'custom')
  choose('sizes',selected)
  active('#studioQuickSizes [data-value]',document.querySelector('#studioQuickSizes [data-value="' + selected + '"]'))
  refreshPrice()
}
function selectSizeGroup(group) {
  choose('sizeGroup',group)
  $('adjustHint').hidden = group !== 'custom'
  $('sizes').hidden = group === 'custom'
  for (const b of $('sizes').children) b.hidden = b.dataset.group !== group
}
function setSize(width,height) {
  $('width').value = width
  $('height').value = height
  layout()
  scheduleDraft()
}
for (const [group,presets] of Object.entries(sizes)) {
  const tab = choice(group)
  tab.dataset.i = group
  tab.onclick = () => selectSizeGroup(group)
  $('sizeGroup').append(tab)
  for (const [w,h,label] of presets) {
    const button = choice(w + 'x' + h)
    button.dataset.group = group
    const shape = el('b')
    button.dataset.width = w
    button.dataset.height = h
    shape.style.width = w / Math.max(w,h) * 38 + 'px'
    shape.style.height = h / Math.max(w,h) * 38 + 'px'
    const dims = el('strong',w + '×' + h), purpose = el('span'), cost = el('small')
    purpose.dataset.i = label
    cost.dataset.i = w*h <= 1048576 ? 'opusRange' : 'sizePaid'
    button.append(shape,dims,purpose,cost)
    button.onclick = () => setSize(w,h)
    $('sizes').append(button)
  }
}
for (const [[w,h],label] of [
  [sizes.portrait[0],'quickPortrait'], [sizes.landscape[0],'quickLandscape'], [sizes.square[0],'quickSquare'],
  [sizes.portrait[1],'quickLarge'], [sizes.portrait[2],'quickWallpaper']
]) {
  const button = choice(w + 'x' + h), name = el('span')
  button.dataset.width = w
  button.dataset.height = h
  name.dataset.i = label
  button.append(name,' ' + w + '×' + h)
  button.onclick = () => setSize(w,h)
  $('quickSwap').before(button)
}
$('moreSizes').onclick = $('seeParams').onclick
for (const button of all('[data-dimension]')) button.onclick = () => {
  const field = $(button.dataset.dimension)
  field.value = snap(Number(field.value) + Number(button.dataset.delta))
  layout()
  scheduleDraft()
}
for (const input of [$('width'),$('height')]) {
  input.onblur = () => {
    input.value = snap(input.value)
    layout()
    scheduleDraft()
  }
}
$('quickSwap').onclick = $('swapSize').onclick = () => setSize(snap($('height').value),snap($('width').value))
$('opusSize').onclick = () => {
  const {width,height} = dimensions(false)
  const [w,h] = sizes[width === height ? 'square' : width > height ? 'landscape' : 'portrait'][0]
  setSize(w,h)
}
function syncParamPresets() {
  active('#stepPresets button', document.querySelector('#stepPresets [data-step="' + $('steps').value + '"]'))
  $('stepsNotice').hidden = Number($('steps').value) <= 28
}
for (const button of all('#stepPresets button')) button.onclick = () => {
  $('steps').value = button.dataset.step
  changedParameter()
}
$('steps').onblur = () => {
  $('steps').value = Math.min(50, Math.max(1, Math.round(Number($('steps').value))))
  changedParameter()
}
function changedParameter() {
  refreshPrice()
  scheduleDraft()
}
$('randomSeed').onclick = () => {
  $('seed').value = ''
  scheduleDraft()
}
choices('model',MODELS,changedParameter)
for (const button of $('model').children) button.append(el('small'))
choices('sampler',SAMPLERS,changedParameter)
choices('noise_schedule',SCHEDULES,changedParameter)
const directorTypes = {
  'bg-removal':['cut','image'], declutter:['clean','eraser'], 'line-art':['line','pen'],
  sketch:['sketch','edit'], colorize:['color','palette'], emotion:['emotion','person']
}
choices('directorType',directorTypes,refreshTool)
for (const button of $('directorType').children) {
  const [label,glyph] = directorTypes[button.dataset.value]
  const symbol = el('i'), title = el('span')
  icon(symbol,glyph)
  title.dataset.i = label
  button.replaceChildren(symbol,title)
}
choices('emotion',Object.fromEntries(EMOTIONS.map(key => [key,key])),refreshTool)
for (const button of $('emotion').children) button.dataset.i = 'emotion_' + button.dataset.value
$('emotionSearch').oninput = () => {
  const query = $('emotionSearch').value.trim().toLowerCase()
  for (const button of $('emotion').children) {
    button.hidden = !(button.textContent.toLowerCase().includes(query) || button.dataset.value.includes(query))
  }
}
choices('factor',{2:'2×'},refreshPrice)
const upscaleCard = $('factor').firstElementChild
upscaleCard.replaceChildren(el('strong'),el('span'),el('small'))
upscaleCard.firstElementChild.dataset.i = 'up2'
$('params').oninput = e => {
  refreshPrice()
  scheduleDraft(e)
}
$('write').oninput = e => {
  const field = e.target
  if (field.matches('[type=range]')) field.nextElementSibling.value = field.value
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

function renderCast(reset = false) {
  const board = $('positions')
  board.replaceChildren()
  $('people').replaceChildren()
  updateCastCount()
  for (const button of $('model').children) button.disabled = characters.length > characterLimit(button.dataset.value)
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
      editor.show(chips,reset)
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

function restore(params, showPrompt = true, wordsOnly = false) {
  if (params.characters?.length > 22) return notify(t('limit').replace('{n}',22))
  clearFill()
  $('prompt').value = params.prompt ?? ''
  $('undesired').value = params.negative ?? ''
  characters = (params.characters ?? []).map((c,i,rows) => {
    const [x,y] = rows.length > 6 ? slots[i] : [(i + 1) / (rows.length + 1), .5]
    return {x,y,...c}
  })
  for (const id of ['steps','scale','width','height','seed']) {
    if (id in params) $(id).value = ['width','height'].includes(id) ? snap(params[id]) : params[id]
  }
  if (Object.hasOwn(MODELS,params.model)) choose('model',params.model)
  if (!wordsOnly && characters.length > characterLimit($('model').value)) {
    choose('model','nai-diffusion-5-full')
    notify(t('castV5'))
  }
  if (Object.hasOwn(SAMPLERS,params.sampler)) choose('sampler',params.sampler)
  if (Object.hasOwn(SCHEDULES,params.noise_schedule)) choose('noise_schedule',params.noise_schedule)
  if (params.sendFilter) {
    localRules = structuredClone(params.sendFilter)
    updateFilters()
  }
  if (showPrompt) document.querySelector('[data-for=positive]').click()
  editors.forEach(show => show(chips,true))
  localPrompt = false
  renderCast(true)
  layout()
  if (showPrompt) showPage('write')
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
function draft(edit) {
  return {
    model:$('model').value, sampler:$('sampler').value, seed:$('seed').value,
    noise_schedule:$('noise_schedule').value, sendFilter:structuredClone(localRules),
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
const refs = initReferences({ changed:refreshPrice, notify, exportJSON, openImages })
const artists = initArtists({ apply:applyStyle, notify, exportJSON, openImages })
const prompts = initPrompts({
  readDraft:() => ({prompt:$('prompt').value, negative:$('undesired').value, characters:structuredClone(characters)}),
  loadDraft:row => {
    aiStyle = draftStyle = null
    $('instruction').value = ''
    showReference()
    restore(row)
    flushDraft()
  },
  fillAI:row => applyStyle(row,'ai'), notify, exportJSON
})
function newDraft(blankCanvas) {
  if (task) return notify(t('working'))
  const previous = {
    record:current, params:{...draft(false),prompt:$('prompt').value,negative:$('undesired').value},
    instruction:$('instruction').value, aiStyle, draftStyle, beforeAI, filledInstruction,
    editPrompt:$('editPrompt').value, localPrompt, reattach:prompts.detach()
  }
  aiStyle = draftStyle = null
  $('instruction').value = ''
  $('seed').value = ''
  showReference()
  if (blankCanvas) setImage(null)
  restore({sendFilter:draftFilter()},false)
  document.querySelector('[data-for=ai]').click()
  flushDraft()
  showPage(blankCanvas ? 'studio' : 'write')
  notify(t('blankDone'), () => {
    previous.reattach()
    if (blankCanvas) setImage(previous.record,true)
    restore(previous.params,false)
    $('instruction').value = previous.instruction
    $('editPrompt').value = previous.editPrompt
    ;({aiStyle,draftStyle,beforeAI,filledInstruction,localPrompt} = previous)
    if (beforeAI) showFill()
    showReference()
    flushDraft()
  })
}
$('newCanvas').onclick = () => newDraft(true)
$('newPrompt').onclick = () => newDraft(false)
function updateBadges() {
  const style = aiStyle || draftStyle
  const count = refs.count()
  $('artistBadge').lastElementChild.textContent = style ? style.name : t('artists')
  $('artistBadge').classList.toggle('active', !!style)
  $('refBadge').lastElementChild.textContent = t('refs') + (count ? ' · ' + count : '')
  $('refBadge').classList.toggle('active', count > 0)
}
function showReference() {
  updateAttachment()
  $('aiReference').hidden = $('detachArtist').hidden = !aiStyle
  $('detachArtist').title = t('detach')
  $('aiReference').querySelector('details').open = false
  const lines = $('styleSummary')
  lines.replaceChildren()
  const cover = $('detachArtist').querySelector('img')
  cover.hidden = !aiStyle?.cover
  if (!cover.hidden) cover.src = aiStyle.cover
  else cover.removeAttribute('src')
  if (!aiStyle) return
  $('detachArtist').querySelector('span').textContent = aiStyle.name
  for (const [slot,row] of [aiStyle,...aiStyle.characters].entries()) {
    for (const [field,side] of [['prompt','Positive'],['negative','Negative']]) {
      const label = slot ? t('character' + side) + ' #' + slot : t('scene' + side)
      lines.append(el('small',label),el('p',row[field] || '—'))
    }
  }
}
$('detachArtist').onclick = () => { aiStyle = null; showReference(); updateBadges() }
function applyStyle(style, mode) {
  if (mode === 'ai') {
    aiStyle = style
    showReference()
    document.querySelector('[data-for=ai]').click()
    showPage('write')
  } else {
    if (mode === 'full') { prompts.detach(); restore(style) }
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
  for (const id of ['artists','prompts','references']) $(id).hidden = button.dataset.source !== id
  if (page !== 'palette') showPage('palette')
  else {
    if (reference) refs.refreshGallery().catch(e => notify(e.message))
    scrollHome()
  }
}
$('artistBadge').onclick = () => document.querySelector('[data-source=artists]').click()
$('promptBadge').onclick = () => document.querySelector('[data-source=prompts]').click()
$('refBadge').onclick = () => document.querySelector('[data-source=references]').click()

function priceDetail(q) {
  const details = []
  if (q.known) {
    details.push(q.cost + t('points'))
    details.push(t(q.note))
  } else {
    details.push(t('unknownPrice'))
  }
  if (q.strength && q.known) details.push(t('editStrength').replace('{n}',q.strength.toFixed(2)),t('paidGeneration'))
  if (q.referenceCount) details.push(t('refPrice').replace('{n}',q.referenceCount))
  if (q.inpaintRef) details.push(t('inpaintRef'))
  if (q.width * q.height > 3145728) details.push(t('pixelWarning'))
  return details.join(' · ')
}
function showDimensions(q) {
  const pixels = q.width * q.height
  const large = pixels > 1048576
  const cost = !q.known ? t('unknownPrice') : large ? t('overSize') : q.cost ? t('paid') + ' ' + q.cost + t('points') : t(q.note)
  $('pixelInfo').textContent = (pixels / 1048576).toFixed(2) + ' MP · ' + cost
  $('opusSize').classList.toggle('active',large)
  for (const button of $('model').children) {
    const model = button.dataset.value
    const info = t('roleLimit').replace('{n}',characterLimit(model)) + ' · ' +
      (model.startsWith('nai-diffusion-5-') ? t('quotaFree') : t('opusRange'))
    if (button.lastElementChild.textContent !== info) button.lastElementChild.textContent = info
  }
  for (const button of $('sizes').children) {
    const width = Number(button.dataset.width), height = Number(button.dataset.height)
    const cost = button.lastElementChild
    const price = generationQuote({model:$('model').value,width,height,steps:Number($('steps').value)},account)
    const caption = price.known ? (price.cost ? price.cost + t('points') : t(price.note))
      : t(width*height <= 1048576 && Number($('steps').value) <= 28 ? 'opusRange' : 'sizePaid')
    if (cost.textContent !== caption) cost.textContent = caption
  }
  const rows = $('costRows')
  rows.replaceChildren()
  if (q.known) {
    const fees = [['baseCost',q.cost-q.referenceCost],['refs',q.referenceCost]]
    fees.push(['totalCost',q.total],['afterCost',q.after])
    for (const [key,value] of fees) {
      const row = el('div')
      row.className = 'row spread'
      row.append(el('span',t(key)),el('b',value + t('points')))
      rows.append(row)
    }
  }
}
function updateCastCount() {
  $('count').textContent = characters.length + ' / ' + characterLimit($('model').value)
}
function refreshPrice() {
  const model = $('model').value
  const name = MODELS[model]
  updateCastCount()
  const badge = name.split(' ')[0]
  $('modelBadge').title = name
  $('modelBadge').toggleAttribute('data-curated',model.endsWith('-curated'))
  if ($('modelBadge').textContent !== badge) $('modelBadge').textContent = badge
  const spec = $('width').value + ' × ' + $('height').value + ' · ' + name
  if ($('caption').textContent !== spec) $('caption').textContent = spec
  refs.syncModel()
  updateBadges()
  syncParamPresets()
  $('seePrompt').lastElementChild.textContent = $('prompt').value.trim() || $('instruction').value.trim() || t('tapWrite')
  const {width,height} = current || sample
  const edit = page === 'edit'
  if (!task) $('run').disabled = edit && tool === 'upscale' && (!current || !fitsUpscale(width,height,2))
  let q
  if (edit && tool === 'director') {
    q = directorQuote(width,height,$('directorType').value,$('saver').checked,account?.opus)
    q.known = !!account
  }
  else if (edit && tool === 'upscale') {
    upscaleCard.disabled = !current || !fitsUpscale(width,height,2)
    upscaleCard.children[1].textContent = current ? width * 2 + '×' + height * 2 : ''
    if (upscaleCard.disabled) {
      $('quote').textContent = upscaleCard.lastElementChild.textContent = t(current ? 'tooLarge' : 'noPhoto')
      $('price').textContent = ''
      $('run').querySelector('span').textContent = t('upscale')
      return
    }
    q = upscaleQuote(width,height,2)
    upscaleCard.lastElementChild.textContent = t('upQuote').replaceAll('{n}',q.cost)
  }
  else {
    const size = dimensions(edit)
    q = { ...size, ...generationQuote({
      ...size, model, steps:Number($('steps').value), image:edit, mask:edit && tool === 'inpaint',
      referenceCount:refs.count()
    },account) }
  }
  let quote = q.width + ' × ' + q.height + ' px'
  if (edit && tool === 'upscale') quote = width + '×' + height + ' → ' + quote + ' · ' + upscaleCard.lastElementChild.textContent
  if (edit && ['image','inpaint'].includes(tool)) quote += ' · ' + priceDetail(q)
  let price = '· ' + (q.known === false ? t('unknownPrice') : q.cost + t('points'))
  if (!edit) {
    showDimensions(q)
    $('priceDetail').textContent = priceDetail(q)
    const summary = name + ' · ' + q.width + '×' + q.height + ' · ' +
      $('steps').value + t('stepUnit') + ' ' + price
    if ($('summary').textContent !== summary) $('summary').textContent = summary
    $('seeParams').lastElementChild.textContent = summary
    if (q.note && q.note !== 'paidGeneration') price += ' · ' + t(q.note)
  }
  const label = edit && tool === 'director'
    ? t(directorTypes[$('directorType').value][0]) : t(edit ? tool : needsWriting() ? 'aiGenerate' : 'generate')
  const action = $('run').querySelector('span')
  if ($('quote').textContent !== quote) $('quote').textContent = quote
  if ($('price').textContent !== price) $('price').textContent = price
  if (!$('run').hasAttribute('aria-busy') && action.textContent !== label) action.textContent = label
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
  $('emotionSearch').hidden = $('emotion').hidden = $('directorType').value !== 'emotion'
  $('directorExtra').hidden = !['colorize','emotion'].includes($('directorType').value)
  for (const range of all('#edit [type=range]')) {
    paintRange(range)
    range.nextElementSibling.value = range.value
  }
  refreshStudio()
}
function refreshStudio() {
  $('photo').classList.remove('develop')
  $('mask').hidden = page !== 'edit' || tool !== 'inpaint'
  const edit = page === 'edit'
  $('changeImage').hidden = !current
  $('toEdit').hidden = edit
  $('quickUpscale').hidden = !current || (edit && tool === 'upscale')
  $('mediaBar').hidden = $('exportBar').hidden = !current
  $('again').hidden = $('studioQuickSizes').hidden = $('glance').hidden = $('canvasTools').hidden = edit
  $('lastSeed').textContent = current?.params.seed != null ? 'Seed · ' + current.params.seed : ''
  $('cover').hidden = !!current || edit
  $('preview').classList.toggle('empty', !current)
  updateAttachment()
  refreshPrice()
}
for (const button of all('[data-tool]')) button.onclick = () => {
  tool = button.dataset.tool
  active('[data-tool]',button)
  refreshTool()
}
$('edit').oninput = e => {
  if (e.target.type === 'range') {
    paintRange(e.target)
    e.target.nextElementSibling.value = e.target.value
    if (e.target.id === 'strength') {
      strengths[tool] = e.target.value
      refreshPrice()
    }
    selectStrength()
  } else if (e.target.matches('[type=checkbox]')) refreshTool()
}

let previewPending = false
function loadPhoto() {
  previewPending = false
  return showOriginal($('photo'),current)
}
function setImage(record, generated = false) {
  if (!generated && record?.id !== current?.id) {
    clearFill()
    localRules = record?.params.sendFilter ? structuredClone(record.params.sendFilter) : draftFilter()
    updateFilters()
    scheduleDraft()
  }
  current = record
  $('viewImported').hidden = !record || !hasWords(record.params) || !record.params.metaSource || !!record.params.action
  localStorage.currentImageId = record ? String(record.id) : ''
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

$('run').onclick = () => needsWriting() ? ask('write',undefined,true) : generateCurrent()
$('again').onclick = () => {
  $('randomSeed').click()
  generateCurrent()
}
function generateCurrent(afterFill = false) {
  if (!token) return $('connectNovel').click()
  work(signal => runGeneration(signal,afterFill),() => generateCurrent(afterFill))
}
async function runGeneration(signal,afterFill) {
  const edit = !afterFill && page === 'edit'
  const params = draft(edit)
  const action = edit ? tool : 'generate'
  const singleTool = action === 'director' || action === 'upscale'
  const model = MODELS[params.model]
  const actor = 'NovelAI · ' + model
  const label = action === 'director' ? t(directorTypes[$('directorType').value][0]) : t(edit ? action : 'generating')
  const spec = action === 'upscale' ? '2×' : action === 'director' ? $('quote').textContent :
    model + ' · ' + params.width + '×' + params.height + ' · ' + params.steps + ' ' + t('stepUnit').trim()
  const kind = action === 'upscale' ? 'upscale' : action === 'director' ? 'director' : edit ? 'edit' : 'generate'
  stage(actor,afterFill ? t('submitting') : label + '（' + spec + '）…',label,false,kind)
  // A retry after a successful AI fill must never make a second AI call.
  if (afterFill) {
    $('retryTask').setAttribute('data-generation','')
    $('retryTask').dataset.i = 'retryGeneration'
    $('retryTask').textContent = t('retryGeneration')
    if (beforeAI) showFill()
  }
  $('retryTask').onclick = () => {
    showPage(edit ? 'edit' : 'write')
    if (edit) document.querySelector('[data-tool="' + action + '"]').click()
    generateCurrent(afterFill)
  }
  if (!singleTool &&
    all('#advanced input,#essentials input').some(input => !input.validity.valid)) return notify(t('badSize'))
  if (!singleTool && !params.prompt && !params.characters.length) return notify(t('nothing'))
  if (action === 'upscale') {
    if (!current) return notify(t('noPhoto'))
    const {width,height} = current
    params.upscale = 2
    if (!fitsUpscale(width,height,params.upscale)) return notify(t('tooLarge'))
    const {cost} = upscaleQuote(width,height,params.upscale)
    if (cost > 1 && !confirm(t('upConfirm') + '\n' + $('quote').textContent + ' · ' + $('price').textContent)) return
  }
  // Snapshot the strokes before yielding to the image decoder.
  const mask = action === 'inpaint' ? $('mask').cloneNode() : undefined
  if (mask) mask.getContext('2d').drawImage($('mask'),0,0)
  const image = edit ? (current ? await getImageBlob(current.id) : await rasterPNG($('photo'),sample.width,sample.height)) : undefined
  const reference = singleTool ? undefined : await refs.payload()
  signal.throwIfAborted()
  let results
  if (action === 'director') {
    params.director = directorOptions()
    results = await director(token, image, params.director, signal)
  } else if (action === 'upscale') {
    const progress = $('upProgress')
    progress.hidden = false
    try {
      results = await upscale(token, image, params.upscale, signal, ({tile,total}) => {
        progress.textContent = t('upProgress').replace('{i}',tile).replace('{n}',total)
        stage(actor,progress.textContent,label)
      })
    } finally {
      progress.hidden = true
    }
  } else {
    params.seed = params.seed === '' ? crypto.getRandomValues(new Uint32Array(1))[0] : Number(params.seed)
    if (afterFill) stage(actor,label + '（' + spec + '）…',label)
    results = await generate(token, { ...params, image, mask, reference }, signal)
  }
  signal.throwIfAborted()
  stage(actor,t('savingImage'),label)
  let latest
  for (const png of results) {
    latest = await archiveResult(png,params,action,t(action) + ' · ' + new Date().toLocaleTimeString(),signal)
  }
  if (latest) {
    showPage(edit ? 'edit' : 'studio')
    await setImage(latest,true)
    $('photo').classList.add('develop')
  }
  signal.throwIfAborted()
  finish('done','✓ ' + t('generated'),true)
  haptic('success')
  refreshBalance()
}

async function archiveResult(png,params,action,title,signal) {
  const singleTool = action === 'director' || action === 'upscale'
  const {blob,meta} = singleTool ? {blob:png, meta:await readPngMeta(png)} : await writePngMeta(png,params)
  signal.throwIfAborted()
  const snapshot = singleTool ? {...current?.params,[action]:params[action]} : {...params,action}
  // NovelAI returns caption slots, but local character names are not API fields.
  meta.characters?.forEach((slot,i) => {
    const name = snapshot.characters?.[i]?.name
    if (name && !slot.name) slot.name = name
  })
  const record = await addImage(blob,title,{...snapshot,...meta,sendFilter:structuredClone(params.sendFilter)})
  galleryDirty = true
  if ($('autoNameOnGenerate').checked) organizeGenerated(record).catch(error => notify(failure(error)))
  return record
}
$('photo').onanimationend = () => $('photo').classList.remove('develop')

const seriesUI = mountSeries({
  active, notify, openImages, plan:planShots, run:runShots, stop:stopTask,
  style:() => aiStyle?.text || draftStyle?.text || extractStyle($('prompt').value),
  context:() => ({draft:draft(false),account,canvasId:current?.id})
})
const {series} = seriesUI
let stoppingSeries = false
function stopTask() {
  if (taskKind !== 'series' || !ticker) return task?.abort()
  // A POST already sent may already be paid for. Finish archiving it before stopping.
  stoppingSeries = true
  seriesUI.status('本张完成并保存后停止，不再提交下一张')
  $('taskAlertStop').textContent = '本张后停止'
}
async function seriesWork(label,fn,retry) {
  if (task) return notify(t('working'))
  stoppingSeries = false
  seriesUI.setBusy(label)
  live.classList.add('series-live')
  await work(fn,retry)
  live.classList.remove('series-live')
  seriesUI.setBusy('')
  if (taskKind === 'series' && live.dataset.state === 'error') refreshBalance()
}
function planShots() {
  if (!provider) {
    $('seriesDialog').close()
    return openAPI()
  }
  const config = provider
  const actor = providerName(config.id) + ' · ' + config.model
  const label = 'AI 规划'
  seriesWork(label,async signal => {
    stage(actor,'准备分镜…',label,false,'plan')
    const send = seriesSend(series,draft(false),filters)
    let image
    if (series.attach) {
      image = aiStyle?.cover || draftStyle?.cover || (current && await getImageBlob(current.id))
      if (!image) throw new Error('没有可附带的画布图或画师例图')
    }
    await paintStage(signal)
    stage(actor,'正在规划不同提示词…',label,true)
    const received = () => {
      stage(actor,t('restoring'),label)
      return paintStage(signal)
    }
    const raw = await planSeries(config,{...send,image,signal,received})
    signal.throwIfAborted()
    const {cards,reason} = parseSeriesPlan(raw,series,send.restore)
    seriesUI.replace(cards,reason)
    finish('done','✓ 分镜规划已完成 · 共 ' + cards.length + ' 张')
    haptic('success')
  },planShots)
}
function runShots(single) {
  if (!token) {
    $('seriesDialog').close()
    return $('connectNovel').click()
  }
  const {cards,preciseRefMode:mode} = series
  const batch = single === undefined
  const remaining = seriesUI.pending()
  const allDone = !remaining.length
  const indices = batch ? allDone ? cards.map((_,i) => i) : remaining : [single]
  const checkpoint = allDone ? null : series.checkpoint
  const base = checkpoint?.draft ?? draft(false)
  const actor = 'NovelAI · ' + MODELS[base.model]
  const canvasId = mode === 'canvas' ? checkpoint?.canvasId ?? current?.id : undefined
  const label = '连续出图'
  const key = token
  seriesWork(label,async signal => {
    stage(actor,'核对分镜…',label,false,'series')
    cancel.textContent = '停止后续'
    if (!checkpoint && all('#advanced input,#essentials input').some(el => !el.validity.valid)) throw new Error(t('badSize'))
    if (mode !== 'off' && !supportsReference(base.model)) throw new Error('生图带参考仅支持 V4.5 / V5')
    checkPrompts(batch ? cards : [cards[single]])
    const frames = indices.map(i => frameDraft(series,base,i))
    checkPrompts(frames)
    const limit = characterLimit(base.model)
    if (frames.some(frame => frame.characters.length > limit)) throw new Error(t('limit').replace('{n}',limit))
    if (batch && allDone) {
      for (const [i,card] of cards.entries()) {
        card.status = 'pending'
        seriesUI.refreshCard(i)
      }
    }
    // Freeze only text settings and the original canvas ID, never provider keys or image data.
    if (batch) series.checkpoint = {draft:base,canvasId}
    seriesUI.save()
    for (const [step,index] of indices.entries()) {
      const card = cards[index], params = frames[step]
      const title = card.title || '分镜 ' + (index+1)
      const position = '第 ' + (index+1) + ' / ' + cards.length + ' 张'
      stage(actor,label + ' · ' + position + '（' + title + '）',label,true)
      card.status = 'running'
      seriesUI.save()
      seriesUI.refreshCard(index)
      const id = referenceId(series,index,canvasId)
      let reference
      if (id !== null) {
        if (!await getImage(id)) throw new Error('图库中已找不到指定参考图，请重新选择来源')
        reference = {image:await getImageBlob(id),type:series.refType,strength:series.refStrength,fidelity:series.refFidelity}
      }
      const [png] = await generate(key,{...params,reference},signal)
      const name = '连续 ' + (index+1) + '/' + cards.length + ' · ' + title
      const record = await archiveResult(png,params,'generate',name,signal)
      card.imageId = record.id
      card.status = 'done'
      if (!seriesUI.pending().length) delete series.checkpoint
      seriesUI.save()
      seriesUI.refreshCard(index,record)
      showPage('studio')
      await setImage(record,true)
      $('photo').classList.add('develop')
      if (stoppingSeries && step+1 < indices.length) {
        finish('stopped','已停止后续 · 已完成 ' + (cards.length-seriesUI.pending().length) + ' / ' + cards.length + ' 张')
        refreshBalance()
        return
      }
    }
    finish('done',batch ? '✓ 连续出图已完成 · 共 ' + cards.length + ' 张' : '✓ 第 ' + (single+1) + ' 张已完成',true)
    haptic('success')
    refreshBalance()
  },() => {
    seriesUI.view()
    if (seriesUI.pending().length && !$('seriesStart').disabled) runShots(single)
  })
}

// Probe only the selected provider, with no draft, images or NovelAI credentials.
const models = initModelSwitcher({
  provider, openAPI, notify, work,
  onChange(config) {
    provider = config
    showProvider()
  }
})
provider = models.current()
const presets = new Map(PRESETS.map(p => [p.id,p]))
const popular = ['deepseek','gemini','openai','claude','siliconflow','auto']
const blankProvider = {id:'',baseUrl:'',model:'',protocol:'auto'}
const endpoint = $('endpoint'), apiKey = $('key'), modelName = $('modelName')
let slot = '', boundUrl = '', explicitUrl = false, fetchedModels
const protocols = {auto:'',openai:'OpenAI',responses:'Responses',claude:'Claude',gemini:'Gemini',azure:'Azure'}
choices('protocol',protocols,() => {
  showDetection()
  resetSuggestions()
})
$('protocol').firstChild.dataset.i = 'autoProtocol'

function renderProviders() {
  const connected = $('connectedProviders')
  connected.hidden = !provider
  connected.replaceChildren()
  for (const config of models.connected()) {
    const button = choice(config.id)
    button.append('✓ ',el('span',providerName(config.id)))
    button.onclick = () => showFields(config,true)
    connected.append(button)
  }
  choose('connectedProviders',slot)
  for (const [key,ids] of [['popular',popular],['otherProviders',[...presets.keys()].filter(id => !popular.includes(id))]]) {
    const group = $(key)
    group.replaceChildren()
    for (const id of ids) {
      const button = choice(id,providerName(id))
      button.dataset.provider = id
      button.onclick = () => {
        const pendingKey = !boundUrl && apiKey.value
        showFields(models.get(id) || presets.get(id),true)
        if (pendingKey) apiKey.value = pendingKey
      }
      group.append(button)
    }
  }
  choose('preset',$('preset').value || '')
  showDetection()
}
function updateAccess() {
  $('apiShortcut').classList.toggle('ready',!!(token || provider))
  $('connectNovel').hidden = !!token
}
function foldAI(expanded) {
  $('aiQuickFold').setAttribute('aria-expanded',expanded)
  $('aiOptionsPanel').inert = !expanded
}
foldAI(localStorage.aiQuickExpanded === 'true')
$('aiQuickFold').onclick = () => {
  const expanded = $('aiOptionsPanel').inert
  localStorage.aiQuickExpanded = expanded
  foldAI(expanded)
}
$('aiAttachImage').checked = localStorage.aiAttachImage === 'true'
$('aiAttachImage').onchange = () => {
  localStorage.aiAttachImage = $('aiAttachImage').checked
  updateAttachment()
}
function updateAttachment() {
  const key = !$('aiAttachImage').checked ? 'onlyText' : aiStyle?.cover ? 'withExample' : current ? 'withCanvas' : 'noExample'
  $('attachmentHint').textContent = $('referenceMode').textContent = t(key)
}
function showProvider() {
  renderNaming()
  updateAccess()
  models.renderOptions()
  $('connectGuide').hidden = !!provider
  const rail = $('providerRail')
  rail.hidden = !provider
  $('addAPI').hidden = false
  rail.replaceChildren()
  for (const config of models.connected()) {
    const selected = provider.id === config.id
    const button = choice(config.id)
    const name = el('span',config.model)
    if (selected) name.id = 'aiModel'
    button.append(el('span',providerName(config.id)),' · ',name)
    if (selected) {
      const badges = models.badges(config)
      if (badges) button.append(el('small',badges))
      button.append(' ✓')
      $('aiSelection').replaceChildren(el('span',providerName(config.id)), ' · ', el('span',config.model))
      if (badges) $('aiSelection').append(' · ',el('span',badges))
    }
    button.setAttribute('aria-pressed',selected)
    button.onclick = () => models.select(config.id)
    rail.append(button)
  }
  if (!provider) $('aiSelection').textContent = t('noProvider')
  $('aiQuickFold').title = $('aiSelection').textContent
  rail.scrollLeft = 0
  renderProviders()
  showTestNote()
}
function showTestNote() {
  const model = modelName.value.trim()
  choose('modelSuggestions',model)
  $('providerLabel').textContent = (model ? model + ' · ' : '') + t('testNote')
}
modelName.oninput = showTestNote
function showDetection(preview) {
  const id = preview ? preview.id : $('preset').value
  const protocol = preview ? preview.protocol : $('protocol').value
  const custom = id && (id === 'compatible' || presets.get(id).protocol !== protocol)
  const message = !preview && !boundUrl ? (apiKey.value || id ? 'needUrl' : 'autoSetup')
    : custom ? 'customSetup' : id === 'auto' ? 'relaySetup' : 'officialSetup'
  $('apiDetection').lastElementChild.textContent = t(message).replace('{name}',id && providerName(id))
  modelName.placeholder = t(protocol === 'azure' ? 'deployment' : 'autoModel')
}
function showSuggestions(names) {
  const rail = $('modelSuggestions')
  rail.hidden = !names.length
  rail.replaceChildren()
  for (const name of names.slice(0,12)) {
    const button = choice(name)
    button.append(el('span',name))
    button.onclick = () => {
      modelName.value = name
      showTestNote()
    }
    rail.append(button)
  }
  rail.scrollLeft = 0
  showTestNote()
}
function resetSuggestions() {
  fetchedModels = undefined
  showSuggestions(presetModels(presets.get($('preset').value) || blankProvider))
}
function showFields(p,explicit = false) {
  slot = p.id
  explicitUrl = explicit
  const id = isRelaySlot(slot) ? 'auto' : slot
  choose('preset',id)
  choose('protocol',p.protocol)
  choose('connectedProviders',slot)
  modelName.value = p.model
  boundUrl = endpoint.value = p.baseUrl
  apiKey.value = p.key || ''
  apiKey.required = !!presets.get(id)?.baseUrl
  $('headers').value = p.headers || ''
  $('rememberAI').checked = !models.get(slot) || models.remembered(slot)
  $('forgetAI').hidden = !models.get(slot)
  showDetection()
  resetSuggestions()
}
function openAPI(preset) {
  openSettings()
  if (preset !== provider) showFields(preset || blankProvider,!!preset)
  $('config').scrollTop = $('providerForm').offsetTop - 72
}
$('forgetAI').onclick = () => {
  models.forget(slot)
  showFields(provider || blankProvider)
}

// Split the original clipboard text before single-line inputs strip line breaks.
// An explicitly supplied URL outranks a key prefix. Never carry saved secrets to another host.
function applySetup(field,text) {
  const parsed = smartParseAPIInput(text)
  if (parsed.novelaiToken) {
    $('token').value = parsed.novelaiToken
    $('token').oninput()
    if (apiKey.value.includes(parsed.novelaiToken)) apiKey.value = models.get(slot)?.key || ''
    endpoint.value = boundUrl
    $('token').focus()
    notify(t('tokenMoved'))
    if (!parsed.key) return
  }
  const detected = detectProviderFromInput(parsed)
  if (parsed.baseUrl || (detected && (!explicitUrl || field === endpoint))) {
    const {id,baseUrl} = detected
    const current = $('preset').value
    const keepResponses = current === 'responses' && id === 'openai' && explicitUrl
    if (boundUrl !== baseUrl || (current !== id && !keepResponses)) {
      const sameHost = boundUrl && new URL(boundUrl).origin === new URL(baseUrl).origin
      const key = parsed.key || ((!boundUrl || sameHost) && field === endpoint ? apiKey.value : '')
      const headers = sameHost ? $('headers').value : ''
      const remember = $('rememberAI').checked
      let account = id
      if (id === 'auto') account = sameHost && isRelaySlot(slot) ? slot : 'auto:' + new URL(baseUrl).host
      const protocol = id === 'auto' && (!boundUrl || sameHost) ? $('protocol').value : detected.protocol
      // An address alone keeps the field blank so the server can recommend a model.
      const model = parsed.baseUrl ? parsed.model : detected.model
      showFields({id:account,baseUrl,protocol,key,headers,model},!!parsed.baseUrl)
      if (!remember) $('rememberAI').checked = false
      return
    }
    endpoint.value = boundUrl
    if (parsed.baseUrl) explicitUrl = true
  } else if (field === endpoint) {
    const remember = $('rememberAI').checked
    showFields({...blankProvider,key:parsed.key})
    $('rememberAI').checked = remember
    return
  }
  if (parsed.key || field === apiKey) apiKey.value = parsed.key
  if (parsed.model) modelName.value = parsed.model
  showDetection()
  if (fetchedModels) resetSuggestions()
  else showTestNote()
}
for (const field of [endpoint,apiKey]) {
  field.onpaste = event => {
    event.preventDefault()
    applySetup(field,event.clipboardData.getData('text/plain'))
  }
  field.oninput = event => {
    if (event.isComposing) return
    // Don't rewrite a partially typed host or interrupt the password caret.
    if ((event.inputType === 'insertText' && event.data?.length === 1) || event.inputType?.startsWith('delete')) {
      if (field === endpoint) {
        const preview = detectProviderFromInput(field.value)
        if (preview) showDetection(preview)
        else $('apiDetection').lastElementChild.textContent = t('needUrl')
        return
      }
      if (fetchedModels) resetSuggestions()
      if (!detectProviderFromInput({key:field.value})) {
        showDetection()
        return
      }
    }
    applySetup(field,field.value)
  }
}
endpoint.onchange = () => {
  if (endpoint.value !== boundUrl) applySetup(endpoint,endpoint.value)
}
apiKey.onchange = () => applySetup(apiKey,apiKey.value)
$('headers').oninput = resetSuggestions

async function discover(config,signal) {
  try {
    return await listModels(config,signal)
  } catch (error) {
    if (![404,405,501].includes(error.status) && error.code !== 'INVALID_MODEL_LIST') throw error
    return [] // Some gateways implement only the chat route.
  }
}
function configureAI(enable) {
  endpoint.onchange()
  if (smartParseAPIInput(apiKey.value).novelaiToken) return applySetup(apiKey,apiKey.value)
  if (!boundUrl) return notify(t('needUrl'))
  if (!apiKey.reportValidity()) return
  const config = {
    id:slot, protocol:$('protocol').value, model:modelName.value.trim(),
    baseUrl:boundUrl, key:apiKey.value.trim(), headers:$('headers').value.trim()
  }
  if (config.protocol === 'azure' && (!enable || !config.model)) return notify(t('deployment'))
  const remember = $('rememberAI').checked
  work(async signal => {
    $('providerForm').inert = true
    try {
      if (!enable || !config.model) {
        if (!enable || !fetchedModels) fetchedModels = await discover(config,signal)
        if (!$('config').open) return
        const recommended = fetchedModels.length ? fetchedModels : presetModels(presets.get(slot) || blankProvider)
        showSuggestions(recommended)
        if (!recommended.length) return notify(t('needModel'))
        if (!enable) {
          if (!fetchedModels.length) notify(t('usePresets'))
          return
        }
        modelName.value = config.model = recommended[0]
        showTestNote()
      }
      await testProvider(config,signal)
      if (!$('config').open) return
      models.connect(config,remember,fetchedModels)
      haptic('success')
      $('config').close()
      notify(config.model)
    } finally {
      $('providerForm').inert = false
    }
  })
}
$('fetchModels').onclick = () => configureAI(false)
$('providerForm').onsubmit = event => {
  event.preventDefault()
  configureAI(true)
}

const chatButtons = all('#aiChatMode button')
let chatMode
function setChatMode(mode) {
  chatMode = mode
  active('#aiChatMode button',chatButtons.find(button => button.dataset.chatMode === mode))
  localStorage.aiChatMode = mode
}
setChatMode(chatButtons.some(button => button.dataset.chatMode === localStorage.aiChatMode) ? localStorage.aiChatMode : 'prompt')
for (const button of chatButtons) button.onclick = () => setChatMode(button.dataset.chatMode)

const promptTargets = {
  prompt:{key:'aiSystemPrompt', standard:DEFAULT_SYSTEM_PROMPT},
  strict:{key:'aiStrictPrompt', standard:STRICT_SYSTEM_PROMPT}
}
const promptText = $('systemPromptText')
let editingPrompt, promptDrafts
function customPrompt(mode,text) {
  const value = text.trim()
  return value !== '' && value !== promptTargets[mode].standard
}
function storePrompt(mode,text) {
  const {key} = promptTargets[mode]
  if (customPrompt(mode,text)) localStorage.setItem(key,text)
  else localStorage.removeItem(key)
}
function updatePromptStatus() {
  const text = promptText.value
  const custom = customPrompt(editingPrompt,text)
  $('systemPromptCount').textContent = t('promptCount').replace('{n}',[...text].length)
  $('systemPromptBadge').classList.toggle('custom',custom)
  $('systemPromptBadge').textContent = t(custom ? 'promptCustom' : 'promptDefault')
}
function editPrompt(mode) {
  editingPrompt = mode
  active('#systemPromptTabs button',document.querySelector('[data-prompt-mode="' + mode + '"]'))
  promptText.value = promptDrafts[mode]
  promptText.scrollTop = 0
  updatePromptStatus()
}
function readPrompts(mode) {
  promptDrafts = {
    prompt:localStorage.aiSystemPrompt || DEFAULT_SYSTEM_PROMPT,
    strict:localStorage.aiStrictPrompt || STRICT_SYSTEM_PROMPT
  }
  editPrompt(mode)
}
$('openSystemPrompt').onclick = () => {
  readPrompts(chatMode === 'strict' ? 'strict' : 'prompt')
  $('systemPromptDialog').showModal()
  $('systemPromptDialog').scrollTop = 0
}
for (const button of all('#systemPromptTabs button')) button.onclick = () => editPrompt(button.dataset.promptMode)
promptText.oninput = () => {
  promptDrafts[editingPrompt] = promptText.value
  updatePromptStatus()
}
$('saveSystemPrompt').onclick = () => {
  for (const [mode,text] of Object.entries(promptDrafts)) storePrompt(mode,text)
  readPrompts(editingPrompt)
  haptic('success')
  notify(t('promptSaved'))
}
$('resetSystemPrompt').onclick = () => {
  const {key,standard} = promptTargets[editingPrompt]
  localStorage.removeItem(key)
  promptDrafts[editingPrompt] = standard
  editPrompt(editingPrompt)
  haptic('success')
  notify(t('promptReset'))
}
$('importSystemPrompt').onclick = () => $('systemPromptFile').click()
$('systemPromptFile').onchange = async event => {
  const [file] = event.target.files
  event.target.value = ''
  if (!file) return
  if (file.size > 2 * 1024 * 1024) return notify(t('promptFileLimit'))
  let next
  try {
    const text = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
    next = parseSystemPromptImport(text)
  } catch {
    return notify(t('promptInvalid'))
  }
  if (next.systemPrompt !== undefined) storePrompt('prompt',next.systemPrompt)
  if (next.strictPrompt !== undefined) storePrompt('strict',next.strictPrompt)
  if (next.chatMode !== undefined) setChatMode(next.chatMode)
  readPrompts(next.systemPrompt !== undefined ? 'prompt' : next.strictPrompt !== undefined ? 'strict' : editingPrompt)
  haptic('success')
  notify(t('promptImported'))
}
$('exportSystemPrompt').onclick = () => {
  const payload = exportSystemPromptPayload({
    chatMode, systemPrompt:localStorage.aiSystemPrompt, strictPrompt:localStorage.aiStrictPrompt
  })
  return exportJSON(JSON.stringify(payload,null,2),'SHANG-system-prompts.json')
}

// Preview and request share one serializer. The restoration plan never enters the HTTP payload.
function outgoing(action) {
  // Only the prompt-mode reverse shortcut starts from the image alone.
  const contextAction = action === 'reverse' && chatMode !== 'prompt' ? 'write' : action
  const current = draft(false)
  if (chatMode === 'strict') {
    current.prompt = $('prompt').value
    current.negative = $('undesired').value
  }
  const send = prepareSend({action:contextAction, instruction:$('instruction').value.trim(), draft:current, reference:aiStyle},
    filters,localRules)
  if (chatMode === 'pure_chat' && aiStyle) {
    send.text = send.text.replace(/^Style reference \(preserve weights and repetitions\): /m,'Style reference: ')
  }
  return send
}
let scope = 'global'
const rules = () => scope === 'global' ? filters : localRules
function updateFilters() {
  $('sendFilter').checked = $('sheetEnabled').checked = filters.enabled
  const local = filters.enabled && ruleCount(localRules)
  $('filterCount').textContent = ruleCount(filters) + (local ? ' · ' + t('localCount') + local : '')
  $('draftEnabled').checked = localRules.enabled
  $('localToggle').hidden = scope !== 'draft'
  for (const field of FILTER_FIELDS) $('rule-' + field).value = rules()[field]
  for (const input of all('#protections input')) input.checked = filters[input.id]
  for (const input of all('#filterPresets input')) input.checked = filters.presets.includes(input.value)
  if ($('sendPreview').open) previewSend()
}
function saveFilters(next) {
  localStorage.setItem('sendFilter',JSON.stringify(next))
  filters = next
}
function settingsChanged() {
  saveFilters(filters)
  updateFilters()
}
function localChanged() {
  scheduleDraft()
  updateFilters()
}
function previewSend() {
  const {text,removed} = outgoing($('previewActions').value)
  const describe = entry => t(entry.field) + (entry.slot === null ? '' : ' #' + (entry.slot + 1)) + ' · ' + entry.text
  $('sendText').textContent = text || '—'
  $('restoreList').textContent = removed.filter(r => r.restore).map(describe).join('\n') || '—'
  $('blockedList').textContent = removed.filter(r => !r.restore).map(describe).join('\n') || '—'
}
$('sendPreview').ontoggle = () => { if ($('sendPreview').open) previewSend() }
choices('previewActions',{write:'',optimize:'',angle:'',style:''},previewSend)
for (const button of $('previewActions').children) {
  button.dataset.i = button.dataset.value === 'write' ? 'ai' : button.dataset.value
}
for (const field of FILTER_FIELDS) {
  const label = el('label'), title = el('span'), box = el('textarea')
  title.dataset.i = field
  box.id = 'rule-' + field
  box.rows = 2
  box.oninput = () => {
    rules()[field] = box.value
    if (scope === 'draft') localChanged()
    else settingsChanged()
  }
  label.append(title,box)
  $('filterFields').append(label)
}
for (const [id,terms] of Object.entries(FILTER_PRESETS)) {
  const line = el('label'), box = el('input'), title = el('span')
  box.type = 'checkbox'
  box.value = id
  line.className = 'row'
  title.dataset.i = id === 'appearance' ? 'ageAppearance' : id
  line.append(box,title,el('small',terms.length))
  $('filterPresets').append(line)
  box.onchange = () => {
    filters.presets = all('#filterPresets :checked').map(input => input.value)
    settingsChanged()
  }
}
for (const input of all('#protections input')) input.onchange = () => {
  filters[input.id] = input.checked
  settingsChanged()
}
$('sendFilter').onchange = $('sheetEnabled').onchange = e => {
  filters.enabled = e.target.checked
  settingsChanged()
}
$('draftEnabled').onchange = e => {
  localRules.enabled = e.target.checked
  localChanged()
}
for (const button of all('#filterScope button')) button.onclick = () => {
  scope = button.dataset.scope
  active('#filterScope button',button)
  updateFilters()
}
$('filterSettings').onclick = () => {
  document.querySelector('[data-scope="' + scope + '"]').click()
  $('filterSheet').showModal()
  $('filterSheet').scrollTop = 0
}
function reportFilterError(error) {
  const message = typeof error.code === 'string' ? t(error.code) : error.message
  notify(error.field ? message + ' · ' + error.field : message)
}
$('filterImport').onclick = () => $('filterFile').click()
$('filterFile').onchange = async event => {
  const [file] = event.target.files
  event.target.value = ''
  if (!file) return
  if (file.size > 2 * 1024 * 1024) return notify(t('filterFileLimit'))
  try {
    const text = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
    const next = parseFilterImport(text,filters)
    const count = ruleCount({...next,enabled:true})
    saveFilters(next)
    document.querySelector('#filterScope [data-scope=global]').click()
    notify(t('filterImported').replace('{n}',count))
  } catch (error) {
    reportFilterError(error)
  }
}
$('filterExport').onclick = async () => {
  try {
    const text = JSON.stringify(exportFilterPayload(filters),null,2)
    if (new Blob([text]).size > 2 * 1024 * 1024) return notify(t('filterFileLimit'))
    await exportJSON(text,'SHANG-send-filter.json')
  } catch (error) {
    reportFilterError(error)
  }
}

function clearFill() {
  beforeAI = null
  filledInstruction = ''
  $('aiResult').hidden = true
  if (live.dataset.state !== 'running') live.hidden = true
}
function showFill() {
  $('fillStatus').textContent = t('fillStatus').replace('{n}',beforeAI.count)
  $('aiResult').hidden = false
}
$('viewPositive').onclick = () => {
  showPage('write')
  document.querySelector('[data-for=positive]').click()
  $('prompt').closest('.editor-area').scrollIntoView({block:'nearest'})
}
$('undoFill').onclick = () => {
  const {params,style} = beforeAI
  draftStyle = style
  restore(params)
  flushDraft()
}
function ask(action,image,auto = action === 'write' && $('autoRun').checked) {
  if (!provider) return openAPI()
  if (auto && !token) return $('connectNovel').click()
  const config = provider
  const actor = providerName(config.id) + ' · ' + config.model
  const label = t(action === 'write' ? 'ai' : action)
  const instruction = $('instruction').value.trim()
  const prompts = {chatMode, systemPrompt:localStorage.aiSystemPrompt, strictPrompt:localStorage.aiStrictPrompt}
  work(async signal => {
    stage(actor,t('prepare'),label,false,'write')
    const send = outgoing(action)
    let attachment = image
    if (action !== 'reverse' && $('aiAttachImage').checked) {
      attachment = aiStyle?.cover || (current && await getImageBlob(current.id))
    }
    if (!attachment && !send.text) return notify(t('nothing'))
    await paintStage(signal)
    stage(actor,t('waiting'),label,true)
    const received = () => {
      stage(actor,t('restoring'),label)
      return paintStage(signal)
    }
    const answer = send.restore(await askAI(config,{action,text:send.text,image:attachment,signal,received,...prompts}))
    signal.throwIfAborted()
    const params = { ...draft(false), prompt:$('prompt').value, negative:$('undesired').value }
    const style = draftStyle
    const previousInstruction = filledInstruction
    if (!restore(answer,false)) return
    filledInstruction = action === 'write' ? instruction : previousInstruction
    beforeAI = {params,style,count:characters.length}
    showFill()
    flushDraft()
    haptic('success')
    const summary = '✓ ' + t('filled').replace('{n}',send.removed.filter(row => row.restore).length)
    if (!auto) return finish('done',summary)
    await runGeneration(signal,true)
  },() => ask(action,image,auto))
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
  const config = provider
  const actor = providerName(config.id) + ' · ' + config.model
  work(async signal => {
    stage(actor,t('prepare'),t('name'),false,'name')
    const image = await getImageBlob(record.id)
    const prompt = filterText(record.params.prompt || '',filters,record.params.sendFilter)
    signal.throwIfAborted()
    stage(actor,t('waiting'),t('name'),true)
    const received = () => {
      stage(actor,t('naming'),t('name'))
      return paintStage(signal)
    }
    const title = await nameImage(config,{image,prompt,lang:document.documentElement.lang,signal,received})
    signal.throwIfAborted()
    record.title = title
    await updateRecord(record)
    if (!galleryDirty && gallerySort.dataset.sort === 'name') await renderGallery()
    if ($('detail').open) $('title').value = title
    finish('done','✓ ' + t('named') + ' · ' + title)
    haptic('success')
  },() => autoName(record))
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
  previews.delete(img)
  img.removeAttribute('src')
  if (old?.url) releaseOriginal(old.id, old.url)
  if (old?.thumb) URL.revokeObjectURL(old.thumb)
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
let multi = false
const selectedImages = new Set()
let galleryDirty = true
let generation = 0
let galleryCursor, matches, searchTimer
const batch = 24
const tiles = $('tiles')
const sortButtons = all('#gallerySort button')
let gallerySort = sortButtons.find(b => b.dataset.sort === localStorage.gallerySort) || sortButtons[0]
active('#gallerySort button',gallerySort)
for (const button of sortButtons) button.onclick = () => {
  if (gallerySort === button) return
  gallerySort = button
  active('#gallerySort button',button)
  localStorage.gallerySort = button.dataset.sort
  renderGallery().catch(error => notify(error.message))
}
function setColumns(button) {
  tiles.dataset.cols = button.dataset.cols
  active('#galleryCols button',button)
}
const colButtons = all('#galleryCols button')
setColumns(colButtons.find(b => b.dataset.cols === localStorage.galleryCols) || colButtons[0])
for (const button of colButtons) button.onclick = () => {
  setColumns(button)
  localStorage.galleryCols = button.dataset.cols
}
const tail = el('div')
tiles.after(tail)
const more = new IntersectionObserver(entries => {
  if (entries.some(entry => entry.isIntersecting) && page === 'gallery' && !galleryDirty && !tiles.hasAttribute('aria-busy')) {
    renderGallery(true).catch(error => notify(error.message))
  }
}, { rootMargin:'240px 0px' })

$('folder').value = ''
let folders = []
let folderCounts
let organizing
const namingPanel = $('galleryOrganizePanel')
const autoNaming = $('autoNameOnGenerate')
choose('namingScope','pending')
choose('namingMode',localStorage.galleryNamingMode === 'ai' ? 'ai' : 'local')
autoNaming.checked = localStorage.autoNameOnGenerate === 'true'
autoNaming.onchange = () => { localStorage.autoNameOnGenerate = autoNaming.checked }
$('galleryOrganize').onclick = () => {
  namingPanel.hidden = !namingPanel.hidden
  $('galleryOrganize').setAttribute('aria-expanded',!namingPanel.hidden)
}
for (const b of all('#namingScope button')) b.onclick = () => {
  choose('namingScope',b.dataset.value)
  if (b.dataset.value === 'selected' && !multi) setMulti(true)
}
for (const b of all('#namingMode button')) b.onclick = () => {
  choose('namingMode',b.dataset.value)
  localStorage.galleryNamingMode = b.dataset.value
  renderNaming()
}
$('connectNaming').onclick = () => openAPI()
function namingProvider() {
  return localStorage.galleryNamingProviderId ? models.get(localStorage.galleryNamingProviderId) : provider
}
function renderNaming() {
  const ai = $('namingMode').value === 'ai'
  // A forgotten session-only connection is not permission to auto-send elsewhere.
  if (localStorage.galleryNamingProviderId && !namingProvider()) {
    localStorage.removeItem('galleryNamingProviderId')
    if (ai) {
      autoNaming.checked = false
      localStorage.autoNameOnGenerate = 'false'
    }
  }
  const config = namingProvider()
  const rail = $('namingProviders')
  rail.hidden = !ai || !provider
  rail.replaceChildren()
  if (!rail.hidden) for (const item of models.connected()) {
    const button = choice(item.id,providerName(item.id))
    button.setAttribute('aria-pressed',item.id === config?.id)
    button.disabled = !!organizing
    button.onclick = () => {
      localStorage.galleryNamingProviderId = item.id
      renderNaming()
    }
    rail.append(button)
  }
  $('namingBadge').textContent = ai ? 'AI · API' : t('localBadge')
  $('namingNotice').textContent = !ai ? t('localNotice') : !config ? t('namingMissing') :
    t('namingNotice').replace('{model}',() => providerName(config.id) + ' · ' + config.model)
  $('connectNaming').hidden = !ai || !!provider
  $('startOrganize').disabled = autoNaming.disabled = ai && !config
  $('startOrganize').hidden = !!organizing
  $('stopOrganize').hidden = $('organizeProgress').hidden = !organizing
  for (const b of all('#namingMode button,#namingScope button')) b.disabled = !!organizing
}
async function organizeRecord(record,config,signal) {
  const {params} = record
  const clean = text => filterText(text,filters,params.sendFilter)
  const result = config ? await organizeImage(config,{
    image:await getImageBlob(record.id),
    prompt:clean([...(params.characters || []).flatMap(c => [c.name,c.prompt]),params.prompt].filter(Boolean).join(', ')),
    existingFolders:folders.slice(0,30).filter(name => clean(name) === name),lang:document.documentElement.lang,signal
  }) : localOrganizeRecord(record,folders)
  signal.throwIfAborted()
  if (!result.title && !result.role) return false
  const saved = await saveImage({...record,title:result.title || record.title,folder:result.role || record.folder},record)
  if (!saved) return false
  if (current?.id === saved.id) current = saved
  if ($('detail').open && detail.id === saved.id) {
    if ($('title').value === detail.title) $('title').value = saved.title
    if ($('group').value === detail.folder) $('group').value = saved.folder
    detail = saved
  }
  Object.assign(record,saved)
  if (page === 'gallery') await refreshGallery()
  else {
    galleryDirty = true
    await updateFolders()
  }
  return true
}
async function organizeGenerated(record) {
  const ai = $('namingMode').value === 'ai'
  const config = ai && namingProvider()
  if (ai && !config) return notify(t('namingMissing'))
  await updateFolders()
  await organizeRecord(record,config,new AbortController().signal)
}
$('stopOrganize').onclick = () => organizing.abort()
$('startOrganize').onclick = async () => {
  if (organizing) return
  const scope = $('namingScope').value
  const config = $('namingMode').value === 'ai' && namingProvider()
  organizing = new AbortController()
  const {signal} = organizing
  let done = 0
  $('organizeProgress').textContent = t('working')
  renderNaming()
  try {
    const ids = scope === 'selected' ? [...selectedImages] : await matchingIds(row =>
      scope === 'all' || !row.folder || !row.title.trim() || /^(?:未命名|untitled|無題)(?:\s|\d|$)/i.test(row.title))
    for (const [index,id] of ids.entries()) {
      signal.throwIfAborted()
      $('organizeProgress').textContent = t('organizing').replace('{n}',(index+1) + ' / ' + ids.length)
      const record = await getImage(id)
      if (record && await organizeRecord(record,config,signal)) done++
    }
    notify(t('organized').replace('{n}',done))
  } catch (error) {
    notify((signal.aborted ? t('stopped') : failure(error)) + ' · ' + t('organized').replace('{n}',done))
  } finally {
    organizing = null
    renderNaming()
  }
}
let folderOrder = JSON.parse(localStorage.galleryFolderOrder || '[]')
function storeOrder(order) {
  folderOrder = order
  if (order.length) localStorage.galleryFolderOrder = JSON.stringify(order)
  else localStorage.removeItem('galleryFolderOrder')
}
function applyOrder(order) {
  storeOrder(order)
  renderFolders()
  if (manager.open) renderFolderRows()
  haptic('success')
}
function reorder(from,to,after) {
  if (from === to) return
  const order = folders.filter(name => name !== from)
  order.splice(order.indexOf(to) + Number(after),0,from)
  applyOrder(order)
}
function selectFolder(name,button) {
  $('folder').value = name
  active('#folder button',button)
}
async function updateFolders() {
  folderCounts = await listFolders()
  renderFolders()
}
function renderFolders() {
  const counts = folderCounts
  folders = orderedFolders([...counts.keys()].filter(Boolean),folderOrder)
  if (folderOrder.length && JSON.stringify(folders) !== JSON.stringify(folderOrder)) storeOrder(folders)
  const left = $('folder').scrollLeft
  const previous = $('folder').value
  const selected = counts.has(previous) ? previous : ''
  $('folder').replaceChildren()
  $('folders').replaceChildren()
  for (const name of ['',...folders,null]) {
    const button = name === null ? el('button') : choice(name)
    const label = el('span',name)
    if (!name) {
      label.dataset.i = name === null ? 'unfiled' : 'all'
      label.textContent = t(label.dataset.i)
    }
    button.append(label,el('small',counts.get(name)))
    button.onclick = () => {
      selectFolder(name,button)
      filterGallery()
    }
    $('folder').append(button)
    if (selected === name) selectFolder(name,button)
    if (name !== '') {
      const pick = choice(name || '',label.textContent)
      pick.onclick = () => { $('group').value = pick.dataset.value }
      $('folders').append(pick)
    }
  }
  $('folders').hidden = !folders.length
  $('folder').scrollLeft = left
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
    if (favorites && !record.favorite || group !== '' && record.folder !== (group ?? '')) return false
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
  tile.classList.toggle('selected',multi ? selectedImages.has(record.id) : picked.some(item => item.id === record.id))
  const open = el('button')
  const thumb = el('img')
  thumb.loading = 'lazy'
  thumb.decoding = 'async'
  thumb.alt = ''
  thumb.src = thumbUrl(record)
  open.append(thumb,el('span',record.title))
  if (multi) open.setAttribute('aria-pressed',selectedImages.has(record.id))
  open.onclick = () => {
    if (multi) {
      if (selectedImages.has(record.id)) selectedImages.delete(record.id)
      else selectedImages.add(record.id)
      tile.classList.toggle('selected',selectedImages.has(record.id))
      open.setAttribute('aria-pressed',selectedImages.has(record.id))
      return updateBatchBar()
    }
    if (choosingImage === 'edit') return retouch(record)
    if (choosingImage === 'studio') {
      showPage('studio')
      return setImage(record)
    }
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
  const del = el('button')
  del.className = 'tile-action tile-delete'
  del.title = t('quickDelete')
  del.setAttribute('aria-label', del.title)
  icon(del,'trash')
  del.onclick = e => {
    e.stopPropagation()
    work(async () => {
      const snapshot = structuredClone(record)
      const blob = await getImageBlob(record.id)
      const wasCurrent = current?.id === record.id
      await applyBatch([record.id],{delete:true})
      notify(t('quickDeleted'), () => work(async () => {
        const restored = await restoreImage(snapshot,blob)
        if (wasCurrent) await setImage(restored,true)
        await refreshGallery()
        haptic('success')
        notify(t('restoredImage'))
      }))
    })
  }
  const star = el('button')
  star.className = 'tile-action tile-star'
  star.title = t('favorites')
  icon(star,'star')
  star.classList.toggle('starred',record.favorite)
  star.onclick = () => work(async () => {
    record.favorite = !record.favorite
    await updateRecord(record)
  })
  tile.append(open,del,star)
  return tile
}
async function renderGallery(append = false) {
  const version = ++generation
  more.disconnect()
  tiles.setAttribute('aria-busy','true')
  if (!append) {
    matches = filterImages()
    galleryCursor = undefined
  }
  try {
    const rows = await listImages({ sort:gallerySort.dataset.sort, cursor:galleryCursor, limit:batch, matches })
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
    galleryCursor = rows.length === batch ? rows.at(-1) : undefined
    if (galleryCursor) more.observe(tail)
  } finally {
    if (version === generation) tiles.removeAttribute('aria-busy')
  }
}
function filterGallery() {
  clearTimeout(searchTimer)
  if (multi) clearSelection()
  renderGallery().catch(error => notify(error.message))
}
$('query').oninput = () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(filterGallery,180)
}
$('favorites').onclick = () => {
  $('favorites').setAttribute('aria-pressed',$('favorites').classList.toggle('active'))
  filterGallery()
}
$('compare').onclick = () => {
  if (multi) setMulti(false)
  compare = $('compare').classList.toggle('active')
  resetPicked()
  $('pickTwo').hidden = !compare
}

function updateBatchBar() {
  $('batchCount').textContent = t('selectedImages').replace('{n}',selectedImages.size)
  for (const button of all('#galleryBatchBar button:not(#batchAll)')) button.disabled = !selectedImages.size
}
function syncSelection() {
  for (const tile of tiles.children) {
    const selected = selectedImages.has(Number(tile.dataset.id))
    tile.classList.toggle('selected',selected)
    if (multi) tile.firstElementChild.setAttribute('aria-pressed',selected)
    else tile.firstElementChild.removeAttribute('aria-pressed')
  }
  updateBatchBar()
}
function clearSelection() {
  selectedImages.clear()
  syncSelection()
}
function setMulti(on) {
  if (compare) $('compare').click()
  multi = on
  $('galleryMulti').dataset.i = on ? 'endSelect' : 'multiSelect'
  $('galleryMulti').textContent = t($('galleryMulti').dataset.i)
  $('galleryMulti').setAttribute('aria-pressed',on)
  $('galleryBatchBar').hidden = !on
  tiles.classList.toggle('selecting',on)
  clearSelection()
}
$('galleryMulti').onclick = () => setMulti(!multi)
$('batchAll').onclick = () => work(async () => {
  // Include the rest of the filtered gallery, even if only 24 thumbnails are mounted.
  const filter = matches
  const ids = await matchingIds(filter)
  if (!multi || filter !== matches) return
  if (ids.length === selectedImages.size) selectedImages.clear()
  else for (const id of ids) selectedImages.add(id)
  syncSelection()
})
async function applyBatch(ids,changes) {
  const previous = await batchImages(ids,changes)
  if (changes.delete === true) {
    for (const id of ids) {
      if (thumbUrlCache.has(id)) URL.revokeObjectURL(thumbUrlCache.get(id))
      thumbUrlCache.delete(id)
    }
    if (current && ids.includes(current.id)) await setImage((await listImages({limit:1}))[0] || null,true)
  } else if (current && ids.includes(current.id)) {
    if (changes instanceof Map) current.folder = changes.get(current.id)
    else Object.assign(current,changes)
  }
  if (multi) setMulti(false)
  resetPicked()
  await refreshGallery()
  haptic('success')
  return previous
}
$('batchFavorite').onclick = () => work(() => applyBatch([...selectedImages],{favorite:true}))
$('batchDelete').onclick = () => {
  const ids = [...selectedImages]
  if (confirm(t('batchRemoveConfirm').replace('{n}',ids.length))) work(() => applyBatch(ids,{delete:true}))
}
$('batchSave').onclick = () => work(async signal => {
  const ids = [...selectedImages]
  // Decode, sanitize and release one original at a time, especially for large images.
  for (const [i,id] of ids.entries()) {
    signal.throwIfAborted()
    cancel.textContent = (i+1) + ' / ' + ids.length + ' · ' + t('cancel')
    await exportImage({id},false,true)
  }
  notify(t('cleanSaved').replace('{n}',ids.length))
})

const manager = $('folderManagerDialog')
$('resetFolderOrder').onclick = () => {
  const previous = folderOrder
  applyOrder([])
  notify(t('defaultOrder'),() => applyOrder(previous))
}
function drop(ids,folder) {
  const dialog = $('dropCreateDialog')
  if (folder === null) {
    $('dropName').value = ''
    $('dropConfirm').onclick = () => {
      const name = validFolder($('dropName'))
      if (!name) return
      dialog.close()
      drop(ids,name)
    }
    dialog.showModal()
    $('dropName').focus()
    return
  }
  work(async () => {
    const before = await applyBatch(ids,{folder})
    notify(t('movedPhotos').replace('{n}',before.size).replace('{name}',() => folder || t('unfiled')),
      () => work(() => applyBatch([...before.keys()],before)))
  })
}
$('dropName').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('dropConfirm').click() }
setupGalleryDrag({
  t,haptic,drop,reorder,
  folders:() => [...folders.map(name => [name,folderCounts.get(name)]),['',folderCounts.get(null)]],
  ids:id => multi && selectedImages.has(id) ? [...selectedImages] : [id]
})
function pickFolder(source,commit) {
  const picker = $('folderPicker')
  $('targetHeading').textContent = t(source ? 'mergeFolder' : 'moveToFolder')
  $('targetFolders').replaceChildren()
  for (const name of source ? folders.filter(name => name !== source) : [...folders,'']) {
    const button = el('button',name || t('unfiled'))
    button.dataset.targetFolder = name
    button.onclick = () => work(async () => {
      await commit(name)
      picker.close()
    })
    $('targetFolders').append(button)
  }
  if (source) manager.close()
  picker.onclose = source ? () => manager.showModal() : null
  picker.showModal()
}
$('batchMove').onclick = () => pickFolder(null,folder => applyBatch([...selectedImages],{folder}))
function validFolder(input) {
  const name = input.value.trim()
  if (name && !folders.includes(name)) return name
  notify(t(name ? 'duplicateFolder' : 'folderName'))
  input.focus()
}
async function moveFolder(from,to) {
  await changeFolder(from,to)
  storeOrder(changedOrder(folderOrder,from,to))
  if (current?.folder === from) current.folder = to
  if ($('folder').value === from) $('folder').value = to || null
  await refreshGallery()
  renderFolderRows()
}
function renderFolderRows() {
  $('folderRows').replaceChildren()
  $('resetFolderOrder').disabled = !folderOrder.length
  for (const name of folders) {
    const row = el('div')
    row.dataset.folderName = name
    const label = el('strong',name)
    const controls = el('div')
    controls.className = 'row'
    const action = (key,text) => {
      const button = el('button',t(text))
      button.dataset.folderAction = key
      controls.append(button)
      return button
    }
    const rename = action('rename','renameFolder')
    rename.onclick = () => {
      const field = el('input')
      field.value = name
      field.setAttribute('aria-label',t('folderName'))
      label.replaceWith(field)
      field.select()
      rename.textContent = t('done')
      rename.onclick = () => {
        if (field.value.trim() === name) return renderFolderRows()
        const next = validFolder(field)
        if (next) work(() => moveFolder(name,next))
      }
      field.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) rename.click() }
    }
    const merge = action('merge','mergeFolder')
    merge.disabled = folders.length < 2
    merge.onclick = () => pickFolder(name,target => moveFolder(name,target))
    const remove = action('delete','removeFolder')
    remove.className = 'danger'
    remove.onclick = () => {
      if (confirm(t('removeFolderConfirm').replace('{name}',() => name))) work(() => moveFolder(name,''))
    }
    const grip = el('span','⋮⋮')
    grip.className = 'folder-grip'
    row.append(grip,label,controls)
    $('folderRows').append(row)
  }
}
$('manageFolders').onclick = () => {
  if (multi) setMulti(false)
  $('folderName').value = ''
  renderFolderRows()
  manager.showModal()
}
$('createFolder').onclick = () => {
  const name = validFolder($('folderName'))
  if (name) work(async () => {
    await createFolder(name)
    $('folderName').value = ''
    await updateFolders()
    renderFolderRows()
    haptic('success')
  })
}
$('folderName').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('createFolder').click() }

// Resolve boundaries before dragging. Only the selected image requests an original.
let neighbors
function indexLightbox(record) {
  const pair = neighbors = {0:record}
  if (!record) return // Sample or A/B comparison
  for (const step of [-1,1]) {
    const range = step === 1 ? {before:record.id} : {after:record.id}
    listImages({...range,limit:1}).then(([row]) => {
      pair[step] = row
    }).catch(e => notify(e.message))
  }
}
function openImages(items,index) {
  items.forEach((item,i) => { item.index = i })
  const img = el('img')
  $('pictures').replaceChildren(img)
  $('lightbox').showModal()
  let url
  const display = async item => {
    const i = item.index
    neighbors = {'-1':items[i-1],0:item,1:items[i+1]}
    $('lightTitle').textContent = item.title
    const blob = await item.blob()
    if (neighbors?.[0] !== item || !$('lightbox').open) return
    if (url) URL.revokeObjectURL(url)
    img.src = url = URL.createObjectURL(blob)
  }
  for (const item of items) item.display = () => display(item).catch(error => notify(error.message))
  items[index].display()
  $('lightbox').onclose = () => {
    if (url) URL.revokeObjectURL(url)
    if (!$('lightbox').open) {
      neighbors = null
      $('pictures').replaceChildren()
    }
  }
}
function lightbox(title,records) {
  indexLightbox(records.length === 1 ? records[0] : null)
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
    if (!$('lightbox').open) {
      neighbors = null
      $('pictures').replaceChildren()
    }
  }
}
$('expand').onclick = () => lightbox(current?.title || t('sample'),[current])
$('photo').onclick = () => { if (current && $('mask').hidden) $('expand').click() }
function imageAt(step) {
  if ($('lightbox').open) return neighbors[step]
  if (!step) return detail
  const tile = tiles.querySelector('[data-id="' + detail.id + '"]')
  if (tile) return tileRecords.get(step === 1 ? tile.nextElementSibling : tile.previousElementSibling)
}
function turnImage(next) {
  if (!$('lightbox').open) return inspect(next)
  if (next.display) return next.display()
  indexLightbox(next)
  $('lightTitle').textContent = next.title
  showOriginal($('pictures').firstElementChild,next).catch(e => notify(e.message))
}
$('saveArtist').onclick = () => {
  $('detail').close()
  artists.saveGallery(detail).catch(e => notify(e.message))
}
$('saveRef').onclick = () => work(async () => {
  await refs.saveGallery(detail)
  notify(t('saved'))
})
$('setRef').onclick = () => work(() => refs.attachGallery(detail))
$('setMain').onclick = () => {
  $('detail').close()
  setImage(detail,true)
  showPage('studio')
}
function hasWords(params) {
  return !!(params.prompt || params.negative || params.characters?.length)
}
function renderMeta({width,height,params}) {
  const fields = $('metaSummary')
  fields.replaceChildren()
  const words = hasWords(params)
  const label = params.metaSource === 'stealth' ? 'metaStealth' : params.metaSource === 'sd' ? 'metaSD' :
    words ? 'metaComplete' : 'metaNone'
  $('metaBadge').textContent = t(label)
  $('metaSize').textContent = width + ' × ' + height
  $('reuse').disabled = !words && params.seed == null && !params.sampler && !params.model
  $('reuseWords').disabled = !words
  function line(name,value) {
    const row = el('div'), group = el('div'), copy = el('button',t('copy'))
    row.className = 'row spread'
    group.append(el('small',name),el('p',value || '—'))
    copy.disabled = !value
    copy.onclick = () => navigator.clipboard.writeText(value).then(() => notify(t('copied')),e => notify(e.message))
    row.append(group,copy)
    fields.append(row)
  }
  const model = Object.hasOwn(MODELS,params.model) ? MODELS[params.model] : params.model
  const sampler = Object.hasOwn(SAMPLERS,params.sampler) ? SAMPLERS[params.sampler] : params.sampler
  const settings = [t('metaOriginal') + ' ' + $('metaSize').textContent]
  for (const [key,value] of [[t('imageModel'),model],['Steps',params.steps],['Scale',params.scale],
    [t('sampler'),sampler],['Seed',params.seed],['Schedule',params.noise_schedule]]) {
    if (value != null) settings.push(key + ' ' + value)
  }
  line(t('info'),settings.join(' · '))
  if (words) {
    line(t('positive'),params.prompt)
    line(t('negative'),params.negative)
  }
  for (const [i,c] of (params.characters || []).entries()) {
    const title = t('characters') + ' ' + (i+1) + (c.name ? ' · ' + c.name : '')
    if (c.x != null && c.y != null) line(title,'x: ' + c.x + ' · y: ' + c.y)
    line(title + ' · ' + t('positive'),c.prompt)
    line(title + ' · ' + t('negative'),c.negative)
  }
}
function inspect(record) {
  detail = record
  $('metaInfo').open = false
  renderMeta(record)
  if (galleryCursor?.id === record.id && !tiles.hasAttribute('aria-busy')) {
    renderGallery(true).catch(e => notify(e.message))
  }
  $('favorite').classList.toggle('starred',record.favorite)
  $('favorite').setAttribute('aria-pressed',record.favorite)
  showOriginal($('full'),record).catch(error => notify(error.message))
  $('title').value = record.title
  $('group').value = record.folder
  $('detailPrompt').value = record.params.prompt ?? ''
  $('detailNegative').value = record.params.negative ?? ''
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
  if ($('detail').contains(live)) {
    if (live.dataset.state === 'running') document.body.append(live)
    else live.hidden = true
  }
  if ($('detail').contains(taskAlert)) {
    if (!taskAlert.hidden) document.body.append(taskAlert)
  }
  clearOriginal($('full'))
  $('detail').classList.remove('immersive')
  $('detailExpand').setAttribute('aria-pressed',false)
}
$('full').onclick = () => lightbox(detail.title,[detail])
$('detailExpand').onclick = () => {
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
    tile.querySelector('.tile-star')?.classList.toggle('starred',record.favorite)
  }
  $('empty').hidden = !!tiles.childElementCount
}
$('update').onclick = () => work(async () => {
  const params = {...detail.params}
  for (const [key,id] of [['prompt','detailPrompt'],['negative','detailNegative']]) {
    if (key in params || $(id).value) params[key] = $(id).value
  }
  const updated = {...detail,title:$('title').value.trim(),folder:$('group').value.trim(),params}
  await saveImage(updated)
  if (current?.id === updated.id) current = updated
  $('detail').close()
  await refreshGallery()
  haptic('success')
  notify(t('saved'))
})
function imageParams(record) {
  const params = {width:record.width,height:record.height,...record.params}
  if (params.metaSource === 'sd' && params.sampler) {
    const sampler = params.sampler.toLowerCase().replace(/ karras$/, '').replace(/ a$/, ' ancestral')
    const known = Object.keys(SAMPLERS).find(key => SAMPLERS[key].toLowerCase() === sampler)
    if (known) params.sampler = known
    if (/ karras$/i.test(record.params.sampler)) params.noise_schedule = 'karras'
  }
  return params
}
$('viewImported').onclick = () => {
  inspect(current)
  $('metaInfo').open = true
}
$('reuse').onclick = () => {
  $('detail').close()
  prompts.detach()
  draftStyle = null
  setImage(detail)
  restore(imageParams(detail))
  flushDraft()
  updateBadges()
}
$('reuseWords').onclick = () => {
  const {prompt,negative,characters} = detail.params
  $('detail').close()
  prompts.detach()
  draftStyle = null
  restore({prompt,negative,characters},true,true)
  flushDraft()
  updateBadges()
}
$('reuseAI').onclick = () => work(async () => {
  const {title,thumb,params} = detail
  const cover = await asDataUrl(thumb)
  $('detail').close()
  applyStyle({name:title,cover,text:params.prompt || '',prompt:params.prompt || '',
    negative:params.negative || '',characters:params.characters || []},'ai')
})
function retouch(record) {
  prompts.detach()
  setImage(record)
  if (hasWords(record.params)) restore(imageParams(record))
  showPage('edit')
}
$('detailUpscale').onclick = () => {
  $('detail').close()
  retouch(detail)
  $('quickUpscale').click()
}
$('quickUpscale').onclick = () => {
  showPage('edit')
  document.querySelector('[data-tool=upscale]').click()
  $('upscale').scrollIntoView({block:'nearest'})
}
$('retouch').onclick = () => {
  $('detail').close()
  retouch(detail)
}
$('delete').onclick = () => {
  haptic('error')
  if (!confirm(t('removeConfirm'))) return
  const id = detail.id
  // The dialog's close event can arrive after IndexedDB deletion evicts the
  // original URL. Detach the preview now, including an in-flight decode.
  clearOriginal($('full'))
  $('detail').close()
  work(() => applyBatch([id],{delete:true}))
}
for (const button of all('[data-import]')) button.onclick = () => {
  if ($('picker').open) $('picker').close()
  $('upload').multiple = page === 'gallery'
  $('upload').click()
}
$('upload').onchange = e => {
  const files = [...e.target.files]
  e.target.value = ''
  work(async signal => {
    let last
    let withWords = 0
    for (const file of files) {
      signal.throwIfAborted()
      const params = await readPngMeta(file)
      if (hasWords(params)) withWords++
      let blob = file
      if (file.type !== 'image/png') {
        const image = await createImageBitmap(file)
        blob = await rasterPNG(image,image.width,image.height)
        image.close()
      }
      last = await addImage(blob,file.name.replace(/\.[^.]+$/, ''),params)
      galleryDirty = true
    }
    if (last) await setImage(last)
    if (last && page === 'edit') $('editPrompt').value = last.params.prompt || $('prompt').value
    if (page === 'gallery') await refreshGallery()
    notify(t('importSummary').replace('{n}',files.length).replace('{m}',withWords))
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
async function exportImage(record,share,clean) {
  if (!record) return notify(t('noPhoto'))
  const filename = clean ? 'SHANG-' + record.id + '.png' : record.title + '.png'
  const original = await getImageBlob(record.id)
  const blob = clean ? await stripPngMeta(original) : original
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
  work(() => exportImage($('detail').open ? detail : current,button.dataset.out === 'share',button.hasAttribute('data-clean')))

powerSave(localStorage.powerSave === 'true')
setTaskAlerts(localStorage.taskAlerts !== 'false')
setTheme(localStorage.theme || 'light')
setLanguage(localStorage.language || 'zh-CN')
background(localStorage.background || 'grid')
resetMask(sample.width,sample.height)
placePanels()
if (localStorage.draft) restore(JSON.parse(localStorage.draft), false)
else layout()
showBalance(account)
if (token) refreshBalance()
else localStorage.removeItem('naiAccount')
installGestures({pageAt,turnPage:showPage,imageAt,turnImage})
await Promise.all([artists.ready, refs.ready, prompts.ready])
// An empty marker is an intentional blank canvas, not a first launch after upgrading.
const imageId = localStorage.getItem('currentImageId')
if (imageId !== '') {
  const pinned = imageId && await getImage(Number(imageId))
  const record = pinned || (await listImages({limit:1}))[0]
  if (record) await setImage(record,true)
}
document.body.dataset.ready = 'true'
