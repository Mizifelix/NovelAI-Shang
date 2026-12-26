const database = new Promise((resolve, reject) => {
  const open = indexedDB.open('NovelAI-Shang', 2)
  open.onupgradeneeded = event => {
    const db = open.result
    const images = event.oldVersion === 0
      ? db.createObjectStore('images', { keyPath:'id', autoIncrement:true })
      : open.transaction.objectStore('images')
    const blobs = db.createObjectStore('blobs', { keyPath:'id' })
    images.createIndex('folder', 'folder')
    images.createIndex('legacyThumb', 'legacyThumb')
    if (event.oldVersion === 1) {
      // Move one PNG at a time, in the same atomic upgrade as its metadata.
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
    tx.oncomplete = () => resolve(req.result)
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

export const saveImage = record => run('images', 'readwrite', tx => tx.objectStore('images').put(record))
export async function deleteImage(id) {
  await run(both, 'readwrite', tx => {
    tx.objectStore('blobs').delete(id)
    return tx.objectStore('images').delete(id)
  })
  evict(id)
}

export async function listFolders() {
  const folders = []
  await run('images', 'readonly', tx => {
    const keys = tx.objectStore('images').index('folder').openKeyCursor(IDBKeyRange.lowerBound('', true), 'nextunique')
    keys.onsuccess = () => {
      if (!keys.result) return
      folders.push(keys.result.key)
      keys.result.continue()
    }
    return keys
  })
  return folders
}

export async function listImages({ before, after, limit, matches } = {}) {
  const rows = []
  await run('images', 'readonly', tx => {
    const range = after !== undefined ? IDBKeyRange.lowerBound(after, true)
      : before === undefined ? null : IDBKeyRange.upperBound(before, true)
    const request = tx.objectStore('images').openCursor(range, after !== undefined ? 'next' : 'prev')
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return
      if (!matches || matches(cursor.value)) rows.push(cursor.value)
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
