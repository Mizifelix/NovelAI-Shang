// Only import generation fields. Comments can also contain arbitrary app data.
import { MODELS, generationPayload } from './novelai-client.js'

const utf8 = new TextDecoder()
const signature = [137, 80, 78, 71, 13, 10, 26, 10]
const textLimit = 4 * 1024 * 1024

function plainText(bytes) {
  // tEXt is officially Latin-1, but some image editors put UTF-8 here.
  const value = utf8.decode(bytes)
  return value.includes('\uFFFD') ? new TextDecoder('iso-8859-1').decode(bytes) : value
}

async function decompressText(data, format) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream(format))
  const chunks = []
  let length = 0
  for await (const value of stream) {
    length += value.length
    if (length > textLimit) throw new Error('Image metadata > 4 MiB')
    chunks.push(value)
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer())
}

async function chunkText(kind, bytes) {
  if (kind === 'tEXt') return plainText(bytes)
  if (kind === 'zTXt') {
    if (bytes[0] !== 0) throw new Error('Invalid PNG zTXt')
    return plainText(await decompressText(bytes.subarray(1), 'deflate'))
  }
  const langEnd = bytes.indexOf(0, 2)
  const translatedEnd = bytes.indexOf(0, langEnd + 1)
  if (langEnd < 0 || translatedEnd < 0 || bytes[0] > 1 || bytes[1] !== 0) {
    throw new Error('Invalid PNG iTXt')
  }
  const data = bytes.subarray(translatedEnd + 1)
  return utf8.decode(bytes[0] ? await decompressText(data, 'deflate') : data)
}

async function pngFields(bytes) {
  const view = new DataView(bytes.buffer)
  const fields = {}, pixels = []
  let textLength = 0
  for (let cursor = 8; cursor + 12 <= bytes.length;) {
    const size = view.getUint32(cursor)
    const kind = utf8.decode(bytes.subarray(cursor + 4, cursor + 8))
    const start = cursor + 8
    cursor += 12 + size
    if (cursor > bytes.length) throw new Error('Truncated PNG chunk')
    if (start === 16 && (kind !== 'IHDR' || size !== 13)) throw new Error('Invalid PNG header')
    if (kind === 'IEND') break
    if (kind === 'IDAT') pixels.push(bytes.subarray(start, start + size))
    if (kind !== 'tEXt' && kind !== 'iTXt' && kind !== 'zTXt') continue
    const chunk = bytes.subarray(start, start + size)
    const split = chunk.indexOf(0)
    if (split < 1 || split > 79) continue
    const key = utf8.decode(chunk.subarray(0, split))
    if (!['Comment', 'Description', 'Source', 'parameters'].includes(key)) continue
    if (size > textLimit) throw new Error('PNG text > 4 MiB')
    fields[key] = await chunkText(kind, chunk.subarray(split + 1))
    textLength += fields[key].length
    if (textLength > textLimit) throw new Error('PNG text too long')
  }
  return { fields, pixels }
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

function toDraft(fields, source) {
  let comment = fields.Comment
  if (typeof comment === 'string' && comment.trimStart().startsWith('{')) comment = JSON.parse(comment)
  // Stealth writers use both a direct parameters object and wrapped PNG fields.
  const meta = typeof comment === 'object' ? { ...fields, ...comment } : fields
  const pos = meta.v4_prompt?.caption, neg = meta.v4_negative_prompt?.caption
  const draft = {}
  const prompt = pos?.base_caption ?? meta.prompt ?? meta.Description
  const negative = neg?.base_caption ?? meta.uc ?? meta.negative_prompt
  if (typeof prompt === 'string') draft.prompt = prompt
  if (typeof negative === 'string') draft.negative = negative
  for (const key of ['seed', 'steps', 'scale', 'width', 'height']) {
    if (Number.isFinite(meta[key])) draft[key] = meta[key]
  }
  if (typeof meta.noise_schedule === 'string') draft.noise_schedule = meta.noise_schedule
  if (typeof meta.sampler === 'string') draft.sampler = meta.sampler
  const model = [meta.model, meta.model_name, meta.Source]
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
      const name = a?.name ?? b?.name
      const prompt = a?.char_caption ?? '', avoid = b?.char_caption ?? ''
      if (typeof prompt !== 'string' || typeof avoid !== 'string') throw new Error('Invalid PNG character text')
      return {
        ...(typeof name === 'string' && { name }),
        prompt, negative: avoid,
        x: center?.x ?? 0.5, y: center?.y ?? 0.5
      }
    })
  }
  draft.metaSource = Object.keys(draft).length ? source : 'none'
  return draft
}

export function alignDimension(value) {
  return Math.max(64, Math.min(2048, Math.round(value / 64) * 64))
}

