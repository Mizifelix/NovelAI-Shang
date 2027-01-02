package com.mizifelix.novelaishang

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.media.MediaScannerConnection
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import okhttp3.Call
import okhttp3.Callback
import okhttp3.ConnectionPool
import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.BufferedSink
import org.json.JSONException
import org.json.JSONObject
import java.io.EOFException
import java.io.File
import java.io.IOException
import java.net.ConnectException
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NoRouteToHostException
import java.net.ProtocolException
import java.net.Proxy
import java.net.ProxySelector
import java.net.SocketAddress
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.URI
import java.net.UnknownHostException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import javax.net.ssl.SSLException

internal data class CodexSite(val id: String, val url: String, val label: Int)
internal val codexSites = listOf(
    CodexSite("quicktag", "https://novelai.quicktagcloud.com/?c=artist_nai5_personal", R.string.codex_title),
    CodexSite("tags_gallery", "https://tags.gallery/", R.string.codex_tags_gallery),
    CodexSite("nai_bot", "https://nai-bot.pages.dev/", R.string.codex_nai_bot),
    CodexSite("taste_universe", "https://taste-universe.vercel.app/", R.string.codex_taste_universe),
    CodexSite("prompt_vault", "https://prompt-vault-gallery.pages.dev/", R.string.codex_prompt_vault)
)
// Match the complete encoded authority; credentials, suffixes and alternate ports are not origins.
private val codexHosts = codexSites.associateBy { Uri.parse(it.url).encodedAuthority }
internal fun codexSite(url: String): CodexSite? =
    if (url.startsWith("https://") && url.none { it == '\\' || it.isWhitespace() || it.isISOControl() })
        codexHosts[Uri.parse(url).encodedAuthority] else null
internal fun isCodexPage(url: String): Boolean = codexSite(url) != null

private object MobileDns : Dns {
    override fun lookup(hostname: String): List<InetAddress> =
        Dns.SYSTEM.lookup(hostname).sortedBy { if (it is Inet4Address) 0 else 1 }
}

private const val PROBE_LIMIT = 256L * 1024
private const val IMAGE_LIMIT = 32L * 1024 * 1024

private fun isPublicAddress(ip: InetAddress): Boolean {
    if (ip.isAnyLocalAddress || ip.isLoopbackAddress || ip.isSiteLocalAddress ||
        ip.isLinkLocalAddress || ip.isMulticastAddress) return false
    val (a, b, c, d) = ip.address.map { it.toInt() and 0xff }
    if (ip is Inet4Address) {
        // Shared, protocol, documentation, deprecated 6to4, benchmarking and reserved ranges.
        return !(a == 0 || a >= 224 || a == 100 && b in 64..127 ||
            a == 192 && (b == 0 && (c == 0 || c == 2) || b == 88 && c == 99) ||
            a == 198 && (b in 18..19 || b == 51 && c == 100) ||
            a == 203 && b == 0 && c == 113)
    }
    // Global unicast only; exclude protocol assignments, documentation and transition networks.
    val prefix = (a shl 8) or b
    return prefix in 0x2000..0x3fff && prefix != 0x2002 && prefix != 0x3ffe &&
        !(prefix == 0x2001 && (c < 2 || c == 0x0d && d == 0xb8)) &&
        !(prefix == 0x3fff && c < 0x10)
}

private fun checkThirdHost(host: String) {
    val name = host.trimEnd('.')
    require(name != "localhost" && !name.endsWith(".localhost") && !name.endsWith(".local"))
    // OkHttp may bypass Dns for numeric hosts. inet_pton never resolves names.
    val family = when {
        ':' in host -> OsConstants.AF_INET6
        host.all { it in '0'..'9' || it == '.' } -> OsConstants.AF_INET
        else -> return
    }
    require(isPublicAddress(requireNotNull(Os.inet_pton(family, host))))
}

