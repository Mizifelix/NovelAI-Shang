// Only read the generation fields we use. Imported PNGs can contain unrelated
// application data, old image bytes, free-form comments, or no NovelAI data at all.
import { MODELS, generationPayload } from './novelai-client.js'

const utf8 = new TextDecoder()
const signature = [137, 80, 78, 71, 13, 10, 26, 10]
const textLimit = 4 * 1024 * 1024

function plainText(bytes) {
  // tEXt is officially Latin-1, but some image editors put UTF-8 here.
  const value = utf8.decode(bytes)
  return value.includes('\uFFFD') ? new TextDecoder('iso-8859-1').decode(bytes) : value
}

async function internationalText(bytes) {
  const langEnd = bytes.indexOf(0, 2)
  const translatedEnd = bytes.indexOf(0, langEnd + 1)
  if (langEnd < 0 || translatedEnd < 0 || bytes[0] > 1 || bytes[1] !== 0) {
    throw new Error('Invalid PNG iTXt')
  }
  const data = bytes.subarray(translatedEnd + 1)
  if (!bytes[0]) return utf8.decode(data)
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'))
  const reader = stream.getReader()
  const chunks = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.length
    if (length > textLimit) {
      await reader.cancel()
      throw new Error('PNG iTXt > 4 MiB')
    }
    chunks.push(value)
  }
  return new Blob(chunks).text()
}

async function pngFields(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (!signature.every((v, i) => bytes[i] === v)) return null
  const view = new DataView(bytes.buffer)
  const fields = new Map()
  for (let cursor = 8; cursor + 12 <= bytes.length;) {
    const size = view.getUint32(cursor)
    const kind = utf8.decode(bytes.subarray(cursor + 4, cursor + 8))
    const start = cursor + 8
    cursor += 12 + size
    if (cursor > bytes.length) throw new Error('Truncated PNG chunk')
    if (kind === 'IEND') break
    if (kind !== 'tEXt' && kind !== 'iTXt') continue
    const chunk = bytes.subarray(start, start + size)
    const split = chunk.indexOf(0)
    if (split < 1 || split > 79) continue
    const key = utf8.decode(chunk.subarray(0, split))
    if (!['Comment', 'Description', 'Source'].includes(key)) continue
    if (size > textLimit) throw new Error('PNG text > 4 MiB')
    const data = chunk.subarray(split + 1)
    fields.set(key, kind === 'tEXt' ? plainText(data) : await internationalText(data))
  }
  return fields
}

function modelId(name) {
  const id = name.replace(/-inpainting$/i, '')
  if (Object.hasOwn(MODELS, id)) return id
  const suffix = /curated/i.test(name) ? 'curated' : 'full'
  if (/\bV5\b/i.test(name)) return 'nai-diffusion-5-' + suffix
  if (/V4\.5/i.test(name)) return 'nai-diffusion-4-5-' + suffix
  if (/V4\b/i.test(name)) return 'nai-diffusion-4-full'
  if (/V3\b/i.test(name)) return 'nai-diffusion-3'
}

