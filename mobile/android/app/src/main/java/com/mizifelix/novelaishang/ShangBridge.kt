package com.mizifelix.novelaishang

import android.app.Activity
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import okhttp3.Call
import okhttp3.Callback
import okhttp3.ConnectionPool
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

// Match the complete encoded authority; credentials, suffixes and alternate ports are not origins.
private val codexHosts = setOf("novelai.quicktagcloud.com", "prompt-vault-gallery.pages.dev")
internal fun isCodexPage(url: String): Boolean =
    url.startsWith("https://") && url.none { it == '\\' || it.isWhitespace() || it.isISOControl() } &&
        Uri.parse(url).encodedAuthority in codexHosts

class ShangBridge(private val activity: Activity, private val webView: WebView, private val root: View,
                  private val showCodex: (String, Boolean) -> Unit,
                  private val createDocument: (String) -> Unit) {
    private val client = OkHttpClient.Builder()
        .connectionPool(ConnectionPool(5, 10, TimeUnit.MINUTES))
        .followRedirects(false)
        .retryOnConnectionFailure(false)
        .readTimeout(5, TimeUnit.MINUTES)
        .writeTimeout(2, TimeUnit.MINUTES)
        .build()
    private val calls = ConcurrentHashMap<String, Call>()
    // Serialize large decodes and disk writes to bound peak memory.
    private val media = Executors.newSingleThreadExecutor()

    init {
        media.execute { cleanShares() }
    }

    private fun failure(error: Exception) = JSONObject().put("error", error.javaClass.simpleName)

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
            val request = Request.Builder().url(url.toHttpUrl())
            payload.optJSONObject("headers")?.let { headers ->
                headers.keys().forEach { key -> request.header(key, headers.getString(key)) }
            }
            val method = payload.getString("method").uppercase()
            require(method in setOf("GET", "POST", "PUT", "DELETE"))
            val body = when {
                payload.has("bodyBase64") -> Base64.decode(payload.getString("bodyBase64"), Base64.DEFAULT)
                payload.has("body") -> payload.getString("body").toByteArray(Charsets.UTF_8)
                method == "POST" || method == "PUT" -> ByteArray(0)
                else -> null
            }
            val binary = payload.optString("responseType") == "base64"
            val call = client.newCall(request.method(method, body?.toRequestBody()).build())
            require(calls.putIfAbsent(reqId, call) == null)
            // OkHttp's dispatcher runs I/O, response decoding and JSON assembly off the UI thread.
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    calls.remove(reqId)
                    respond(reqId, failure(e))
                }

                override fun onResponse(call: Call, response: Response) {
                    val result = try {
                        response.use {
                            val content = checkNotNull(it.body)
                            val data = if (binary) {
                                Base64.encodeToString(content.bytes(), Base64.NO_WRAP)
                            } else content.string()
                            JSONObject()
                                .put("status", it.code)
                                .put("headers", JSONObject(it.headers.toMultimap()))
                                .put("body", data)
                        }
                    } catch (e: IOException) {
                        failure(e)
                    } finally {
                        calls.remove(reqId)
                    }
                    respond(reqId, result)
                }
            })
        } catch (e: Exception) {
            respond(reqId, failure(e))
        }
    }

    @JavascriptInterface
    fun cancelRequest(reqId: String) {
        calls[reqId]?.cancel()
    }

    fun close() {
        client.dispatcher.cancelAll()
        media.shutdown()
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
            "tick" -> android.view.HapticFeedbackConstants.CLOCK_TICK
            "light" -> android.view.HapticFeedbackConstants.KEYBOARD_TAP
            "confirm" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.view.HapticFeedbackConstants.CONFIRM
            } else {
                android.view.HapticFeedbackConstants.CONTEXT_CLICK
            }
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
            root.setBackgroundColor(Color.parseColor(if (isDark) "#09090B" else "#F6F6F7"))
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
