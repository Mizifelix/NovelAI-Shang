import { initArtists, cloudArtistSequence, syncCloudArtists } from './artist-store.js'
import {
  DEFAULT_RELAY, getRelayConfig, saveRelayConfig, normalizeRelayUrl, paymentUrl, economyEstimates, relay,
  hasRelaySession, logoutRelay, lastRelayJob, setQuoteApproval, thirdBaseURL, thirdKey,
  parseThirdPartyPaste, saveThirdProfile, switchThirdProfile, deleteThirdProfile
} from './relay-client.js'
import { DEFAULT_OTA_PUBLIC_KEY, checkOta } from './ota-client.js'
import { initPrompts } from './prompt-store.js'
import { initReferences } from './reference-store.js'
import { haptic, installGestures, paintRange } from './gestures.js'
import { t, translate } from './i18n.js'
import { $, el, icon, pressed } from './icons.js'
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
  askAI, quickInstruction, parseAIPromptResult, planSeries, organizeImage, PRESETS, testProvider, smartParseAPIInput, detectProviderFromInput, presetModels, listModels,
  DEFAULT_SYSTEM_PROMPT, STRICT_SYSTEM_PROMPT, PURE_CHAT_SYSTEM_PROMPT, parseSystemPromptImport, exportSystemPromptPayload
} from './ai-client.js'
import {
  FILTER_FIELDS, FILTER_PRESETS, defaultFilter, draftFilter, ruleCount, prepareSend, filterText,
  parseFilterImport, exportFilterPayload
} from './send-filter.js'
import { initModelSwitcher, isRelaySlot, providerName } from './model-switcher.js'
import {
  MODELS, SAMPLERS, SCHEDULES, EMOTIONS, fitsUpscale, subscription, probeThird, generate, generationQuote, characterLimit,
  director, directorQuote, upscale, upscaleQuote, supportsReference, resumeRelayImages
} from './novelai-client.js'
import { seriesSend, parseSeriesPlan, frameDraft, checkPrompts, referenceId, extractStyle } from './series-store.js'
import { mountSeries } from './series-ui.js'

const all = selector => [...document.querySelectorAll(selector)]
const active = (selector, target) => {
  for (const item of document.querySelectorAll(selector)) pressed(item,item === target)
}
function choose(id,value) {
  const group = $(id)
  group.value = String(value)
  for (const button of group.querySelectorAll('button')) pressed(button,button.dataset.value === group.value)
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
const notifyError = error => notify(error.message)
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
  if (state === 'done' && hostedBill) renderHostedReceipt($('taskAlertMeta'))
  else $('taskAlertMeta').textContent = meta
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
    hostedBill = null
    $('hostedReceipt').hidden = true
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
    if (!hasRelaySession() && !$('relayKeys').hidden) showRelayAccount()
    if (!hasRelaySession() && hostedConfig) clearHostedAI()
    if (channel === 'shang_relay' && !hasRelaySession() && account?.relay) {
      showBalance(null)
      updateAccess()
    }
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
let channel = getRelayConfig().mode
function imageConnected() {
  if (channel === 'shang_relay') return hasRelaySession()
  if (channel === 'third_party') return !!getRelayConfig().thirdToken
  return !!token
}
let provider = JSON.parse(localStorage.getItem('provider'))
// The paid writer is a session-only choice, never an entry in the user's model catalog.
let writer = 'own', hostedConfig, hostedBill, hostedRequest = 0
let account = channel === 'official' && token ? JSON.parse(localStorage.getItem('naiAccount')) : null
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
const quickButtons = all('#quick [data-ai]')
const quickModes = new Set()
function syncQuickModes() {
  for (const button of quickButtons) {
    const on = quickModes.has(button.dataset.ai)
    button.classList.toggle('is-on',on)
    button.setAttribute('aria-pressed',on)
  }
  $('quickSelection').hidden = !quickModes.size
  syncRunLabel()
}
function clearQuickModes() {
  if (!quickModes.size) return
  quickModes.clear()
  syncQuickModes()
}
for (const button of quickButtons) button.onclick = () => {
  const mode = button.dataset.ai
  if (!quickModes.delete(mode)) quickModes.add(mode)
  syncQuickModes()
}
$('clearQuick').onclick = clearQuickModes
$('deepseekOptimization').checked = localStorage.deepseekOptimizationEnabled !== 'false'
$('deepseekOptimization').onchange = e => { localStorage.deepseekOptimizationEnabled = e.target.checked }
const studioInput = $('studioInput')
let composing = false
function studioField() {
  return $($('studioPolarity').value === 'ai' ? 'instruction' : 'prompt')
}
function syncStudioInput() {
  const field = studioField()
  if (!composing && studioInput.value !== field.value) studioInput.value = field.value
}
function studioMode(mode) {
  choose('studioPolarity',mode)
  studioHosted.hidden = mode !== 'ai'
  studioInput.placeholder = studioField().placeholder
  studioInput.setAttribute('aria-label',t(mode))
  syncStudioInput()
}
studioInput.addEventListener('compositionstart',() => { composing = true })
studioInput.addEventListener('compositionend',() => {
  composing = false
  writeStudioInput()
})
studioInput.oninput = writeStudioInput
function writeStudioInput() {
  const field = studioField()
  field.value = studioInput.value
  field.dispatchEvent(new Event('input',{bubbles:true}))
  if (chips && !composing && field === $('prompt')) editors.forEach(show => show(chips))
}
$('prompt').oninput = $('prompt').onchange = syncStudioInput
function needsWriting() {
  const text = $('instruction').value.trim()
  const ai = page === 'studio' && !wide.matches ? $('studioPolarity').value === 'ai' : !$('ai').hidden
  return page !== 'edit' && ai && (quickModes.size > 0 ||
    (!!text && (text !== filledInstruction || (!$('prompt').value.trim() && !characters.length))))
}
$('instruction').oninput = () => {
  filledInstruction = ''
  syncStudioInput()
  refreshPrice()
}
$('autoRun').onchange = () => {
  const label = document.querySelector('[data-ai=write] span')
  label.dataset.i = $('autoRun').checked ? 'aiGenerate' : 'compose'
  label.textContent = t(label.dataset.i)
}

const themes = all('#themes button')
function setTheme(theme) {
  if (document.documentElement.dataset.theme === theme) return
  document.documentElement.dataset.theme = theme
  localStorage.setItem('theme', theme)
  const dark = theme === 'dark'
  for (const button of themes) pressed(button,button.dataset.theme === theme)
  icon($('theme').firstElementChild, dark ? 'sun' : 'moon')
  document.querySelector('meta[name=theme-color]').content = dark ? '#12100E' : '#F7F4EE'
  window.ShangAndroid?.setSystemBars(dark)
}
$('theme').onclick = () => setTheme(localStorage.theme === 'dark' ? 'light' : 'dark')
for (const button of themes) button.onclick = () => setTheme(button.dataset.theme)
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
  studioMode($('studioPolarity').value)
  renderBalance()
  if (testedThird) {
    const {status} = testedThird
    $('thirdProbe').textContent = (status.unavailable ? '' : t('thirdOK') + ' · ') + thirdBalance(status)
  } else if (!task) resetThirdTest()
  showOtpTimer()
  $('relayReport').hidden = true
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
  if ($('walkthrough').open) {
    endTour('skipped')
    return true
  }
  const modal = $('lightbox').open ? $('lightbox') : document.querySelector('dialog[open]')
  if (modal) modal.close()
  else if (page !== 'studio') showPage('studio')
  else return false
  return true
}

