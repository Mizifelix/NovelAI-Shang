const database = new Promise((resolve, reject) => {
  const open = indexedDB.open('NovelAI-Shang', 3)
  open.onupgradeneeded = event => {
    const db = open.result
    const images = event.oldVersion === 0
      ? db.createObjectStore('images', { keyPath:'id', autoIncrement:true })
      : open.transaction.objectStore('images')
    if (event.oldVersion < 2) {
      db.createObjectStore('blobs', { keyPath:'id' })
      images.createIndex('folder', 'folder')
      images.createIndex('legacyThumb', 'legacyThumb')
    }
    if (event.oldVersion === 1) {
      // Move one PNG at a time, in the same atomic upgrade as its metadata.
      const blobs = open.transaction.objectStore('blobs')
      const request = images.openCursor()
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return
        const { blob, ...record } = cursor.value
        blobs.add({ id:record.id, blob })
        cursor.update({ ...record, legacyThumb:1 })
        cursor.continue()
      }
    }
    // The ID breaks title ties at page boundaries. Backfill folder names from
    // the v2 index, without loading thumbnails or copying original PNGs.
    images.createIndex('title', ['title','id'])
    const folders = db.createObjectStore('folders')
    const names = images.index('folder').openKeyCursor(IDBKeyRange.lowerBound('',true),'nextunique')
    names.onsuccess = () => {
      const cursor = names.result
      if (!cursor) return
      folders.add(cursor.key,cursor.key)
      cursor.continue()
    }
  }
  open.onerror = () => reject(open.error)
  open.onsuccess = () => {
    open.result.onversionchange = () => open.result.close()
    resolve(open.result)
  }
})

async function run(stores, mode, action, internal = false) {
  const db = await database
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode)
    const req = action(tx)
    tx.oncomplete = () => {
      if (mode === 'readwrite' && !internal) vaultChanged()
      resolve(req?.result)
    }
    tx.onabort = () => reject(tx.error)
  })
}

