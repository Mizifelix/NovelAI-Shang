import { t } from './i18n.js'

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

const networkHints = {
  offline:'offline', timeout:'connectTimeout', dns:'dnsFailed', ssl:'sslFailed',
  refused:'refused', io:'disconnected'
}
// Also recognize older bridge callbacks. Do not display native messages or URLs.
function networkError(url, kind, diagnostic) {
  const host = new URL(url).hostname
  if (globalThis.navigator?.onLine === false) kind = 'offline'
  if (!Object.hasOwn(networkHints,kind)) {
    if (/timeout|timed ?out/i.test(diagnostic)) kind = 'timeout'
    else if (/UnknownHost|ENOTFOUND|EAI_AGAIN/i.test(diagnostic)) kind = 'dns'
    else if (/SSL|certificate|TLS/i.test(diagnostic)) kind = 'ssl'
    else if (/ConnectException|ECONNREFUSED/i.test(diagnostic)) kind = 'refused'
    else if (/offline|ENETUNREACH/i.test(diagnostic)) kind = 'offline'
    else kind = 'io'
  }
  const message = t(networkHints[kind]).replace('{host}',host)
  return Object.assign(new Error(message),{errorKind:kind,host})
}

function httpError({ status, body }, { url, headers }) {
  const novel = url.startsWith('https://image.novelai.net/')
  const hint = {
    400:'badRequest', 401:novel ? 'novelToken' : 'unauthorized', 402:novel ? 'novelCredit' : 'insufficient',
    403:'forbidden', 404:'unknownModel', 405:'badRequest', 407:'proxyAuth', 408:'timeout', 413:'payloadTooLarge',
    422:'badRequest', 429:'limited', 504:'timeout'
  }[status] || (status >= 500 ? novel ? 'novelBusy' : 'busyServer' : 'httpFailed')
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
    if (typeof message === 'string' && message.trim()) {
      const token = headers.Authorization.replace(/^Bearer\s+/i, '')
      const clean = message.replaceAll(token,'[Token]').replace(/Bearer\s+[^\s,;]+/gi,'[Token]')
      if (!/authorization|api[-_ ]?key|cookie|https?:\/\//i.test(clean)) parts.push(clean.slice(0,400))
    }
  }
  return Object.assign(new Error(parts.join(' · ')), { status })
}

export async function request({ signal, ...payload }) {
  signal?.throwIfAborted()
  let response
  if (globalThis.ShangAndroid) {
    response = await nativeRequest(payload, signal)
    if (response.error) throw networkError(payload.url,response.errorKind,response.error)
  } else {
    const { url, method, headers, body, bodyBase64, responseType } = payload
    try {
      const res = await fetch(url, {
        method, headers, signal, credentials:'omit', redirect:'error',
        body: bodyBase64 === undefined ? body : Uint8Array.from(atob(bodyBase64), c => c.charCodeAt(0))
      })
      response = {
        status: res.status,
        body: res.ok && responseType === 'base64' ? await base64(await res.blob()) : await res.text()
      }
    } catch (error) {
      if (error.name === 'AbortError') throw error
      throw networkError(url,null,error.cause?.code || error.name)
    }
  }
  signal?.throwIfAborted()
  if (response.status < 200 || response.status >= 300) throw httpError(response, payload)
  return response.body
}
