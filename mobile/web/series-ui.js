import { paintRange } from './gestures.js'
import { getImage, getImageBlob } from './gallery-store.js'
import { supportsReference } from './novelai-client.js'
import { newSeries, newCard, splitScenes, seriesQuote } from './series-store.js'
import { t } from './i18n.js'

const $ = id => document.getElementById(id)
const states = {pending:'待生成',running:'生成中',done:'✓ 已完成',failed:'失败'}

export function mountSeries({active, notify, style, context, plan, run, stop, openImages}) {
  const dialog = $('seriesDialog'), queue = $('seriesQueue')
  const series = localStorage.seriesDraft ? JSON.parse(localStorage.seriesDraft) : newSeries()
  const save = () => { localStorage.seriesDraft = JSON.stringify(series) }
  const pending = () => series.cards.flatMap((card,i) => card.status === 'done' ? [] : [i])
  let undo, busy = '', autoStyle = !localStorage.seriesDraft
  function status(text) {
    $('seriesStatus').textContent = text
    $('seriesStatus').hidden = !text
  }
  if (series.cards.some(card => card.status === 'running')) {
    for (const card of series.cards) if (card.status === 'running') card.status = 'failed'
    status('上次提交被中断，是否扣点未知。请核对图库和余额后再继续。')
    save()
  }
  function badges() {
    const n = series.cards.length
    for (const id of ['openSeries','openSeriesCanvas']) {
      $(id).querySelector('span').textContent = '连续出图' + (n ? ' · ' + n : '')
    }
    $('seriesQueueCount').textContent = n + ' 张'
  }
  function update() {
    const {draft,account,canvasId} = context()
    const mode = series.preciseRefMode
    const remaining = pending()
    const total = series.cards.length
    const retry = total && !remaining.length
    const next = retry ? series.cards.map((_,i) => i) : remaining
    const base = series.checkpoint?.draft ?? draft
    const q = seriesQuote(base,account,mode,next)
    const detail = '共 ' + q.count + ' 张 · ' + (q.known ? '预计 ' + q.total + ' 点' : t('unknownPrice')) +
      '（含 ' + q.referenceCount + ' 张参考 +' + q.referenceCost + ' 点）'
    $('seriesQuote').textContent = detail
    const problem = mode === 'canvas' && !(series.checkpoint?.canvasId || canvasId) ? '当前画布无图，请先导入或生成图片' :
      mode !== 'off' && !supportsReference(base.model) ? '生图带参考仅支持 V4.5 / V5' : ''
    if (!busy) {
      if (problem || $('seriesStatus').hasAttribute('data-problem')) status(problem)
      $('seriesStatus').toggleAttribute('data-problem',!!problem)
      for (const button of queue.querySelectorAll('[data-action=rerun]')) button.disabled = !!problem
    }
    $('seriesBalance').textContent = problem || (q.known && total ?
      t(q.note) + ' · 基础 ' + (q.total-q.referenceCost) + ' 点 · 预计剩余 ' + q.after + ' 点' :
      total ? '连接 NovelAI 后可查看基础费用和余额' : '添加分镜后，按每张的尺寸、步数和参考来源计点')
    const resume = remaining.length && (remaining.length < total || series.cards.some(card => card.status === 'failed'))
    const label = retry ? '重新再跑一遍' : resume ? '继续剩余（从第 ' + (remaining[0]+1) + ' 张起）' : '开始批量生图'
    $('seriesStart').textContent = busy ? busy + '…' : label + (total ? '\n' + detail : '')
    $('seriesStart').disabled = !!busy || !total || !!problem
    $('seriesStop').hidden = !busy
    $('seriesClear').disabled = !!busy || !total
    $('seriesAdd').disabled = $('seriesAppend').disabled = !!busy || total >= 50
    $('seriesUndo').hidden = !undo
    $('seriesReason').hidden = !series.reason
    $('seriesReason').textContent = series.reason
  }
  const fields = ['story','novel','guide','count','autoCount','styleLock','style','inherit','attach','refStrength','refFidelity']
  const input = key => $('series' + key[0].toUpperCase() + key.slice(1))
  const groups = {mode:'mode',refSource:'source',refType:'type',countPresets:'count'}
  function syncControls() {
    for (const [key,data] of Object.entries(groups)) {
      const value = key === 'countPresets' ? series.count : series[key]
      const selector = '#' + input(key).id + ' button'
      active(selector,document.querySelector(selector + '[data-' + data + '="' + value + '"]'))
    }
    $('seriesStory').hidden = series.mode !== 'continuous'
    $('seriesNovelFields').hidden = series.mode !== 'novel'
    for (const node of dialog.querySelectorAll('#seriesCountPresets button,#seriesCount')) node.disabled = !!busy || series.autoCount
    const precise = series.preciseRefMode !== 'off'
    $('seriesPreciseToggle').checked = precise
    $('seriesPreciseToggle').setAttribute('aria-expanded',precise)
    $('seriesRefOptions').hidden = !precise
    for (const key of ['refStrength','refFidelity']) {
      const range = input(key)
      paintRange(range)
      range.nextElementSibling.value = series[key].toFixed(2)
    }
    update()
  }
  function change() {
    save()
    status('')
    syncControls()
  }
  for (const key of fields) {
    const el = input(key)
    const attr = el.type === 'checkbox' ? 'checked' : 'value'
    el[attr] = series[key]
    el.oninput = () => {
      series[key] = el.type === 'range' || key === 'count' ? Number(el.value) : el[attr]
      if (key === 'style') autoStyle = false
      if (['story','novel','guide','style'].includes(key)) save()
      else change()
    }
  }
  function setReference(mode) {
    if (mode === series.preciseRefMode) return
    series.preciseRefMode = mode
    if (series.checkpoint) delete series.checkpoint.canvasId
    change()
  }
  $('seriesPreciseToggle').oninput = e => setReference(e.target.checked ? series.refSource : 'off')
  for (const [key,data] of Object.entries(groups)) {
    for (const button of input(key).querySelectorAll('button')) button.onclick = () => {
      const value = button.dataset[data]
      if (key === 'countPresets') {
        input('count').value = series.count = Number(value)
      } else series[key] = value
      if (key === 'refSource') return setReference(value)
      change()
    }
  }
  function setStyle(value) {
    $('seriesStyle').value = series.style = value
    autoStyle = false
    save()
  }
  $('seriesImportStyle').onclick = () => setStyle(style())
  $('seriesClearStyle').onclick = () => setStyle('')

  function preview(card) {
    const cards = series.cards.filter(c => c.imageId)
    openImages(cards.map(c => ({
      title:c.title || '连续出图', blob:() => getImageBlob(c.imageId)
    })),cards.indexOf(card))
  }
  function refreshCard(i,record) {
    const node = queue.children[i], card = series.cards[i]
    node.dataset.state = card.status
    node.querySelector('.series-state').textContent = states[card.status]
    if (record) {
      const button = node.querySelector('[data-action=preview]')
      button.hidden = false
      const img = button.querySelector('img')
      const url = URL.createObjectURL(record.thumb)
      img.onload = img.onerror = () => URL.revokeObjectURL(url)
      img.src = url
    }
  }
  function render() {
    queue.replaceChildren()
    series.cards.forEach((card,i) => {
      const node = $('seriesCardTemplate').content.firstElementChild.cloneNode(true)
      node.querySelector('.series-number').textContent = '#' + (i+1)
      node.querySelector('.series-title').textContent = card.title || '分镜 ' + (i+1)
      node.querySelector('.series-scene').textContent = card.scene
      for (const key of ['prompt','negative']) {
        const el = node.querySelector('.series-' + key)
        el.value = card[key]
        el.oninput = () => {
          card[key] = el.value
          save()
        }
      }
      const action = key => node.querySelector('[data-action=' + key + ']')
      action('preview').onclick = () => preview(card)
      action('rerun').onclick = () => run(i)
      action('delete').onclick = () => {
        series.cards.splice(i,1)
        edited()
      }
      for (const [name,j] of [['up',i-1],['down',i+1]]) {
        action(name).disabled = !series.cards[j]
        action(name).onclick = () => {
          ;[series.cards[i],series.cards[j]] = [series.cards[j],card]
          edited()
          queue.children[j].scrollIntoView({block:'nearest'})
        }
      }
      queue.append(node)
      refreshCard(i)
      if (card.imageId) getImage(card.imageId).then(record => {
        if (node.isConnected && record?.id === card.imageId) refreshCard(i,record)
      }).catch(error => notify(error.message))
    })
    badges()
    update()
  }
  function edited() {
    undo = null
    if (!pending().length) delete series.checkpoint
    status('')
    save()
    render()
  }
  function replace(cards,reason = '') {
    delete series.checkpoint
    Object.assign(series,{cards,reason})
    edited()
    if (dialog.open) queue.scrollIntoView({block:'start'})
  }
  $('seriesAdd').onclick = $('seriesAppend').onclick = () => {
    series.cards.push(newCard())
    edited()
    queue.lastElementChild.querySelector('textarea').focus()
  }
  $('seriesSplit').onclick = () => {
    const text = series.mode === 'novel' ? series.novel : series.story
    let cards
    try {
      cards = splitScenes(text)
    } catch (error) {
      return notify(error.message)
    }
    replace(cards)
  }
  $('seriesClear').onclick = () => {
    const previous = {cards:series.cards,reason:series.reason,checkpoint:series.checkpoint}
    replace([])
    undo = previous
    update()
  }
  $('seriesUndo').onclick = () => {
    Object.assign(series,undo)
    edited()
  }
  $('seriesPlan').onclick = plan
  $('seriesStart').onclick = () => run()
  $('seriesStop').onclick = stop
  function setBusy(label) {
    busy = label
    $('seriesStop').textContent = busy === 'AI 规划' ? '停止规划' : '停止后续'
    for (const node of dialog.querySelectorAll('.series-work :is(button,input,textarea):not([data-action=preview])')) {
      node.disabled = !!busy
    }
    if (!busy) {
      for (const card of series.cards) if (card.status === 'running') card.status = 'failed'
      save()
      render()
    }
    syncControls()
  }
  function open() {
    if (autoStyle && style()) setStyle(style())
    if (!dialog.open) {
      dialog.showModal()
      if (!busy) render()
      if (!$('taskAlert').hidden) dialog.append($('taskAlert'))
      if (busy) dialog.append($('aiLiveStatus'))
      dialog.scrollTop = 0
    }
    syncControls()
  }
  dialog.onclose = () => {
    if (dialog.open) return
    for (const id of ['taskAlert','aiLiveStatus']) if (dialog.contains($(id))) document.body.append($(id))
  }
  $('openSeries').onclick = $('openSeriesCanvas').onclick = open
  badges()
  return {series, save, pending, update, status, replace, refreshCard, setBusy,
    view() { open(); queue.scrollIntoView({block:'start'}) }}
}
