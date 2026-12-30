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

async function run(stores, mode, action) {
  const db = await database
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode)
    const req = action(tx)
    tx.oncomplete = () => resolve(req?.result)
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
      .then(row => row.blob)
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
