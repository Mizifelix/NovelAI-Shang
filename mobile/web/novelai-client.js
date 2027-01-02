import { base64, decodeBase64, request } from './http.js'
import { claimRelayJob, getRelayConfig, relay, relayImages, thirdBaseURL, thirdKey } from './relay-client.js'
import { t } from './i18n.js'

export const MODELS = {
  'nai-diffusion-5-full': 'V5 Full',
  'nai-diffusion-5-curated': 'V5 Curated',
  'nai-diffusion-4-5-full': 'V4.5 Full',
  'nai-diffusion-4-5-curated': 'V4.5 Curated',
  'nai-diffusion-4-full': 'V4 Full',
  'nai-diffusion-3': 'V3'
}
export const SAMPLERS = {
  k_euler_ancestral: 'Euler Ancestral',
  k_euler: 'Euler',
  k_dpmpp_2m: 'DPM++ 2M',
  k_dpmpp_sde: 'DPM++ SDE',
  k_dpmpp_2s_ancestral: 'DPM++ 2S Ancestral'
}
export const SCHEDULES = {
  karras:'Karras', native:'Native', exponential:'Exponential', polyexponential:'Polyexponential'
}
export const EMOTIONS = [
  'happy', 'sad', 'angry', 'scared', 'surprised', 'tired', 'excited', 'nervous',
  'thinking', 'confused', 'shy', 'disgusted', 'smug', 'bored', 'laughing', 'irritated',
  'aroused', 'embarrassed', 'love', 'worried', 'playful', 'determined', 'neutral'
]
const MP = 1024 * 1024
export const isV5 = model => model.startsWith('nai-diffusion-5-')
export const characterLimit = model => isV5(model) ? 22 : 6
export const supportsReference = model => isV5(model) || model.startsWith('nai-diffusion-4-5-')
const auth = token => 'Bearer ' + token.trim().replace(/^Bearer\s+/i, '')
let _memClientId = ''
function clientId() {
  try {
    const saved = globalThis.localStorage?.getItem('shang_client_id_v1')
    if (saved && /^[A-Za-z0-9_-]{16,64}$/.test(saved)) return saved
  } catch {}
  if (!_memClientId) {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    _memClientId = 'mob_' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  }
  try { globalThis.localStorage?.setItem('shang_client_id_v1', _memClientId) } catch {}
  return _memClientId
}

// URL canonicalizes numeric shorthand and IPv6. The native bridge also checks DNS at connect time.
function publicHost(host) {
  if (host.startsWith('[')) {
    const [a,b] = host.slice(1,-1).split(':').map(part => parseInt(part || '0',16))
    return a >= 0x2000 && a <= 0x3fff && a !== 0x2002 && a !== 0x3ffe &&
      !(a === 0x2001 && (b < 0x200 || b === 0xdb8)) && !(a === 0x3fff && b < 0x1000)
  }
  if (!/^[0-9.]+$/.test(host)) return !/(^|\.)(localhost|local|home\.arpa)\.*$/i.test(host)
  const [a,b,c] = host.split('.').map(Number)
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 ||
    a === 192 && (b === 168 || b === 0 && (c === 0 || c === 2) || b === 88 && c === 99) ||
    a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) || a === 203 && b === 0 && c === 113)
}

function connection({mode,thirdUrl,thirdToken}, token) {
  if (mode === 'official') return {url:'https://image.novelai.net',authorization:auth(token)}
  if (!thirdUrl || !thirdToken) throw new Error(t('unauthorized'))
  const url = thirdBaseURL(thirdUrl)
  const {hostname,port} = new URL(url)
  if (!publicHost(hostname) || port === '0') throw new Error(t('relayUrlError'))
  return {url,authorization:'Bearer ' + thirdKey(thirdToken)}
}