private object ThirdPartyDns : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
        // Reject a mixed answer as a whole. OkHttp connects to these same address objects.
        val addresses = MobileDns.lookup(hostname)
        if (addresses.isEmpty() || !addresses.all(::isPublicAddress)) throw UnknownHostException()
        return addresses
    }
}

private class MobileProxySelector(private val connectivity: ConnectivityManager) : ProxySelector() {
    override fun select(uri: URI): List<Proxy> {
        val selected = ProxySelector.getDefault()?.select(uri).orEmpty()
        if (selected.any { it != Proxy.NO_PROXY }) return selected
        val direct = listOf(Proxy.NO_PROXY)
        val proxy = connectivity.defaultProxy ?: return direct
        // Do not override a PAC decision, a loopback address or Android's bypass list.
        val host = uri.host
        if (proxy.pacFileUrl != Uri.EMPTY || host == "localhost" || host.startsWith("127.") ||
            host == "[::1]" || host == "[0:0:0:0:0:0:0:1]") return direct
        for (rule in proxy.exclusionList) {
            val pattern = rule.split('*').joinToString(".*") { Regex.escape(it) }
            if (Regex(pattern, RegexOption.IGNORE_CASE).matches(host)) return direct
        }
        val server = proxy.host ?: return direct
        if (server.isBlank() || proxy.port !in 1..65535) return direct
        return listOf(Proxy(Proxy.Type.HTTP, InetSocketAddress.createUnresolved(server, proxy.port)))
    }

    override fun connectFailed(uri: URI, address: SocketAddress, error: IOException) {
        ProxySelector.getDefault()?.connectFailed(uri, address, error)
    }
}

// Disallow response-driven follow-ups as well as transport retries for paid requests.
private class SingleUseBody(private val source: RequestBody) : RequestBody() {
    override fun contentType() = source.contentType()
    override fun contentLength() = source.contentLength()
    override fun writeTo(sink: BufferedSink) = source.writeTo(sink)
    override fun isOneShot() = true
}

