import { decodeBase64, relayFailure, request } from './http.js'
import { t } from './i18n.js'

export { decodeBase64 }
export const DEFAULT_RELAY = 'https://nai.shangworlds.com'
const STORE = 'shang.relay.v1'
const JOB = STORE + '.lastJob'
const saved = JSON.parse(globalThis.localStorage?.getItem(STORE) || '{}')
// A pre-channel installation with a saved NovelAI token is already connected.
const defaultMode = globalThis.localStorage && !localStorage.getItem('nai') ? 'shang_relay' : 'official'
let config = {
  mode:defaultMode, thirdUrl:'', thirdToken:'', thirdRemember:false,
  relayUrl:DEFAULT_RELAY, poolMode:'economy', relayRemember:true, ...saved.config
}
let session = saved.session
const invalid = () => new Error(t('invalidReply'))
const cancelled = () => new DOMException('', 'AbortError')

export function normalizeRelayUrl(input) {
  const text = input.trim()
  let url
  try {
    url = new URL(text)
  } catch {
    throw new Error(t('relayUrlError'))
  }
  if (!/^https:\/\/[^/]/i.test(text) || /[\\?#\s]/.test(text) || url.username || url.password) {
    throw new Error(t('relayUrlError'))
  }
  return url.href.replace(/\/+$/, '')
}

export function paymentUrl(input) {
  const url = new URL(input)
  if (url.protocol !== 'https:' || url.username || url.password) throw invalid()
  // Keep signed checkout parameters, but never forward an echoed relay session.
  const decoded = decodeURIComponent(url.href)
  if (session && [session.access,session.refresh].some(token => url.href.includes(token) || decoded.includes(token))) {
    throw invalid()
  }
  return url.href
}

function persist() {
  localStorage.setItem(STORE, JSON.stringify({
    config:{...config,thirdToken:config.thirdRemember ? config.thirdToken : ''},
    session:config.relayRemember ? session : undefined
  }))
}

export function getRelayConfig() {
  return {...config,remember:config.mode === 'third_party' ? config.thirdRemember : config.relayRemember}
}

export function saveRelayConfig({ mode = config.mode, thirdUrl = config.thirdUrl, thirdToken,
  relayUrl = config.relayUrl, poolMode = config.poolMode, remember }) {
  if (!['official','third_party','shang_relay'].includes(mode) || !['economy','paid'].includes(poolMode)) {
    throw new Error(t('badRequest'))
  }
  thirdUrl = thirdUrl.trim() && normalizeRelayUrl(thirdUrl)
  relayUrl = normalizeRelayUrl(relayUrl)
  if (relayUrl !== config.relayUrl) session = undefined
  config = {
    mode, thirdUrl, relayUrl, poolMode,
    thirdToken:thirdToken?.trim() ?? (thirdUrl === config.thirdUrl ? config.thirdToken : ''),
    thirdRemember:mode === 'third_party' && remember !== undefined ? remember : config.thirdRemember,
    relayRemember:mode === 'shang_relay' && remember !== undefined ? remember : config.relayRemember
  }
  persist()
  return getRelayConfig()
}

export const hasRelaySession = () => !!session
export function logoutRelay() {
  session = undefined
  persist()
}

function parseReply(text) {
  if (!text) return null // A successful PUT or revocation can return 204.
  try {
    return JSON.parse(text)
  } catch {
    throw invalid()
  }
}

async function json(base, path, signal, data, token, idempotencyKey) {
  const headers = {Accept:'application/json'}
  if (token) headers.Authorization = 'Bearer ' + token
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
  const init = data === undefined ? {method:'GET'} : {method:'POST',body:JSON.stringify(data)}
  if (init.body) headers['Content-Type'] = 'application/json'
  return parseReply(await request({url:base + '/v1/' + path, ...init, headers, responseType:'text', signal}))
}

// Relay uses a device public key as registration metadata, not the NovelAI token.
async function device(base, username = '') {
  const acct = username.trim().toLowerCase()
  const key = STORE + '.device:' + base + (acct ? ':' + acct : '')
  const existing = localStorage.getItem(key)
  if (existing) return JSON.parse(existing)
  const pair = await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify'])
  const bytes = new Uint8Array(await crypto.subtle.exportKey('spki',pair.publicKey))
  const identity = {device_id:crypto.randomUUID(),platform:'android',device_public_key:btoa(String.fromCharCode(...bytes))}
  localStorage.setItem(key,JSON.stringify(identity))
  return identity
}

function tokens(reply) {
  if (!reply?.access_token || !reply.refresh_token) throw invalid()
  return {access:reply.access_token, refresh:reply.refresh_token,
    expires:reply.expires_in ? Date.now() + reply.expires_in * 1000 : null}
}

async function signIn(credentials, register, signal) {
  signal?.throwIfAborted()
  const base = config.relayUrl
  const previous = session
  const identity = await device(base, credentials.username || '')
  const login = () => json(base,'auth/login',signal,{...identity,
    username:credentials.username, password:credentials.password})
  let result = register ? await json(base,'auth/email/register',signal,{...identity,...credentials}) : await login()
  if (register && !result?.access_token) result = await login()
  const auth = tokens(result)
  const uid = result.user_id ?? await digest(new TextEncoder().encode(credentials.username))
  signal?.throwIfAborted()
  if (base !== config.relayUrl || previous !== session) throw cancelled()
  session = {base,uid,...auth}
  persist()
  return result
}

function checkSession(owner) {
  if (!owner || owner !== session || owner.base !== config.relayUrl) throw new Error(t('relaySession'))
}

// Concurrent startup, wallet and generation requests share a single token rotation.
const renewals = new WeakMap()
async function renew(owner, signal) {
  checkSession(owner)
  signal?.throwIfAborted()
  if (!renewals.has(owner)) {
    const controller = new AbortController()
    const change = json(owner.base,'auth/refresh',controller.signal,{refresh_token:owner.refresh})
      .then(reply => {
        checkSession(owner)
        Object.assign(owner,tokens(reply))
        persist()
      },error => {
        if (owner === session && [401,403].includes(error.status)) logoutRelay()
        throw error
      }).finally(() => renewals.delete(owner))
    renewals.set(owner,{change,controller,waiters:0})
  }
  const task = renewals.get(owner)
  task.waiters++
  let cancel
  try {
    await new Promise((resolve,reject) => {
      cancel = () => reject(signal.reason)
      signal?.addEventListener('abort',cancel,{once:true})
      task.change.then(resolve,reject)
    })
  } finally {
    signal?.removeEventListener('abort',cancel)
    if (!--task.waiters && renewals.has(owner)) task.controller.abort()
  }
}

async function authorized(owner, signal, send) {
  signal?.throwIfAborted()
  checkSession(owner)
  const expiring = owner.expires && owner.expires <= Date.now() + 15000
  if (expiring) await renew(owner,signal)
  const sent = owner.access
  let result
  try {
    result = await send(sent)
  } catch (error) {
    // Only an explicit authorization rejection is safe to replay. Never retry a failed POST on I/O errors.
    if (owner === session && ['SESSION_REVOKED','DEVICE_REVOKED','USER_BLOCKED'].includes(error.code)) logoutRelay()
    if (error.status !== 401 || expiring) throw error
    checkSession(owner)
    if (sent === owner.access) await renew(owner,signal)
    result = await send(owner.access)
  }
  checkSession(owner)
  return result
}

function api(path, signal, data, owner = session) {
  return authorized(owner,signal,token => json(owner.base,path,signal,data,token))
}

const credits = value => Number.isSafeInteger(value) && value >= 0
const positiveLimit = value => Number.isSafeInteger(value) && value > 0

// Studio offers Full and Curated, not the separately priced V5 Medium.
export function economyEstimates(rates, points) {
  const estimates = []
  for (const [label,pattern] of [['V4.5',/^V4\.5(?:\s+Full\b|$)/i],['V5',/^V5(?:\s+Full\b|$)/i]]) {
    const rate = rates.find(row => pattern.test(row.name))
    if (positiveLimit(rate?.credits)) estimates.push(label + ' ~' + Math.floor(points / rate.credits))
  }
  return estimates.join(' · ')
}

function creditRange(range) {
  const [low,high] = Array.isArray(range) ? range : [range?.min,range?.max]
  if (!credits(low) || !credits(high) || high < low) throw invalid()
  return [low,high]
}

function hostedModels(config) {
  if (!Array.isArray(config.models)) throw invalid()
  const available = config.models.filter(model => model?.enabled !== false)
  if (!available.length) throw invalid()
  const ids = new Set()
  return available.map(entry => {
    const model = typeof entry === 'string' ? {id:entry} : entry
    const id = model?.id ?? model?.model
    const limit = model?.max_output_tokens ?? config.max_output_tokens
    if (typeof id !== 'string' || !id.trim() || ids.has(id) || !positiveLimit(limit)) throw invalid()
    const label = model.label || model.display_name || model.name || id
    if (typeof label !== 'string') throw invalid()
    ids.add(id)
    const allowed = (model.thinking_allowed ?? config.thinking_allowed) === true && config.thinking_allowed !== false
    const range = creditRange(model.typical_range_credits ?? config.typical_range_credits)
    const thinkingRange = model.thinking_range_credits ?? model.thinking_typical_range_credits ?? config.thinking_range_credits
    return {...model,id,label,max_output_tokens:limit,thinking_allowed:allowed,typical_range_credits:range,
      thinking_range_credits:allowed && thinkingRange != null ? creditRange(thinkingRange) : range}
  })
}

// Keep the same body and key across the one permitted authorization replay.
async function aiPost(path,{action,text,draft,mode,model,thinking,max_output_tokens,language,max_approved_credits},signal) {
  const owner = session
  const data = {action,text,draft,mode,model,thinking,max_output_tokens}
  let key
  if (path === 'ai/chat') {
    if (!positiveLimit(max_approved_credits)) throw invalid()
    Object.assign(data,{language,max_approved_credits})
    key = crypto.randomUUID()
  }
  try {
    return await authorized(owner,signal,token => json(owner.base,path,signal,data,token,key))
  } catch (error) {
    if (error.status === 402) error.message = t('hostedInsufficient')
    throw error
  }
}

function id(value) {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) throw invalid()
  return value
}