function sdDraft(text) {
  const settings = /(?:^|\n)[ \t]*Steps:\s*\d+/i.exec(text)
  if (!settings) return
  const words = text.slice(0, settings.index)
  const split = /(?:^|\n)[ \t]*Negative prompt:\s*/i.exec(words)
  const draft = {
    metaSource: 'sd',
    prompt: (split ? words.slice(0, split.index) : words).trim(),
    negative: split ? words.slice(split.index + split[0].length).trim() : ''
  }
  for (const entry of text.slice(settings.index).split(/,\s*|\r?\n/)) {
    const colon = entry.indexOf(':')
    if (colon < 0) continue
    const key = entry.slice(0, colon).trim().toLowerCase()
    const value = entry.slice(colon + 1).trim()
    if (key === 'size') {
      const size = /^(\d{1,9})\s*[x×]\s*(\d{1,9})$/i.exec(value)
      if (size) [draft.width, draft.height] = [+size[1], +size[2]]
    } else if (key === 'sampler' || key === 'model') {
      draft[key] = value
    } else if (['steps', 'cfg scale', 'seed'].includes(key) && value && Number.isFinite(+value)) {
      draft[key === 'cfg scale' ? 'scale' : key] = +value
    }
  }
  return draft
}

const marker = 'stealth_png'
const headerBytes = 19 // 15-byte magic, then a big-endian length in bits.
const maxBits = (headerBytes + textLimit) * 8

function markerBit(i) {
  return (marker.charCodeAt(i >> 3) >> (7 - i % 8)) & 1
}

function stealthHeader(message, capacity) {
  const magic = utf8.decode(message.subarray(0, 15))
  if (magic !== 'stealth_pngcomp' && magic !== 'stealth_pnginfo') return
  const bits = new DataView(message.buffer).getUint32(15)
  if (!bits || bits % 8 || headerBytes * 8 + bits > Math.min(capacity, maxBits)) {
    throw new Error('Invalid stealth metadata length')
  }
  return { length:headerBytes + bits / 8, gzip:magic === 'stealth_pngcomp' }
}

async function stealthFields(message, header) {
  const data = message.subarray(headerBytes, header.length)
  const json = header.gzip ? await decompressText(data, 'gzip') : data
  const fields = JSON.parse(utf8.decode(json))
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('Invalid stealth metadata')
  return fields
}

// PNG predictors operate independently per channel. Reconstruct only alpha,
// stopping at the first mismatching marker bit on ordinary RGBA images.
function predictor(filter, left, above, corner) {
  if (filter === 0) return 0
  if (filter === 1) return left
  if (filter === 2) return above
  if (filter === 3) return (left + above) >> 1
  if (filter !== 4) throw new Error('Invalid PNG filter')
  const p = left + above - corner
  const a = Math.abs(p - left), b = Math.abs(p - above), c = Math.abs(p - corner)
  return a <= b && a <= c ? left : b <= c ? above : corner
}

async function pngStealth(pixels, width, height, channels) {
  // Bound allocations from untrusted IHDR values before decoding pixel data.
  if (width > 32768 || height > 32768 || width * height > 16384 ** 2) throw new Error('PNG too large')
  let columns = Math.min(width, Math.ceil(maxBits / height))
  const message = new Uint8Array(Math.min(width * height, maxBits) >> 3)
  const previous = new Uint8Array(columns)
  const row = new Uint8Array(width * channels + 1)
  const stream = new Blob(pixels).stream().pipeThrough(new DecompressionStream('deflate'))
  let y = 0, used = 0, header
  for await (const block of stream) {
    for (let offset = 0; offset < block.length;) {
      const count = Math.min(row.length - used, block.length - offset)
      row.set(block.subarray(offset, offset + count), used)
      offset += count
      used += count
      if (used < row.length) continue
      if (y >= height) throw new Error('Invalid PNG height')
      let left = 0, corner = 0
      for (let x = 0; x < columns; x++) {
        const i = x * height + y
        const alpha = (row[(x + 1) * channels] + predictor(row[0], left, previous[x], corner)) & 255
        if (i < marker.length * 8 && (alpha & 1) !== markerBit(i)) return
        message[i >> 3] |= (alpha & 1) << (7 - i % 8)
        corner = previous[x]
        previous[x] = left = alpha
      }
      y++
      used = 0
      // At this point the header is complete even on short, wide images.
      // Skip unrelated columns in all following rows.
      if (y === Math.min(headerBytes * 8, height)) {
        header = stealthHeader(message, width * height)
        if (!header) return
        columns = Math.ceil(header.length * 8 / height)
      }
    }
  }
  if (y !== height || used) throw new Error('Truncated PNG pixels')
  return stealthFields(message, header)
}