export async function thumbnail(blob) {
  const bitmap = await createImageBitmap(blob)
  const { width, height } = bitmap
  const scale = Math.min(1, 320 / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const thumb = await new Promise((resolve, reject) => canvas.toBlob(
    data => data ? resolve(data) : reject(new Error('WebP encoding failed')), 'image/webp', 0.76))
  return { width, height, thumb }
}

// Canvas encoding cannot keep a versionchange transaction open. The sparse
// index resumes interrupted conversions without blocking the first gallery page.
async function upgradeThumb(record) {
  const { thumb } = await thumbnail(record.thumb)
  await run('images', 'readwrite', tx => {
    const images = tx.objectStore('images')
    const read = images.get(record.id)
    read.onsuccess = () => {
      // A rename or deletion can finish while the thumbnail is being encoded.
      if (!read.result?.legacyThumb) return
      const { legacyThumb, ...latest } = read.result
      images.put({ ...latest, thumb })
    }
    return read
  })
  record.thumb = thumb
  delete record.legacyThumb
}

async function upgradeThumbnails() {
  for (;;) {
    const next = await run('images', 'readonly', tx => tx.objectStore('images').index('legacyThumb').get(1))
    if (!next) return
    await upgradeThumb(next)
  }
}
upgradeThumbnails()

const both = ['images', 'blobs']
export async function addImage(blob, title, params) {
  const record = { ...await thumbnail(blob), title, params, folder:'', favorite:false, created:Date.now() }
  record.id = await run(both, 'readwrite', tx => {
    const add = tx.objectStore('images').add(record)
    add.onsuccess = () => tx.objectStore('blobs').add({ id:add.result, blob })
    return add
  })
  return record
}

const catalog = ['images','folders']
export const saveImage = (record,original) => run(catalog, 'readwrite', tx => {
  const images = tx.objectStore('images')
  function save(row) {
    if (row.folder) tx.objectStore('folders').put(row.folder,row.folder)
    return images.put(row)
  }
  if (!original) return save(record)
  // A slow vision request must not resurrect a deletion or overwrite a manual edit.
  const read = images.get(record.id)
  const saved = {}
  read.onsuccess = () => {
    const row = read.result
    if (!row || row.title !== original.title || row.folder !== original.folder ||
        JSON.stringify(row.params) !== JSON.stringify(original.params)) return
    saved.result = {...row,title:record.title,folder:record.folder}
    save(saved.result)
  }
  return saved
})
export const getImage = id => run('images', 'readonly', tx => tx.objectStore('images').get(id))
export const deleteImage = id => batchImages([id],{delete:true})

export async function restoreImage(record, blob) {
  const copy = { ...record }
  await run(['images', 'blobs', 'folders'], 'readwrite', tx => {
    if (copy.folder) tx.objectStore('folders').put(copy.folder, copy.folder)
    tx.objectStore('images').put(copy)
    tx.objectStore('blobs').put({ id: copy.id, blob })
  })
  evict(copy.id)
  return copy
}

export async function batchImages(ids,changes) {
  if (changes.delete === true) {
    await run(both, 'readwrite', tx => {
      const images = tx.objectStore('images'), blobs = tx.objectStore('blobs')
      for (const id of ids) {
        images.delete(id)
        blobs.delete(id)
      }
    })
    for (const id of ids) evict(id)
    return
  }
  const previous = new Map()
  await run(catalog, 'readwrite', tx => {
    const images = tx.objectStore('images')
    if (changes.folder) tx.objectStore('folders').put(changes.folder,changes.folder)
    for (const id of ids) {
      const read = images.get(id)
      read.onsuccess = () => {
        if (!read.result) return
        const update = changes instanceof Map ? {folder:changes.get(id)} : changes
        if ('folder' in update) {
          previous.set(id,read.result.folder)
          if (changes instanceof Map && update.folder) tx.objectStore('folders').put(update.folder,update.folder)
        }
        images.put({...read.result,...update})
      }
    }
  })
  return previous
}

export const createFolder = name => run('folders', 'readwrite', tx => tx.objectStore('folders').add(name,name))

// A rename, a merge and a label removal differ only in the destination.
// Commit the catalog entry and all its image labels in a single transaction.
export function changeFolder(from,to) {
  return run(catalog, 'readwrite', tx => {
    const folders = tx.objectStore('folders')
    folders.delete(from)
    if (to) folders.put(to,to)
    const rows = tx.objectStore('images').index('folder').openCursor(from)
    rows.onsuccess = () => {
      const cursor = rows.result
      if (!cursor) return
      cursor.update({...cursor.value,folder:to})
      cursor.continue()
    }
  })
}

export async function listFolders() {
  const counts = new Map([['',0],[null,0]])
  await run(catalog, 'readonly', tx => {
    const images = tx.objectStore('images')
    const index = images.index('folder')
    const total = images.count()
    total.onsuccess = () => counts.set('',total.result)
    const unfiled = index.count('')
    unfiled.onsuccess = () => counts.set(null,unfiled.result)
    const keys = tx.objectStore('folders').getAllKeys()
    keys.onsuccess = () => {
      for (const name of keys.result) {
        const count = index.count(name)
        count.onsuccess = () => counts.set(name,count.result)
      }
    }
  })
  return counts
}

export async function matchingIds(matches,folder) {
  const source = tx => folder === undefined ? tx.objectStore('images') : tx.objectStore('images').index('folder')
  if (!matches) return run('images','readonly',tx => source(tx).getAllKeys(folder))
  const ids = []
  await run('images', 'readonly', tx => {
    const rows = source(tx).openCursor(folder)
    rows.onsuccess = () => {
      const cursor = rows.result
      if (!cursor) return
      if (matches(cursor.value)) ids.push(cursor.primaryKey)
      cursor.continue()
    }
  })
  return ids
}

export async function listImages({ before, after, sort = 'latest', cursor:anchor, limit, matches, folder } = {}) {
  const rows = []
  await run('images', 'readonly', tx => {
    const images = tx.objectStore('images')
    const byName = sort === 'name'
    const ascending = byName || sort === 'oldest' || after !== undefined
    const key = byName && anchor ? [anchor.title,anchor.id] : anchor?.id ?? after ?? before
    const range = key === undefined ? null
      : ascending ? IDBKeyRange.lowerBound(key,true) : IDBKeyRange.upperBound(key,true)
    const byFolder = !byName && folder !== undefined
    const source = byName ? images.index('title') : byFolder ? images.index('folder') : images
    const request = source.openCursor(byFolder ? folder : range, ascending ? 'next' : 'prev')
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return
      // Duplicate folder keys are ordered by primary key. Seek past the old
      // page without deserializing unrelated rows or re-scanning the prefix.
      if (byFolder && key !== undefined) {
        if (ascending ? cursor.primaryKey < key : cursor.primaryKey > key) return cursor.continuePrimaryKey(folder,key)
        if (cursor.primaryKey === key) return cursor.continue()
      }
      const row = cursor.value
      if ((!byName || folder === undefined || row.folder === folder) && (!matches || matches(row))) rows.push(row)
      if (rows.length !== limit) cursor.continue()
    }
    return request
  })
  for (const record of rows) {
    if (record.legacyThumb) await upgradeThumb(record)
  }
  return rows
}

