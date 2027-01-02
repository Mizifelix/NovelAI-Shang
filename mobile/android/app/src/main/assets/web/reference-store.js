import { getImageBlob, listImages, thumbnail, registerVaultReferences, fetchOriginal, vaultChanged, libraryWriteBarrier } from './gallery-store.js'
import { MAX_REFERENCES, REFERENCE_POINTS, supportsReference } from './novelai-client.js'
import { $, icon } from './icons.js'
import { paintRange } from './gestures.js'
import { asDataUrl } from './http.js'
import { t as ui } from './i18n.js'

const labels = {
  active:['当前参考','References','適用中の参照'],
  clear:['清空挂载','Clear references','すべて外す'],
  model:['请切换到 V5 或 V4.5 后使用参考图','Switch to V5 or V4.5 to use references','参照には V5 または V4.5 を選択してください'],
  points:['点','Anlas','pt'],
  rate:['每张生效参考图 +5 点','+5 Anlas per enabled image','有効な参照1枚につき +5 pt'],
  add:['从手机相册添加参考图','Add from photos','アルバムから追加'],
  import:['导入参考收藏 JSON','Import reference JSON','参照画像の JSON を読み込む'],
  export:['导出参考收藏 JSON（含原图）','Export reference JSON with originals','参照画像の JSON を書き出す（原画像を含む）'],
  imported:['已导入参考收藏','References imported','参照画像を読み込みました'],
  invalid:['无效的参考收藏 JSON','Invalid reference JSON','参照画像の JSON が無効です'],
  saved:['我的参考收藏','My refs','お気に入り'],
  gallery:['图库收藏','Starred art','ギャラリー'],
  recent:['最近用过','Recent','履歴'],
  savedEmpty:['点亮参考图上的星标，保存图片和调节参数。','Star a reference to save the image and its settings.','星を押すと画像と設定を保存できます。'],
  galleryEmpty:['在图库中标星的画作会出现在这里。','Star artwork in the gallery to see it here.','ギャラリーで星を付けた作品が表示されます。'],
  recentEmpty:['最近用过的 12 张参考图会保留在这里。','Your last 12 references will appear here.','最近使った参照画像を12枚まで記録します。'],
  star:['存参考收藏','Save reference','お気に入りに追加'],
  unstar:['取消参考收藏','Unstar reference','お気に入りから外す'],
  remove:['移除参考','Remove reference','参照を外す'],
  forget:['移除记录','Forget recent','履歴から削除'],
  pause:['暂停','Pause','一時停止'],
  play:['启用','Enable','有効化'],
  toggle:['设为参考','Attach','参照に設定'],
  attached:['已挂载','Attached','適用中'],
  type:['参考类型','Reference type','参照タイプ'],
  'character&style':['角色 + 画风','Both','キャラ＋画風'],
  style:['仅画风','Style only','画風のみ'],
  character:['仅角色','Character only','キャラのみ'],
  strength:['强度','Strength','強度'],
  fidelity:['保真度','Fidelity','忠実度'],
  more:['加载更多','Load more','もっと見る'],
  limit:['最多挂载 4 张参考图','Up to 4 references at a time','参照は4枚までです']
}
const t = key => labels[key][{'zh-CN':0, en:1, ja:2}[document.documentElement.lang]]
const pageSize = 24
const types = ['character&style','style','character']

// Saved and recently used images survive deletion of the source artwork.
// The small catalog contains settings and thumbnails only, never original bytes.
const database = new Promise((resolve, reject) => {
  const open = indexedDB.open('NovelAI-Shang-References', 1)
  open.onupgradeneeded = () => {
    open.result.createObjectStore('refs', { keyPath:'id' })
    open.result.createObjectStore('blobs')
  }
  open.onerror = () => reject(open.error)
  open.onsuccess = () => resolve(open.result)
})

async function transaction(stores, mode, run) {
  const db = await database
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode)
    const request = run(tx)
    tx.oncomplete = () => resolve(request?.result)
    tx.onabort = () => reject(tx.error)
  })
}

