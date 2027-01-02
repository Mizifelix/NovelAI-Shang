import { asDataUrl, request } from './http.js'

export const SITE_URL = 'https://novelai.quicktagcloud.com/?c=artist_nai5_personal'
const ASSETS = 'https://assets.quicktagcloud.com'
const EXTERNAL = 'https://prompt-vault-gallery.pages.dev'
export const ARTIST_SITES = [
  {id:'quicktag', url:SITE_URL, labels:['法典图鉴','Codex Gallery','法典図鑑']},
  {id:'tags_gallery', url:'https://tags.gallery/', labels:['TAGs 见本帐','TAGs Gallery','TAGs 見本帳']},
  {id:'nai_bot', url:'https://nai-bot.pages.dev/', labels:['NAI-Bot 法典','NAI-Bot Codex','NAI-Bot 法典']},
  {id:'taste_universe', url:'https://taste-universe.vercel.app/', labels:['品味宇宙','Taste Universe','嗜好の宇宙']},
  {id:'prompt_vault', url:EXTERNAL + '/', labels:['PromptVault','PromptVault','PromptVault']}
]
const COMMUNITY = 'https://novelai.quicktagcloud.com/api/community'
const STRINGS = 'https://pub-a66b6b5ffa0d44a89eb7dd6fa1070b58.r2.dev/images/strings/'
const IMAGE_RE = /^https:\/\/assets\.quicktagcloud\.com\/(images|cards|originals)\/([A-Za-z0-9_-]{1,80})\/([A-Za-z0-9_.-]{1,160}\.(?:jpe?g|png|webp))(?:\?[^#\s]*)?$/
const COMMUNITY_RE = /^https:\/\/(?:(?:novelai-strings\.quicktagcloud\.com\/community\/(?:img|protected-img)|novelai\.quicktagcloud\.com\/r2\/community\/(?:img|protected-img))\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+\.(?:jpe?g|png|webp)|pub-a66b6b5ffa0d44a89eb7dd6fa1070b58\.r2\.dev\/images\/strings\/[A-Za-z0-9_.-]+\.(?:jpe?g|png|webp))(?:\?[^#\s]*)?$/
const EXTERNAL_RE = /^https:\/\/prompt-vault-gallery\.pages\.dev\/images\/[A-Za-z0-9_-]{1,160}\.(?:jpe?g|png|webp)(?:\?[^#\s]*)?$/
const MOVED_ASSET_CATALOGS = new Map([
  ['mengshen_pack','artist_nai45_personal'],
  ['nai5_community_pack','nai45_community_pack']
])

export function parseImageUrl(url) {
  const key = url.split('?')[0]
  if (EXTERNAL_RE.test(url)) return {kind:'external',key}
  if (COMMUNITY_RE.test(url)) return {kind:'community',key}
  const match = IMAGE_RE.exec(url)
  if (!match) throw new Error('Invalid QuickTag image URL')
  const [,kind,codex,filename] = match
  return {kind,codex,filename}
}

async function getJson(url,limit = 1024 * 1024) {
  const raw = await request({url,method:'GET',responseType:'text',signal:AbortSignal.timeout(60000)})
  if (raw.length > limit) throw new Error('Oversized QuickTag catalog')
  return raw
}

let release
async function catalogRoot() {
  if (release && Date.now() < release.expires) return release
  const {manifest} = JSON.parse(await getJson(ASSETS + '/data/v2/current.json'))
  if (typeof manifest !== 'string' || !/^data\/v2\/releases\/[A-Za-z0-9_-]+\/manifest\.json$/.test(manifest))
    throw new Error('Invalid QuickTag release')
  const root = ASSETS + '/' + manifest.slice(0,-'manifest.json'.length)
  const catalogs = JSON.parse(await getJson(root + 'codexes.json'))
  if (!Array.isArray(catalogs)) throw new Error('Invalid QuickTag catalog')
  const aliases = new Map()
  for (const {id,aliases:names = []} of catalogs) {
    for (const key of [id,...names]) {
      if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(key))
        throw new Error('Invalid QuickTag catalog')
      aliases.set(key,id)
    }
  }
  release = {root,aliases,expires:Date.now() + 1800000}
  return release
}

function albumKey(url) {
  return new URL(url).pathname
    .replace(/^\/(?:r2\/)?community\/(?:protected-)?img\/|^\/images\//,'')
    .replace(/(?:\.(?:preview-q80|orig))?\.(?:webp|png|jpe?g)$/i,'')
}

// Keep the desktop source key, not a signed URL or a title shared by a whole gallery.
export function sourceKey(url) {
  const {kind,key,codex,filename} = parseImageUrl(url)
  if (kind === 'community') return 'community:' + albumKey(key)
  if (kind === 'external') return 'external:' + new URL(key).pathname.slice(1)
  return 'codex:' + codex + '/' + filename
}

function identity(url,{entry,image,preview}) {
  const canonical = sourceKey(preview)
  const aliases = new Set([sourceKey(url)])
  const {kind,codex,filename} = parseImageUrl(preview)
  if (kind === 'images') {
    const prefix = 'codex:' + codex + '/'
    aliases.add(prefix + filename.replace(/\.[^.]+$/,'.webp'))
    const original = image.original || (entry.image === filename && entry.original)
    if (original && /^[\w.-]+\.(?:png|webp|jpe?g)$/.test(original)) aliases.add(prefix + original)
  }
  aliases.delete(canonical)
  return {sourceKey:canonical, sourceAliases:[...aliases].sort()}
}

function communityEntry(entries,key) {
  const album = albumKey(key)
  const candidates = new Map()
  for (const entry of entries) {
    if (entry.status != null && entry.status !== 'approved') continue
    for (const value of entry.images ?? []) {
      const image = typeof value === 'string' ? {file:value} : value
      const raw = image.file
      const preview = raw.startsWith('/') ? new URL(raw,SITE_URL).href :
        raw.startsWith('https://') ? raw : STRINGS + raw
      if (!COMMUNITY_RE.test(preview)) continue
      const item = {entry,image,preview}
      for (const url of [preview,new URL(image.original || '',SITE_URL).href]) {
        if (!COMMUNITY_RE.test(url)) continue
        if (url.split('?')[0] === key) return item
        if (albumKey(url) === album) candidates.set(preview.split('?')[0],item)
      }
    }
  }
  if (candidates.size === 1) return candidates.values().next().value
}

function matchCatalog(raw,{kind,key,codex,filename,catalog,id}) {
  const {entries} = JSON.parse(raw)
  if (!Array.isArray(entries)) throw new Error('Invalid QuickTag entries')
  if (kind === 'community') return communityEntry(entries,key)
  // A canonical catalog can include images belonging to several old packs.
  // Prefer an exact pack match; a bare catalog path must be unambiguous.
  let indirect, matches = 0
  for (const entry of entries) {
    const asset = entry.assetCodexId || id
    if (kind !== 'external' && asset !== codex && (catalog !== id || codex !== id)) continue
    const images = entry.images?.length ? entry.images : entry.image ? [{path:entry.image}] : []
    for (const image of images) {
      if (typeof image.path !== 'string') continue
      if (kind === 'external') {
        const preview = new URL(image.path,EXTERNAL).href
        if (EXTERNAL_RE.test(preview) && preview.split('?')[0] === key) return {entry,image,preview}
        continue
      }
      const name = kind === 'cards' ? image.path.replace(/\.[^.]+$/,'.webp') :
        kind === 'originals' ? image.original || (entry.image === image.path && entry.original) : image.path
      if (name !== filename) continue
      const item = {entry,image,preview:ASSETS + '/images/' + asset + '/' + image.path}
      if (asset === codex) return item
      indirect = item
      matches++
    }
  }
  if (matches === 1) return indirect
}

// Large releases are parsed off the UI thread. Only the matching record returns.
if (typeof WorkerGlobalScope !== 'undefined') {
  self.onmessage = ({data}) => self.postMessage(matchCatalog(data.raw,data.info))
}

async function find(url,info) {
  const raw = await getJson(url,120 * 1024 * 1024)
  if (raw.length < 256 * 1024 || typeof Worker === 'undefined') return matchCatalog(raw,info)
  const worker = new Worker(import.meta.url,{type:'module'})
  return new Promise((resolve,reject) => {
    worker.onmessage = event => resolve(event.data)
    worker.onerror = event => { event.preventDefault(); reject(new Error(event.message)) }
    worker.postMessage({raw,info})
  }).finally(() => worker.terminate())
}

async function lookup(info) {
  if (info.kind === 'community') return find(COMMUNITY,info)
  if (info.kind === 'external') return find(EXTERNAL + '/data/prompt-vault.json',info)
  const {root,aliases} = await catalogRoot()
  const moved = MOVED_ASSET_CATALOGS.get(info.codex)
  for (const catalog of moved ? [info.codex,moved] : [info.codex]) {
    const id = aliases.get(catalog) || catalog
    try {
      const item = await find(root + id + '.json',{...info,id,catalog})
      if (item) return item
    } catch (error) {
      if (error.status !== 404 || !moved || catalog === moved) throw error
    }
  }
}

// Keep explicit empty image fields: they must not inherit the cover's prompt.
function bundle(entry,image,preview) {
  const prompt = 'rawTag' in image ? image.rawTag : 'prompt' in image ? image.prompt :
    entry.tags ?? (entry.prompt || entry.positive || entry.text || entry.artist)
  const roles = 'characterPrompts' in image ? image.characterPrompts : image.characters ?? entry.characterPrompts ?? entry.characters
  return {
    name:entry.styleArtistTitle || entry.title || entry.name,
    text:entry.artist || entry.text, prompt,
    negative:('negative' in image ? image.negative : image.uc ?? entry.negative ?? entry.uc) ?? '',
    characters:(roles ?? []).map((role,i) => ({
      name:role.label || role.name || '角色 ' + (i+1), prompt:role.prompt ?? role.positive ?? '',
      negative:role.negative ?? role.uc ?? '', x:role.x, y:role.y
    })),
    preview
  }
}

// Match desktop gallery keys without retaining copied page URLs or credentials.
export async function webSourceKey(site,prompt) {
  const normalized = prompt.trim().toLowerCase().replace(/\s+/g,' ').replace(/ *[,，] */g,',').replace(/^,+/,'').replace(/([^,]),+$/,'$1')
  if (!normalized) throw new Error('Empty gallery prompt')
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(normalized))
  const key = Array.from(new Uint8Array(hash,0,8),byte => byte.toString(16).padStart(2,'0')).join('')
  return 'web:' + site + ':' + key
}

const privateText = /(?:api[_ -]?(?:key|token)|access[_ -]?token|secret|password|authorization|bearer|token)["']?\s*[:=： ]|\b(?:sk-|pst-|gh[pousr]_)[\w-]{12,}|-----BEGIN [\w ]*PRIVATE KEY/i
const promptText = /(?:artist\s*[:：]|::|\{[^{}]+\}|[a-z0-9_)'-]\s*[,，]\s*[\d(]*[a-z]|\b(?:masterpiece|illustration|watercolou?r|anime|manga|sketch|painting|art style|lineart)\b|画风|画師)/i
function checkedEntry(entry,auto) {
  const {url,...data} = entry
  const fields = JSON.stringify(data)
  if (privateText.test(fields) || /(?:\b\w{1,32}:\/\/|\b(?:data|blob|mailto|file):|www\.|[\w.+-]{1,64}@[\w.-]+\.[a-z]+)/i.test(fields))
    throw new Error('Invalid gallery fields')
  if (url && !auto) {
    parseImageUrl(url)
    return entry
  }
  // Never trigger a network lookup or save arbitrary clipboard contents on focus.
  const prompt = entry.tags || entry.prompt || entry.positive || entry.text || entry.artist
  if (url || typeof prompt !== 'string' || !prompt.trim() || (auto && !promptText.test(prompt)))
    throw new Error('Expected an artist prompt')
  return entry
}

export function parseArtistText(raw,auto = false) {
  const text = raw.trim()
  if (!text || text.length > 32000) throw new Error('Invalid gallery text')
  let entry
  if (/^\{\s*"/.test(text)) entry = JSON.parse(text)
  else if (/^(?:[a-z][\w+.-]*:)?\/\//i.test(text)) entry = {url:text}
  else {
    const [prompt,negative] = text.replace(/^(?:positive(?: prompt)?|prompt|正面(?:提示词)?|画师串)\s*[:：]\s*/i,'')
      .split(/\n\s*(?:negative(?: prompt)?|反面|负面(?:提示词)?|ネガティブ)\s*[:：]\s*/i)
    entry = {prompt:prompt.trim(),negative:negative?.trim()}
  }
  return checkedEntry(entry,auto)
}

export async function resolveQuicktag(input,auto = false) {
  const pick = typeof input === 'string' ? parseArtistText(input,auto) : checkedEntry(input,auto)
  if (!pick.url) return bundle(pick,{})
  const info = parseImageUrl(pick.url)
  let found
  try {
    found = await lookup(info)
  } catch (error) {
    // An offline site can still supply text in the selected DOM card.
    if (!pick.prompt && !pick.artist && !pick.positive) throw error
    return {...bundle(pick,{},pick.url),sourceKey:sourceKey(pick.url),unverified:true}
  }
  if (!found) throw new Error('QuickTag image not found')
  return {...bundle({...pick,...found.entry},found.image,found.preview),...identity(pick.url,found)}
}

export async function quicktagThumbnail(url) {
  parseImageUrl(url)
  const encoded = await request({url,method:'GET',responseType:'base64',signal:AbortSignal.timeout(15000)})
  if (encoded.length > Math.ceil(40 * 1024 * 1024 / 3) * 4) throw new Error('Oversized QuickTag image')
  const blob = Uint8Array.fromBase64 ? new Blob([Uint8Array.fromBase64(encoded)]) :
    await (await fetch('data:application/octet-stream;base64,' + encoded)).blob()
  const image = await createImageBitmap(blob)
  const scale = Math.min(1,480 / Math.max(image.width,image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1,Math.round(image.width * scale))
  canvas.height = Math.max(1,Math.round(image.height * scale))
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
  image.close()
  const thumb = await new Promise(resolve => canvas.toBlob(resolve,'image/webp',.86))
  return asDataUrl(thumb)
}