export const relay = {
  otp:(email,signal) => json(config.relayUrl,'auth/email/otp',signal,{email}),
  login:(credentials,signal) => signIn(credentials,false,signal),
  register:(credentials,signal) => signIn(credentials,true,signal),
  summary:signal => api('account/summary',signal),
  async aiConfig(signal) {
    const result = await api('ai/config',signal)
    if (typeof result?.enabled !== 'boolean') throw invalid()
    if (!result.enabled) return result
    if (!credits(result.ai_paid_credits)) throw invalid()
    if (result.models === undefined && !positiveLimit(result.max_output_tokens)) throw invalid()
    if (result.models === undefined || result.typical_range_credits !== undefined) {
      result.typical_range_credits = creditRange(result.typical_range_credits)
    }
    if (result.models !== undefined) result.models = hostedModels(result)
    return result
  },
  async aiQuote(input,signal) {
    const quote = await aiPost('ai/quote',input,signal)
    if (typeof quote?.eligible !== 'boolean' || !credits(quote.ai_paid_credits) ||
        (quote.eligible && !positiveLimit(quote.max_credits))) throw invalid()
    return quote
  },
  async aiChat(input,signal) {
    const result = await aiPost('ai/chat',input,signal)
    const billing = result?.billing
    if (typeof result?.content !== 'string' || !credits(billing?.charged_credits) ||
        billing.charged_credits > input.max_approved_credits || !credits(billing.paid_balance_after)) throw invalid()
    return result
  },
  products:signal => json(config.relayUrl,'products',signal),
  async pricing(signal) {
    const result = await json(config.relayUrl,'pricing',signal)
    if (!Array.isArray(result?.rates)) throw invalid()
    return result
  },
  createOrder({sku,channel},signal) {
    if (!['manual','epay','afdian'].includes(channel)) throw new Error(t('badRequest'))
    return api('payments/orders',signal,{sku,channel})
  },
  orders:signal => api('payments/orders',signal),
  async checkOrder(orderId,signal) {
    const result = await api('payments/orders/' + id(orderId) + '/check',signal,{})
    if (typeof result?.paid !== 'boolean' || (result.order_id != null && result.order_id !== orderId) ||
        (result.granted_credits != null && !credits(result.granted_credits))) throw invalid()
    return result
  },
  proof:(orderId,proof,signal) => api('payments/orders/' + id(orderId) + '/proof',signal,proof),
  redeem:(code,signal) => api('cdk/redeem',signal,{code}),
  keys:signal => api('api-keys',signal),
  createKey:(name,signal,credit_limit = 0) => api('api-keys',signal,{name,credit_limit}),
  revokeKey:(keyId,signal) => api('api-keys/' + id(keyId) + '/revoke',signal,{}),
  artists:(since,signal) => json(config.relayUrl,'artists/sync?since=' + encodeURIComponent(since),signal)
}