function toDraft(fields) {
  const comment = fields.get('Comment')?.trim()
  const meta = comment?.startsWith('{') ? JSON.parse(comment) : {}
  const pos = meta.v4_prompt?.caption, neg = meta.v4_negative_prompt?.caption
  const draft = {}
  const prompt = pos?.base_caption ?? meta.prompt ?? fields.get('Description')
  const negative = neg?.base_caption ?? meta.uc ?? meta.negative_prompt
  if (typeof prompt === 'string') draft.prompt = prompt
  if (typeof negative === 'string') draft.negative = negative
  for (const key of ['seed', 'steps', 'scale', 'width', 'height']) {
    if (Number.isFinite(meta[key])) draft[key] = meta[key]
  }
  if (typeof meta.noise_schedule === 'string') draft.noise_schedule = meta.noise_schedule
  if (typeof meta.sampler === 'string') draft.sampler = meta.sampler
  const model = [meta.model, meta.model_name, fields.get('Source')]
    .filter(value => typeof value === 'string').map(modelId).find(Boolean)
  if (model) draft.model = model
  if (pos || neg) {
    const positive = pos?.char_captions ?? [], negative = neg?.char_captions ?? []
    if (!Array.isArray(positive) || !Array.isArray(negative)) throw new Error('Invalid PNG captions')
    draft.characters = Array.from({ length: Math.max(positive.length, negative.length) }, (_, i) => {
      const a = positive[i], b = negative[i]
      const center = a?.centers?.[0] ?? b?.centers?.[0]
      if (center && ![center.x,center.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
        throw new Error('Invalid PNG character coordinates')
      }
      return {
        prompt: a?.char_caption ?? '', negative: b?.char_caption ?? '',
        x: center?.x ?? 0.5, y: center?.y ?? 0.5
      }
    })
  }
  return draft
}

export async function readPngMeta(blob) {
  const fields = await pngFields(blob)
  return fields ? toDraft(fields) : {}
}

// NovelAI can store a bit stream down columns of the alpha channel, including
// cutouts. Only clear low bits of semitransparent pixels on marked images.
function hasStealthAlpha(ctx, width, height) {
  const marker = 'stealth_png'
  const bits = marker.length * 8
  if (width * height < bits) return false
  const columns = Math.ceil(bits / height)
  const pixels = ctx.getImageData(0,0,columns,Math.min(height,bits)).data
  for (let i = 0; i < bits; i++) {
    const offset = ((i % height) * columns + Math.floor(i / height)) * 4 + 3
    const expected = marker.charCodeAt(i >> 3) >> (7 - (i % 8))
    if ((pixels[offset] & 1) !== (expected & 1)) return false
  }
  return true
}

// Never copy source chunks into a clean export. Work in strips so that 4×
// upscales don't need a second full-size RGBA buffer for the alpha pass.
export async function stripPngMeta(blob) {
  const image = await createImageBitmap(blob)
  const {width,height} = image
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d',{willReadFrequently:true})
  ctx.drawImage(image,0,0)
  image.close()
  const marked = hasStealthAlpha(ctx,width,height)
  for (let y = 0; y < height; y += 128) {
    const strip = ctx.getImageData(0,y,width,Math.min(128,height-y))
    const {data} = strip
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] === 254) data[i] = 255
      else if (marked && data[i] < 254) data[i] &= 254
    }
    ctx.putImageData(strip,0,y)
  }
  return new Promise((resolve,reject) => canvas.toBlob(
    png => png ? resolve(png) : reject(new Error('PNG encoding failed')), 'image/png'))
}

function textChunk(kind, data) {
  const body = new TextEncoder().encode(kind + data)
  const chunk = new Uint8Array(body.length + 8)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, body.length - 4)
  chunk.set(body, 4)
  let crc = -1
  for (const byte of body) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  view.setUint32(chunk.length - 4, ~crc)
  return chunk
}

// Only fill absent fields on newly generated PNGs. Never re-encode pixels or
// copy images, reference data, credentials or unrelated settings into Comment.
export async function writePngMeta(blob, draft) {
  const fields = await pngFields(blob)
  if (!fields) throw new Error('Invalid generated PNG')
  const chunks = []
  if (!fields.has('Source')) {
    const source = 'NovelAI Diffusion ' + MODELS[draft.model]
    fields.set('Source', source)
    chunks.push(textChunk('tEXt', 'Source\0' + source))
  }
  if (!fields.has('Comment')) {
    const { model, prompt, negative, seed, width, height, scale, sampler, noise_schedule, steps, characters } = draft
    const { v4_prompt, v4_negative_prompt, seed:usedSeed } = generationPayload({
      model, prompt, negative, seed, width, height, scale, sampler, noise_schedule, steps, characters
    }).parameters
    const comment = JSON.stringify({
      model, prompt, uc:negative, seed:usedSeed, width, height, scale, sampler, noise_schedule, steps, v4_prompt, v4_negative_prompt
    })
    fields.set('Comment', comment)
    chunks.push(textChunk('iTXt', 'Comment\0\0\0\0\0' + comment))
  }
  // Insert immediately after the fixed-size IHDR, before any image data.
  if (chunks.length) blob = new Blob([blob.slice(0,33), ...chunks, blob.slice(33)], { type:'image/png' })
  return { blob, meta:toDraft(fields) }
}