// Access-ordered cache. Views release their URLs on close/replacement, even
// when the underlying Blob stays hot for a subsequent edit or export.
const originals = new Map()
function evict(id) {
  const entry = originals.get(id)
  if (!entry) return
  for (const url of entry.urls) URL.revokeObjectURL(url)
  originals.delete(id)
}

export function getImageBlob(id) {
  let entry = originals.get(id)
  if (entry) originals.delete(id)
  else {
    const blob = run('blobs', 'readonly', tx => tx.objectStore('blobs').get(id))
      .then(row => row.blob || fetchOriginal(row))
      .catch(error => {
        if (originals.get(id) === entry) originals.delete(id)
        failed(error)
        throw error
      })
    entry = { blob, urls:new Set() }
  }
  originals.set(id, entry)
  if (originals.size > 6) evict(originals.keys().next().value)
  return entry.blob
}

export async function originalUrl(id) {
  const blob = await getImageBlob(id)
  const url = URL.createObjectURL(blob)
  originals.get(id)?.urls.add(url)
  return url
}

export function releaseOriginal(id, url) {
  originals.get(id)?.urls.delete(url)
  URL.revokeObjectURL(url)
}

// SAF owns original bytes only after both put and the checked index commit.
// Use a non-image key: old databases keep their integer IDs and version.
const bindingKey = 'gallery-vault-v1'
const stores = ['images','folders','blobs']
const maxFile = 16 * 1024 * 1024
const sorts = ['latest','oldest','name'], columns = ['2','3']
let bridge, notifyState, linked = false, bound = false, generation = 0, timer
let stable = {state:'off'}
function report(event) {
  if (event.state !== 'busy') stable = event
  notifyState?.({...event,bound})
}
let serial = Promise.resolve()
function fault(code) {
  return Object.assign(new Error(code),{code})
}
function failed(error) {
  const code = typeof error?.code === 'string' ? error.code : 'io'
  if (code === 'cancelled') return report(stable)
  report({state:code === 'permission' ? 'disconnected' : 'error',error:code})
}
async function digest(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return Array.from(hash,n => n.toString(16).padStart(2,'0')).join('')
}
function encoded(bytes) {
  let data = ''
  // Each non-final block must be a multiple of three (no internal padding).
  for (let i=0; i<bytes.length; i+=24576) data += btoa(String.fromCharCode(...bytes.subarray(i,i+24576)))
  return data
}
export async function fetchOriginal({vault:id,hash,type,size}) {
  if (!bridge) throw fault('permission')
  let timeout
  const limit = new Promise((_,reject) => { timeout = setTimeout(() => reject(fault('io')),20000) })
  try {
    const {data} = await Promise.race([bridge('get',{id,hash}),limit])
    if (typeof data !== 'string' || data.length !== 4*Math.ceil(size/3)) throw fault('corrupt')
    const text = atob(data)
    const bytes = new Uint8Array(text.length)
    for (let i=0; i<text.length; i++) bytes[i] = text.charCodeAt(i)
    if (bytes.length !== size || await digest(bytes) !== hash) throw fault('corrupt')
    return new Blob([bytes],{type})
  } finally {
    clearTimeout(timeout)
  }
}