class ShangBridge(private val activity: Activity, private val webView: WebView, private val root: View,
                  private val ota: OtaManager,
                  private val showCodex: (String, Boolean) -> Unit,
                  private val syncCodex: (JSONObject) -> Unit,
                  private val chooseGalleryTree: () -> Unit,
                  private val createDocument: (String) -> Unit) {
    private val proxySelector = MobileProxySelector(activity.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager)
    private val lastProxy = AtomicReference<List<Proxy>>()
    private val baseClient = OkHttpClient.Builder()
        .addNetworkInterceptor { chain ->
            // Count HTTP follow-ups (e.g. 503 Retry-After: 0) against the same GET budget.
            val request = chain.request()
            val remaining = request.tag(AtomicInteger::class.java)
            if (remaining != null && remaining.decrementAndGet() < 0) throw ProtocolException("GET retry limit")
            chain.proceed(request)
        }
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .connectTimeout(45, TimeUnit.SECONDS)
        .readTimeout(5, TimeUnit.MINUTES)
        .writeTimeout(2, TimeUnit.MINUTES)
        .build()
    private val client = baseClient.newBuilder()
        .connectionPool(ConnectionPool(5, 2, TimeUnit.MINUTES))
        .dns(MobileDns)
        .proxySelector(proxySelector)
        .addInterceptor { chain ->
            // OkHttp can reuse an idle socket without invoking ProxySelector.
            val request = chain.request()
            val routes = proxySelector.select(request.url.toUri())
            if (lastProxy.getAndSet(routes) != routes) evictConnections()
            chain.proceed(request)
        }
        .build()
    // Only signed-site OTA reads may retry. Keep their sockets separate from paid requests.
    private val officialOtaClient = client.newBuilder()
        .connectionPool(ConnectionPool())
        .retryOnConnectionFailure(true)
        .addInterceptor { chain ->
            val request = chain.request()
            require(request.method == "GET")
            chain.proceed(request)
        }
        .build()
    // Neither proxy-side DNS nor a socket pooled by another client may bypass ThirdPartyDns.
    private val thirdClient = baseClient.newBuilder()
        .connectionPool(ConnectionPool())
        .proxy(Proxy.NO_PROXY)
        .dns(ThirdPartyDns)
        .build()
    private val calls = ConcurrentHashMap<String, Call>()
    // Serialize large decodes and disk writes to bound peak memory.
    private val media = Executors.newSingleThreadExecutor()
    private val updates = Executors.newSingleThreadExecutor()

    init {
        media.execute { cleanShares() }
    }

    private fun failure(error: Exception) = JSONObject().put("error", error.javaClass.simpleName)

    private fun evictConnections() {
        client.connectionPool.evictAll()
        officialOtaClient.connectionPool.evictAll()
        thirdClient.connectionPool.evictAll()
    }

    private data class NetworkError(val name: String, val kind: String, val retryable: Boolean)

    private fun failure(error: NetworkError, host: String) = JSONObject()
        .put("error", error.name)
        .put("errorKind", error.kind)
        .put("host", host)

    private fun networkFailure(error: IOException): NetworkError {
        // Transport exception messages can contain URLs, credentials or header values.
        val errno = generateSequence<Throwable>(error) { it.cause }.filterIsInstance<ErrnoException>().firstOrNull()?.errno
        val kind = when {
            error is NoRouteToHostException || errno == OsConstants.ENETUNREACH ||
                errno == OsConstants.ENETDOWN || errno == OsConstants.EHOSTUNREACH -> "offline"
            error is SocketTimeoutException || errno == OsConstants.ETIMEDOUT -> "timeout"
            error is UnknownHostException -> "dns"
            error is SSLException -> "ssl"
            error is ConnectException || errno == OsConstants.ECONNREFUSED -> "refused"
            else -> "io"
        }
        val retryable = error is SocketException || error is EOFException || error is SocketTimeoutException ||
            error is UnknownHostException || error.javaClass == IOException::class.java
        return NetworkError(error.javaClass.simpleName, kind, retryable)
    }

    private fun respond(id: String, result: JSONObject) {
        val args = JSONObject.quote(id) + "," + JSONObject.quote(result.toString())
        webView.post {
            if (webView.isAttachedToWindow) {
                webView.evaluateJavascript("window.__shangHttpCallback($args)", null)
            }
        }
    }

    @JavascriptInterface
    fun httpRequest(reqId: String, payloadJson: String) {
        try {
            val payload = JSONObject(payloadJson)
            val url = payload.getString("url")
            require(url.startsWith("https://", true) || url.startsWith("http://", true))
            val target = url.toHttpUrl()
            require(target.username.isEmpty() && target.password.isEmpty())
            val endpoint = target.pathSegments.takeLast(2).joinToString("/")
            val query = endpoint == "user/subscription" || endpoint == "user/data"
            val image = endpoint in setOf("ai/generate-image", "ai/augment-image", "ai/upscale")
            // Also protect the compatibility endpoints used by older web bundles.
            val official = target.isHttps && target.host == "image.novelai.net" && target.port == 443
            val thirdParty = payload.optBoolean("thirdParty") || (!official && (query || image))
            if (thirdParty) {
                require(target.isHttps && target.query == null && target.fragment == null)
                checkThirdHost(target.host)
            }
            val request = Request.Builder().url(target)
            var mediaType: MediaType? = null
            var range = false
            payload.optJSONObject("headers")?.let { headers ->
                headers.keys().forEach { key ->
                    val value = headers.getString(key)
                    if (thirdParty) require(key.lowercase() in setOf("accept", "authorization", "content-type"))
                    if (key.equals("X-Claim-Token", ignoreCase = true)) require(target.isHttps)
                    if (key.equals("Range", ignoreCase = true)) range = true
                    request.header(key, value)
                    if (key.equals("Content-Type", ignoreCase = true)) mediaType = value.toMediaType()
                }
            }
            // Offsets refer to the artifact bytes, not a compressed transfer representation.
            if (range) request.header("Accept-Encoding", "identity")
            val method = payload.getString("method").uppercase()
            require(method in setOf("GET", "POST", "PUT", "DELETE"))
            val body = when {
                payload.has("bodyBase64") -> {
                    if (mediaType == null) mediaType = "application/octet-stream".toMediaType()
                    Base64.decode(payload.getString("bodyBase64"), Base64.DEFAULT)
                }
                payload.has("body") -> payload.getString("body").toByteArray(Charsets.UTF_8)
                method == "POST" || method == "PUT" -> ByteArray(0)
                else -> null
            }
            val binary = payload.optString("responseType") == "base64"
            val getBudget = if (method == "GET") AtomicInteger(2) else null
            if (thirdParty) {
                require(query && method == "GET" && !binary || image && method == "POST" && binary)
                getBudget?.set(1)
            }
            request.tag(AtomicInteger::class.java, getBudget)
            val requestBody = body?.toRequestBody(mediaType)?.let(::SingleUseBody)
            val wireRequest = request.method(method, requestBody).build()
            val transport = if (thirdParty) thirdClient else client
            val call = transport.newCall(wireRequest)
            if (thirdParty && query) call.timeout().timeout(10, TimeUnit.SECONDS)
            require(calls.putIfAbsent(reqId, call) == null)
            // OkHttp's dispatcher runs I/O, response decoding and JSON assembly off the UI thread.
            call.enqueue(object : Callback {
                private var retried = false

                private fun complete(call: Call, result: JSONObject) {
                    if (calls.remove(reqId, call) && !call.isCanceled()) respond(reqId, result)
                }

                private fun failed(call: Call, error: NetworkError) {
                    if (!call.isCanceled()) evictConnections()
                    if (!thirdParty && getBudget != null && getBudget.get() > 0 && !retried && error.retryable) {
                        synchronized(calls) {
                            if (!call.isCanceled() && calls[reqId] === call) {
                                retried = true
                                val retry = transport.newCall(wireRequest)
                                calls[reqId] = retry
                                retry.enqueue(this)
                                return
                            }
                        }
                    }
                    complete(call, failure(error, wireRequest.url.host))
                }

                override fun onFailure(call: Call, e: IOException) {
                    failed(call, networkFailure(e))
                }

                override fun onResponse(call: Call, response: Response) {
                    val result = try {
                        response.use {
                            val content = checkNotNull(it.body)
                            if (thirdParty) {
                                if (it.code != 200) return@use JSONObject().put("status", it.code)
                                val limit = if (query) PROBE_LIMIT else IMAGE_LIMIT
                                // Content-Length can be absent or refer to compressed bytes.
                                if (content.contentLength() > limit || content.source().request(limit + 1)) {
                                    return@use JSONObject().put("error", "TooLarge").put("errorKind", "tooLarge")
                                }
                            }
                            val data = when {
                                !it.isSuccessful -> it.peekBody(16384L).string()
                                binary -> Base64.encodeToString(content.bytes(), Base64.NO_WRAP)
                                else -> content.string()
                            }
                            JSONObject()
                                .put("status", it.code)
                                .put("headers", if (thirdParty) JSONObject().put("Content-Type", it.header("Content-Type"))
                                    else JSONObject(it.headers.toMultimap()))
                                .put("body", data)
                        }
                    } catch (e: IOException) {
                        // A truncated Content-Length response is reported as ProtocolException.
                        val error = networkFailure(e)
                        val retryable = response.isSuccessful && (error.retryable || e is ProtocolException)
                        return failed(call, error.copy(retryable = retryable))
                    }
                    complete(call, result)
                }
            })
        } catch (e: Exception) {
            respond(reqId, failure(e))
        }
    }

    @JavascriptInterface
    fun cancelRequest(reqId: String) {
        synchronized(calls) { calls[reqId]?.cancel() }
    }

    fun close() {
        portal.close()
        synchronized(calls) {
            calls.clear()
            client.dispatcher.cancelAll()
        }
        evictConnections()
        media.shutdown()
        updates.shutdownNow()
    }

    private fun otaResult(id: String, result: JSONObject) {
        val args = JSONObject.quote(id) + "," + JSONObject.quote(result.toString())
        webView.post {
            if (webView.isAttachedToWindow) webView.evaluateJavascript("window.__shangOtaCallback($args)", null)
        }
    }

    @JavascriptInterface
    fun applyMobileOta(id: String, payloadJson: String) {
        val payload = try {
            JSONObject(payloadJson)
        } catch (_: JSONException) {
            return otaResult(id, JSONObject().put("status", "otaInvalid"))
        }
        val base = payload.optString("baseUrl")
        val key = payload.optString("publicKey", OtaManager.DEFAULT_KEY)
        if (!key.matches(Regex("[A-Za-z0-9+/]{43}="))) {
            return otaResult(id, JSONObject().put("status", "otaBadKey"))
        }
        fun install() {
            updates.execute {
                val result = try {
                    if (key == OtaManager.DEFAULT_KEY &&
                        (base == "https://nai.shangworlds.com" || base == "https://nai.shangworlds.com/")) {
                        ota.apply(officialOtaClient, base, key)
                    } else {
                        checkThirdHost(base.toHttpUrl().host)
                        ota.apply(thirdClient, base, key)
                    }
                } catch (_: IllegalArgumentException) {
                    JSONObject().put("status", "otaInvalid")
                }
                otaResult(id, result)
            }
        }
        if (key == OtaManager.DEFAULT_KEY) return install()
        // Never let a page silently replace the native trust anchor.
        fun decline() = otaResult(id, JSONObject().put("status", "otaBadKey"))
        webView.post {
            if (!activity.isFinishing && !activity.isDestroyed) {
                AlertDialog.Builder(activity)
                    .setMessage(activity.getString(R.string.ota_trust_key, key))
                    .setNegativeButton(android.R.string.cancel) { _, _ -> decline() }
                    .setOnCancelListener { decline() }
                    .setPositiveButton(android.R.string.ok) { _, _ -> install() }
                    .show()
            }
        }
    }

    @JavascriptInterface
    fun confirmOtaReady() = ota.confirmOtaReady()

    @JavascriptInterface
    fun getOtaStatus(): String = ota.status().toString()

    @JavascriptInterface
    fun reloadApp() {
        webView.post { webView.reload() }
    }

    private val portal = AccountPortal(activity)

    @JavascriptInterface
    fun openAccountPortal(reqId: String, ticket: String) {
        webView.post {
            if (webView.isAttachedToWindow) portal.open(ticket) { ok ->
                val result = JSONObject().put("ok", ok)
                if (!ok) result.put("error", "portal")
                actionResult(reqId, result.toString())
            }
        }
    }

    private val vault = GalleryVault(activity.applicationContext)
    private var vaultChoice: Pair<String, String>? = null

    @JavascriptInterface
    fun vaultAutoSupported(): Boolean = true

    @JavascriptInterface
    fun vaultAsync(reqId: String, operation: String, payloadJson: String) {
        activity.runOnUiThread {
            if (!webView.isAttachedToWindow) return@runOnUiThread
            if (operation != "choose") {
                vaultCall(reqId, operation, payloadJson)
            } else if (vaultChoice != null || !vault.canChoose(payloadJson)) {
                actionResult(reqId, vault.error("mismatch").toString())
            } else {
                vaultChoice = reqId to payloadJson
                try {
                    chooseGalleryTree()
                } catch (_: ActivityNotFoundException) {
                    vaultChoice = null
                    actionResult(reqId, vault.error("io").toString())
                } catch (_: SecurityException) {
                    vaultChoice = null
                    actionResult(reqId, vault.error("permission").toString())
                }
            }
        }
    }

    fun finishVaultChoice(tree: Uri?) {
        val (id, payload) = vaultChoice ?: return
        vaultChoice = null
        if (tree == null) actionResult(id, vault.error("cancelled").toString())
        else vaultCall(id, "choose", payload, tree)
    }

    private fun vaultCall(id: String, operation: String, payload: String, tree: Uri? = null) {
        media.execute {
            val response = vault.run(operation, payload, tree).toString()
            webView.post { actionResult(id, response) }
        }
    }

    private var pendingExport: Pair<String, String>? = null

    @JavascriptInterface
    fun exportJsonAsync(reqId: String, filename: String, base64Data: String) {
        activity.runOnUiThread {
            if (pendingExport != null) {
                actionResult(reqId, JSONObject().put("error", "Export busy").toString())
                return@runOnUiThread
            }
            pendingExport = reqId to base64Data
            try {
                createDocument(filename)
            } catch (e: Exception) {
                pendingExport = null
                actionResult(reqId, failure(e).toString())
            }
        }
    }

    fun finishExport(uri: Uri?) {
        val (id, data) = pendingExport ?: return
        pendingExport = null
        if (uri == null) return actionResult(id, JSONObject().put("cancelled", true).toString())
        media.execute {
            val outcome = try {
                val bytes = Base64.decode(data, Base64.DEFAULT)
                checkNotNull(activity.contentResolver.openOutputStream(uri, "wt")).use { it.write(bytes) }
                JSONObject().put("ok", true)
            } catch (e: Exception) {
                failure(e)
            }
            webView.post { actionResult(id, outcome.toString()) }
        }
    }

    private fun actionResult(reqId: String, outcome: String) {
        if (!webView.isAttachedToWindow) return
        val args = JSONObject.quote(reqId) + "," + JSONObject.quote(outcome)
        webView.evaluateJavascript("window.__shangActionCallback($args)", null)
    }

    @JavascriptInterface
    fun saveToGalleryAsync(reqId: String, filename: String, base64Data: String) {
        media.execute { imageOperation(reqId, filename, base64Data, share = false) }
    }

    @JavascriptInterface
    fun shareImageAsync(reqId: String, filename: String, base64Data: String) {
        media.execute { imageOperation(reqId, filename, base64Data, share = true) }
    }

    // Earlier web bundles expect an immediate JSON string instead of a callback.
    @JavascriptInterface
    fun saveToGallery(filename: String, base64Data: String): String =
        imageOperation(null, filename, base64Data, share = false)

    @JavascriptInterface
    fun shareImage(filename: String, base64Data: String): String =
        imageOperation(null, filename, base64Data, share = true)

    private fun imageOperation(reqId: String?, filename: String, base64Data: String, share: Boolean): String {
        var chooser: Intent? = null
        val result = try {
            val name = filename.substringBeforeLast('.').replace(Regex("""[^\p{L}\p{N}._ -]"""), "_").take(60) + ".png"
            val bytes = Base64.decode(base64Data.substringAfter("base64,"), Base64.DEFAULT)
            if (share) chooser = prepareShare(name, bytes) else savePng(name, bytes)
            JSONObject().put("ok", true).toString()
        } catch (e: Exception) {
            failure(e).toString()
        }
        if (chooser != null || reqId != null) activity.runOnUiThread {
            if (!webView.isAttachedToWindow) return@runOnUiThread
            val outcome = try {
                chooser?.let { activity.startActivity(it) }
                result
            } catch (e: Exception) {
                failure(e).toString()
            }
            if (reqId != null) actionResult(reqId, outcome)
        }
        return result
    }

    private fun savePng(name: String, bytes: ByteArray) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = activity.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, name)
                put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/NovelAI-Shang/")
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val uri = checkNotNull(resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values))
            try {
                checkNotNull(resolver.openOutputStream(uri)).use { it.write(bytes) }
                values.clear()
                values.put(MediaStore.Images.Media.IS_PENDING, 0)
                check(resolver.update(uri, values, null, null) == 1)
            } catch (e: Exception) {
                resolver.delete(uri, null, null)
                throw e
            }
        } else {
            val dir = checkNotNull(activity.getExternalFilesDir(Environment.DIRECTORY_PICTURES))
            val file = File.createTempFile("img-" + name.removeSuffix(".png"), ".png", dir)
            file.writeBytes(bytes)
            MediaScannerConnection.scanFile(activity, arrayOf(file.absolutePath), arrayOf("image/png"), null)
        }
    }

    private fun cleanShares() {
        val cutoff = System.currentTimeMillis() - TimeUnit.DAYS.toMillis(1)
        File(activity.cacheDir, "shared").listFiles()?.forEach { file ->
            if (file.name.startsWith("img-") && file.extension == "png" && file.lastModified() < cutoff) {
                file.delete()
            }
        }
    }

    private fun prepareShare(name: String, bytes: ByteArray): Intent {
        cleanShares()
        val dir = File(activity.cacheDir, "shared")
        dir.mkdirs()
        val file = File.createTempFile("img-" + name.removeSuffix(".png"), ".png", dir)
        file.writeBytes(bytes)
        val uri = FileProvider.getUriForFile(activity, activity.packageName + ".files", file)
        val share = Intent(Intent.ACTION_SEND).apply {
            type = "image/png"
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        return Intent.createChooser(share, null)
    }

    private var dark = false

    // The checkout must never load into a WebView that has a JavascriptInterface.
    @JavascriptInterface
    fun openPaymentUrl(url: String): Boolean {
        if (!url.startsWith("https://") || url.any { it == '\\' || it.isWhitespace() || it.isISOControl() }) return false
        val target = url.toHttpUrlOrNull() ?: return false
        if (!target.isHttps || target.username.isNotEmpty() || target.password.isNotEmpty()) return false
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(target.toString())).addCategory(Intent.CATEGORY_BROWSABLE)
        return try {
            activity.startActivity(intent)
            true
        } catch (_: ActivityNotFoundException) {
            false
        }
    }

    @JavascriptInterface
    fun syncCodexState(json: String) {
        val state = JSONObject(json)
        webView.post { syncCodex(state) }
    }

    @JavascriptInterface
    fun openCodexBrowser(url: String): Boolean {
        if (!isCodexPage(url)) return false
        return webView.post {
            if (webView.isAttachedToWindow) showCodex(url, dark)
        }
    }

    @JavascriptInterface
    fun readCodexClipboard(): String? {
        val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        return clipboard.primaryClip?.getItemAt(0)?.text?.toString()
    }

    @JavascriptInterface
    fun showCodexToast(message: String) {
        activity.runOnUiThread { Toast.makeText(activity, message, Toast.LENGTH_SHORT).show() }
    }

    @JavascriptInterface
    fun haptic(kind: String) {
        val feedback = when (kind) {
            "tick" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                HapticFeedbackConstants.SEGMENT_TICK
            } else HapticFeedbackConstants.CLOCK_TICK
            "tap" -> HapticFeedbackConstants.VIRTUAL_KEY
            "light" -> HapticFeedbackConstants.KEYBOARD_TAP
            "success", "confirm" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.CONFIRM
            } else HapticFeedbackConstants.CONTEXT_CLICK
            "error" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.REJECT
            } else HapticFeedbackConstants.LONG_PRESS
            else -> return
        }
        webView.post {
            if (webView.isAttachedToWindow) webView.performHapticFeedback(feedback)
        }
    }

    @JavascriptInterface
    fun setSystemBars(isDark: Boolean) {
        webView.post {
            dark = isDark
            root.setBackgroundColor(Color.parseColor(if (isDark) "#12100E" else "#F7F4EE"))
            WindowCompat.getInsetsController(activity.window, root).apply {
                isAppearanceLightStatusBars = !isDark
                isAppearanceLightNavigationBars = !isDark
            }
        }
    }

    @JavascriptInterface
    fun getAppInfo(): String = JSONObject()
        .put("standalone", true)
        .put("platform", "android")
        .put("version", BuildConfig.VERSION_NAME)
        .put("versionCode", BuildConfig.VERSION_CODE)
        .put("sdk", Build.VERSION.SDK_INT)
        .toString()
}