function alphaBytes(ctx, height, length) {
  const bits = length * 8
  const columns = Math.ceil(bits / height)
  const pixels = ctx.getImageData(0,0,columns,Math.min(height,bits)).data
  const bytes = new Uint8Array(length)
  for (let i = 0; i < bits; i++) {
    const offset = ((i % height) * columns + Math.floor(i / height)) * 4 + 3
    bytes[i >> 3] |= (pixels[offset] & 1) << (7 - i % 8)
  }
  return bytes
}

// WebP and interlaced PNG use the platform decoder. Read in narrow strips to
// avoid keeping a second full-resolution pixel buffer on a phone.
async function bitmapStealth(blob) {
  const image = await createImageBitmap(blob)
  const { width, height } = image
  try {
    if (width * height < headerBytes * 8) return
    const canvas = document.createElement('canvas')
    canvas.width = Math.min(width, Math.max(64, Math.ceil(headerBytes * 8 / height)))
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently:true })
    ctx.drawImage(image, 0, 0)
    const header = stealthHeader(alphaBytes(ctx, height, headerBytes), width * height)
    if (!header) return
    const message = new Uint8Array(header.length)
    const needed = Math.ceil(header.length * 8 / height)
    for (let start = 0; start < needed; start += canvas.width) {
      if (start) {
        ctx.clearRect(0, 0, canvas.width, height)
        ctx.drawImage(image, -start, 0)
      }
      const columns = Math.min(needed - start, canvas.width)
      const { data } = ctx.getImageData(0, 0, columns, height)
      for (let x = 0; x < columns; x++) {
        for (let y = 0; y < height; y++) {
          const i = (start + x) * height + y
          message[i >> 3] |= (data[(y * columns + x) * 4 + 3] & 1) << (7 - i % 8)
        }
      }
    }
    return await stealthFields(message, header)
  } finally {
    image.close()
  }
}

export async function readPngMeta(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (!signature.every((v, i) => bytes[i] === v)) {
    const webp = utf8.decode(bytes.subarray(0, 4)) === 'RIFF' && utf8.decode(bytes.subarray(8, 12)) === 'WEBP'
    const hidden = webp && await bitmapStealth(blob)
    return hidden ? toDraft(hidden, 'stealth') : { metaSource:'none' }
  }
  const { fields, pixels } = await pngFields(bytes)
  const sd = fields.parameters && sdDraft(fields.parameters)
  if (sd) return sd
  const draft = toDraft(fields, 'novelai')
  if (!pixels.length || (fields.Comment && draft.metaSource === 'novelai')) return draft
  const header = new DataView(bytes.buffer)
  const width = header.getUint32(16), height = header.getUint32(20)
  const color = bytes[25]
  if (width * height < headerBytes * 8 || ![3, 4, 6].includes(color)) return draft
  const hidden = color !== 3 && bytes[24] === 8 && !bytes[28]
    ? await pngStealth(pixels, width, height, color === 6 ? 4 : 2)
    : await bitmapStealth(blob)
  return hidden ? toDraft({ ...fields, ...hidden }, 'stealth') : draft
}

// Never copy source chunks into a clean export. Work in strips so that large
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
  // Some cutouts also carry a message in semitransparent pixels.
  const marked = width * height >= marker.length * 8 && utf8.decode(alphaBytes(ctx,height,marker.length)) === marker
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
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (!signature.every((v, i) => bytes[i] === v)) throw new Error('Invalid generated PNG')
  const { fields } = await pngFields(bytes)
  const chunks = []
  if (!Object.hasOwn(fields, 'Source')) {
    const source = 'NovelAI Diffusion ' + MODELS[draft.model]
    fields.Source = source
    chunks.push(textChunk('tEXt', 'Source\0' + source))
  }
  if (!Object.hasOwn(fields, 'Comment')) {
    const { model, prompt, negative, seed, width, height, scale, sampler, noise_schedule, steps, characters } = draft
    const { v4_prompt, v4_negative_prompt, seed:usedSeed } = generationPayload({
      model, prompt, negative, seed, width, height, scale, sampler, noise_schedule, steps, characters
    }).parameters
    const comment = JSON.stringify({
      model, prompt, uc:negative, seed:usedSeed, width, height, scale, sampler, noise_schedule, steps, v4_prompt, v4_negative_prompt
    })
    fields.Comment = comment
    chunks.push(textChunk('iTXt', 'Comment\0\0\0\0\0' + comment))
  }
  // Insert immediately after the fixed-size IHDR, before any image data.
  if (chunks.length) blob = new Blob([blob.slice(0,33), ...chunks, blob.slice(33)], { type:'image/png' })
  return { blob, meta:toDraft(fields, 'novelai') }
}
