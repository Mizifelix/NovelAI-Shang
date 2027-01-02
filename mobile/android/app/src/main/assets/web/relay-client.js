import { DEFAULT_RELAY, decodeBase64, relayFailure, request } from './http.js'
import { t } from './i18n.js'

export { DEFAULT_RELAY, decodeBase64 }
const STORE = 'shang.relay.v1'
const JOB = STORE + '.lastJob'
const saved = JSON.parse(globalThis.localStorage?.getItem(STORE) || '{}')
// Pure local workbench: default to official NovelAI direct (or custom third-party).
const defaultMode = 'official'
const {mode: savedMode = defaultMode, relayUrl = DEFAULT_RELAY,
  relayRemember = true, thirdRemember = false} = saved.config || {}
const mode = savedMode === 'shang_relay' ? 'official' : savedMode
let config = {mode, relayUrl, poolMode:'auto', relayRemember, thirdRemember, thirdUrl:'', thirdToken:'',
  thirdProfiles:[], thirdActiveId:''}
let session = undefined
if (saved.config) {
  if (thirdRemember) {
    const {thirdProfiles = [], thirdActiveId, thirdUrl, thirdToken} = saved.config
    config.thirdProfiles = thirdProfiles.map(profileFields)
    if (thirdProfiles.length && thirdActiveId) activateProfile(thirdActiveId)
    else if (thirdUrl && thirdToken) storeProfile('', '', thirdUrl, thirdToken)
    else config.thirdUrl = thirdUrl || ''
  }
  // Migrate single credentials and scrub obsolete fields, including opted-out secrets.
  persist()
}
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

export function thirdBaseURL(input) {
  if (/[@\x00-\x1f\x7f]/.test(input.trim())) throw new Error(t('relayUrlError'))
  return normalizeRelayUrl(input).replace(/\/(?:ai\/(?:generate-image|augment-image|upscale)|user\/(?:subscription|data))$/i,'')
}

export function thirdKey(input) {
  const token = input.trim().replace(/^(?:Bearer\s+)+/i,'')
  if (!token || /^Bearer$/i.test(token) || /[\s:,;，；\x00-\x1f\x7f]/.test(token)) throw new Error(t('thirdKeyError'))
  return token
}