function thirdAccount(info, baseUrl = '') {
  // /user/data may include unrelated private fields. Return billing metadata only.
  const sub = info.subscription ?? info
  const shang = Object.hasOwn(info,'shang_relay') || Object.hasOwn(sub,'shang_relay')
  const ext = info.shang_relay ?? sub.shang_relay
  let balance = [ext?.available,ext?.available_credits,ext?.balance,ext?.credits].find(Number.isSafeInteger)
  const steps = sub.trainingStepsLeft
  if (balance === undefined && Number.isSafeInteger(steps?.fixedTrainingStepsLeft) &&
      Number.isSafeInteger(steps.purchasedTrainingSteps)) {
    const sum = steps.fixedTrainingStepsLeft + steps.purchasedTrainingSteps
    if (Number.isSafeInteger(sum)) balance = sum
  }
  let aiBaseUrl = null, aiModel = null
  if (shang && typeof ext?.ai_base_url === 'string' && typeof ext?.ai_model === 'string' &&
      ext.ai_base_url.startsWith('https://') && /^[A-Za-z0-9._:/-]{2,80}$/.test(ext.ai_model)) {
    try {
      const parsed = new URL(ext.ai_base_url)
      if (!baseUrl || parsed.hostname === new URL(baseUrl).hostname) {
        aiBaseUrl = parsed.origin + parsed.pathname.replace(/\/+$/, '')
        aiModel = ext.ai_model
      }
    } catch {}
  }
  return {
    mode:'third_party', billing_kind:shang ? 'shang_compatible' : 'third_party', balance_unit:shang ? 'credits' : 'anlas',
    credits:shang ? balance ?? null : null, anlas:shang ? null : balance ?? null, balance_unknown:balance === undefined,
    active:false, tier:Number.isInteger(sub.tier) ? sub.tier : 0, usage:null, opus:false, official_free_entitlement:false,
    ...(aiBaseUrl && aiModel ? {ai_base_url:aiBaseUrl, ai_model:aiModel} : {})
  }
}

export async function probeThird(thirdUrl, thirdToken, signal) {
  const {url,authorization} = connection({mode:'third_party',thirdUrl,thirdToken})
  signal?.throwIfAborted()
  // Share one deadline across both endpoints and the bridge callback.
  const controller = new AbortController()
  const cancel = () => controller.abort(signal.reason)
  signal?.addEventListener('abort',cancel,{once:true})
  const timer = setTimeout(() => controller.abort(new Error(t('timeout'))),10000)
  try {
    for (const path of ['/user/subscription','/user/data']) {
      let body
      try {
        const headers = {Authorization:authorization,Accept:'application/json'}
        if (!globalThis.ShangAndroid) headers['X-Client-Id'] = clientId()
        body = await request({
          url:url + path, method:'GET', thirdParty:true, responseType:'text', signal:controller.signal,
          headers
        })
      } catch (error) {
        if (error.status === 404) continue
        throw error
      }
      const invalid = () => Object.assign(new Error(t('invalidReply')), {status:200})
      let info
      try {
        info = JSON.parse(body)
      } catch {
        throw invalid()
      }
      if (!info || typeof info !== 'object' || Array.isArray(info)) throw invalid()
      return thirdAccount(info, url)
    }
    return {...thirdAccount({}),unavailable:true}
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort',cancel)
  }
}

export async function subscription(token, signal) {
  const config = getRelayConfig()
  if (config.mode === 'shang_relay') {
    const summary = await relay.summary(signal)
    const credits = summary.available ?? summary.balance
    if (!Number.isSafeInteger(credits)) throw new Error(t('invalidReply'))
    return {relay:true,summary,credits,anlas:null,opus:false}
  }
  if (config.mode === 'third_party') return probeThird(config.thirdUrl,config.thirdToken,signal)
  const {url,authorization} = connection(config,token)
  const body = await request({
    url:url + '/user/subscription', method:'GET',
    headers:{Authorization:authorization,Accept:'application/json'}, responseType:'text',signal
  })
  let account
  try {
    account = JSON.parse(body)
  } catch {
    throw new Error('NovelAI 余额响应不是有效的 JSON，请稍后刷新')
  }
  if (!Number.isInteger(account?.tier) || typeof account.active !== 'boolean') {
    throw new Error('NovelAI 订阅信息不完整，请刷新余额')
  }
  const { tier, active, trainingStepsLeft, usage = null } = account
  if (!Number.isInteger(trainingStepsLeft?.fixedTrainingStepsLeft) ||
      !Number.isInteger(trainingStepsLeft.purchasedTrainingSteps)) {
    throw new Error('NovelAI 余额信息不完整，请稍后刷新')
  }
  if (usage !== null && typeof usage.isNegative !== 'boolean') throw new Error('NovelAI V5 额度信息不完整，请刷新余额')
  const anlas = trainingStepsLeft.fixedTrainingStepsLeft + trainingStepsLeft.purchasedTrainingSteps
  return { anlas, opus: active && tier >= 3, active, tier, usage }
}

