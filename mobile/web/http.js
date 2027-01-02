import { t } from './i18n.js'

export const DEFAULT_RELAY = 'https://nai.shangworlds.com'
const pending = new Map()
let serial = 0

if (typeof window !== 'undefined') {
  window.__shangHttpCallback = (id, json) => {
    const task = pending.get(id)
    if (!task) return // cancellation can race a completed request
    pending.delete(id)
    try {
      task.resolve(JSON.parse(json))
    } catch (error) {
      task.reject(error)
    }
  }
}

function nativeRequest(payload, signal) {
  const id = String(++serial)
  const cancel = () => {
    pending.get(id)?.reject(signal.reason)
    pending.delete(id)
    window.ShangAndroid.cancelRequest(id)
  }
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    signal?.addEventListener('abort', cancel, {once:true})
    window.ShangAndroid.httpRequest(id, JSON.stringify(payload))
  }).finally(() => {
    signal?.removeEventListener('abort', cancel)
    pending.delete(id)
  })
}

export function asDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export async function base64(blob) {
  return (await asDataUrl(blob)).split(',')[1]
}

export function decodeBase64(encoded) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded)
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

const networkHints = {
  offline:'offline', timeout:'connectTimeout', dns:'dnsFailed', ssl:'sslFailed',
  refused:'refused', io:'disconnected'
}
// Also recognize older bridge callbacks. Do not display native messages or URLs.
function networkError(url, kind, diagnostic, thirdParty = false) {
  const {hostname} = new URL(url)
  const host = !thirdParty && hostname === new URL(DEFAULT_RELAY).hostname ? t('shang_relay') : hostname
  if (globalThis.navigator?.onLine === false) kind = 'offline'
  if (!Object.hasOwn(networkHints,kind)) {
    if (/timeout|timed ?out/i.test(diagnostic)) kind = 'timeout'
    else if (/UnknownHost|ENOTFOUND|EAI_AGAIN/i.test(diagnostic)) kind = 'dns'
    else if (/SSL|certificate|TLS/i.test(diagnostic)) kind = 'ssl'
    else if (/ConnectException|ECONNREFUSED/i.test(diagnostic)) kind = 'refused'
    else if (/offline|ENETUNREACH/i.test(diagnostic)) kind = 'offline'
    else kind = 'io'
  }
  let message = t(networkHints[kind]).replace('{host}',host)
  if (thirdParty && kind === 'dns') message += '（若开启了代理/梯子 Fake-IP，请将该域名设为直连或关闭代理后重试）'
  return Object.assign(new Error(message),{errorKind:kind,host})
}