// No network or clipboard access. Collect candidates first so an ambiguous paste is atomic.
export function parseThirdPartyPaste(source) {
  const urls = new Set(), keys = new Set()
  const text = source.trim()
  function field(label,value) {
    const name = label.toLowerCase().replace(/[\s_-]/g,'').replace(/^(?:novelai|nai|openai)/,'')
    if (/^(?:url|baseurl|apibase|apibaseurl|apiurl|endpoint|apiendpoint|地址|网址|接口地址|中转(?:站)?地址|自定义服务地址|兼容地址|api地址|服务器地址)$/.test(name)) {
      urls.add(thirdBaseURL(value))
    } else if (/^(?:key|apikey|token|apitoken|authorization|密钥|api密钥|令牌)$/.test(name)) {
      keys.add(thirdKey(value))
    }
  }
  if (text.startsWith('{') || text.startsWith('[')) {
    // Validate JSON, then read string pairs without silently discarding duplicate keys.
    try { JSON.parse(text) } catch { throw new Error(t('thirdParseError')) }
    for (const [,name,value] of text.matchAll(/("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*")/g)) {
      field(JSON.parse(name),JSON.parse(value))
    }
  } else {
    if (/^[a-z0-9._~+/-]+={1,2}$/i.test(text)) return {url:undefined,token:thirdKey(text)}
    const lines = text.replace(/(^|[ \t])#.*$/gm,'')
    const rest = lines.replace(/(?:^|[\s,;，；])(?:export\s+)?(?!https?:)([\w\u4e00-\u9fff-]+(?: +(?:url|key|token|地址))?)\s*[:：=]\s*["']?((?:Bearer[ \t]+)*[^\s"',;，；]+)["']?/gi,
      (_,name,value) => { field(name,value); return ' ' })
    for (const word of rest.replace(/\bBearer[ \t]+/ig,'').split(/[\s,;，；]+/)) {
      if (/^https?:\/\//i.test(word)) urls.add(thirdBaseURL(word))
      else if (word && word !== '/' && /^[a-z0-9._~+/=-]+$/i.test(word)) keys.add(thirdKey(word))
    }
  }
  if (urls.size > 1 || keys.size > 1) throw new Error(t('thirdAmbiguous'))
  if (!urls.size && !keys.size) throw new Error(t('thirdParseError'))
  return {url:[...urls][0],token:[...keys][0]}
}

function profileFields({id,name,url,token}) {
  return {id,name,url,token}
}

function persist() {
  const {mode,relayUrl,poolMode,relayRemember,thirdRemember,thirdUrl,thirdToken,thirdProfiles,thirdActiveId} = config
  const fields = {mode,relayUrl,poolMode,relayRemember,thirdRemember}
  if (thirdRemember) {
    fields.thirdUrl = thirdUrl
    fields.thirdToken = thirdToken
    fields.thirdActiveId = thirdActiveId
    fields.thirdProfiles = thirdProfiles.map(profileFields)
  }
  const data = {config:fields}
  if (relayRemember && session) {
    const {base,uid,access,refresh,expires} = session
    data.session = {base,uid,access,refresh,expires}
  }
  localStorage.setItem(STORE,JSON.stringify(data))
}

export function getRelayConfig() {
  return {...config,thirdProfiles:config.thirdProfiles.map(profileFields),
    remember:config.mode === 'third_party' ? config.thirdRemember : config.relayRemember}
}

function activateProfile(id) {
  const profile = config.thirdProfiles.find(row => row.id === id)
  if (!profile) throw new Error(t('badRequest'))
  config.thirdActiveId = id
  config.thirdUrl = profile.url
  config.thirdToken = profile.token
}

function storeProfile(id,name,input,key) {
  const url = thirdBaseURL(input), token = thirdKey(key)
  const profile = {id:id || crypto.randomUUID(),name:name.trim() || new URL(url).host,url,token}
  if (id) {
    const index = config.thirdProfiles.findIndex(row => row.id === id)
    if (index === -1) throw new Error(t('badRequest'))
    config.thirdProfiles[index] = profile
  } else config.thirdProfiles.push(profile)
  activateProfile(profile.id)
}

export function saveThirdProfile({id,name,url,token},remember) {
  storeProfile(id,name,url,token)
  config.thirdRemember = remember
  persist()
}

export function switchThirdProfile(id) {
  activateProfile(id)
  persist()
}

export function deleteThirdProfile(id) {
  if (id === config.thirdActiveId && config.mode === 'third_party') throw new Error(t('thirdActiveError'))
  config.thirdProfiles = config.thirdProfiles.filter(row => row.id !== id)
  if (id === config.thirdActiveId) config.thirdActiveId = config.thirdUrl = config.thirdToken = ''
  persist()
}

export function saveRelayConfig({ mode = config.mode, thirdUrl, thirdToken,
  relayUrl = config.relayUrl, remember }) {
  if (!['official','third_party','shang_relay'].includes(mode)) {
    throw new Error(t('badRequest'))
  }
  relayUrl = normalizeRelayUrl(relayUrl.trim() || DEFAULT_RELAY)
  if (thirdUrl !== undefined || thirdToken !== undefined) {
    const url = thirdUrl === undefined ? config.thirdUrl : thirdUrl.trim() && thirdBaseURL(thirdUrl)
    const key = thirdToken?.trim() ?? (url === config.thirdUrl ? config.thirdToken : '')
    if (url && key) {
      const current = config.thirdProfiles.find(row => row.id === config.thirdActiveId && row.url === url)
      storeProfile(current?.id,current?.name || '',url,key)
    } else {
      config.thirdActiveId = config.thirdToken = ''
      config.thirdUrl = url
    }
  }
  if (relayUrl !== config.relayUrl) session = undefined
  Object.assign(config,{mode,relayUrl})
  if (remember !== undefined && mode === 'third_party') config.thirdRemember = remember
  if (remember !== undefined && mode === 'shang_relay') config.relayRemember = remember
  persist()
  return getRelayConfig()
}

export const hasRelaySession = () => !!session
export async function portalTicket(signal) {
  const owner = session
  if (!owner || owner.base !== DEFAULT_RELAY || config.relayUrl !== DEFAULT_RELAY) throw invalid()
  const result = await api('account/portal-ticket',signal,{},owner)
  checkSession(owner)
  if (typeof result?.ticket !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(result.ticket)) throw invalid()
  return result.ticket
}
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
  // Reuse the device that just completed verified email registration under either login alias.
  if (register && credentials.email) {
    const alias = STORE + '.device:' + base + ':' + credentials.email.trim().toLowerCase()
    localStorage.setItem(alias,JSON.stringify(identity))
  }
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
  createKey(name,signal,credit_limit = 0,daily_credit_limit = 0) {
    if (!name.trim() || !credits(credit_limit) || !credits(daily_credit_limit)) throw new Error(t('badRequest'))
    return api('api-keys',signal,{name,credit_limit,daily_credit_limit})
  },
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
  const input = {...metadata,pool_mode:'auto'}
  const quote = await api('jobs/quote',signal,input,owner)
  const {quoted_credits,pool_mode} = quote
  if (!Number.isSafeInteger(quoted_credits) || quoted_credits < 0 || !['auto','economy','paid'].includes(pool_mode)) throw invalid()
  if (!await approve({quoted_credits,pool_mode,operation:input.operation},signal)) throw cancelled()
  const data = await resolveAssets(owner,payload,signal)
  const result = await api('jobs',signal,{...input,...data,
    idempotency_key:crypto.randomUUID(),max_approved_credits:quoted_credits},owner)
  const job = id(result.job_id)
  localStorage.setItem(JOB,JSON.stringify({base:owner.base,uid:owner.uid,job}))
  return claimRelayJob(signal,job,owner)
}