function basePrice(pixels, steps) {
  return Math.ceil(2.951823174884865e-6 * pixels + 5.753298233447344e-7 * pixels * steps)
}

export const REFERENCE_POINTS = 5
export const MAX_REFERENCES = 4

// Also accept the single-reference draft from earlier clients.
function referenceList(reference) {
  if (!reference) return []
  const list = Array.isArray(reference) ? reference : [reference]
  if (list.length > MAX_REFERENCES) throw new RangeError('Precise Reference: 0–' + MAX_REFERENCES)
  return list
}

export function generationQuote({ model, width, height, steps, image, mask, strength, reference, usage,
  referenceCount = referenceList(reference).length, count = 1 }, account = null) {
  if (account === null || account.relay || account.unavailable || account.mode === 'third_party' ||
      account.official_free_entitlement === false) return { known:false, account:null }
  // Older callers pass an explicit Opus flag and keep the allowance on the draft.
  const legacy = typeof account === 'boolean'
  const opus = legacy ? account : account.active && account.tier >= 3
  if (!legacy) usage = account.usage
  const pixels = width * height
  const v5 = isV5(model)
  const paid = Math.max(2, Math.ceil(basePrice(pixels, steps) * (v5 ? 1.5 : 1) * (image ? strength : 1)))
  const eligible = opus && pixels <= MP && steps <= 28
  let mode = 'paid', cost = paid, note = 'paidGeneration'
  if (image) {
    note = mask ? 'inpaint' : 'image'
  } else if (eligible && !v5) {
    mode = 'free'
    cost = 0
    note = 'opusFree'
  } else if (eligible && (usage && !usage.isNegative || legacy && usage === undefined)) {
    mode = 'allowance'
    cost = 0
    note = 'quotaFree'
  } else if (eligible && !usage) {
    mode = 'uncertain'
    note = 'quotaUnknown'
  } else if (eligible) {
    note = 'quotaSpent'
  } else if (opus && steps > 28) {
    note = pixels > MP ? 'overStepsSize' : 'overSteps'
  } else if (opus && pixels > MP) {
    note = 'overSize'
  }
  if (referenceCount && !cost) mode = 'reference'
  const referenceCost = referenceCount * REFERENCE_POINTS
  cost += referenceCost
  if (legacy) return eligible && !image ? { cost, note } : { cost }
  const { anlas } = account
  const total = cost * count
  return {
    known:true, mode, cost, note, paidPerImage:paid + referenceCost, count, total,
    referenceCount, referenceCost, inpaintRef:!!(image && mask && v5 && referenceCount),
    overLimit:pixels > 3 * MP, balance:anlas, after:anlas - total, affordable:anlas >= total
  }
}

export const estimate = (draft, account = false) => generationQuote(draft, account).cost