async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2,'0')).join('')
}

// Only the PNG fields emitted by prepareGeneration, prepareDirector and upscale are assets.
// Never infer binary data by inspecting prompts. Keep just one decoded image live at a time.
async function resolveAssets(owner, payload, signal) {
  const fields = payload.parameters || payload
  const images = new Set([fields.image,fields.mask,...(fields.director_reference_images || [])].filter(Boolean))
  if (!images.size) return {upstream_payload:payload,asset_ids:[]}
  const byHash = new Map(), byImage = new Map()
  for (const image of images) {
    signal?.throwIfAborted()
    const bytes = decodeBase64(image)
    const sha256 = await digest(bytes)
    byHash.set(sha256,{image,meta:{sha256,size:bytes.length,mime:'image/png'}})
    byImage.set(image,sha256)
  }
  const assets = Array.from(byHash.values(),entry => entry.meta)
  const reply = await api('assets/resolve',signal,{assets},owner)
  if (!Array.isArray(reply?.assets) || reply.assets.length !== assets.length) throw invalid()
  const ids = new Map()
  for (const [index,item] of reply.assets.entries()) {
    const hash = item.sha256 ?? assets[index].sha256
    if (!byHash.has(hash) || ids.has(hash)) throw invalid()
    const asset = id(item.asset_id)
    if (item.status === 'upload_required' || item.upload_required) {
      await authorized(owner,signal,token => request({
        method:'PUT',url:owner.base + '/v1/assets/' + asset,
        headers:{Authorization:'Bearer ' + token,'Content-Type':'image/png'},
        bodyBase64:byHash.get(hash).image, responseType:'text',signal
      }))
    } else if (item.status !== 'ready' && item.upload_required !== false) throw invalid()
    ids.set(hash,asset)
  }
  const ref = image => ({$asset:ids.get(byImage.get(image))})
  const clean = {...fields}
  if (fields.image) clean.image = ref(fields.image)
  if (fields.mask) clean.mask = ref(fields.mask)
  if (fields.director_reference_images) clean.director_reference_images = fields.director_reference_images.map(ref)
  return {upstream_payload:payload.parameters ? {...payload,parameters:clean} : clean,
    asset_ids:assets.map(item => ids.get(item.sha256))}
}