// Export gallery metadata by allow-list, never whole records, account settings,
// image data, thumbnails or unrelated localStorage.
function fields(obj,names) {
  const result = {}
  for (const key of names.split(' ')) {
    const value = obj[key]
    if (['string','boolean','number'].includes(typeof value)) result[key] = value
  }
  return result
}
function metadata(row) {
  const p = row.params
  const params = fields(p,'action metaSource model prompt negative steps scale seed width height sampler noise_schedule strength noise upscale')
  if (p.characters) params.characters = p.characters.map(c => fields(c,'prompt negative name x y'))
  if (p.director) params.director = fields(p.director,'tool emotion saver saveAll defry prompt')
  if (p.sendFilter) params.sendFilter = fields(p.sendFilter,'enabled common scenePositive sceneNegative characterPositive characterNegative')
  return {id:row.id,title:row.title,params,folder:row.folder || '',favorite:!!row.favorite,created:row.created,
    width:row.width,height:row.height}
}
async function snapshot(id) {
  const images = [], pending = [], folders = [], files = new Map()
  await run(stores,'readonly',tx => {
    const keys = tx.objectStore('folders').getAllKeys()
    keys.onsuccess = () => { for (const key of keys.result) folders.push(key) }
    const items = tx.objectStore('images').openCursor()
    items.onsuccess = () => {
      const cursor = items.result
      if (!cursor) return
      images.push(metadata(cursor.value))
      cursor.continue()
    }
    const blobs = tx.objectStore('blobs').openCursor(IDBKeyRange.lowerBound(1))
    blobs.onsuccess = () => {
      const cursor = blobs.result
      if (!cursor) return
      const {id,vault,hash,type,size,blob} = cursor.value
      files.set(id,blob ? null : {vault,hash,type,size})
      cursor.continue()
    }
  })
  for (const item of images) {
    const file = files.get(item.id)
    if (file === null) pending.push(item)
    else {
      if (!file || file.vault !== id) throw fault('mismatch')
      Object.assign(item,{hash:file.hash,type:file.type,size:file.size})
    }
  }
  const order = JSON.parse(localStorage.galleryFolderOrder || '[]').filter(name => folders.includes(name))
  const gallerySort = sorts.includes(localStorage.gallerySort) ? localStorage.gallerySort : sorts[0]
  const galleryCols = columns.includes(localStorage.galleryCols) ? localStorage.galleryCols : columns[0]
  const current = localStorage.getItem('currentImageId')
  const index = {version:1,id,folders,order,gallerySort,galleryCols,images}
  return {pending,index,current}
}

// The local style and prompt modules register their own already-open stores.
// Never query the cloud cache, credentials or editor drafts.
const libraries = new Map()
let installing
export function registerVaultLibrary(name,db,refresh) {
  libraries.set(name,{db,refresh})
}
export function libraryWriteBarrier() {
  return installing
}
export function libraryChanged(name,db) {
  if (libraries.get(name)?.db === db) vaultChanged()
}
async function installingLibraries(action) {
  let release
  installing = new Promise(resolve => { release = resolve })
  try {
    await action()
  } finally {
    installing = undefined
    release()
  }
}

function libraryRows(name) {
  return new Promise((resolve,reject) => {
    const tx = libraries.get(name).db.transaction(name,'readonly')
    const request = tx.objectStore(name).getAll()
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error)
  })
}
let referenceLibrary
export function registerVaultReferences(db,refresh) {
  referenceLibrary = {db,refresh}
}

function referenceTransaction(mode,action) {
  return new Promise((resolve,reject) => {
    const tx = referenceLibrary.db.transaction(['refs','blobs'],mode)
    const result = action(tx.objectStore('refs'),tx.objectStore('blobs'))
    tx.oncomplete = () => resolve(result?.result)
    tx.onabort = () => reject(tx.error)
  })
}

async function favoriteReferences() {
  const rows = await referenceTransaction('readonly',refs => refs.getAll())
  return rows.filter(row => row.favorite).sort((a,b) => (a.savedOrder || 0)-(b.savedOrder || 0))
}