// Image, mask and reference.image are PNGs already encoded without the data: prefix.
export function generationPayload({ model, prompt, negative, characters, width, height,
  steps, scale, sampler, seed, image, mask, strength, noise = 0, noise_schedule = 'karras', reference }) {
  if (!Object.hasOwn(MODELS, model) || !Object.hasOwn(SAMPLERS, sampler)) {
    throw new Error('Invalid model or sampler')
  }
  if (!prompt.trim() && !characters.length) throw new Error('请填写提示词或角色词')
  if (!Object.hasOwn(SCHEDULES, noise_schedule)) throw new Error('Invalid noise schedule')
  if (![width, height].every(n => n >= 64 && n <= 2048 && n % 64 === 0) ||
      !Number.isInteger(steps) || steps < 1 || steps > 50 || !(scale >= 0 && scale <= 10)) {
    throw new RangeError('Size: 64–2048 (×64), Steps: 1–50, Scale: 0–10')
  }
  seed = seed === '' ? crypto.getRandomValues(new Uint32Array(1))[0] : Number(seed)
  if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32) throw new RangeError('Seed: 0–4294967295')
  const limit = characterLimit(model)
  if (characters.length > limit || characters.some(({ x, y }) => !(x >= 0 && x <= 1 && y >= 0 && y <= 1))) {
    throw new RangeError('Characters: 0–' + limit + ', X/Y: 0–1')
  }
  const parameters = {
    params_version: 3, width, height, steps, scale, sampler, seed, n_samples: 1,
    noise_schedule, cfg_rescale: 0, negative_prompt: negative,
    qualityToggle: false, ucPreset: 3, sm: false, sm_dyn: false, dynamic_thresholding: false,
    legacy: false, legacy_v3_extend: false, image_format: 'png'
  }
  const payload = { input: prompt, model, action: 'generate', parameters }
  if (model === 'nai-diffusion-3') {
    // V3 accepts only flat strings, not separate character captions.
    const join = (base, key) => [base, ...characters.map(c => c[key])].filter(Boolean).join(', ')
    payload.input = join(prompt, 'prompt')
    parameters.negative_prompt = join(negative, 'negative')
  } else {
    const caption = (base, key) => ({
      caption: {
        base_caption: base,
        char_captions: characters.map(c => ({ char_caption: c[key], centers: [{ x: c.x, y: c.y }] }))
      },
      use_coords: characters.length > 0, use_order: true
    })
    parameters.v4_prompt = caption(prompt, 'prompt')
    parameters.v4_negative_prompt = caption(negative, 'negative')
  }
  if (image) {
    const max = mask ? 1 : 0.99
    if (!(strength >= 0.01 && strength <= max)) throw new RangeError('Strength: 0.01–' + max)
    if (!mask && !(noise >= 0 && noise <= 1)) throw new RangeError('Noise: 0–1')
    payload.action = mask ? 'infill' : 'img2img'
    Object.assign(parameters, { image, strength, noise: mask ? 0 : noise, extra_noise_seed: seed })
    if (mask) {
      payload.model += '-inpainting'
      Object.assign(parameters, { mask, add_original_image: true, inpaintImg2ImgStrength: strength })
      if (strength < 1) parameters.img2img = { strength, color_correct: true }
    }
  }
  if (reference) {
    const list = referenceList(reference)
    if (!list.length) return payload
    if (!supportsReference(model)) throw new Error('Precise Reference requires V5 or V4.5')
    for (const { type, strength, fidelity } of list) {
      if (!['character', 'style', 'character&style'].includes(type)) throw new Error('Invalid reference type')
      if (!(strength >= 0.1 && strength <= 1 && fidelity >= 0 && fidelity <= 1)) {
        throw new RangeError('Reference strength: 0.1–1, fidelity: 0–1')
      }
    }
    parameters.director_reference_images = list.map(ref => ref.image)
    parameters.director_reference_descriptions = list.map(({ type }) => ({
      caption: { base_caption: type, char_captions: [] }, legacy_uc: false
    }))
    parameters.director_reference_information_extracted = list.map(() => 1)
    parameters.director_reference_strength_values = list.map(ref => ref.strength)
    parameters.director_reference_secondary_strength_values = list.map(ref => 1 - ref.fidelity)
  }
  return payload
}

function canvas2d(width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  return ctx
}

async function encode(ctx) {
  return base64(await pngBlob(ctx))
}