export function lastRelayJob() {
  const last = JSON.parse(localStorage.getItem(JOB) || 'null')
  return last && session && last.base === session.base && last.uid === session.uid ? last.job : ''
}

function wait(signal) {
  return new Promise((resolve,reject) => {
    const cancel = () => { clearTimeout(timer); reject(signal.reason) }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort',cancel)
      resolve()
    },1200)
    signal?.addEventListener('abort',cancel,{once:true})
  })
}

export async function claimRelayJob(signal, job = lastRelayJob(), owner = session) {
  const path = 'jobs/' + id(job)
  for (;;) {
    const state = await api(path,signal,undefined,owner)
    if (state.claim_token) {
      const encoded = await request({
        method:'GET',url:owner.base + '/v1/' + path + '/result',
        headers:{'X-Claim-Token':state.claim_token},responseType:'base64',signal
      })
      const bytes = decodeBase64(encoded)
      if ((state.bytes && state.bytes !== bytes.length) || (state.sha256 && state.sha256 !== await digest(bytes))) {
        throw invalid()
      }
      checkSession(owner)
      signal?.throwIfAborted()
      return bytes
    }
    const status = state.status.toUpperCase()
    if (['SETTLED','EXPIRED','SUCCESS','COMPLETED'].includes(status)) throw new Error(t('relayExpired'))
    if (!['QUEUED','PENDING','RUNNING','RESERVED','BACKLOG','DISPATCHED'].includes(status)) {
      throw relayFailure(state.error_code)
    }
    signal?.throwIfAborted()
    await wait(signal)
  }
}

let approve
export function setQuoteApproval(handler) {
  approve = handler
}

export async function relayImages(payload, metadata, signal) {
  if (!approve) throw new Error(t('relayApproval'))
  const owner = session
  const input = {...metadata,pool_mode:config.poolMode}
  const quote = await api('jobs/quote',signal,input,owner)
  const {quoted_credits,pool_mode} = quote
  if (!Number.isSafeInteger(quoted_credits) || quoted_credits < 0 || !['economy','paid'].includes(pool_mode)) throw invalid()
  if (!await approve({quoted_credits,pool_mode,operation:input.operation},signal)) throw cancelled()
  const data = await resolveAssets(owner,payload,signal)
  const result = await api('jobs',signal,{...input,...data,pool_mode,
    idempotency_key:crypto.randomUUID(),max_approved_credits:quoted_credits},owner)
  const job = id(result.job_id)
  localStorage.setItem(JOB,JSON.stringify({base:owner.base,uid:owner.uid,job}))
  return claimRelayJob(signal,job,owner)
}