// Treat server text as untrusted: even "message" may echo passwords, prompts or headers.
const relayHints = {
  INVALID_EMAIL:'relayEmailInvalid', EMAIL_DOMAIN_NOT_ALLOWED:'relayEmailInvalid',
  MAIL_NOT_CONFIGURED:'relayMailNotConfigured', RESEND_NOT_CONFIGURED:'relayMailNotConfigured',
  MAIL_FAILED:'relayMailFailed',
  OTP_INVALID:'relayOtpInvalid', OTP_EXPIRED:'relayOtpInvalid', OTP_LOCKED:'relayOtpInvalid',
  OTP_COOLDOWN:'limited', OTP_EMAIL_LIMIT:'limited', OTP_IP_LIMIT:'limited',
  USERNAME_TAKEN:'relayTaken', EMAIL_ALREADY_REGISTERED:'relayTaken', WEAK_PASSWORD:'relayWeakPassword',
  DEVICE_LIMIT:'relayDeviceLimit', DEVICE_IN_USE:'relayDeviceLimit', LOGIN_FAILED:'relayLoginFailed',
  TOKEN_EXPIRED:'relaySession', INVALID_TOKEN:'relaySession', SESSION_REVOKED:'relaySession',
  DEVICE_REVOKED:'relaySession', AUTH_REQUIRED:'relaySession', INSUFFICIENT_CREDITS:'insufficient',
  USER_BLOCKED:'forbidden', RATE_LIMITED:'limited', DAILY_QUOTA_EXCEEDED:'relayRestricted',
  POLICY_MAX_TILES:'relayRestricted', POLICY_MAX_PIXELS:'editPixels', POLICY_MAX_STEPS:'editStepLimit',
  INSUFFICIENT_SEAT_ANLAS:'editSeatBalance', UNSUPPORTED_COMBO:'inpaintRef',
  POLICY_MAX_REFS:'relayRestricted', API_KEY_LIMIT:'relayKeyLimit', PROOF_NOT_ALLOWED:'relayNoProof',
  REGISTRATION_DISABLED:'relayUnavailable', CDK_DISABLED:'relayUnavailable', BAD_OTA_SIGNATURE:'otaBadSignature',
  NO_PAID_CONNECTION:'busyServer', DISPATCH_UNAVAILABLE:'busyServer', UPSTREAM_429:'limited',
  ECONOMY_POOL_EXHAUSTED:'relayPoolEmpty', APPROVAL_REQUIRED:'relayApproval', EXPLICIT_PAID_REQUIRED:'relayApproval',
  TRIAL_RESTRICTED:'relayRestricted', CREDIT_SCOPE_RESTRICTED:'relayRestricted', ECONOMY_ONLY:'relayRestricted',
  ARTIFACT_EXPIRED:'relayExpired', JOB_NOT_FOUND:'relayExpired', DOWNLOAD_BUDGET_EXCEEDED:'relayExpired',
  INVALID_CDK:'relayCdkInvalid', CDK_INVALID_OR_USED:'relayCdkInvalid', CDK_NOT_FOUND:'relayCdkInvalid',
  PAYMENT_NOT_CONFIGURED:'relayUnavailable', NOT_FOUND:'relayUnavailable'
}

export function relayFailure(code) {
  const known = typeof code === 'string' && Object.hasOwn(relayHints,code)
  return new Error(t(known ? relayHints[code] : 'relayJobFailed'))
}

