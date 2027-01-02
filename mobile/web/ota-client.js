import { request } from './http.js'
import { decodeBase64, normalizeRelayUrl } from './relay-client.js'

export const DEFAULT_OTA_PUBLIC_KEY = 'fG6bE3fzxfJVINjG3xyWEPSF7FepF2CatYKfQfdTcFs='

const validVersion = value => typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value) &&
  value.split('.').every(n => Number.isSafeInteger(Number(n)))

function shellSupports(version, minimum) {
  const current = version.split('.').map(Number)
  const required = minimum.split('.').map(Number)
  return (current[0] - required[0] || current[1] - required[1] || current[2] - required[2]) >= 0
}

const waiting = new Map()

globalThis.__shangOtaCallback = (id, json) => waiting.get(id)?.(json)

async function applyNative(baseUrl, publicKey, signal) {
  // A late callback from before a WebView reload must not match the new page.
  const id = crypto.getRandomValues(new Uint32Array(3)).join('-')
  let abort, timer
  try {
    const reply = await new Promise((resolve,reject) => {
      waiting.set(id,resolve)
      timer = setTimeout(() => reject(new Error('OTA callback timeout')),150000)
      abort = () => reject(signal.reason)
      signal?.addEventListener('abort',abort,{once:true})
      ShangAndroid.applyMobileOta(id,JSON.stringify({baseUrl,publicKey}))
    })
    return JSON.parse(reply)
  } finally {
    signal?.removeEventListener('abort',abort)
    clearTimeout(timer)
    waiting.delete(id)
  }
}

export async function checkOta({baseUrl, publicKey = DEFAULT_OTA_PUBLIC_KEY, signal}) {
  signal?.throwIfAborted()
  const site = normalizeRelayUrl(baseUrl)
  if (!/^[A-Za-z0-9+/]{43}=$/.test(publicKey) || btoa(atob(publicKey)) !== publicKey) {
    return {status:'otaBadKey'}
  }
  if (globalThis.ShangAndroid?.applyMobileOta) return applyNative(site,publicKey,signal)

  // Browsers and older shells only verify. Never execute code from the manifest here.
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return {status:'otaUnsupported'}
  let data, signature
  try {
    const key = await subtle.importKey('raw', decodeBase64(publicKey), 'Ed25519', false, ['verify'])
    const url = site + '/v1/ota/mobile/manifest'
    const options = {method:'GET', headers:{'Cache-Control':'no-cache'}, signal}
    // Keep exact bytes (including any whitespace) until the detached signature verifies.
    data = decodeBase64(await request({...options, url, responseType:'base64'}))
    signature = await request({...options, url:url + '.sig', responseType:'text'})
    if (!/^[A-Za-z0-9+/]{86}==$/.test(signature) || btoa(atob(signature)) !== signature ||
        !await subtle.verify('Ed25519', key, decodeBase64(signature), data)) {
      return {status:'otaBadSignature'}
    }
  } catch (error) {
    if (error.name === 'NotSupportedError') return {status:'otaUnsupported'}
    if (error.name === 'DataError') return {status:'otaBadKey'}
    if (error.status === 404) return {status:'otaNotPublished'}
    throw error
  }
  signal?.throwIfAborted()
  let manifest
  try {
    manifest = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(data))
  } catch {
    return {status:'otaInvalid'}
  }
  if (manifest?.algorithm !== 'ed25519' || manifest.channel !== 'stable' ||
      !Number.isSafeInteger(manifest.sequence) || manifest.sequence < 1 ||
      !validVersion(manifest.min_shell_version) || !validVersion(manifest.bundle_version)) {
    return {status:'otaInvalid'}
  }
  const {sequence, bundle_version:bundleVersion, min_shell_version:minShellVersion} = manifest
  const shell = globalThis.ShangAndroid ? JSON.parse(ShangAndroid.getAppInfo()).version : '2.0.166'
  if (!validVersion(shell) || !shellSupports(shell, minShellVersion)) {
    return {status:'otaShellOld', minShellVersion}
  }

  // Bind the last accepted sequence to both site and trusted public key.
  const id = 'shang:ota:' + site + ':' + publicKey
  const previous = JSON.parse(localStorage.getItem(id))
  if (previous && sequence <= previous.sequence) {
    if (signature !== previous.signature || sequence < previous.sequence) return {status:'otaRollback'}
    return {status:'otaUnchanged', sequence, bundleVersion}
  }
  localStorage.setItem(id, JSON.stringify({sequence, signature}))
  return {status:'otaVerified', sequence, bundleVersion}
}