function tool(action, symbol, title, run) {
  const button = document.createElement('button')
  button.dataset.refAction = action
  button.title = title
  button.setAttribute('aria-label', title)
  button.className = 'icon'
  icon(button, symbol)
  button.onclick = run
  return button
}

const fromGallery = ({ id, title, thumb }) => ({ id:'gallery:' + id, gallery:id, title, thumb })
const initial = record => ({
  ...record, type:'character&style', strength:1, fidelity:1, enabled:true, slot:0, used:0, favorite:false
})
async function original(id) {
  const image = await transaction('blobs','readonly',tx => tx.objectStore('blobs').get(id))
  if (image instanceof Blob) return image
  return fetchOriginal(image)
}

export function initReferences({ changed, notify, exportJSON, openImages, thirdParty }) {
  const root = $('references')
  root.innerHTML = `
    <article id="refDeck">
      <div class="row">
        <strong data-ref-label="active"></strong><small id="refCount"></small>
        <span id="reference"><i data-icon="gem"></i><span id="refCost"></span></span>
        <button class="icon" id="refClear" data-ref-tip="clear"><i data-icon="trash"></i></button>
      </div>
      <p id="refModel" data-ref-label="model" hidden></p>
      <div id="refOptions" hidden></div>
      <div class="row ref-actions">
        <button id="addRef" class="sub"><i data-icon="plus"></i><span data-ref-label="add"></span></button>
        <button id="refImport" class="icon" data-ref-tip="import"><i data-icon="download"></i></button>
        <button id="refExport" class="icon" data-ref-tip="export"><i data-icon="share"></i></button>
      </div>
      <input id="refFile" type="file" accept="application/json,.json" hidden>
      <input id="refImage" type="file" accept="image/*" multiple hidden>
    </article>
    <div class="seg row" id="refSources">
      <button data-ref-source="saved" class="active"><i data-icon="star"></i><span data-ref-label="saved"></span></button>
      <button data-ref-source="gallery"><i data-icon="image"></i><span data-ref-label="gallery"></span></button>
      <button data-ref-source="recent"><i data-icon="clock"></i><span data-ref-label="recent"></span></button>
    </div>
    <div id="refGrid"></div>
    <p id="refEmpty"></p><button id="refMore" data-ref-label="more" hidden></button>`
  for (const el of root.querySelectorAll('i[data-icon]')) icon(el, el.dataset.icon)
  const urls = new Map()
  let catalog = new Map()
  let mounted = [], gallery = [], source = 'saved', limit = pageSize
  let sequence = 0, galleryRequest = 0, hasMore = false
  const compatible = () => supportsReference($('model').value)
  const enabled = () => compatible() ? mounted.filter(row => row.enabled) : []
  const count = () => enabled().length
  const recent = rows => rows.filter(row => row.used).sort((a,b) => b.used - a.used).slice(0,12)
  const report = error => notify(error.message)
  let favoriteOrder = 0
  function loadRows(rows) {
    for (const row of rows.sort((a,b) => (a.savedOrder || 0) - (b.savedOrder || 0))) {
      favoriteOrder = Math.max(favoriteOrder,row.savedOrder || 0)
      catalog.set(row.id, row)
      sequence = Math.max(sequence, row.slot, row.used)
    }
    render()
    changed()
  }
  const ready = transaction('refs', 'readonly', tx => tx.objectStore('refs').getAll()).then(async rows => {
    loadRows(rows)
    registerVaultReferences(await database,restored => {
      source = 'saved'
      limit = pageSize
      loadRows(restored)
      root.querySelector('[data-ref-source=saved]').click()
    })
  })
  // Serialize taps with file decoding: a second tap must see the first slot
  // reservation even when it takes a while to load the original.
  let pending = ready
  function edit(action) {
    pending = pending.then(action).catch(report)
  }

  function syncModel() {
    $('reference').hidden = !compatible() || thirdParty()
    $('refModel').hidden = compatible()
    const cost = '+' + count() * REFERENCE_POINTS + ' ' + t('points')
    if ($('refCost').textContent !== cost) $('refCost').textContent = cost
  }

  // Write a new image, its metadata and any history evictions atomically.
  async function commit(rows, images = []) {
    await libraryWriteBarrier()
    const save = rows.some(row => row.favorite || catalog.get(row.id)?.favorite)
    const next = new Map(catalog)
    for (const row of rows) {
      if (row.favorite && !catalog.get(row.id)?.favorite) row.savedOrder = ++favoriteOrder
      next.set(row.id,row)
    }
    const entries = [...next.values()]
    const retained = new Set(recent(entries))
    const drop = entries.filter(row => !row.slot && !row.favorite && !retained.has(row))
    await transaction(['refs','blobs'], 'readwrite', tx => {
      const refs = tx.objectStore('refs'), blobs = tx.objectStore('blobs')
      images.forEach((image, i) => blobs.add(image, rows[i].id))
      for (const row of rows) refs.put(row)
      for (const { id } of drop) {
        refs.delete(id)
        blobs.delete(id)
      }
    })
    for (const { id } of drop) next.delete(id)
    catalog = next
    if (save) vaultChanged()
    render()
    changed()
  }

  function saveSetting(id, key, value) {
    edit(async () => {
      await libraryWriteBarrier()
      const row = catalog.get(id)
      await transaction('refs', 'readwrite', tx => tx.objectStore('refs').put({ ...row, [key]:value }))
      row[key] = value
      if (row.favorite) vaultChanged()
      const grid = $('refGrid').querySelector('[data-ref-id="' + id + '"] small')
      if (grid) grid.textContent = description(row)
    })
  }

  async function update(record, changes, image) {
    const row = catalog.get(record.id)
    if (!row && !image) image = await getImageBlob(record.gallery)
    await commit([{ ...(row || initial(record)), ...changes }], image ? [image] : [])
  }

  function attach(record, image) {
    if (mounted.length === MAX_REFERENCES) return notify(t('limit'))
    return update(record, { slot:++sequence, used:sequence, enabled:true }, image)
  }

  async function saveGallery(record) {
    await pending
    await update(fromGallery(record), { favorite:true })
  }

  async function attachGallery(record) {
    await pending
    if (!compatible()) return notify(t('model'))
    const ref = fromGallery(record)
    if (catalog.get(ref.id)?.slot) await update(ref,{enabled:true})
    else if (mounted.length === MAX_REFERENCES) return notify(t('limit'))
    else await attach(ref)
    notify(t('attached') + ' · ' + (thirdParty() ? ui('thirdBilling') : t('rate')))
  }

  function star(row) {
    const button = tool('star', 'star', t(row.favorite ? 'unstar' : 'star'),
      () => edit(() => update(row, { favorite:!row.favorite })))
    button.setAttribute('aria-pressed', !!row.favorite)
    return button
  }

  function photo(row, list, index) {
    if (!urls.has(row.id)) urls.set(row.id, URL.createObjectURL(row.thumb))
    const img = new Image()
    img.decoding = 'async'
    img.src = urls.get(row.id)
    img.alt = row.title
    img.loading = 'lazy'
    const preview = document.createElement('button')
    preview.dataset.refAction = 'preview'
    preview.setAttribute('aria-label',ui('expand') + ' · ' + row.title)
    preview.setAttribute('aria-haspopup','dialog')
    preview.append(img)
    preview.onclick = () => openImages(list.map(item => ({
      title:item.title, thumb:item.thumb,
      blob:() => catalog.has(item.id) ? original(item.id) : getImageBlob(item.gallery)
    })),index)
    return preview
  }

  function control(row, field) {
    const group = document.createElement('div')
    group.className = 'ref-control'
    const label = document.createElement('span')
    label.textContent = t(field)
    const range = document.createElement('input')
    const output = document.createElement('output')
    const strength = field === 'strength'
    range.type = 'range'
    range.className = 'ref-' + field
    range.setAttribute('aria-label', label.textContent)
    range.min = strength ? 0.1 : 0
    range.max = 1
    range.step = 0.01
    range.value = row[field]
    const show = () => {
      paintRange(range)
      output.value = range.valueAsNumber.toFixed(2)
    }
    range.oninput = () => {
      show()
      saveSetting(row.id, field, range.valueAsNumber)
    }
    show()
    group.append(label, range, output)
    if (strength) {
      const step = n => { range.stepUp(n * 10); range.oninput() }
      group.append(tool('minus','minus',t(field) + ' −0.1',() => step(-1)),
        tool('plus','plus',t(field) + ' +0.1',() => step(1)))
    }
    return group
  }

  function tuningCard(row, index) {
    const card = document.createElement('div')
    card.className = 'reference-card'
    card.classList.toggle('paused', !row.enabled)
    const head = document.createElement('div'), panel = document.createElement('div')
    head.className = 'row ref-menu'
    panel.className = 'ref-panel'
    const type = document.createElement('div')
    type.className = 'ref-type choices'
    type.setAttribute('role','group')
    type.setAttribute('aria-label', t('type'))
    for (const key of types) {
      const button = document.createElement('button')
      button.dataset.value = key
      button.textContent = t(key)
      button.setAttribute('aria-pressed', key === row.type)
      button.onclick = () => {
        for (const item of type.children) item.setAttribute('aria-pressed',item === button)
        saveSetting(row.id, 'type', key)
      }
      type.append(button)
    }
    const toggle = row.enabled ? 'pause' : 'play'
    const pause = tool('pause', toggle, t(toggle), () =>
      edit(() => update(row, { enabled:!row.enabled })))
    const remove = tool('remove', 'close', t('remove'), () => edit(() => update(row, { slot:0 })))
    if (!index) remove.id = 'removeRef'
    head.append(star(row), pause, remove)
    panel.append(photo(row,mounted,index), control(row, 'strength'), control(row, 'fidelity'))
    card.append(head, type, panel)
    return card
  }

  const description = row => t(row.type) + ' · ' + row.strength.toFixed(2)
  function tile(record, index, list) {
    const row = catalog.get(record.id) || initial(record)
    const card = document.createElement('div')
    card.dataset.refId = row.id
    card.className = 'reference-card'
    const pick = document.createElement('button')
    pick.dataset.refAction = 'toggle'
    pick.setAttribute('aria-pressed', !!row.slot)
    pick.onclick = () => edit(() => row.slot ? update(row, { slot:0 }) : attach(row))
    const badge = document.createElement('span'), symbol = document.createElement('i')
    icon(symbol, row.slot ? 'check' : 'plus')
    badge.append(symbol, t(row.slot ? 'attached' : 'toggle'))
    const title = document.createElement('b'), subtitle = document.createElement('small')
    title.textContent = row.title
    subtitle.textContent = description(row)
    pick.append(badge, title, subtitle)
    card.append(photo(row,list,index), pick, star(row))
    if (source === 'recent') {
      card.append(tool('forget','trash',t('forget'),() => edit(() => update(row, { used:0 }))))
    }
    return card
  }

  function renderGrid() {
    let rows
    if (source === 'gallery') rows = gallery
    else if (source === 'recent') rows = recent([...catalog.values()])
    else rows = [...catalog.values()].filter(row => row.favorite)
      .sort((a,b) => (a.savedOrder || 0) - (b.savedOrder || 0)).reverse()
    const visible = rows.slice(0, limit)
    const keep = new Set([...mounted, ...visible].map(row => row.id))
    for (const [id,url] of urls) {
      if (keep.has(id)) continue
      URL.revokeObjectURL(url)
      urls.delete(id)
    }
    $('refGrid').replaceChildren(...visible.map(tile))
    $('refMore').hidden = source === 'gallery' ? !hasMore : rows.length <= limit
    $('refEmpty').hidden = !!rows.length
    $('refEmpty').textContent = t(source + 'Empty')
  }

  function render() {
    mounted = [...catalog.values()].filter(row => row.slot).sort((a,b) => a.slot - b.slot)
    $('refCount').textContent = mounted.length + ' / ' + MAX_REFERENCES
    $('refOptions').hidden = !mounted.length
    $('refClear').disabled = !mounted.length
    $('refExport').disabled = ![...catalog.values()].some(row => row.favorite)
    $('refOptions').replaceChildren(...mounted.map(tuningCard))
    syncModel()
    renderGrid()
  }

  async function refreshGallery(append = false) {
    if (source !== 'gallery') return
    const request = ++galleryRequest
    const before = append ? gallery[gallery.length - 1].gallery : undefined
    const rows = await listImages({ before, limit:pageSize + 1, matches:row => row.favorite })
    if (request !== galleryRequest || source !== 'gallery') return
    hasMore = rows.length > pageSize
    if (!append) gallery = []
    gallery.push(...rows.slice(0,pageSize).map(fromGallery))
    limit = gallery.length
    renderGrid()
  }

  function translate() {
    for (const el of root.querySelectorAll('[data-ref-label]')) el.textContent = t(el.dataset.refLabel)
    for (const el of root.querySelectorAll('[data-ref-tip]')) {
      el.title = t(el.dataset.refTip)
      el.setAttribute('aria-label', el.title)
    }
    $('reference').title = t('rate')
    render()
  }

  $('refClear').onclick = () => edit(() => commit(mounted.map(row => ({ ...row, slot:0 }))))
  $('refExport').onclick = () => edit(async () => {
    const rows = []
    for (const { id, title, favorite, type, strength, fidelity } of catalog.values()) {
      if (favorite) rows.push({ title, type, strength, fidelity, image:await asDataUrl(await original(id)) })
    }
    await exportJSON(JSON.stringify(rows), 'SHANG-references.json')
  })
  $('refImport').onclick = () => $('refFile').click()
  $('refFile').onchange = event => {
    const [file] = event.target.files
    event.target.value = ''
    if (file) edit(() => importFavorites(file))
  }
  async function importFavorites(file) {
    const rows = [], images = []
    // Only accept embedded raster images. Decode the whole batch before writing.
    try {
      const data = JSON.parse(await file.text())
      if (!Array.isArray(data) || !data.length) throw new Error()
      for (const { title, type, strength, fidelity, image } of data) {
        const match = typeof image === 'string' &&
          /^data:(image\/(?:png|jpeg|webp|gif|avif|bmp|heic|heif));base64,([a-zA-Z0-9+/]+={0,2})$/.exec(image)
        if (!match || typeof title !== 'string' || !types.includes(type) ||
            !Number.isFinite(strength) || strength < 0.1 || strength > 1 ||
            !Number.isFinite(fidelity) || fidelity < 0 || fidelity > 1) throw new Error()
        const raw = atob(match[2]), bytes = new Uint8Array(raw.length)
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
        const blob = new Blob([bytes], { type:match[1] })
        const { thumb } = await thumbnail(blob)
        rows.push({ ...initial({ id:crypto.randomUUID(), title, thumb }), type, strength, fidelity, favorite:true })
        images.push(blob)
      }
    } catch (error) {
      throw new Error(t('invalid'), { cause:error })
    }
    await commit(rows, images)
    root.querySelector('[data-ref-source=saved]').click()
    notify(t('imported'))
  }
  $('addRef').onclick = () => $('refImage').click()
  async function importPhotos(files) {
    for (const image of files) {
      if (mounted.length === MAX_REFERENCES) return notify(t('limit'))
      const { thumb } = await thumbnail(image)
      await attach({ id:crypto.randomUUID(), title:image.name, thumb }, image)
    }
  }
  $('refImage').onchange = event => {
    const files = [...event.target.files]
    event.target.value = ''
    edit(() => importPhotos(files))
  }
  const tabs = root.querySelectorAll('[data-ref-source]')
  for (const tab of tabs) tab.onclick = () => {
    for (const button of tabs) {
      button.classList.toggle('active', tab === button)
      button.setAttribute('aria-pressed', tab === button)
    }
    source = tab.dataset.refSource
    limit = pageSize
    gallery = []
    hasMore = false
    renderGrid()
    refreshGallery().catch(report)
  }
  $('refMore').onclick = () => {
    if (source === 'gallery') return refreshGallery(true).catch(report)
    limit += pageSize
    renderGrid()
  }

  async function payload() {
    await pending
    const rows = enabled()
    return Promise.all(rows.map(async ({ id, type, strength, fidelity }) => ({
      type, strength, fidelity, image:await original(id)
    })))
  }

  translate()
  return { ready, saveGallery, attachGallery, translate, refreshGallery, count, payload, syncModel }
}