function pngBlob(ctx) {
  return new Promise((resolve, reject) => ctx.canvas.toBlob(blob => {
    ctx.canvas.width = 0
    if (blob) resolve(blob)
    else reject(new Error('PNG encoding failed'))
  }, 'image/png'))
}

// Draw from decoded pixels, not original file bytes: do not upload old prompts or EXIF.
function render(bitmap, width, height) {
  const ctx = canvas2d(width, height)
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return ctx
}

function maskPng(mask, width, height) {
  const ctx = canvas2d(width, height)
  ctx.drawImage(mask, 0, 0, width, height)
  const pixels = ctx.getImageData(0, 0, width, height)
  const data = pixels.data
  let painted = false
  for (let i = 0; i < data.length; i += 4) {
    const on = data[i + 3] > 0
    painted ||= on
    data[i] = data[i + 1] = data[i + 2] = on ? 255 : 0
    data[i + 3] = 255
  }
  if (!painted) throw new Error('Empty mask')
  ctx.putImageData(pixels, 0, 0)
  return encode(ctx)
}

// V5 and V4.5 use the nearest aspect bucket with a black matte, not a center crop.
async function referencePng(image) {
  const bitmap = await createImageBitmap(image)
  const ratio = bitmap.width / bitmap.height
  const distance = ([w, h]) => Math.abs(w / h - ratio)
  const [width, height] = [[1024, 1536], [1536, 1024], [1472, 1472]]
    .reduce((a, b) => distance(a) <= distance(b) ? a : b)
  const fit = Math.min(width / bitmap.width, height / bitmap.height)
  const w = Math.round(bitmap.width * fit), h = Math.round(bitmap.height * fit)
  const ctx = canvas2d(width, height)
  ctx.fillStyle = 'black'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(bitmap, Math.round((width - w) / 2), Math.round((height - h) / 2), w, h)
  bitmap.close()
  return encode(ctx)
}

export async function prepareGeneration(draft, signal) {
  signal?.throwIfAborted()
  const { width, height, mask } = draft
  // Snapshot the mask before yielding to the image decoder.
  const maskData = mask && await maskPng(mask, width, height)
  const reference = []
  // Decode one original at a time to bound peak bitmap memory on phones.
  for (const ref of referenceList(draft.reference)) {
    signal?.throwIfAborted()
    reference.push({ ...ref, image: await referencePng(ref.image) })
  }
  signal?.throwIfAborted()
  if (!draft.image) return generationPayload({ ...draft, reference })
  return generationPayload({
    ...draft, reference,
    image: await encode(render(await createImageBitmap(draft.image), width, height)),
    mask: maskData
  })
}

export async function generate(token, draft, signal) {
  return postImages('generate-image', token, await prepareGeneration(draft, signal), signal)
}

function fit(width, height, area) {
  const ratio = Math.sqrt(area / (width * height))
  return { width: Math.floor(width * ratio), height: Math.floor(height * ratio) }
}

export function directorQuote(width, height, tool, saver = true, opus = false) {
  const limit = saver ? MP : 3 * MP - 2000
  const pixels = width * height
  if (pixels < 832 * 1216 || pixels > limit) {
    const target = fit(width, height, pixels < 832 * 1216 ? MP : limit)
    width = target.width
    height = target.height
  }
  const base = basePrice(width * height, 28)
  // Background removal is billed separately, even for active Opus subscribers.
  const cost = tool === 'bg-removal' ? 3 * base + 5 : opus && width * height <= MP ? 0 : base
  return { width, height, cost }
}

export async function prepareDirector(blob, { tool, saver, prompt = '', emotion = 'happy', defry = 0 }) {
  const bitmap = await createImageBitmap(blob)
  const { width, height } = directorQuote(bitmap.width, bitmap.height, tool, saver)
  const image = await encode(render(bitmap, width, height))
  const payload = { width, height, image, req_type: tool === 'line-art' ? 'lineart' : tool }
  if (tool === 'emotion' || tool === 'colorize') {
    payload.defry = defry
    payload.prompt = (tool === 'emotion' ? emotion + ';;' : '') + prompt.trim()
  }
  return payload
}