async function emptyLibraries() {
  if (referenceLibrary && (await favoriteReferences()).length) throw fault('nonempty')
  for (const name of libraries.keys()) {
    if ((await libraryRows(name)).length) throw fault('nonempty')
  }
}
function libraryItem(name,row) {
  const string = value => {
    if (typeof value !== 'string') throw fault('corrupt')
    return value
  }
  if (!Number.isSafeInteger(row?.id) || row.id <= 0 || typeof row.favorite !== 'boolean' ||
      !Array.isArray(row.characters) || row.characters.length > 22) throw fault('corrupt')
  const characters = row.characters.map(c => {
    const role = {prompt:string(c?.prompt),negative:string(c.negative ?? '')}
    if (c.name !== undefined) role.name = string(c.name)
    if (c.x !== undefined || c.y !== undefined) {
      if (![c.x,c.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) throw fault('corrupt')
      role.x = c.x
      role.y = c.y
    }
    return role
  })
  const item = {id:row.id,prompt:string(row.prompt),negative:string(row.negative),favorite:row.favorite,characters}
  if (name === 'prompts') item.title = string(row.title)
  else {
    if (!['artist','style','scene','outfit'].includes(row.category)) throw fault('corrupt')
    Object.assign(item,{name:string(row.name),text:string(row.text),category:row.category})
    if (Number.isSafeInteger(row.galleryId) && row.galleryId > 0) item.galleryId = row.galleryId
  }
  return item
}
async function saveCover(id,url,known) {
  const match = /^data:(image\/(?:jpeg|webp|png));base64,/.exec(url)
  if (!match) throw fault('corrupt')
  const data = url.slice(match[0].length)
  if (data.length > Math.ceil(maxFile/3)*4) throw fault('tooLarge')
  const raw = atob(data)
  if (!raw.length || raw.length > maxFile) throw fault('corrupt')
  const bytes = new Uint8Array(raw.length)
  for (let i=0; i<raw.length; i++) bytes[i] = raw.charCodeAt(i)
  const hash = await digest(bytes)
  if (!known.has(hash)) {
    await bridge('put',{id,hash,data})
    known.add(hash)
  }
  return {hash,type:match[1],size:bytes.length}
}
// Only explicit reference favorites belong in the user-selected directory.
// Preserve tuning, never active slots or unstarred recent images.
function refFields(row) {
  if (typeof row?.id !== 'string' || !/^[a-zA-Z0-9:_-]{1,128}$/.test(row.id) ||
      typeof row.title !== 'string' || !['character&style','style','character'].includes(row.type) ||
      !Number.isFinite(row.strength) || row.strength < 0.1 || row.strength > 1 ||
      !Number.isFinite(row.fidelity) || row.fidelity < 0 || row.fidelity > 1 ||
      typeof row.enabled !== 'boolean' || !Number.isSafeInteger(row.used) || row.used < 0 ||
      !Number.isSafeInteger(row.savedOrder) || row.savedOrder < 0) throw fault('corrupt')
  return fields(row,'id title type strength fidelity enabled used savedOrder')
}
function refFile(vault,row) {
  if (typeof row.hash !== 'string' || !/^[0-9a-f]{64}$/.test(row.hash) ||
      typeof row.mime !== 'string' || !/^(?:image\/(?:png|jpeg|jpg|webp|avif|gif|bmp|heic|heif)|application\/octet-stream|)$/.test(row.mime) ||
      !Number.isSafeInteger(row.size) || row.size < 1 || row.size > maxFile) throw fault('corrupt')
  return {vault,hash:row.hash,size:row.size,type:row.mime}
}

async function snapshotReferences(index,known,move,epoch) {
  const list = index.collections.references = []
  for (const row of await favoriteReferences()) {
    const source = await referenceTransaction('readonly',(_,blobs) => blobs.get(row.id))
    if (epoch !== generation) return
    if (!source) throw fault('missing')
    const item = refFields({...row,savedOrder:row.savedOrder ?? 0})
    if (source.size > maxFile) throw fault('tooLarge')
    if (source instanceof Blob) {
      const bytes = new Uint8Array(await source.arrayBuffer())
      const hash = await digest(bytes)
      Object.assign(item,{hash,size:source.size,mime:source.type})
      const file = refFile(index.id,item)
      if (!known.has(hash)) {
        await bridge('put',{id:index.id,hash,data:encoded(bytes)})
        known.add(hash)
      }
      move.push({key:row.id,file})
    } else {
      if (source.vault !== index.id) throw fault('mismatch')
      Object.assign(item,{hash:source.hash,size:source.size,mime:source.type})
      refFile(index.id,item)
    }
    list.push(item)
  }
}

async function stageReferences(index) {
  const source = index.collections.references
  if (!referenceLibrary || !Array.isArray(source)) throw fault('corrupt')
  const refs = [], ids = new Set()
  for (const raw of source) {
    const row = refFields(raw)
    if (ids.has(row.id)) throw fault('corrupt')
    ids.add(row.id)
    const file = refFile(index.id,raw)
    const {thumb} = await thumbnail(await fetchOriginal(file))
    if (/^gallery:[1-9]\d*$/.test(row.id)) row.gallery = Number(row.id.slice(8))
    refs.push({row:{...row,thumb,favorite:true,slot:0},file})
  }
  return refs
}

async function installReferences(items) {
  // Both halves must commit together. On a resumed restore, only accept an
  // exact previous install; do not overwrite a concurrent edit or attachment.
  let conflict = false
  await referenceTransaction('readwrite',(refs,blobs) => {
    const read = refs.getAll()
    read.onsuccess = () => {
      const existing = new Map(read.result.map(row => [row.id,row]))
      const favorites = read.result.filter(row => row.favorite)
      if (!favorites.length && items.every(({row}) => !existing.has(row.id))) {
        for (const {row,file} of items) {
          refs.add(row)
          blobs.add(file,row.id)
        }
        return
      }
      if (favorites.length !== items.length) conflict = true
      for (const {row,file} of items) {
        const found = existing.get(row.id)
        if (!found?.favorite || Object.keys(row).some(k => k !== 'thumb' && found[k] !== row[k])) conflict = true
        const req = blobs.get(row.id)
        req.onsuccess = () => {
          if (Object.keys(file).some(k => req.result?.[k] !== file[k])) conflict = true
        }
      }
    }
  })
  if (conflict) throw fault('nonempty')
  referenceLibrary.refresh(items.map(({row}) => row))
}

async function snapshotLibraries(index,known) {
  if (!libraries.size) return
  const collections = {version:1}
  for (const name of ['artists','prompts']) {
    if (!libraries.has(name)) throw fault('missing')
    const list = collections[name] = []
    for (const row of await libraryRows(name)) {
      const item = libraryItem(name,row)
      if (name === 'artists' && row.cover) item.cover = await saveCover(index.id,row.cover,known)
      list.push(item)
    }
  }
  index.collections = collections
}
async function stageLibraries(index) {
  const source = index.collections
  if (source === undefined) return []
  if (source?.version !== 1) throw fault('corrupt')
  const plans = []
  const imageIds = new Set(index.images.map(row => row.id))
  for (const name of ['artists','prompts']) {
    if (!libraries.has(name)) throw fault('missing')
    if (!Array.isArray(source[name])) throw fault('corrupt')
    const rows = [], ids = new Set()
    for (const raw of source[name]) {
      const item = libraryItem(name,raw)
      if (ids.has(item.id)) throw fault('corrupt')
      ids.add(item.id)
      if (item.galleryId && !imageIds.has(item.galleryId)) delete item.galleryId
      if (name === 'artists' && raw.cover !== undefined) {
        const file = raw.cover
        if (!file || !['image/webp','image/png','image/jpeg'].includes(file.type) ||
            !/^[0-9a-f]{64}$/.test(file.hash) || !Number.isSafeInteger(file.size) ||
            file.size < 1 || file.size > maxFile) throw fault('corrupt')
        const blob = await fetchOriginal({vault:index.id,hash:file.hash,size:file.size,type:file.type})
        item.cover = 'data:'+file.type+';base64,'+encoded(new Uint8Array(await blob.arrayBuffer()))
      }
      rows.push(item)
    }
    plans.push({name,rows:rows.sort((a,b) => a.id-b.id)})
  }
  if (source.references !== undefined) plans.push({name:'refs',rows:await stageReferences(index)})
  return plans
}

// Separate IDB databases cannot share a transaction. Each store is added in
// one transaction. A durable pending flag gates every outbound commit until
// all stores are installed; a retry accepts only the exact already-added rows.
async function installLibrary({name,rows}) {
  if (name === 'refs') return installReferences(rows)
  const {db,refresh} = libraries.get(name)
  let conflict = false
  await new Promise((resolve,reject) => {
    const tx = db.transaction(name,'readwrite')
    const store = tx.objectStore(name)
    const current = store.getAll()
    current.onsuccess = () => {
      if (!current.result.length) {
        for (const row of rows) store.add(row)
      } else conflict = JSON.stringify(current.result) !== JSON.stringify(rows)
    }
    tx.oncomplete = resolve
    tx.onabort = () => reject(tx.error)
  })
  if (conflict) throw fault('nonempty')
  refresh(rows.slice().reverse())
}


const readRow = id => run('blobs','readonly',tx => tx.objectStore('blobs').get(id))
const saveBinding = binding => run('blobs','readwrite',tx => tx.objectStore('blobs').put(binding),true)

async function checkRevision(binding) {
  let saved
  try {
    saved = await bridge('load',{id:binding.vault})
  } catch (error) {
    if (error.code === 'missing' && binding.revision === null) return
    throw error
  }
  const revision = await digest(new TextEncoder().encode(saved.index))
  // A crash can occur after the SAF commit but before the local swap.
  if (revision !== binding.revision && revision !== binding.intent) throw fault('mismatch')
  binding.revision = revision
  return JSON.parse(saved.index)
}
async function checkpoint(binding,index,current,completed,epoch) {
  const id = binding.vault
  const images = index.images.filter(item => item.hash)
  const currentImageId = current === '' || images.some(row => String(row.id) === current) ? current : null
  const text = JSON.stringify({...index,images,currentImageId})
  const bytes = new TextEncoder().encode(text)
  if (bytes.length > 8*1024*1024) throw fault('tooLarge')
  const revision = await digest(bytes)
  if (epoch !== generation) return
  if (revision !== binding.revision) {
    // Persist both acceptable revisions before crossing the process boundary.
    await saveBinding({...binding,intent:revision})
    if (epoch !== generation) return
    await bridge('commit',{id,index:text})
  } else if (!completed.length && !binding.intent) return
  binding.revision = revision
  delete binding.intent
  await run('blobs','readwrite',tx => {
    const blobs = tx.objectStore('blobs')
    const marker = blobs.put(binding)
    marker.onsuccess = () => {
      // A delete, undo or edit during the native write invalidates this batch.
      // Leave local originals intact; the next snapshot will reconcile IDs.
      if (epoch !== generation) return
      for (const {id,hash,size,type} of completed) blobs.put({id,vault:binding.vault,hash,size,type})
    }
  },true)
}
async function synchronize(binding) {
  const saved = await checkRevision(binding)
  if (saved?.collections !== undefined && (saved.collections?.version !== 1 || libraries.size !== 2)) throw fault('mismatch')
  if (saved?.collections?.references !== undefined && !referenceLibrary) throw fault('mismatch')
  if (binding.restorePending) {
    const plans = await stageLibraries(saved)
    await installingLibraries(() => finishRecovery(binding,saved,plans))
  }
  const known = new Set(saved?.collections?.artists.map(row => row.cover?.hash))
  const id = binding.vault
  for (;;) {
    const epoch = generation
    const {pending,index,current} = await snapshot(id)
    await snapshotLibraries(index,known)
    const move = []
    if (referenceLibrary) await snapshotReferences(index,known,move,epoch)
    if (epoch !== generation) continue
    const total = pending.length
    let completed = []
    if (!total) await checkpoint(binding,index,current,completed,epoch)
    for (let i=0; i<total && epoch === generation; i++) {
      report({state:'busy',done:i,total})
      const item = pending[i]
      const row = await readRow(item.id)
      if (epoch !== generation) break
      const {blob} = row
      if (blob.size > maxFile) throw fault('tooLarge')
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const hash = await digest(bytes)
      await bridge('put',{id,hash,data:encoded(bytes)})
      Object.assign(item,{hash,type:blob.type,size:blob.size})
      completed.push(item)
      // Checkpoint early for a small gallery, then bound write amplification.
      if (i === 0 || completed.length === 16 || i === total-1) {
        await checkpoint(binding,index,current,completed,epoch)
        completed = []
      }
    }
    // Swap immutable originals for verified pointers only after the entire
    // gallery index was durably committed. A failed migration retains bytes.
    if (move.length && epoch === generation) {
      await referenceTransaction('readwrite',(refs,blobs) => {
        for (const {key,file} of move) {
          const current = refs.get(key)
          current.onsuccess = () => {
            if (epoch === generation && current.result?.favorite) blobs.put(file,key)
          }
        }
      })
    }
    if (epoch === generation) return index.collections
  }
}

function parseIndex(text,id) {
  if (new TextEncoder().encode(text).length > 8*1024*1024) throw fault('tooLarge')
  let index
  try {
    index = JSON.parse(text)
  } catch {
    throw fault('corrupt')
  }
  if (index?.version !== 1 || index.id !== id) throw fault('mismatch')
  const {images,folders,order,galleryCols,gallerySort,currentImageId} = index
  const validNames = names => Array.isArray(names) && new Set(names).size === names.length &&
    names.every(name => typeof name === 'string' && name.length > 0)
  if (!Array.isArray(images) || !validNames(folders) || !validNames(order) ||
      !order.every(name => folders.includes(name)) || !columns.includes(galleryCols) ||
      !sorts.includes(gallerySort)) throw fault('corrupt')
  const ids = new Set()
  for (const row of images) {
    if (!row || !Number.isSafeInteger(row.id) || row.id < 1 || ids.has(String(row.id)) ||
        typeof row.title !== 'string' || typeof row.favorite !== 'boolean' ||
        !(row.folder === '' || folders.includes(row.folder)) || !Number.isFinite(row.created) ||
        !row.params || typeof row.params !== 'object' || Array.isArray(row.params) ||
        (row.params.characters !== undefined && (!Array.isArray(row.params.characters) ||
          row.params.characters.some(c => !c || typeof c !== 'object'))) ||
        !Number.isSafeInteger(row.size) || row.size <= 0 || row.size > maxFile ||
        typeof row.type !== 'string' || !/^(?:image\/(?:png|jpeg|jpg|webp|avif|gif|bmp)|application\/octet-stream|)$/.test(row.type) ||
        typeof row.hash !== 'string' || !/^[0-9a-f]{64}$/.test(row.hash)) throw fault('corrupt')
    ids.add(String(row.id))
  }
  if (currentImageId !== null && currentImageId !== '' && !ids.has(currentImageId)) throw fault('corrupt')
  return index
}

// Repeat the emptiness check inside the insertion transaction. A user can
// generate/import images during the picker or the (potentially long) restore.
async function emptyGallery(install) {
  let occupied = false
  await run(stores,install ? 'readwrite' : 'readonly',tx => {
    const counts = stores.map(name => tx.objectStore(name).count())
    counts[counts.length-1].onsuccess = () => {
      occupied = counts.some(req => req.result !== 0)
      if (!occupied && install) install(tx)
    }
  },true)
  if (occupied) throw fault('nonempty')
}
async function recover(id) {
  const {index:text} = await bridge('load',{id})
  const index = parseIndex(text,id)
  const revision = await digest(new TextEncoder().encode(text))
  const plans = await stageLibraries(index)
  const records = []
  for (const row of index.images) {
    report({state:'busy',done:records.length,total:index.images.length})
    const file = {id:row.id,vault:id,hash:row.hash,type:row.type,size:row.size}
    const image = await thumbnail(await fetchOriginal(file))
    if (image.width !== row.width || image.height !== row.height) throw fault('corrupt')
    records.push({file,record:{...metadata(row),...image}})
  }
  const binding = {id:bindingKey,vault:id,revision,restorePending:true}
  await installingLibraries(async () => {
    await emptyLibraries()
    await emptyGallery(tx => {
      const blobs = tx.objectStore('blobs')
      blobs.add(binding)
      for (const name of index.folders) tx.objectStore('folders').add(name,name)
      for (const {file,record} of records) {
        tx.objectStore('images').add(record)
        blobs.add(file)
      }
    })
    bound = true
    await finishRecovery(binding,index,plans)
  })
  return index.collections
}
async function finishRecovery(binding,index,plans) {
  for (const plan of plans) await installLibrary(plan)
  localStorage.galleryFolderOrder = JSON.stringify(index.order)
  localStorage.galleryCols = index.galleryCols
  localStorage.gallerySort = index.gallerySort
  if (index.currentImageId === null) localStorage.removeItem('currentImageId')
  else localStorage.currentImageId = index.currentImageId
  delete binding.restorePending
  await saveBinding(binding)
}

async function perform(action) {
  report({state:'busy'})
  let collections
  let binding = await readRow(bindingKey)
  bound = !!binding
  let selected
  if (action === 'auto') {
    if (binding) throw fault('exists')
    selected = await bridge('choose',{mode:'auto'})
    if (typeof selected.existing !== 'boolean' || !selected.id) throw fault('mismatch')
    action = selected.existing ? 'restore' : 'new'
  }
  if (action === 'restore') {
    await emptyGallery()
    await emptyLibraries()
    const {id} = selected || await bridge('choose',{mode:'restore'})
    collections = await recover(id)
    linked = true
  } else {
    if (action === 'new') {
      if (binding) throw fault('exists')
      const {id} = selected || await bridge('choose',{mode:'new'})
      binding = {id:bindingKey,vault:id,revision:null}
      await saveBinding(binding)
      bound = true
    } else if (action === 'relink') {
      if (!binding) throw fault('missing')
      const {id} = await bridge('choose',{mode:'relink',expected:binding.vault})
      if (id !== binding.vault) throw fault('mismatch')
    } else {
      const status = await bridge('status',{})
      if (!status.linked && !binding) {
        linked = false
        report({state:'off'})
        return
      }
      if (!status.linked) throw fault('permission')
      if (!binding || status.id !== binding.vault) throw fault('mismatch')
    }
    linked = true
    collections = await synchronize(binding)
  }
  report({state:'ready',artistCount:collections?.artists.length ?? 0,promptCount:collections?.prompts.length ?? 0,
    referenceCount:collections?.references?.length ?? 0})
  return action
}
function enqueue(action,automatic) {
  clearTimeout(timer)
  const task = serial.then(() => perform(action))
  serial = task.catch(failed)
  return automatic ? serial : task
}
export function connectVault(call,onState) {
  bridge = call
  notifyState = onState
  return enqueue('sync',true)
}
export async function vaultAction(action) {
  if (!bridge) throw fault('permission')
  return enqueue(action,false)
}
export function vaultChanged() {
  generation++
  if (!linked) return
  clearTimeout(timer)
  timer = setTimeout(() => enqueue('sync',true),350)
}