const brand = document.querySelector('.brand')
const tabs = all('nav button'), pages = tabs.map(tab => tab.dataset.page)
const pageAt = step => page === 'edit' ? (step === -1 ? 'studio' : null) : pages[pages.indexOf(page) + step]
const wide = matchMedia('(min-width: 720px) and (orientation: landscape), (min-width: 860px), (min-width: 680px) and (max-height: 380px)')
function placePanels() {
  const panel = wide.matches && page === 'studio' ? 'write' : page
  for (const section of $('workspace').children) section.toggleAttribute('hidden',section.id !== panel)
  $('workspace').toggleAttribute('hidden',panel === 'studio')
  $('studio').toggleAttribute('hidden',!wide.matches && page !== 'studio' && page !== 'edit')
  $('studioComposer').toggleAttribute('hidden',wide.matches || page === 'edit')
  $('backStudio').toggleAttribute('hidden',page !== 'edit')
  brand.toggleAttribute('hidden',page === 'edit')
  $('run').toggleAttribute('hidden',page === 'palette' || page === 'gallery')
  document.documentElement.classList.toggle('has-run',!$('run').hidden)
  if (!$('studio').hidden && previewPending) loadPhoto().catch(notifyError)
}
wide.addEventListener('change',() => {
  placePanels()
  refreshPrice()
})
function scrollHome() {
  window.scrollTo(0,0)
  $('workspace').scrollTop = 0
}
function showPage(name) {
  if (page === name) return scrollHome()
  if (!task && !taskAlert.hidden) hideTaskAlert()
  if (page === 'gallery') {
    if (multi) setMulti(false)
    if (choosingImage) {
      choosingImage = false
      $('gallery').removeAttribute('data-choosing')
      $('gallery').querySelector('h1').textContent = t('library')
    }
  }
  const editChanged = page === 'edit' || name === 'edit'
  page = document.body.dataset.page = name
  placePanels()
  if (page === 'palette' && !$('references').hidden) refs.refreshGallery().catch(notifyError)
  const selected = name === 'edit' ? 'studio' : name
  for (const tab of tabs) pressed(tab,tab.dataset.page === selected)
  if (name === 'edit' && !localPrompt) $('editPrompt').value = $('prompt').value
  if (name === 'gallery' && galleryDirty) refreshGallery().catch(notifyError)
  // Only edit changes the canvas and the quote; ordinary tabs only change the run action.
  if (editChanged) refreshStudio()
  else {
    $('photo').classList.remove('develop')
    syncRunLabel()
  }
  scrollHome()
  haptic('tick')
}
$('backStudio').onclick = () => showPage('studio')
$('seePrompt').onclick = () => {
  selectPolarity($('studioPolarity').value)
  showPage('write')
}
$('seeParams').onclick = () => showPage('params')
$('openGuide').onclick = () => {
  $('quickGuideDialog').showModal()
  $('quickGuideDialog').scrollTop = 0
}
for (const tab of tabs) {
  const id = tab.dataset.page
  tab.onclick = () => showPage(id)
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
  showChannel()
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
  if (imageConnected()) refreshBalance()
}
$('apiShortcut').onclick = () => openAPI(provider)
function connectImage(mode = channel) {
  if (channel !== mode && !switchChannel(mode)) return
  openSettings()
  if (channel !== 'shang_relay') $(channel === 'official' ? 'token' : 'thirdUrl').focus()
}
$('connectRelay').onclick = () => connectImage('shang_relay')
$('connectNovel').onclick = () => connectImage('official')
$('connectGuide').onclick = $('addAPI').onclick = () => openAPI()
$('token').oninput = () => { $('status').hidden = $('token').value.trim() !== token }
function renderBalance() {
  const amount = account?.credits ?? account?.anlas
  const config = getRelayConfig()
  const profile = channel === 'third_party' && config.thirdProfiles.find(row => row.id === config.thirdActiveId)
  $('channelChip').toggleAttribute('data-profile',!!profile)
  $('channelChip').textContent = profile ? '🌐 ' + t('third_partyChip') + ' · ' + profile.name : t(channel + 'Chip')
  $('balance').toggleAttribute('data-cloud',!!account?.relay)
  $('balance').lastElementChild.textContent = amount == null ? '—'
    : account.relay ? ' · ' + t('relayPrincipal').replace('{n}',amount)
    : Intl.NumberFormat('en', { notation:'compact' }).format(amount)
  const label = account?.unavailable ? t('noSubscription') : account?.relay ? t('relayCredits') + ' · ' + amount
    : channel === 'third_party' && account ? thirdBalance(account)
    : account ? amount + ' Anlas' + (account.opus ? ' · Opus' : '') : ''
  $('status').textContent = channel === 'official' ? label : ''
  $('thirdStatus').textContent = channel === 'third_party' ? label : ''
  for (const [id,regular,third] of [['modelHint','modelHint','thirdBilling'],['cutCost','cutCost','thirdBilling'],
    ['saverLabel','saver','thirdSaver'],['opusSize','opusSize','thirdSize']]) {
    const key = channel === 'third_party' ? third : regular
    $(id).dataset.i = key
    $(id).textContent = t(key)
  }
  $('pickReference').querySelector('span').dataset.i = channel === 'third_party' ? 'refs' : 'reference'
  $('pickReference').querySelector('span').textContent = t(channel === 'third_party' ? 'refs' : 'reference')
  $('balance').title = (profile ? $('channelChip').textContent : t(channel)) + (label ? ' · ' + label : '')
  if (channel === 'shang_relay') renderRelayWallet(account?.summary)
  showRelayAccount()
}
function renderRelayWallet(summary) {
  $('relayCredits').textContent = summary?.available ?? summary?.balance ?? '—'
  $('relayPaidCredits').textContent = summary?.ai_paid_credits ?? '—'
  const member = summary?.membership
  $('relayMembership').hidden = !member?.active
  $('relayMembership').textContent = member?.active
    ? member.name + ' · ' + t('relayMembership').replace('{n}',member.remaining_days) : ''
  $('relayReserved').textContent = summary?.reserved ?? '—'
  $('relayLimit').textContent = (summary?.daily_remaining ?? '—') + ' / ' + (summary?.daily_credit_limit ?? '—')
  showAIRecommendation()
}
function showBalance(status) {
  account = status
  if ($('seriesDialog').open) seriesUI.update()
  renderBalance()
  $('status').hidden = $('config').open && $('token').value.trim() !== token
  $('balance').classList.remove('stale')
  $('balanceHint').hidden = true
  refreshPrice()
}
function saveBalance(status) {
  const next = status && {...status,updatedAt:Date.now()}
  if (channel === 'official') {
    if (next && localStorage.nai === token) localStorage.naiAccount = JSON.stringify(next)
    else localStorage.removeItem('naiAccount')
  }
  showBalance(next)
}
// A late startup response must not overwrite a new token or a post-generation balance.
async function refreshBalance(signal, probeAI = false) {
  const request = ++balanceRequest
  let status
  try {
    status = await subscription(token,signal)
  } catch (error) {
    if (request !== balanceRequest || signal?.aborted) return
    if (error.status === 401 || (channel === 'shang_relay' && !hasRelaySession())) {
      saveBalance(null)
      updateAccess()
    }
    $('balance').classList.add('stale')
    const message = t('staleBalance') + ' · ' + failure(error)
    const target = {official:'status',third_party:'thirdStatus',shang_relay:'relayReport'}[channel]
    $('balance').title = $(target).textContent = $('balanceHint').textContent = message
    $(target).hidden = false
    $('balanceHint').hidden = false
    return
  }
  if (request !== balanceRequest) return
  saveBalance(status)
  if (status.relay) {
    const {ai_hosted_enabled,ai_paid_credits} = status.summary
    if (ai_hosted_enabled === false) clearHostedAI()
    else if (ai_hosted_enabled === true && (probeAI || !hostedConfig)) await loadHostedAI(signal)
    else if (hostedConfig && Number.isSafeInteger(ai_paid_credits) && ai_paid_credits >= 0) updatePaidCredits(ai_paid_credits)
  }
}
$('credentials').onsubmit = e => {
  e.preventDefault()
  const candidate = $('token').value.trim()
  if (channel !== 'official' && (!candidate || !switchChannel('official'))) return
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

// Each image connection owns its credentials. Never seed a relay from the NovelAI field.
function showChannel() {
  const config = getRelayConfig()
  active('#channels button',document.querySelector('[data-channel="' + channel + '"]'))
  $('credentials').hidden = channel !== 'official'
  $('thirdCredentials').hidden = channel !== 'third_party'
  $('relayPanel').hidden = channel !== 'shang_relay'
  editThird(channel === 'third_party' ? config.thirdActiveId : '')
  renderThirdProfiles()
  $('relayUrl').value = config.relayUrl === DEFAULT_RELAY ? '' : config.relayUrl
  editRelayAddress(config.relayUrl !== DEFAULT_RELAY)
  $('relayRemember').checked = config.relayRemember
  $('otaKey').value = localStorage.getItem('shang.otaKey:' + config.relayUrl) || DEFAULT_OTA_PUBLIC_KEY
  $('relaySite').hidden = false
  showRelayAccount()
  showOtpTimer()
  if (channel === 'shang_relay') showRelayCatalog()
}
function switchChannel(mode) {
  if (task) return notify(t('working'))
  clearRelayPanel()
  channel = saveRelayConfig({mode}).mode
  ++balanceRequest
  if ($('config').open) showChannel()
  showBalance(channel === 'official' && localStorage.nai === token ? JSON.parse(localStorage.getItem('naiAccount')) : null)
  updateAccess()
  if (imageConnected()) refreshBalance(undefined,true)
  return true
}
for (const button of all('#channels button')) button.onclick = () => {
  if (channel !== button.dataset.channel) switchChannel(button.dataset.channel)
}
let editingThird = '', testedThird
function thirdBalance(status) {
  if (status.unavailable) return '404 · ' + t('noSubscription')
  const amount = status.credits ?? status.anlas ?? '—'
  return amount + ' ' + (status.balance_unit === 'credits' ? t('shangCredits') : 'Anlas')
}
function resetThirdTest() {
  testedThird = null
  $('thirdProbe').textContent = ''
  $('thirdProbe').removeAttribute('data-error')
  $('thirdSaveAnyway').hidden = true
}
function editThird(id) {
  resetThirdTest()
  const config = getRelayConfig()
  const profile = config.thirdProfiles.find(row => row.id === id)
  editingThird = id
  $('thirdPaste').value = ''
  $('thirdName').value = profile?.name || ''
  $('thirdUrl').value = profile?.url || ''
  $('thirdToken').value = profile?.token || ''
  $('thirdRemember').checked = config.thirdRemember
}
function useThird(status) {
  ++balanceRequest
  editThird(getRelayConfig().thirdActiveId)
  renderThirdProfiles()
  showBalance(status)
  updateAccess()
}
function renderThirdProfiles() {
  const {thirdActiveId,thirdProfiles} = getRelayConfig()
  $('thirdProfiles').replaceChildren(...thirdProfiles.map(({id,name,url}) => {
    const row = el('div')
    row.className = 'row'
    const select = el('button',name), edit = localLabel('button','thirdEdit'), remove = localLabel('button','thirdDelete')
    for (const button of [select,edit,remove]) button.type = 'button'
    select.title = url
    select.setAttribute('aria-pressed',id === thirdActiveId)
    select.onclick = () => {
      if (task) return notify(t('working'))
      switchThirdProfile(id)
      useThird(null)
    }
    edit.onclick = () => {
      editThird(id)
      $('thirdName').focus()
    }
    remove.onclick = () => {
      if (task) return notify(t('working'))
      const current = id === thirdActiveId
      if (!confirm(t(current ? 'thirdReplace' : 'thirdDeleteConfirm') + '\n' + name)) return
      if (current && !switchChannel('official')) return
      deleteThirdProfile(id)
      if (id === editingThird) editThird('')
      renderThirdProfiles()
    }
    row.append(select,edit,remove)
    return row
  }))
}
$('thirdNew').onclick = () => {
  editThird('')
  $('thirdPaste').focus()
}
$('thirdUrl').oninput = () => {
  $('thirdToken').value = ''
  resetThirdTest()
}
$('thirdToken').oninput = resetThirdTest
$('thirdRemember').onchange = () => {
  // Revocation of plaintext storage takes effect even if the next test fails or is cancelled.
  if (!$('thirdRemember').checked) saveRelayConfig({remember:false})
}
$('thirdPaste').oninput = () => {
  const text = $('thirdPaste').value
  $('thirdPaste').value = ''
  resetThirdTest()
  try {
    const {url,token} = parseThirdPartyPaste(text)
    if (url && url !== $('thirdUrl').value) {
      $('thirdUrl').value = url
      $('thirdToken').value = ''
    }
    if (token) $('thirdToken').value = token
    $('thirdProbe').textContent = t('thirdParsed')
  } catch (error) {
    $('thirdProbe').setAttribute('data-error','')
    $('thirdProbe').textContent = failure(error)
  }
}
function thirdInput() {
  return {id:editingThird,name:$('thirdName').value,url:thirdBaseURL($('thirdUrl').value),token:thirdKey($('thirdToken').value)}
}
function saveTestedThird(input,anyway) {
  const {url,token,status} = testedThird
  if (input.url !== url || input.token !== token || !!status.unavailable !== anyway) return resetThirdTest()
  saveThirdProfile(input,$('thirdRemember').checked)
  useThird(status)
  notify(t('thirdSaved'))
}
function testThird(save) {
  if (channel !== 'third_party' || !$('thirdCredentials').reportValidity()) return
  work(async signal => {
    const input = thirdInput()
    if (save && testedThird && testedThird.url === input.url && testedThird.token === input.token) {
      if (!testedThird.status.unavailable) saveTestedThird(input,false)
      return
    }
    resetThirdTest()
    $('thirdCredentials').inert = true
    panelTask = task
    $('thirdProbe').textContent = t('working')
    try {
      const status = await probeThird(input.url,input.token,signal)
      signal.throwIfAborted()
      if (!$('config').open) return
      testedThird = {url:input.url,token:input.token,status}
      $('thirdProbe').textContent = (status.unavailable ? '' : t('thirdOK') + ' · ') + thirdBalance(status)
      $('thirdSaveAnyway').hidden = !status.unavailable
      if (save && !status.unavailable) saveTestedThird(input,false)
    } catch (error) {
      if (signal.aborted) return resetThirdTest()
      $('thirdProbe').setAttribute('data-error','')
      $('thirdProbe').textContent = failure(error)
    } finally {
      panelTask = null
      $('thirdCredentials').inert = false
    }
  })
}
$('thirdTest').onclick = () => testThird(false)
$('thirdCredentials').onsubmit = e => {
  e.preventDefault()
  testThird(true)
}
$('thirdSaveAnyway').onclick = () => {
  if (!task && testedThird?.status.unavailable) saveTestedThird(thirdInput(),true)
}

let otpTimer, panelTask, paymentChoice, catalogTask, pendingTopup
function showOtpTimer() {
  clearTimeout(otpTimer)
  const until = Number(sessionStorage.getItem('shang.otp:' + getRelayConfig().relayUrl))
  const left = Math.ceil((until-Date.now())/1000)
  $('relaySend').disabled = left > 0
  $('relaySend').textContent = left > 0 ? left + ' s' : t('relaySend')
  if (left > 0) otpTimer = setTimeout(showOtpTimer,1000)
}
function clearSecret() {
  $('relayNewKey').value = ''
  $('relayNewKey').type = 'password'
  $('relayReveal').dataset.i = 'relayReveal'
  $('relayReveal').textContent = t('relayReveal')
  $('relaySecret').hidden = true
}
function clearTopup() {
  pendingTopup = null
  $('relayPendingTopup').hidden = true
  $('relayPendingTopup').firstElementChild.replaceChildren()
  for (const card of all('.relay-product[aria-pressed]')) card.removeAttribute('aria-pressed')
}
function clearRelayAuth() {
  clearTopup()
  for (const id of ['relayUser','relayPassword','relayEmail','relayOtp']) $(id).value = ''
}
function clearRelayPanel() {
  catalogTask?.abort()
  clearRelayAuth()
  clearSecret()
  $('relayKeyDaily').value = $('relayKeyBudget').value = 0
  paymentChoice = ''
  choose('relayPayment','afdian')
  for (const button of all('#relayPayment button')) button.disabled = false
  $('relayRedeem').disabled = false
  $('relayKeyName').value = $('relayCdk').value = ''
  $('relayKeys').open = false
  $('relayEstimateHint').hidden = true
  $('relayOrderList').replaceChildren()
  $('relayKeyList').replaceChildren()
  $('relayReport').hidden = true
}
$('config').addEventListener('close',() => {
  if ($('config').open) return
  panelTask?.abort()
  editThird('')
  clearRelayPanel()
})
function relayHost(url) {
  return url === DEFAULT_RELAY ? t('relayDefaultHost') : new URL(url).host
}
function showRelayAccount() {
  const loggedIn = hasRelaySession()
  const {relayUrl} = getRelayConfig()
  $('relayHost').textContent = relayHost(relayUrl)
  $('relayKeys').hidden = !loggedIn || $('relaySite').hidden
  $('relayApiUrl').value = relayUrl === DEFAULT_RELAY ? t('relayDefaultHost') : relayUrl + '/nai'
  if (!loggedIn) {
    clearSecret()
    $('relayKeys').open = false
    $('relayKeyList').replaceChildren()
    resetCheckout()
    clearHostedAI()
    // An expired session must not leave private orders in the public shop.
    if ($('relayOrderList').querySelector('.relay-order')) {
      $('relayOrderList').replaceChildren()
      if ($('config').open && !$('relayPanel').hidden && !$('relaySite').hidden) showRelayCatalog()
    }
  }
  $('relayAuth').hidden = loggedIn
  $('relayAccount').hidden = !loggedIn
  $('relayAccountTools').hidden = $('relayOrders').hidden = $('relayVoucher').hidden = !loggedIn
  $('relayResume').hidden = !loggedIn || !lastRelayJob()
}
function relayWork(action) {
  work(async signal => {
    panelTask = task
    $('relayKeys').inert = $('relayPanel').inert = true
    try {
      await action(signal)
    } finally {
      panelTask = null
      $('relayKeys').inert = $('relayPanel').inert = false
      showRelayAccount()
      updateAccess()
    }
  })
}
function editRelayAddress(open) {
  $('relayAddress').hidden = $('relayApply').hidden = !open
  $('relayEdit').setAttribute('aria-expanded',open)
  $('relayEdit').dataset.i = open ? 'cancel' : 'relayEdit'
  $('relayEdit').textContent = t($('relayEdit').dataset.i)
}
$('relayEdit').onclick = () => {
  const open = $('relayAddress').hidden
  editRelayAddress(open)
  if (open) $('relayUrl').focus()
  else {
    const {relayUrl} = getRelayConfig()
    $('relayUrl').value = relayUrl === DEFAULT_RELAY ? '' : relayUrl
    if (!$('relaySite').hidden) return
    $('relaySite').hidden = false
    showRelayAccount()
    showRelayCatalog()
  }
}
$('relayDefault').onclick = () => useRelaySite(DEFAULT_RELAY)
$('relayUrl').oninput = () => {
  editRelayAddress(true)
  const changed = ($('relayUrl').value.trim() || DEFAULT_RELAY) !== getRelayConfig().relayUrl
  if (changed === $('relaySite').hidden) return
  $('relaySite').hidden = changed
  $('relayKeys').hidden = changed || !hasRelaySession()
  if (changed) clearRelayPanel()
  else showRelayCatalog()
}
$('relayApply').onclick = () => useRelaySite($('relayUrl').value.trim() || DEFAULT_RELAY)
function useRelaySite(input) {
  if (input === getRelayConfig().relayUrl) return showChannel()
  relayWork(() => {
    const relayUrl = normalizeRelayUrl(input)
    if (relayUrl !== getRelayConfig().relayUrl) {
      resetCheckout()
      clearRelayPanel()
      saveRelayConfig({relayUrl})
      ++balanceRequest
      showBalance(null)
    }
    showChannel()
  })
}
function authTab(value) {
  choose('relayTabs',value)
  const register = value === 'register'
  $('relayRegistration').hidden = !register
  for (const input of all('#relayRegistration input')) input.disabled = !register
  $('relayEmail').required = $('relayOtp').required = register
  $('relayPassword').autocomplete = register ? 'new-password' : 'current-password'
  $('relaySignIn').dataset.i = register ? 'relayRegister' : 'relayLogin'
  $('relaySignIn').textContent = t($('relaySignIn').dataset.i)
}
for (const button of all('#relayTabs button')) button.onclick = () => authTab(button.dataset.value)
authTab('login')
$('relaySend').onclick = () => {
  if (!$('relayEmail').reportValidity()) return
  relayWork(async signal => {
    await relay.otp($('relayEmail').value.trim(),signal)
    sessionStorage.setItem('shang.otp:' + getRelayConfig().relayUrl,Date.now()+60000)
    showOtpTimer()
    notify(t('relaySent'))
  })
}
$('relayAuth').onsubmit = e => {
  e.preventDefault()
  relayWork(async signal => {
    const login = {username:$('relayUser').value.trim(),password:$('relayPassword').value}
    saveRelayConfig({remember:$('relayRemember').checked})
    if ($('relayTabs').value === 'register') {
      if (login.password.length < 12) throw new Error(t('relayWeakPassword'))
      await relay.register({...login,email:$('relayEmail').value.trim(),otp_code:$('relayOtp').value},signal)
    } else await relay.login(login,signal)
    const selected = pendingTopup
    clearRelayAuth()
    authTab('login')
    showRelayAccount()
    $('relayShop').open = true
    try {
      if (selected) await resumeTopup(selected,signal)
    } finally {
      await refreshBalance(signal,true)
    }
  })
}
$('relayRefresh').onclick = () => relayWork(signal => refreshBalance(signal,true))
$('relayLogout').onclick = () => {
  if (task) return notify(t('working'))
  logoutRelay()
  ++balanceRequest
  clearRelayPanel()
  showBalance(null)
  showRelayCatalog()
  updateAccess()
}
// The approval expires with this run. A different pool or a higher per-job cap always asks again.
const batchLimits = new WeakMap()
setQuoteApproval(({pool_mode,quoted_credits},signal) => {
  const batch = batchLimits.get(signal)
  if (batch && batch.pool === pool_mode && quoted_credits <= batch.limit && batch.remaining > 0) {
    batch.remaining--
    return true
  }
  const message = batch?.remaining > 1
    ? t('relayBatchConfirm').replace('{count}',batch.remaining) : t('relayConfirm')
  if (!confirm(relayHost(getRelayConfig().relayUrl) +
      '\n' + message.replace('{n}',quoted_credits))) return false
  if (batch) batchLimits.set(signal,{pool:pool_mode,limit:quoted_credits,remaining:batch.remaining-1})
  return true
})
$('relayResume').onclick = () => work(async signal => {
  const images = await resumeRelayImages(signal)
  let record
  for (const png of images) {
    const meta = await readPngMeta(png)
    signal.throwIfAborted()
    record = await addImage(png,t('relayResume') + ' · ' + new Date().toLocaleTimeString(),meta)
    galleryDirty = true
  }
  $('config').close()
  showPage('studio')
  await setImage(record,true)
  refreshBalance()
})

function localLabel(tag,key,n) {
  const node = el(tag,n === undefined ? t(key) : t(key).replace('{n}',n))
  node.dataset.i = key
  if (n !== undefined) node.dataset.n = n
  return node
}
function showList(target,rows) {
  $(target).replaceChildren(...(rows.length ? rows : [localLabel('small','relayEmpty')]))
}
function priceYuan(fen) {
  if (!Number.isSafeInteger(fen) || fen < 0) throw new Error(t('invalidReply'))
  return '¥' + (fen/100).toFixed(2)
}
function openPaymentUrl(url) {
  // Keep payment pages outside the privileged WebView. Never append a session or API key.
  let target
  try {
    target = paymentUrl(url)
  } catch {
    return notify(t('invalidReply'))
  }
  if (window.ShangAndroid) {
    if (!window.ShangAndroid.openPaymentUrl(target)) notify(t('relayUnavailable'))
  } else window.open(target,'_blank','noopener,noreferrer')
}
function paymentLink(url,key) {
  const open = localLabel('button',key)
  open.onclick = () => openPaymentUrl(url)
  return open
}

// The checkout belongs to the signed-in station, not to the settings sheet.
// Never persist its signed URL or reuse the foreground generation task.
let checkout, paymentCheck, checkTimer, checkAfter = 0
function resetCheckout() {
  clearTimeout(checkTimer)
  paymentCheck?.abort()
  paymentCheck = checkout = null
  checkAfter = 0
  $('relayVerify').disabled = false
  $('relayWaiting').hidden = $('relaySuccess').hidden = $('relayUseAI').hidden = true
  $('relayDue').textContent = ''
  $('relaySuccessText').replaceChildren()
}
function checkHint(key) {
  $('relayCheckHint').dataset.i = key
  $('relayCheckHint').textContent = t(key)
}
function startCheckout(order,points) {
  if (paymentCheck) resetCheckout()
  const started = Date.now()
  checkout = {order,points,started,next:started+6000}
  $('relaySuccess').hidden = true
  $('relayDue').textContent = priceYuan(order.amount_fen)
  $('relayWaiting').hidden = false
  checkHint('relayChecking')
  $('relayWaiting').scrollIntoView({block:'nearest'})
  scheduleCheck()
  openPaymentUrl(order.pay_url)
}
function scheduleCheck(resumed = false) {
  clearTimeout(checkTimer)
  if (!checkout || paymentCheck || document.hidden) return
  const now = Date.now(), end = checkout.started + 120000
  if (now >= end) return checkHint('relayManualCheck')
  if (resumed && now >= checkAfter) return verifyPayment(checkout.order,false)
  const due = Math.min(end,Math.max(checkout.next,checkAfter))
  checkTimer = setTimeout(() => {
    if (Date.now() >= end) return checkHint('relayManualCheck')
    if (!document.hidden) verifyPayment(checkout.order,false)
  },due-now)
}
document.addEventListener('visibilitychange',() => scheduleCheck(true))
$('relayVerify').onclick = () => verifyPayment(checkout.order,true)
$('relayReopen').onclick = () => openPaymentUrl(checkout.order.pay_url)

function canRecommendAI() {
  const summary = account?.summary
  return !$('relaySuccess').hidden && !paymentCheck && hasRelaySession() && writer !== 'hosted' && !models.connected().length &&
    summary?.ai_hosted_enabled === true && Number.isSafeInteger(summary.ai_paid_credits) && summary.ai_paid_credits > 0 &&
    hostedConfig?.enabled && hostedConfig.ai_paid_credits > 0
}
function showAIRecommendation() {
  $('relayUseAI').hidden = !canRecommendAI()
}
$('relayUseAI').onclick = () => {
  if (canRecommendAI()) $('settingsHostedAI').click()
}
async function paymentReceived(order,result,signal) {
  const current = checkout?.order.order_id === order.order_id ? checkout : null
  if (current) {
    checkout = null
    checkAfter = 0
    $('relayWaiting').hidden = true
  }
  // A webhook may have already settled the order before /check (no new grant).
  const points = result.granted_credits ?? current?.points
  const text = $('relaySuccessText')
  text.replaceChildren(points > 0 ? localLabel('span','relaySuccess',points) : localLabel('span','relayCredited'))
  $('relaySuccess').hidden = false
  $('relayUseAI').hidden = true
  if ($('relaySuccess').offsetWidth) $('relaySuccess').scrollIntoView({block:'nearest'})
  else notify(channel === 'shang_relay' ? text.textContent : t('relayCredited'))
  // A user may have switched to a direct connection while the browser was open.
  const wallet = channel === 'shang_relay' ? refreshBalance(signal,true) : relay.summary(signal).then(renderRelayWallet)
  await Promise.all([wallet,loadRelayOrders(signal)])
}
async function verifyPayment(order,manual) {
  if (paymentCheck || !hasRelaySession()) return
  const now = Date.now()
  if (now < checkAfter) {
    if (manual) notify(t('limited'))
    return
  }
  clearTimeout(checkTimer)
  checkAfter = now + 5000
  const controller = paymentCheck = new AbortController()
  const {signal} = controller
  $('relayVerify').disabled = true
  if (checkout?.order.order_id === order.order_id) {
    checkout.next = now + (now-checkout.started < 30000 ? 6000 : 15000)
    if (now-checkout.started < 120000) checkHint('relayChecking')
  }
  try {
    const result = await relay.checkOrder(order.order_id,signal)
    signal.throwIfAborted()
    if (result.paid) await paymentReceived(order,result,signal)
    else if (manual) notify(t('relayNotPaid'))
  } catch (error) {
    if (signal.aborted) return
    if (error.status === 429) {
      checkAfter = Date.now() + 30000
      checkHint('relayBackoff')
    }
    if (manual) notify(failure(error))
    else if (error.status !== 429) reportRelay(failure(error))
  } finally {
    if (paymentCheck === controller) {
      paymentCheck = null
      $('relayVerify').disabled = false
      showAIRecommendation()
      if (!hasRelaySession()) {
        if (channel === 'shang_relay') showBalance(null)
        else showRelayAccount()
        updateAccess()
      }
      scheduleCheck()
    }
  }
}
function orderCard(order,channels) {
  const card = el('div')
  card.className = 'stack relay-order'
  const {order_id,amount_fen,review_status,aftersale_status,channel,pay_url} = order
  const state = {PENDING_PAYMENT:'relayPending',PENDING_REVIEW:'relayProofSent',CONFIRMED:'relayPaid',REJECTED:'relayClosed'}
  if (!Object.hasOwn(state,review_status)) throw new Error(t('invalidReply'))
  const refunded = aftersale_status && aftersale_status !== 'NONE'
  const head = el('div')
  head.className = 'row spread'
  head.append(el('strong',priceYuan(amount_fen)),localLabel('small',refunded ? 'relayClosed' : state[review_status]))
  card.append(head,el('small',order_id + (refunded ? ' · ' + aftersale_status : '')))
  if (order.reviewer_note) card.append(el('p',order.reviewer_note))
  if (refunded || review_status !== 'PENDING_PAYMENT') return card
  if (channel === 'epay') card.append(paymentLink(pay_url,'relayPay'))
  if (channel === 'afdian') {
    if (checkout?.order.order_id === order_id) return card
    const pay = localLabel('button','relayPay')
    pay.onclick = () => {
      if (paymentCheck) return notify(t('working'))
      startCheckout(order)
      card.replaceWith(orderCard(order,channels))
    }
    const check = localLabel('button','relayCheckOrder')
    check.onclick = () => verifyPayment(order,true)
    card.append(pay,check)
  }
  if (channel === 'manual') {
    const {manual_pay_title,manual_pay_note,manual_pay_qr_url} = {...channels,...order}
    if (manual_pay_title) card.append(el('b',manual_pay_title))
    if (manual_pay_note) card.append(el('p',manual_pay_note))
    if (manual_pay_qr_url) card.append(paymentLink(manual_pay_qr_url,'relayQR'))
    const note = el('textarea'), ref = el('input')
    note.rows = 2
    note.maxLength = 1000
    ref.maxLength = 128
    ref.autocomplete = 'off'
    for (const [input,key] of [[note,'relayProof'],[ref,'relayRef']]) {
      const label = el('label')
      label.append(localLabel('span',key),input)
      card.append(label)
    }
    const submit = localLabel('button','relaySubmit')
    submit.onclick = () => relayWork(async signal => {
      const proof_note = note.value.trim(), proof_ref = ref.value.trim()
      if (!proof_note && !proof_ref) throw new Error(t('relayProofRequired'))
      const result = await relay.proof(order_id,{proof_note,proof_ref},signal)
      card.replaceWith(orderCard({...order,...result},channels))
      notify(t('relayProofSent'))
    })
    card.append(submit)
  }
  return card
}
choose('relayPayment','afdian')
for (const button of all('#relayPayment button')) button.onclick = () => {
  if (button.dataset.value !== $('relayPayment').value) clearTopup()
  paymentChoice = button.dataset.value
  choose('relayPayment',paymentChoice)
  for (const card of all('.relay-product[data-no-afdian]')) {
    card.disabled = paymentChoice === 'afdian'
    card.lastElementChild.hidden = !card.disabled
  }
}
$('relayPricing').onclick = $('relayPricingShortcut').onclick = () => openPaymentUrl(getRelayConfig().relayUrl + '/pricing')
$('relayGallery').onclick = () => openPaymentUrl(getRelayConfig().relayUrl + '/gallery/')
async function relayCatalog(signal) {
  const catalog = await relay.products(signal)
  signal.throwIfAborted()
  // Web-only SKUs also take precedence when validating a selection after sign-in.
  const legacy = catalog.items.filter(item => item.seat_units > 0 || item.web_only)
  const bySku = new Map((catalog.seats || []).map(item => [item.sku,item]))
  for (const item of legacy) if (!bySku.has(item.sku)) bySku.set(item.sku,item)
  const inAppItems = catalog.items.filter(item => !bySku.has(item.sku))
  return {inAppItems,seats:[...bySku.values()],channels:catalog.channels}
}
async function loadRelayProducts(signal) {
  const {inAppItems,seats,channels} = await relayCatalog(signal)
  const enabled = {afdian:channels.afdian_enabled,manual:channels.manual_pay_enabled,epay:channels.epay_enabled}
  for (const button of all('#relayPayment button')) button.disabled = !enabled[button.dataset.value]
  $('relayRedeem').disabled = !channels.cdk_enabled
  if (!enabled[paymentChoice]) paymentChoice = ''
  if (enabled.afdian && !enabled.manual && inAppItems.length && inAppItems.every(item => item.afdian_ready !== false)) {
    paymentChoice = 'afdian'
  }
  const methods = Object.keys(enabled).filter(key => enabled[key])
  choose('relayPayment',paymentChoice || methods[0] || '')
  $('relayPayment').hidden = methods.length < 2
  const label = $('relayPaymentLabel')
  label.hidden = methods.length !== 1
  if (!label.hidden) {
    label.dataset.i = $('relayPayment').querySelector('.active').dataset.i
    label.textContent = t(label.dataset.i)
  }
  return {inAppItems,seats,channels}
}
$('relayCancelTopup').onclick = clearTopup
async function resumeTopup(selected,signal) {
  const {sku,method,site,priceFen,points,membershipDays,dailyCredits} = selected
  if (site !== getRelayConfig().relayUrl) throw new Error(t('relayPlanChanged'))
  const {inAppItems,channels} = await relayCatalog(signal)
  const matches = inAppItems.filter(item => item.sku === sku)
  const item = matches[0]
  const enabled = {afdian:channels.afdian_enabled,manual:channels.manual_pay_enabled,epay:channels.epay_enabled}
  if (site !== getRelayConfig().relayUrl || matches.length !== 1 || !enabled[method] ||
      (method === 'afdian' && item.afdian_ready === false) || item.price_fen !== priceFen ||
      item.credits + (item.bonus_credits ?? 0) !== points || item.membership_days !== membershipDays ||
      item.daily_credits !== dailyCredits) {
    showRelayCatalog()
    throw new Error(t('relayPlanChanged'))
  }
  await createRelayOrder({...selected,channels},signal)
}
async function createRelayOrder({sku,method,channels,points,site,priceFen},signal) {
  if (site !== getRelayConfig().relayUrl) throw new Error(t('relayPlanChanged'))
  const order = await relay.createOrder({sku,channel:method},signal)
  signal.throwIfAborted()
  if (order.channel !== method || order.amount_fen !== priceFen || (order.sku != null && order.sku !== sku)) {
    throw new Error(t('relayPlanChanged'))
  }
  if (method === 'afdian' && order.review_status === 'PENDING_PAYMENT') {
    startCheckout(order,points)
    return
  }
  $('relayEstimateHint').hidden = true
  showList('relayOrderList',[orderCard(order,channels)])
  $('relayOrderList').scrollIntoView({block:'nearest'})
}
function productCard(product,channels,rates) {
  const {name,sku,price_fen,credits,bonus_credits = 0,max_per_user,membership_days,daily_credits} = product
  const site = getRelayConfig().relayUrl
  const points = credits + bonus_credits
  const card = el('button')
  card.className = 'relay-product'
  const price = el('span')
  price.className = 'relay-price'
  price.append(el('b',priceYuan(price_fen)))
  if (max_per_user > 0) price.append(localLabel('small','relayPurchaseLimit',max_per_user))
  card.append(el('strong',name),price)
  if (membership_days) {
    const plan = el('span')
    plan.append(localLabel('b','relayDays',membership_days),localLabel('small','relayDaily',daily_credits))
    card.append(plan)
  }
  if (points) {
    const grant = el('span')
    grant.append(localLabel('b','relayPrincipal',credits))
    if (bonus_credits) grant.append(localLabel('em','relayBonus',bonus_credits))
    card.append(grant)
  }
  const daily = membership_days && daily_credits
  const estimate = economyEstimates(rates,daily || points)
  if (estimate && (daily || points)) {
    const line = daily ? localLabel('small','relayPerDay',estimate) : el('small',estimate)
    line.className = 'relay-estimate'
    card.append(line)
  }
  if (product.afdian_ready === false) {
    card.dataset.noAfdian = ''
    card.disabled = $('relayPayment').value === 'afdian'
    const other = localLabel('small','relayOtherPayment')
    other.hidden = !card.disabled
    card.append(other)
  }
  card.onclick = () => {
    if (paymentCheck) return notify(t('working'))
    const method = $('relayPayment').value
    const item = name + ' · ' + priceYuan(price_fen)
    const selected = {sku,method,channels,points,site,priceFen:price_fen,membershipDays:membership_days,dailyCredits:daily_credits}
    if (method !== 'afdian' && !confirm(t('relayOrderConfirm') + '\n' +
      $('relayPayment').querySelector('.active').textContent + ' · ' + item)) return
    if (hasRelaySession()) return relayWork(signal => createRelayOrder(selected,signal))
    clearTopup()
    pendingTopup = selected
    card.setAttribute('aria-pressed','true')
    const notice = $('relayPendingTopup')
    notice.firstElementChild.replaceChildren(localLabel('span','relaySelected',item))
    notice.hidden = false
    $('relayAuth').scrollIntoView({block:'start'})
    $($('relayRegistration').hidden ? 'relayUser' : 'relayEmail').focus({preventScroll:true})
  }
  return card
}
function seatGroup(seats,channels) {
  const group = el('section')
  group.className = 'stack'
  group.style.gridColumn = '1/-1'
  group.append(localLabel('strong','relaySeatTitle'),
    localLabel('small','relaySeatSupport',channels.seat_support_qq || '513978792'))
  const grid = el('div')
  grid.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px'
  for (const seat of seats) {
    const card = el('button')
    card.type = 'button'
    card.className = 'relay-product'
    const price = el('span')
    price.className = 'relay-price'
    price.append(localLabel('b','relaySeatPrice',priceYuan(seat.price_fen).replace(/\.00$/,'')))
    if (seat.sold_out || seat.remaining_seats === 0) price.append(localLabel('small','relaySeatSoldOut'))
    else if (seat.remaining_seats != null) price.append(localLabel('small','relaySeatLeft',seat.remaining_seats))
    const benefits = el('span')
    const daily = seat.seat_daily_v5_full ?? seat.seat_daily_v5_medium
    if (seat.seat_monthly_anlas != null) {
      benefits.append(localLabel('span','relaySeatAnlas',seat.seat_monthly_anlas.toLocaleString('zh-CN')),' · ')
    }
    if (seat.seat_daily_v5_unlimited || seat.seat_daily_v5_half_units === 0 || daily === 0) {
      benefits.append(localLabel('span','relaySeatDailyUnlimited'),' · ')
    } else if (daily != null) {
      benefits.append(localLabel('span','relaySeatDaily',daily),' · ')
    }
    benefits.append(localLabel('span','relaySeatUnlimited'))
    card.append(el('strong',(seat.name || seat.sku).replace(/^Shang 图像工作台\s*·\s*/,'')),
      price,benefits,localLabel('small','relaySeatBuy'))
    card.onclick = () => {
      const path = seat.purchase_url || channels.seat_portal_url || '/pricing#cloud-seats'
      if (!path.startsWith('/')) return notify(t('invalidReply'))
      openPaymentUrl(getRelayConfig().relayUrl + path)
    }
    grid.append(card)
  }
  group.append(grid)
  return group
}
$('relayProducts').onclick = showRelayCatalog
// Public requests must not lock the sign-in form or take over the foreground task.
async function showRelayCatalog() {
  catalogTask?.abort()
  const {signal} = catalogTask = new AbortController()
  clearTopup()
  $('relayShop').open = true
  $('relayPayment').hidden = $('relayPaymentLabel').hidden = true
  $('relayProducts').disabled = true
  $('relayOrderList').replaceChildren(localLabel('small','relayLoading'))
  const hint = $('relayEstimateHint')
  hint.hidden = true
  try {
    // Older stations may support checkout without publishing their rate table.
    const [{inAppItems,seats,channels},pricing] = await Promise.all([
      loadRelayProducts(signal),relay.pricing(signal).catch(error => {
        signal.throwIfAborted()
        reportRelay(t('relayNoEstimates') + ' · ' + failure(error))
        return {rates:[]}
      })
    ])
    signal.throwIfAborted()
    const cards = $('relayPayment').value
      ? inAppItems.map(product => productCard(product,channels,pricing.rates))
      : []
    if (seats.length) cards.push(seatGroup(seats,channels))
    if (!$('relayPayment').value && !seats.length) cards.push(localLabel('small','relayUnavailable'))
    showList('relayOrderList',cards)
    hint.dataset.i = $('relayOrderList').querySelector('.relay-estimate') ? 'relayEstimates' : 'relayNoEstimates'
    hint.textContent = t(hint.dataset.i)
    hint.hidden = !inAppItems.length || !$('relayPayment').value
  } catch (error) {
    if (!signal.aborted) $('relayOrderList').replaceChildren(el('small',failure(error)))
  } finally {
    if (!signal.aborted) $('relayProducts').disabled = false
  }
}
async function loadRelayOrders(signal) {
  const {items} = await relay.orders(signal)
  const manual = items.some(order => order.channel === 'manual' && order.review_status === 'PENDING_PAYMENT')
  const channels = manual ? (await loadRelayProducts(signal)).channels : null
  signal.throwIfAborted()
  catalogTask?.abort()
  $('relayProducts').disabled = false
  $('relayEstimateHint').hidden = true
  showList('relayOrderList',items.map(order => orderCard(order,channels)))
}
$('relayOrders').onclick = () => relayWork(async signal => {
  await loadRelayOrders(signal)
  await refreshBalance(signal)
})
$('relayRedeem').onclick = () => {
  if (!$('relayCdk').reportValidity()) return
  relayWork(async signal => {
    await relay.redeem($('relayCdk').value.trim(),signal)
    $('relayCdk').value = ''
    notify(t('relayRedeemed'))
    await refreshBalance(signal)
  })
}

async function listRelayKeys(signal) {
  const {items} = await relay.keys(signal)
  signal.throwIfAborted()
  showList('relayKeyList',items.map(({id,name,prefix,status,credit_used,credit_limit,daily_credit_limit}) => {
    const row = el('div')
    row.className = 'row spread'
    const info = el('div')
    info.append(el('b',name),el('p',prefix + '…'),
      localLabel('p','relayKeyDailyUsage',daily_credit_limit || '∞'),
      localLabel('p','relayKeyTotalUsage',(credit_used ?? 0) + ' / ' + (credit_limit || '∞')))
    row.append(info)
    if (status === 'ACTIVE') {
      const revoke = localLabel('button','relayRevoke')
      revoke.onclick = () => {
        if (!confirm(t('relayRevokeConfirm') + '\n' + name)) return
        relayWork(async signal => {
          clearSecret()
          await relay.revokeKey(id,signal)
          revoke.replaceWith(localLabel('small','relayRevoked'))
        })
      }
      row.append(revoke)
    } else row.append(localLabel('small','relayRevoked'))
    return row
  }))
}
$('relayListKeys').onclick = () => relayWork(listRelayKeys)
$('relayCreate').onclick = () => {
  if (!['relayKeyName','relayKeyBudget','relayKeyDaily'].every(id => $(id).reportValidity())) return
  const total = $('relayKeyBudget').valueAsNumber, daily = $('relayKeyDaily').valueAsNumber
  if (!total && !daily && !confirm(t('relayKeyUnlimited'))) return
  relayWork(async signal => {
    clearSecret()
    const {key} = await relay.createKey($('relayKeyName').value.trim(),signal,total,daily)
    signal.throwIfAborted()
    if (!$('config').open || !$('relayKeys').open) return
    if (typeof key !== 'string' || !/^sk[-]shang-[^\s]+$/.test(key)) throw new Error(t('invalidReply'))
    $('relayNewKey').value = key
    $('relayKeyName').value = ''
    $('relaySecret').hidden = false
    await listRelayKeys(signal)
  })
}
$('relayReveal').onclick = () => {
  const show = $('relayNewKey').type === 'password'
  $('relayNewKey').type = show ? 'text' : 'password'
  $('relayReveal').dataset.i = show ? 'relayHide' : 'relayReveal'
  $('relayReveal').textContent = t($('relayReveal').dataset.i)
}
$('relayDismiss').onclick = clearSecret
$('relayKeys').ontoggle = () => { if (!$('relayKeys').open) clearSecret() }
$('relayKeys').querySelector('summary').onclick = () => { if ($('relayKeys').open) clearSecret() }
$('config').addEventListener('beforetoggle',event => { if (event.newState === 'closed') clearSecret() })
async function copyRelay(text) {
  try {
    await navigator.clipboard.writeText(text)
    notify(t('copied'))
  } catch {
    notify(t('relayCopyHint'))
  }
}
$('relayCopyUrl').onclick = () => copyRelay(getRelayConfig().relayUrl + '/nai')
$('relayCopy').onclick = () => copyRelay($('relayNewKey').value)
$('relayCopyConfig').onclick = () => copyRelay('BASE_URL=' + getRelayConfig().relayUrl + '/nai\nAPI_KEY=' + $('relayNewKey').value)

function reportRelay(message) {
  $('relayReport').textContent = message
  $('relayReport').hidden = false
}
$('relayCloud').onclick = () => relayWork(async signal => {
  $('relayReport').hidden = true
  const site = getRelayConfig().relayUrl
  let since = await cloudArtistSequence(site)
  for (;;) {
    const {items,sequence} = await relay.artists(since,signal)
    if (!Array.isArray(items) || (items.length && sequence <= since)) throw new Error(t('cloudInvalid'))
    const total = await syncCloudArtists(items,sequence,site)
    if (items.length < 500) return reportRelay(t('relaySynced').replace('{n}',total))
    since = sequence
  }
})
$('otaKey').oninput = () => { $('relayReport').hidden = true }
$('otaRestart').onclick = () => {
  if (task) return notify(t('working'))
  ShangAndroid.reloadApp()
}
function showOtaBanner(button) {
  $('otaBanner')?.remove()
  button.id = 'otaBanner'
  button.className = 'primary'
  button.style.cssText = 'display:block;width:calc(100% - 24px);max-width:608px;margin:0 auto 8px;padding:10px;height:auto;white-space:normal'
  document.querySelector('header').append(button)
}
function downloadApk() {
  return paymentLink('https://nai.shangworlds.com/downloads/','otaDownload')
}
function updateReady(bundleVersion) {
  $('otaRestart').hidden = false
  const restart = localLabel('button','otaReadyBanner',bundleVersion)
  restart.onclick = $('otaRestart').onclick
  showOtaBanner(restart)
  return t('otaApplied').replace('{n}',bundleVersion)
}
$('relayCheck').onclick = () => relayWork(async signal => {
  $('relayReport').hidden = true
  const baseUrl = getRelayConfig().relayUrl
  const publicKey = $('otaKey').value.trim()
  const {status,sequence,bundleVersion,minShellVersion} = await checkOta({baseUrl,publicKey,signal})
  if (sequence) localStorage.setItem('shang.otaKey:' + baseUrl,publicKey)
  if (status === 'otaApplied') return reportRelay(updateReady(bundleVersion))
  reportRelay(t(status) + (sequence ? ' · #' + sequence : minShellVersion ? ' · ' + minShellVersion : ''))
  if (status === 'otaShellOld' || (status === 'otaVerified' && !window.ShangAndroid?.applyMobileOta)) {
    $('relayReport').append(' ',downloadApk())
    if ($('otaRestart').hidden) showOtaBanner(downloadApk())
  }
})

function selectPolarity(mode) {
  active('#polarity button', document.querySelector('#polarity [data-for=' + mode + ']'))
  for (const area of all('.pane')) area.hidden = area.id !== mode
  $('modes').hidden = !$('ai').hidden
  studioMode(mode === 'ai' ? 'ai' : 'positive')
  refreshPrice()
}
choose('studioPolarity','positive')
for (const button of all('#studioPolarity button')) button.onclick = () => selectPolarity(button.dataset.value)
for (const button of all('#polarity button')) button.onclick = () => selectPolarity(button.dataset.for)
for (const button of all('#modes button')) button.onclick = () => {
  active('#modes button', button)
  chips = button.dataset.mode === 'chips'
  editors.forEach(show => show(chips))
  syncStudioInput()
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
  $('stepsNotice').hidden = channel === 'third_party' || Number($('steps').value) <= 28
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
  clearQuickModes()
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
  if (showPrompt) selectPolarity('positive')
  else studioMode('positive')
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
  const serialized = JSON.stringify(params)
  if (serialized !== localStorage.getItem('draft')) localStorage.setItem('draft',serialized)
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
const refs = initReferences({ changed:refreshPrice, notify, exportJSON, openImages, thirdParty:() => channel === 'third_party' })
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
    polarity:document.querySelector('#polarity .active').dataset.for, studioMode:$('studioPolarity').value,
    editPrompt:$('editPrompt').value, localPrompt, reattach:prompts.detach()
  }
  aiStyle = draftStyle = null
  $('instruction').value = ''
  $('seed').value = ''
  showReference()
  if (blankCanvas) setImage(null)
  restore({sendFilter:draftFilter()},false)
  selectPolarity(blankCanvas ? 'positive' : 'ai')
  flushDraft()
  showPage(blankCanvas ? 'studio' : 'write')
  notify(t('blankDone'), () => {
    previous.reattach()
    if (blankCanvas) setImage(previous.record,true)
    restore(previous.params,false)
    $('instruction').value = previous.instruction
    $('editPrompt').value = previous.editPrompt
    ;({aiStyle,draftStyle,beforeAI,filledInstruction,localPrompt} = previous)
    selectPolarity(previous.polarity)
    studioMode(previous.studioMode)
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
function selectSource(button) {
  active('#sources button', button)
  for (const id of ['artists','prompts','references']) $(id).hidden = button.dataset.source !== id
}
for (const button of all('#sources button')) button.onclick = () => {
  selectSource(button)
  if (page !== 'palette') showPage('palette')
  else {
    if (button.dataset.source === 'references') refs.refreshGallery().catch(notifyError)
    scrollHome()
  }
}
$('artistBadge').onclick = () => document.querySelector('[data-source=artists]').click()
$('promptBadge').onclick = () => document.querySelector('[data-source=prompts]').click()
$('refBadge').onclick = () => document.querySelector('[data-source=references]').click()

function priceDetail(q) {
  if (channel === 'shang_relay') return t('relayQuote')
  if (channel === 'third_party') return t('thirdBilling')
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
let rateInputs
function showDimensions(q) {
  const inputs = [account,channel,document.documentElement.lang,$('model').value,$('steps').value,
    q.width,q.height,q.referenceCount]
  if (rateInputs && inputs.every((value,i) => value === rateInputs[i])) return
  rateInputs = inputs
  $('priceDetail').textContent = priceDetail(q)
  const pixels = q.width * q.height
  const large = pixels > 1048576
  const cost = channel === 'third_party' ? t('thirdBilling') : channel === 'shang_relay' ? t('relayQuote') : !q.known ? t('unknownPrice') :
    large ? t('overSize') : q.cost ? t('paid') + ' ' + q.cost + t('points') : t(q.note)
  $('pixelInfo').textContent = (pixels / 1048576).toFixed(2) + ' MP · ' + cost
  $('opusSize').classList.toggle('active',large)
  for (const button of $('model').children) {
    const model = button.dataset.value
    const info = t('roleLimit').replace('{n}',characterLimit(model)) + ' · ' +
      (channel === 'third_party' ? t('third_partyChip') : model.startsWith('nai-diffusion-5-') ? t('quotaFree') : t('opusRange'))
    if (button.lastElementChild.textContent !== info) button.lastElementChild.textContent = info
  }
  for (const button of $('sizes').children) {
    const width = Number(button.dataset.width), height = Number(button.dataset.height)
    const cost = button.lastElementChild
    const price = generationQuote({model:$('model').value,width,height,steps:Number($('steps').value)},account)
    const caption = channel !== 'official' ? (width*height/1048576).toFixed(2) + ' MP'
      : price.known ? (price.cost ? price.cost + t('points') : t(price.note))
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
  const {width,height} = current || sample
  const edit = page === 'edit'
  if (!task) $('run').disabled = edit && tool === 'upscale' && (!current || !fitsUpscale(width,height,2))
  let q
  if (edit && tool === 'director') {
    q = directorQuote(width,height,$('directorType').value,$('saver').checked,account?.opus)
    q.known = channel === 'official' && !!account && !account.unavailable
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
    upscaleCard.lastElementChild.textContent = channel === 'third_party' ? t('thirdBilling') : channel === 'shang_relay' ? t('relayQuote') : t('upQuote').replaceAll('{n}',q.cost)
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
  let price = '· ' + (channel === 'shang_relay' && hasRelaySession() ? t('relayQuote') : channel === 'third_party' ? t('third_party')
    : q.known === false ? t('unknownPrice') : q.cost + t('points'))
  if (!edit) {
    showDimensions(q)
    const summary = name + ' · ' + q.width + '×' + q.height + ' · ' +
      $('steps').value + t('stepUnit') + ' ' + price
    if ($('summary').textContent !== summary) $('seeParams').lastElementChild.textContent = $('summary').textContent = summary
    if (q.note && q.note !== 'paidGeneration') price += ' · ' + t(q.note)
  }
  if ($('quote').textContent !== quote) $('quote').textContent = quote
  if ($('price').textContent !== price) $('price').textContent = price
  syncRunLabel()
}
function syncRunLabel() {
  if ($('run').hasAttribute('aria-busy')) return
  const label = page !== 'edit' ? (needsWriting() ? 'aiGenerate' : 'generate')
    : tool === 'director' ? directorTypes[$('directorType').value][0] : tool
  const action = $('run').querySelector('span')
  if (action.textContent !== t(label)) action.textContent = t(label)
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
  if (!imageConnected()) return connectImage()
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
    if (channel === 'shang_relay') batchLimits.set(signal,{remaining:cost})
    else if (cost > 1 && !confirm(t('upConfirm') + '\n' + $('quote').textContent + ' · ' + $('price').textContent)) return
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
  return record
}
$('photo').onanimationend = () => $('photo').classList.remove('develop')

const seriesUI = mountSeries({
  active, notify, openImages, plan:planShots, run:runShots, stop:stopTask,
  style:() => aiStyle?.text || draftStyle?.text || extractStyle($('prompt').value),
  context:() => ({draft:draft(false),account:channel === 'official' ? account : null,canvasId:current?.id})
})
// The existing series sheet calculates Anlas only. Never present that subtotal as relay credits.
new MutationObserver(() => {
  if (channel === 'official') return
  $('seriesQuote').textContent = t(channel === 'third_party' ? 'thirdBilling' : 'relaySeriesQuote')
  $('seriesBalance').textContent = $('balance').title
  const button = $('seriesStart')
  if (button.textContent.includes('\n')) button.textContent = button.textContent.split('\n')[0]
}).observe($('seriesStart'),{childList:true})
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
  if (!imageConnected()) {
    $('seriesDialog').close()
    return connectImage()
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
    if (channel === 'shang_relay') batchLimits.set(signal,{remaining:indices.length})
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
  provider, openAPI, notify, work, personal:() => writer === 'own',
  onChange(config) {
    // A catalog refresh or removing an account isn't a choice of writing channel.
    if (config !== provider && (!provider || models.get(provider.id))) writer = 'own'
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
  $('apiShortcut').classList.toggle('ready',imageConnected() || !!provider || writer === 'hosted')
  $('imageSetup').hidden = imageConnected()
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
$('aiAttachImage').onchange = () => {
  localStorage.aiAttachImage = $('aiAttachImage').checked
  updateAttachment()
}
function updateAttachment() {
  const key = writer === 'hosted' || !$('aiAttachImage').checked ? 'onlyText' : aiStyle?.cover ? 'withExample' : current ? 'withCanvas' : 'noExample'
  $('attachmentHint').textContent = $('referenceMode').textContent = t(key)
}

const studioHosted = $('writeHostedAI').cloneNode()
studioHosted.id = 'studioHostedAI'
const hostedButtons = [...all('.hosted-ai'),studioHosted]
let hostedPreference
const hostedPreferenceKey = () => 'hostedAI:' + getRelayConfig().relayUrl

function hostedSelection() {
  if (!hostedConfig?.models) return {config:hostedConfig}
  const {models,default_model,model} = hostedConfig
  const saved = models.find(item => item.id === hostedPreference.model)
  const selected = saved || models.find(item => item.id === (default_model ?? model)) || models[0]
  return {config:hostedConfig,model:selected,thinking:saved?.thinking_allowed === true && hostedPreference.thinking === true}
}
function saveHostedChoice(model,thinking) {
  hostedPreference = {model,thinking}
  localStorage.setItem(hostedPreferenceKey(),JSON.stringify(hostedPreference))
  renderHostedAI()
}
function hostedName({id,label = id,short_name}) {
  return short_name || label.replace(/^deepseek[- ](.+)$/i,(_,suffix) =>
    suffix.replace(/-/g,' ').replace(/\b[a-z]/g,c => c.toUpperCase()))
}
function mountHostedOptions() {
  for (const panel of all('.hosted-options')) panel.remove()
  if (!hostedConfig?.models) return
  hostedPreference = JSON.parse(localStorage.getItem(hostedPreferenceKey()) || '{}')
  for (const button of hostedButtons) {
    const panel = $('hostedOptions').content.firstElementChild.cloneNode(true)
    const group = panel.querySelector('.hosted-models')
    for (const model of hostedConfig.models) {
      const option = choice(model.id,hostedName(model))
      option.title = model.id
      option.onclick = () => saveHostedChoice(model.id,hostedPreference.thinking === true)
      group.append(option)
    }
    panel.querySelector('input').onchange = e => saveHostedChoice(hostedSelection().model.id,e.target.checked)
    button.after(panel)
  }
}

for (const button of hostedButtons) button.onclick = () => {
  if (task) return notify(t('working'))
  writer = writer === 'hosted' ? 'own' : 'hosted'
  showProvider()
  button.closest('dialog')?.close()
}
function renderHostedReceipt(node) {
  const {model,thinking,charged_credits,paid_balance_after} = hostedBill
  const amount = t(model ? 'hostedCharge' : 'hostedReceipt').replace('{cost}',charged_credits)
    .replace('{balance}',paid_balance_after)
  if (!model) node.textContent = amount
  else node.replaceChildren(el('span',model),' · ' + (thinking ? t('thinkingEnabled') + ' · ' : '') + amount)
}
function renderHostedAI() {
  showAIRecommendation()
  const selected = writer === 'hosted'
  const {model,thinking} = hostedSelection()
  const range = thinking ? model.thinking_range_credits : (model || hostedConfig)?.typical_range_credits
  const rate = hostedConfig && t('hostedRate').replace('{balance}',hostedConfig.ai_paid_credits).replace('{range}',range.join('~'))
  for (const panel of all('.hosted-options')) {
    panel.querySelector('.hosted-models').setAttribute('aria-label',t('hostedModel'))
    for (const option of panel.querySelectorAll('button')) option.setAttribute('aria-pressed',option.dataset.value === model.id)
    panel.querySelector('label span').textContent = t('optionThinking')
    const toggle = panel.querySelector('input')
    toggle.disabled = !model.thinking_allowed
    toggle.checked = thinking
  }
  for (const button of hostedButtons) {
    button.disabled = !hostedConfig
    button.hidden = !hostedConfig || (button === studioHosted && $('studioPolarity').value !== 'ai')
    button.setAttribute('aria-pressed',selected)
    if (!hostedConfig) {
      button.replaceChildren()
      continue
    }
    const title = model ? t('hostedShort') + ' · ' + hostedName(model) : t('hostedAI')
    button.replaceChildren(el('strong',title),el('small',rate))
    if (button.closest('dialog')) button.append(el('small',t('hostedTerms')))
  }
  if (hostedBill) {
    renderHostedReceipt($('hostedReceipt'))
    if (taskAlert.dataset.state === 'done') renderHostedReceipt($('taskAlertMeta'))
    $('hostedReceipt').hidden = false
  }
}
function updatePaidCredits(balance) {
  hostedConfig.ai_paid_credits = balance
  renderHostedAI()
}
function clearHostedAI() {
  ++hostedRequest
  if (hostedBill && !hasRelaySession()) {
    hostedBill = null
    $('hostedReceipt').hidden = true
    $('hostedReceipt').textContent = ''
    hideTaskAlert()
  }
  if (!hostedConfig) return
  hostedConfig = null
  mountHostedOptions()
  studioHosted.remove()
  if (writer === 'hosted') {
    // Neither another station nor a saved API may inherit the previous selection.
    writer = 'choose'
    notify(t('hostedUnavailable'))
  }
  showProvider()
}
async function loadHostedAI(signal) {
  const request = ++hostedRequest
  let info
  try {
    info = await relay.aiConfig(signal)
  } catch (error) {
    if (signal?.aborted || request !== hostedRequest) return
    clearHostedAI()
    return reportRelay(t('hostedUnavailable') + ' · ' + failure(error))
  }
  if (request !== hostedRequest) return
  if (!info.enabled) return clearHostedAI()
  hostedConfig = info
  $('studioComposer').append(studioHosted)
  mountHostedOptions()
  renderHostedAI()
}
function showProvider() {
  renderNaming()
  updateAccess()
  models.renderOptions()
  renderHostedAI()
  updateAttachment()
  const hosted = writer === 'hosted'
  $('aiAttachImage').disabled = $('reverse').disabled = $('openSystemPrompt').disabled = hosted
  renderChatMode()
  $('aiAttachImage').checked = !hosted && localStorage.aiAttachImage === 'true'
  $('connectGuide').hidden = !!provider || hosted
  const rail = $('providerRail')
  rail.hidden = !provider
  $('addAPI').hidden = false
  rail.replaceChildren()
  for (const config of models.connected()) {
    const selected = writer === 'own' && provider.id === config.id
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
    button.onclick = () => {
      if (writer === 'own' || provider.id !== config.id) return models.select(config.id)
      writer = 'own'
      showProvider()
    }
    rail.append(button)
  }
  if (hosted) $('aiSelection').textContent = t('hostedShort')
  else if (writer === 'choose') $('aiSelection').textContent = t('switchModel')
  else if (!provider) $('aiSelection').textContent = t('noProvider')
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
    if (channel !== 'official' && !switchChannel('official')) return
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
function activeChatMode() {
  // The built-in relay speaks the original prompt/strict contract only.
  return writer === 'hosted' && chatMode === 'pure_chat' ? 'prompt' : chatMode
}
function renderChatMode() {
  const mode = activeChatMode()
  const free = mode === 'pure_chat'
  for (const button of chatButtons) {
    button.disabled = writer === 'hosted' && button.dataset.chatMode === 'pure_chat'
    pressed(button,button.dataset.chatMode === mode)
  }
  $('freeModeHint').hidden = !free
  const field = $('instruction')
  field.dataset.p = free ? 'freeDescribe' : 'describe'
  field.placeholder = t(field.dataset.p)
  if (studioField() === field) studioInput.placeholder = field.placeholder
}
function setChatMode(mode) {
  if (mode !== chatMode) clearQuickModes()
  chatMode = mode
  renderChatMode()
  localStorage.aiChatMode = mode
}
setChatMode(chatButtons.some(button => button.dataset.chatMode === localStorage.aiChatMode) ? localStorage.aiChatMode : 'prompt')
for (const button of chatButtons) button.onclick = () => setChatMode(button.dataset.chatMode)

const promptTargets = {
  prompt:{key:'aiSystemPrompt', standard:DEFAULT_SYSTEM_PROMPT},
  strict:{key:'aiStrictPrompt', standard:STRICT_SYSTEM_PROMPT},
  pure_chat:{key:'ai_free_instructions_v1', standard:PURE_CHAT_SYSTEM_PROMPT}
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
    strict:localStorage.aiStrictPrompt || STRICT_SYSTEM_PROMPT,
    pure_chat:localStorage.ai_free_instructions_v1 || PURE_CHAT_SYSTEM_PROMPT
  }
  editPrompt(mode)
}
$('openSystemPrompt').onclick = () => {
  readPrompts(chatMode)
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
  if (next.freePrompt !== undefined) storePrompt('pure_chat',next.freePrompt)
  if (next.chatMode !== undefined) setChatMode(next.chatMode)
  const imported = {prompt:next.systemPrompt,strict:next.strictPrompt,pure_chat:next.freePrompt}
  readPrompts(imported[chatMode] !== undefined ? chatMode :
    Object.keys(imported).find(mode => imported[mode] !== undefined) ?? editingPrompt)
  haptic('success')
  notify(t('promptImported'))
}
$('exportSystemPrompt').onclick = () => {
  const payload = exportSystemPromptPayload({
    chatMode, systemPrompt:localStorage.aiSystemPrompt, strictPrompt:localStorage.aiStrictPrompt,
    freePrompt:localStorage.ai_free_instructions_v1
  })
  return exportJSON(JSON.stringify(payload,null,2),'SHANG-system-prompts.json')
}

// Preview and request share one serializer. The restoration plan never enters the HTTP payload.
function outgoing(action, hosted = false, modes = []) {
  // Style filtering must still strip reference characters when combined with other modes.
  if (modes.includes('style')) action = 'style'
  // Only the prompt-mode reverse shortcut starts from the image alone.
  const mode = activeChatMode()
  const freeRelease = mode === 'pure_chat'
  const contextAction = action === 'reverse' && mode !== 'prompt' ? 'write' : action
  const current = draft(false)
  if (mode !== 'prompt') {
    current.prompt = $('prompt').value
    current.negative = $('undesired').value
  }
  const send = prepareSend({action:contextAction, freeRelease, instruction:$('instruction').value.trim(),
    draft:hosted ? {prompt:'',negative:'',characters:[]} : current, reference:aiStyle},filters,localRules)
  if (hosted) {
    // Serialize the draft alone: never parse user prose as a draft or send local rules and hidden tags.
    const context = prepareSend({action,instruction:'',draft:current},filters,localRules)
    send.draft = context.text ? JSON.parse(context.text.slice('Current draft: '.length)) : {}
    send.restore = context.restore
    send.removed.push(...context.removed)
  }
  if (freeRelease) {
    send.original = current
    if (action === 'reverse') modes = ['reverse']
  }
  if (modes.length) send.text = quickInstruction(modes,send.text,mode)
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
  const action = $('previewActions').value
  const {text,removed} = outgoing(action,false,action === 'write' ? [...quickModes] : [])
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
async function askHosted({config,model,thinking},input,language,signal,received) {
  if (writer !== 'hosted' || config !== hostedConfig) throw new DOMException('', 'AbortError')
  const {ai_paid_credits} = config
  const min_credits = model?.min_credits ?? config.min_credits
  if (!ai_paid_credits || ai_paid_credits < min_credits) throw new Error(t('hostedInsufficient'))
  input = {...input,model:model?.id,thinking,max_output_tokens:(model || config).max_output_tokens}
  const quote = await relay.aiQuote(input,signal)
  if (writer !== 'hosted' || hostedConfig !== config) throw new DOMException('', 'AbortError')
  updatePaidCredits(quote.ai_paid_credits)
  if (!quote.eligible || quote.ai_paid_credits < quote.max_credits) {
    if (/disabled/i.test(quote.reason)) {
      clearHostedAI()
      throw new Error(t('hostedUnavailable'))
    }
    throw new Error(t(/daily/i.test(quote.reason) ? 'hostedLimit' : 'hostedInsufficient'))
  }
  const result = await relay.aiChat({...input,language,max_approved_credits:quote.max_credits},signal)
  const {content,billing} = result
  // Settlement is final even when parsing fails or the following image task is stopped.
  const id = billing.model ?? result.model
  const billedModel = typeof id === 'string' && id ? config.models?.find(item => item.id === id) || {id} : model
  const billedThinking = billing.thinking ?? result.thinking
  hostedBill = {...billing,model:billedModel && hostedName(billedModel),
    thinking:typeof billedThinking === 'boolean' ? billedThinking : thinking}
  if (hostedConfig) hostedConfig.ai_paid_credits = billing.paid_balance_after
  renderHostedAI()
  if (channel === 'shang_relay') refreshBalance()
  await received()
  return parseAIPromptResult(content)
}
function sameWords(a,b) {
  return a.prompt === b.prompt && a.negative === b.negative &&
    JSON.stringify(a.characters) === JSON.stringify(b.characters)
}
function ask(action,image,auto = action === 'write' && $('autoRun').checked, modes = action === 'write' ? [...quickModes] : []) {
  const hosted = writer === 'hosted'
  if (writer === 'choose' || (!hosted && !provider && hostedConfig) || (hosted && image)) return $('chooseAI').click()
  if (!hosted && !provider) return openAPI()
  if (auto && !imageConnected()) return connectImage()
  const config = hosted ? hostedSelection() : provider
  const actor = hosted ? t('hostedShort') : providerName(config.id) + ' · ' + config.model
  const label = t(action === 'write' ? 'ai' : action)
  const instruction = $('instruction').value.trim()
  const language = document.documentElement.lang
  const mode = activeChatMode()
  const prompts = {chatMode:mode, systemPrompt:localStorage.aiSystemPrompt, strictPrompt:localStorage.aiStrictPrompt,
    freePrompt:localStorage.ai_free_instructions_v1}
  work(async signal => {
    stage(actor,t('prepare'),label,false,'write')
    const send = outgoing(action,hosted,modes)
    // Preserve the relay's single-action contract. Combined tasks travel together as text.
    const input = hosted && {action:modes.length === 1 ? modes[0] : action,text:send.text,draft:send.draft,mode}
    let attachment = image
    if (!hosted && action !== 'reverse' && $('aiAttachImage').checked) {
      attachment = aiStyle?.cover || (current && await getImageBlob(current.id))
    }
    const hasDraft = hosted && [send.draft,...(send.draft.characters || [])].some(row => row.prompt || row.negative)
    if (!attachment && !send.text && !hasDraft) return notify(t('nothing'))
    if (modes.length) clearQuickModes()
    await paintStage(signal)
    stage(actor,t('waiting'),label,true)
    const received = () => {
      stage(actor,t('restoring'),label)
      return paintStage(signal)
    }
    const answer = send.restore(hosted ? await askHosted(config,input,language,signal,received)
      : await askAI(config,{action,text:send.text,image:attachment,signal,received,...prompts}))
    signal.throwIfAborted()
    const params = { ...draft(false), prompt:$('prompt').value, negative:$('undesired').value }
    const style = draftStyle
    const previousInstruction = filledInstruction
    const free = mode === 'pure_chat'
    if (free) {
      if (!sameWords(params,send.original)) return notify(t('freeDraftChanged'))
      const limit = characterLimit(params.model)
      if (answer.characters.length > limit) return notify(t('freeLimit').replace('{n}',limit))
      if (sameWords(params,answer)) return notify(t('freeUnchanged'))
    }
    if (!restore(answer,false,free)) return
    filledInstruction = action === 'write' ? instruction : previousInstruction
    beforeAI = {params,style,count:characters.length}
    showFill()
    flushDraft()
    haptic('success')
    const summary = '✓ ' + t('filled').replace('{n}',send.removed.filter(row => row.restore).length)
    if (!auto) return finish('done',summary)
    await runGeneration(signal,true)
  },() => ask(action,image,auto,modes))
}
document.querySelector('[data-ai=write]').onclick = () => ask('write')
$('reverse').onclick = () => provider ? $('vision').click() : openAPI()
$('vision').onchange = e => {
  const [image] = e.target.files
  e.target.value = ''
  if (image) ask('reverse',image)
}

// Only mounted views own original URLs. A late decode must never replace a newer selection.
const thumbUrlCache = new Map()
const previews = new WeakMap()
function thumbUrl(record) {
  if (!thumbUrlCache.has(record.id)) thumbUrlCache.set(record.id, URL.createObjectURL(record.thumb))
  return thumbUrlCache.get(record.id)
}
function releaseThumb(id) {
  if (thumbUrlCache.has(id)) URL.revokeObjectURL(thumbUrlCache.get(id))
  thumbUrlCache.delete(id)
}
// Keep a short warm prefix for tab switches; longer galleries only decode
// and retain URLs near the viewport. A filter can retire queued entries.
const nearTiles = new IntersectionObserver(entries => {
  for (const {target,isIntersecting} of entries) {
    if (!target.isConnected) continue
    const record = tileRecords.get(target)
    const thumb = target.querySelector('img')
    if (isIntersecting) thumb.src = thumbUrl(record)
    else if (thumb.hasAttribute('src')) {
      thumb.removeAttribute('src')
      releaseThumb(record.id)
    }
  }
}, {rootMargin:'600px 0px'})
window.addEventListener('pagehide', e => {
  if (e.persisted) return
  nearTiles.disconnect()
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
  // Preview lifetime is independent of a tile scrolling out of view.
  img.decoding = 'async'
  img.src = view.thumb = URL.createObjectURL(record.thumb)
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
let galleryCursor, galleryFilter, searchTimer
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
  renderGallery().catch(notifyError)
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
    renderGallery(true).catch(notifyError)
  }
}, { rootMargin:'240px 0px' })

$('folder').value = ''
let folders = []
let folderCounts
let organizing
const namingPanel = $('galleryOrganizePanel')
choose('namingScope','pending')
choose('namingMode',localStorage.galleryNamingMode === 'ai' ? 'ai' : 'local')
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
  if (localStorage.galleryNamingProviderId && !namingProvider()) {
    localStorage.removeItem('galleryNamingProviderId')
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
  $('startOrganize').disabled = ai && !config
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
    const ids = scope === 'selected' ? [...selectedImages] : await matchingIds(scope === 'all' ? null : row =>
      !row.folder || !row.title.trim() || /^(?:未命名|untitled|無題)(?:\s|\d|$)/i.test(row.title))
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
  const folder = group === '' ? undefined : group ?? ''
  if (!query && !favorites) return {folder}
  return {folder,matches:record => {
    if (favorites && !record.favorite) return false
    if (!query) return true
    const words = [record.title,record.params.prompt,record.params.negative,
      ...(record.params.characters || []).map(c => c.prompt)].join(' ')
    return words.toLowerCase().includes(query)
  }}
}
function resetPicked() {
  picked = []
  for (const tile of tiles.querySelectorAll('.selected')) tile.classList.remove('selected')
}
const tileRecords = new WeakMap()
function createTile(record,warm) {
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
  if (warm) thumb.src = thumbUrl(record)
  else nearTiles.observe(tile)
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
    galleryFilter = filterImages()
    galleryCursor = undefined
  }
  try {
    const rows = await listImages({ sort:gallerySort.dataset.sort, cursor:galleryCursor, limit:batch, ...galleryFilter })
    if (version !== generation) return
    if (!append) nearTiles.disconnect()
    const fragment = document.createDocumentFragment()
    const warm = !append || tiles.childElementCount < batch * 3
    for (const row of rows) fragment.append(createTile(row,warm))
    if (append) tiles.append(fragment)
    else {
      // Keep one page warm when filtering; release all other unmounted tiles.
      const keep = new Set(rows.map(row => row.id))
      for (let i = 0; i < Math.min(batch,tiles.childElementCount); i++) keep.add(Number(tiles.children[i].dataset.id))
      tiles.replaceChildren(fragment)
      for (const id of thumbUrlCache.keys()) if (!keep.has(id)) releaseThumb(id)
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
  renderGallery().catch(notifyError)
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
  const filter = galleryFilter
  const ids = await matchingIds(filter.matches,filter.folder)
  if (!multi || filter !== galleryFilter) return
  if (ids.length === selectedImages.size) selectedImages.clear()
  else for (const id of ids) selectedImages.add(id)
  syncSelection()
})
async function applyBatch(ids,changes) {
  const previous = await batchImages(ids,changes)
  if (changes.delete === true) {
    for (const id of ids) releaseThumb(id)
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
    }).catch(notifyError)
  }
}
function openImages(items,index) {
  items.forEach((item,i) => { item.index = i })
  const img = el('img')
  img.decoding = 'async'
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
  for (const item of items) item.display = () => display(item).catch(notifyError)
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
    showOriginal(img,record).catch(notifyError)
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
  showOriginal($('pictures').firstElementChild,next).catch(notifyError)
}
$('saveArtist').onclick = () => {
  $('detail').close()
  artists.saveGallery(detail).catch(notifyError)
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
    renderGallery(true).catch(notifyError)
  }
  $('favorite').classList.toggle('starred',record.favorite)
  $('favorite').setAttribute('aria-pressed',record.favorite)
  showOriginal($('full'),record).catch(notifyError)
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
  const {folder,matches} = galleryFilter
  if (folder !== undefined && folder !== record.folder || matches && !matches(record)) {
    nearTiles.unobserve(tile)
    tile.remove()
    releaseThumb(record.id)
  }
  else {
    tile.querySelector('span').textContent = record.title
    tile.querySelector('.tile-star')?.classList.toggle('starred',record.favorite)
  }
  $('empty').hidden = !!tiles.childElementCount
}
$('rename').onclick = () => {
  $('title').focus()
  $('title').select()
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

// Use the real panels. The tour has no sample draft and never starts an API request.
const tour = $('walkthrough'), card = $('tourCard'), ring = tour.querySelector('.tour-focus')
const tourSteps = [
  ['tourCanvas','studio','#preview'],
  ['tourWrite','write','#aiChatMode,#instruction,#quick'],
  ['tourTags','write','#polarity,#modes'],
  ['tourModel','params','#model,#sizeGroup,#sizes:not([hidden])'],
  ['tourSteps','params','#advanced .compact-group'],
  ['tourScale','params','#advanced .param-inputs,#advanced .param-hints'],
  ['tourArtists','palette','#artistSites,#artistAuto,#openQuicktagBtn'],
  ['tourGallery','gallery','#gallery .filters'],
  ['tourEdit','studio','#tourTools'],
  ['tourAccount','params','#config .tour-start,#channels,#relayCheck']
]
let savedView, step, frame, targets
const tourPrefs = all('[data-tour-auto]')
function syncTourPref() {
  for (const box of tourPrefs) box.checked = localStorage.autoWalkthrough !== 'false' && !localStorage.walkthrough
}
for (const box of tourPrefs) box.onchange = () => {
  localStorage.autoWalkthrough = box.checked
  if (box.checked) localStorage.removeItem('walkthrough')
  syncTourPref()
}
syncTourPref()

function placeTour() {
  frame = 0
  // Read all geometry together after the tab and its contents have been painted.
  const rects = targets.map(node => node.getBoundingClientRect())
  const box = card.getBoundingClientRect(), run = $('run').getBoundingClientRect()
  const w = innerWidth, h = innerHeight
  const x = Math.max(4,Math.min(...rects.map(r => r.left)) - 4)
  const y = Math.max(4,Math.min(...rects.map(r => r.top)) - 4)
  const right = Math.min(w - 4,Math.max(...rects.map(r => r.right)) + 4)
  const bottom = Math.min(h - 4,Math.max(...rects.map(r => r.bottom)) + 4)
  const move = (x,y) => 'translate3d(' + x + 'px,' + y + 'px,0)'
  const leftSide = x >= box.width + 24, rightSide = w - right >= box.width + 24
  const cx = leftSide ? (x - box.width) / 2 : rightSide ? (w + right - box.width) / 2 : (w - box.width) / 2
  const cy = leftSide || rightSide ? (h - box.height) / 2
    : step === 0 ? Math.min(bottom + 12,run.top - box.height - 12)
    : y > h - bottom ? y - box.height - 16 : bottom + 16
  Object.assign(ring.style,{width:right - x + 'px',height:Math.max(0,bottom - y) + 'px',transform:move(x,y)})
  if (step === 0) Object.assign(tour.querySelector('.tour-run').style,
    {width:run.width + 'px',height:run.height + 'px',transform:move(run.left,run.top)})
  card.style.transform = move(cx,Math.max(10,Math.min(cy,h - box.height - 10)))
  tour.classList.add('positioned')
}
function queueTourLayout() {
  if (!frame) frame = requestAnimationFrame(placeTour)
}
const tourResize = new ResizeObserver(() => { if (tour.open) queueTourLayout() })
function leaveStep() {
  tourResize.disconnect()
  if (!$('tourTools').hidden) {
    $('edit').prepend($('tools'))
    $('badges').append($('refBadge'))
    $('tourTools').hidden = true
  }
  if ($('config').open) {
    $('config').close()
    $('relayPricingShortcut').before($('relayCheck'))
    delete $('config').dataset.tourPreview
  }
}
function tourStep(index) {
  leaveStep()
  step = index
  const [key,tab,selector] = tourSteps[step]
  if (key === 'tourWrite' || key === 'tourTags') selectPolarity(key === 'tourWrite' ? 'ai' : 'positive')
  if (key === 'tourSteps' || key === 'tourScale') $('advanced').open = true
  if (key === 'tourArtists') selectSource(document.querySelector('#sources [data-source=artists]'))
  showPage(tab)
  if (key === 'tourEdit') {
    // Expose the actual toolbar even on a first run with no base image or mask.
    $('tourTools').append($('tools'),$('refBadge'))
    $('tourTools').hidden = false
  }
  if (key === 'tourAccount') {
    // Show the real routing and update buttons without loading the shop or credentials.
    active('#channels button',document.querySelector('[data-channel="' + channel + '"]'))
    $('config').dataset.tourPreview = ''
    $('channels').after($('relayCheck'))
    $('config').show()
  }
  targets = all(selector)
  const count = tourSteps.length
  tour.dataset.step = step + 1
  $('tourCount').textContent = (step + 1) + ' / ' + count
  $('tourProgress').style.transform = 'scaleX(' + ((step + 1) / count) + ')'
  $('tourTitle').textContent = t(key)
  $('tourGoal').textContent = t(key + 'Goal')
  $('tourRecommend').textContent = t(key + 'Recommend')
  $('tourHint').textContent = t(key + 'Tip')
  card.scrollTop = 0
  $('tourBack').disabled = step === 0
  $('tourNext').textContent = t(step === count - 1 ? 'tourFinish' : 'tourNext')
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    if (key !== 'tourAccount') targets[0].scrollIntoView({block:'start',behavior:'instant'})
    for (const node of [card,...targets]) tourResize.observe(node)
    frame = requestAnimationFrame(placeTour)
  })
}
function startTour() {
  if (task) return notify(t('working'))
  savedView = {polarity:document.querySelector('#polarity .active').dataset.for, advanced:$('advanced').open,
    studio:$('studioPolarity').value, source:document.querySelector('#sources .active')}
  tour.showModal()
  tourStep(0)
  window.addEventListener('resize',queueTourLayout)
  document.addEventListener('scroll',queueTourLayout,true)
}
function endTour(status) {
  window.removeEventListener('resize',queueTourLayout)
  document.removeEventListener('scroll',queueTourLayout,true)
  cancelAnimationFrame(frame)
  frame = 0
  leaveStep()
  tour.close()
  tour.classList.remove('positioned')
  $('advanced').open = savedView.advanced
  selectSource(savedView.source)
  selectPolarity(savedView.polarity)
  studioMode(savedView.studio)
  showPage('studio')
  $('studio').scrollTop = 0
  localStorage.walkthrough = status
  syncTourPref()
}
for (const button of all('.tour-start')) button.onclick = () => {
  button.closest('dialog').close()
  startTour()
}
$('tourBack').onclick = () => tourStep(step - 1)
$('tourNext').onclick = () => step === tourSteps.length - 1 ? endTour('completed') : tourStep(step + 1)
$('tourSkip').onclick = () => endTour('skipped')
$('tourNever').onclick = () => {
  localStorage.autoWalkthrough = false
  endTour('skipped')
}
tour.oncancel = event => { event.preventDefault(); endTour('skipped') }
tour.onkeydown = event => {
  const action = {ArrowLeft:'tourBack',ArrowRight:'tourNext',Enter:'tourNext',Escape:'tourSkip'}[event.key]
  if (!action) return
  event.preventDefault()
  if (!event.repeat) $(action).click()
}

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
if (imageConnected()) refreshBalance(undefined,true)
else if (!token) localStorage.removeItem('naiAccount')
if (channel !== 'shang_relay' && hasRelaySession()) loadHostedAI()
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
if (!navigator.webdriver && tourPrefs[0].checked && !document.querySelector('dialog[open]')) startTour()
// Confirm only after initialization and a paint, never when a download merely finishes.
requestAnimationFrame(() => requestAnimationFrame(async () => {
  window.ShangAndroid?.confirmOtaReady?.()
  const android = window.ShangAndroid
  if (android?.getOtaStatus) {
    const {pendingVersion} = JSON.parse(android.getOtaStatus())
    if (pendingVersion) updateReady(pendingVersion)
  }
  if (!android?.applyMobileOta) return
  for (const site of new Set([DEFAULT_RELAY,getRelayConfig().relayUrl])) {
    const key = localStorage.getItem('shang.otaKey:' + site)
    if (key && key !== DEFAULT_OTA_PUBLIC_KEY) return
  }
  const result = await checkOta({baseUrl:DEFAULT_RELAY}).catch(() => null)
  if (result?.status === 'otaApplied') updateReady(result.bundleVersion)
  if (result?.status === 'otaShellOld' && $('otaRestart').hidden) showOtaBanner(downloadApk())
}))