// Prefer a cutout with real transparent regions and visible color over a grayscale matte.
// A fully opaque PNG may also have an alpha channel (including 254/255 watermark bits).
export async function foreground(images) {
  let grayscale
  for (const blob of images) {
    const bmp = await createImageBitmap(blob)
    const { width, height } = bmp
    const ctx = render(bmp, width, height)
    const { data } = ctx.getImageData(0, 0, width, height)
    ctx.canvas.width = 0
    let clear = false, visible = false, color = false
    for (let i = 0; i < data.length; i += 4) {
      clear ||= data[i + 3] < 250
      visible ||= data[i + 3] > 200
      color ||= data[i + 3] > 0 && (data[i] !== data[i + 1] || data[i] !== data[i + 2])
      if (clear && visible && color) return blob
    }
    if (clear && visible) grayscale ??= blob
  }
  if (grayscale) return grayscale
  throw new Error('No transparent foreground in NovelAI response')
}

export async function director(token, blob, options, signal) {
  signal?.throwIfAborted()
  const payload = await prepareDirector(blob, options)
  const images = await postImages('augment-image', token, payload, signal, {saver:options.saver})
  return options.tool === 'bg-removal' && !options.saveAll ? [await foreground(images)] : images
}

export { director as augment }

export const fitsUpscale = (width, height, scale) =>
  scale === 2 && width * height * 4 <= 64 * MP && Math.max(width, height) * 2 <= 16384

function requireDouble(scale) {
  if (scale !== 2) throw new RangeError('Upscale: 2× only')
}

// The service performs one 2× pass per request, with ≤1 MP input. For larger inputs
// use overlapping tiles, cropping 16 px of context at interior edges before compositing.
function tiles(width, height) {
  if (!fitsUpscale(width, height, 2)) throw new RangeError('Upscale output: ≤64 MP, ≤16384 px per side')
  const pad = 16
  let cols = 1, rows = 1
  const extent = (size, count) => Math.ceil(size / count) + Math.min(2, count - 1) * pad
  while (extent(width, cols) * extent(height, rows) > MP) {
    if (width / cols > height / rows) cols++
    else rows++
  }
  const result = []
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const x0 = Math.floor(x * width / cols), x1 = Math.floor((x + 1) * width / cols)
      const y0 = Math.floor(y * height / rows), y1 = Math.floor((y + 1) * height / rows)
      const left = Math.max(0, x0 - pad), top = Math.max(0, y0 - pad)
      const w = Math.min(width, x1 + pad) - left, h = Math.min(height, y1 + pad) - top
      result.push({ x0, y0, x1, y1, left, top, w, h })
    }
  }
  return result
}

export function upscaleQuote(width, height, scale) {
  requireDouble(scale)
  return { width: width * 2, height: height * 2, cost: tiles(width, height).length }
}

export async function upscale(token, blob, scale, signal, onProgress) {
  requireDouble(scale)
  signal?.throwIfAborted()
  const source = await createImageBitmap(blob)
  const { width, height } = source
  let out
  try {
    signal?.throwIfAborted()
    const parts = tiles(width, height)
    if (parts.length > 1) out = canvas2d(width * 2, height * 2)
    for (const [index, part] of parts.entries()) {
      const { x0, y0, x1, y1, left, top, w, h } = part
      signal?.throwIfAborted()
      onProgress?.({ tile:index + 1, total:parts.length })
      signal?.throwIfAborted()
      const ctx = canvas2d(w, h)
      ctx.drawImage(source, left, top, w, h, 0, 0, w, h)
      const [result] = await postImages('upscale', token, {
        image:await encode(ctx), model:'nai-diffusion-5-curated', declared_blur_sigma:0
      }, signal, {width:w,height:h})
      signal?.throwIfAborted()
      const tile = await createImageBitmap(result)
      try {
        signal?.throwIfAborted()
        if (tile.width !== 2 * w || tile.height !== 2 * h) throw new Error('Invalid 2× tile size')
        if (!out) return [result]
        const dw = 2 * (x1 - x0), dh = 2 * (y1 - y0)
        out.drawImage(tile, 2 * (x0 - left), 2 * (y0 - top), dw, dh, 2 * x0, 2 * y0, dw, dh)
      } finally {
        tile.close()
      }
    }
    const result = await pngBlob(out)
    signal?.throwIfAborted()
    return [result]
  } finally {
    source.close()
    if (out) out.canvas.width = 0
  }
}