function httpError({ status, body }, { url, headers, thirdParty }) {
  // A saved third-party endpoint is never an official account, even on the official domain.
  if (thirdParty) {
    const hint = {401:'unauthorized',403:'forbidden',429:'limited'}[status] ||
      (status >= 500 ? 'busyServer' : 'httpFailed')
    return Object.assign(new Error(t(hint) + ' (' + status + ')'), {status})
  }
  if (url.startsWith(DEFAULT_RELAY + '/v1/sync/')) {
    const styles = url.endsWith('/styles')
    const hint = {
      400:styles ? 'syncBadStyles' : url.endsWith('/register') ? 'syncBadRegistration' : 'relayLoginFailed',
      401:styles ? 'syncSession' : 'relayLoginFailed', 403:'syncSession',
      404:'syncUnavailable', 409:'syncTaken', 412:'syncConflict', 429:'limited'
    }[status]
    if (hint) return Object.assign(new Error(t(hint) + ' (' + status + ')'), {status,syncHint:hint})
  }
  const novel = url.startsWith('https://image.novelai.net/')
  let hint = {
    400:'badRequest', 401:novel ? 'novelToken' : 'unauthorized', 402:novel ? 'novelCredit' : 'insufficient',
    403:'forbidden', 404:'unknownModel', 405:'badRequest', 407:'proxyAuth', 408:'timeout', 413:'payloadTooLarge',
    422:'badRequest', 429:'limited', 504:'timeout'
  }[status] || (status >= 500 ? novel ? 'novelBusy' : 'busyServer' : 'httpFailed')
  if (/\/v1\/(?:auth|account|assets|jobs|products|payments|cdk|api-keys|artists|ota)(?:[/?]|$)/.test(url)) {
    let reply
    try {
      reply = JSON.parse(body)
    } catch {
      // A reverse proxy can return HTML, notably when mail delivery is unavailable.
    }
    const code = [reply?.error, reply?.message].find(value => typeof value === 'string' && Object.hasOwn(relayHints,value))
    if (code) hint = relayHints[code]
    else if (status === 404) hint = 'relayUnavailable'
    else if (status === 401) hint = 'relaySession'
    else if (url.endsWith('/cdk/redeem') && [400,409,410].includes(status)) hint = 'relayCdkInvalid'
    else if (status === 503 && url.endsWith('/auth/email/otp')) hint = 'relayOtpDisabled'
    return Object.assign(new Error(t(hint) + ' (' + status + ')'), {status, code})
  }
  const parts = [t(hint) + ' (' + status + ')']
  // Only the official API's JSON message is eligible for display.
  if (novel) {
    let message
    try {
      message = JSON.parse(body)?.message
    } catch {
      // A proxy may send HTML instead of an API error. Keep the localized status.
      return Object.assign(new Error(parts[0]), {status})
    }
    const token = headers?.Authorization?.replace(/^Bearer\s+/i, '')
    if (token && typeof message === 'string' && message.trim()) {
      const clean = message.replaceAll(token,'[Token]').replace(/Bearer\s+[^\s,;]+/gi,'[Token]')
      if (!/authorization|api[-_ ]?key|cookie|sk[-]shang-|https?:\/\//i.test(clean)) parts.push(clean.slice(0,400))
    }
  }
  return Object.assign(new Error(parts.join(' · ')), { status })
}

const PROBE_LIMIT = 256 * 1024
const probeError = hint => Object.assign(new Error(t(hint)),{status:200,html:hint === 'thirdHtml'})

// Limit decoded bytes as they arrive, including compressed and chunked responses.
async function readProbe(res) {
  const length = res.headers.get('Content-Length')
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > PROBE_LIMIT)) {
    res.body?.cancel()
    throw probeError('thirdTooLarge')
  }
  if (!res.body) throw probeError('invalidReply')
  const reader = res.body.getReader()
  const bytes = new Uint8Array(PROBE_LIMIT)
  let count = 0
  for (;;) {
    const {value,done} = await reader.read()
    if (done) break
    if (count + value.byteLength > PROBE_LIMIT) {
      reader.cancel()
      throw probeError('thirdTooLarge')
    }
    bytes.set(value,count)
    count += value.byteLength
  }
  if (length !== null && !res.headers.has('Content-Encoding') && Number(length) !== count) {
    throw probeError('invalidReply')
  }
  try {
    return new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,count))
  } catch {
    throw probeError('invalidReply')
  }
}

export async function request({ signal, ...payload }) {
  signal?.throwIfAborted()
  const probe = payload.thirdParty && payload.method === 'GET'
  let response
  if (globalThis.ShangAndroid) {
    response = await nativeRequest(payload, signal)
    if (probe && response.errorKind === 'tooLarge') throw probeError('thirdTooLarge')
    if (response.error) throw networkError(payload.url,response.errorKind,response.error,!!payload.thirdParty)
    if (probe && response.status === 200 && new TextEncoder().encode(response.body).length > PROBE_LIMIT) {
      throw probeError('thirdTooLarge')
    }
  } else {
    const { url, method, headers, body, bodyBase64, responseType } = payload
    try {
      const res = await fetch(url, {
        method, headers, signal, credentials:'omit', redirect:'error',
        body: bodyBase64 === undefined ? body : decodeBase64(bodyBase64)
      })
      if (payload.thirdParty && res.status !== 200) {
        res.body?.cancel()
        throw httpError(res,payload)
      }
      response = {
        status:res.status, headers:res.headers,
        body:probe ? await readProbe(res) :
          res.ok && responseType === 'base64' ? await base64(await res.blob()) : await res.text()
      }
    } catch (error) {
      signal?.throwIfAborted()
      if (error.name === 'AbortError' || error.status) throw error
      throw networkError(url,null,error.cause?.code || error.name,!!payload.thirdParty)
    }
  }
  signal?.throwIfAborted()
  if (payload.thirdParty ? response.status !== 200 : response.status < 200 || response.status >= 300) {
    throw httpError(response, payload)
  }
  if (probe && (/html/i.test(new Headers(response.headers).get('Content-Type')) || /^\s*</.test(response.body))) {
    throw probeError('thirdHtml')
  }
  return response.body
}