function jobInput(endpoint, payload, dimensions) {
  if (endpoint === 'upscale') return {operation:'upscale',model:payload.model,parameters:dimensions}
  if (endpoint === 'augment-image') {
    const {width,height,req_type} = payload
    return {operation:'director',model:'director',parameters:{width,height,req_type,...dimensions}}
  }
  const {width,height,steps,strength,director_reference_images = []} = payload.parameters
  return {operation:payload.action,model:payload.model.replace(/-inpainting$/,''),
    parameters:{width,height,steps,strength,ref_count:director_reference_images.length}}
}

export async function resumeRelayImages(signal) {
  return unzipImages(await claimRelayJob(signal))
}

async function postImages(endpoint, token, payload, signal, dimensions) {
  const config = getRelayConfig()
  if (config.mode === 'shang_relay') {
    return unzipImages(await relayImages(payload,jobInput(endpoint,payload,dimensions),signal))
  }
  const {url,authorization} = connection(config,token)
  const isThird = config.mode === 'third_party'
  const headers = {Authorization:authorization,'Content-Type':'application/json',Accept:'application/zip'}
  if (isThird && !globalThis.ShangAndroid) headers['X-Client-Id'] = clientId()
  const encoded = await request({
    url:url + '/ai/' + endpoint, method:'POST', thirdParty:isThird,
    headers,
    body: JSON.stringify(payload), responseType: 'base64', signal
  })
  return unzipImages(decodeBase64(encoded))
}

// Use central directory lengths: streamed ZIPs can leave local sizes blank and
// append a data descriptor. No filenames are ever used as filesystem paths.
export async function unzipImages(bytes) {
  if (bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((value,i) => bytes[i] === value)) {
    return [new Blob([bytes], { type:'image/png' })]
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u32 = at => view.getUint32(at, true)
  const u16 = at => view.getUint16(at, true)
  const invalid = () => new Error('Invalid NovelAI ZIP')
  const images = []
  let end = bytes.length - 22
  const lower = Math.max(0, end - 65535)
  while (end >= lower && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--
  if (end < lower) throw invalid()
  const count = u16(end + 10)
  let cursor = u32(end + 16)
  const decoder = new TextDecoder()
  for (let i = 0; i < count; i++) {
    if (u32(cursor) !== 0x02014b50) throw invalid()
    const method = u16(cursor + 10), size = u32(cursor + 20), plain = u32(cursor + 24)
    const local = u32(cursor + 42), nameSize = u16(cursor + 28)
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameSize))
    cursor += 46 + nameSize + u16(cursor + 30) + u16(cursor + 32)
    if (!/\.(png|webp)$/i.test(name)) continue
    if (u32(local) !== 0x04034b50 || u16(local + 8) !== method) throw invalid()
    const start = local + 30 + u16(local + 26) + u16(local + 28)
    if (start + size > end || ![0, 8].includes(method)) throw invalid()
    const webp = /\.webp$/i.test(name)
    const type = webp ? 'image/webp' : 'image/png'
    let file = new Blob([bytes.subarray(start, start + size)], { type })
    if (method === 8) {
      const stream = file.stream().pipeThrough(new DecompressionStream('deflate-raw'))
      file = await new Response(stream, { headers: { 'Content-Type': type } }).blob()
    }
    if (file.size !== plain) throw invalid()
    if (webp) {
      const bitmap = await createImageBitmap(file)
      file = await pngBlob(render(bitmap, bitmap.width, bitmap.height))
    }
    images.push(file)
  }
  if (!images.length) throw invalid()
  return images
}
