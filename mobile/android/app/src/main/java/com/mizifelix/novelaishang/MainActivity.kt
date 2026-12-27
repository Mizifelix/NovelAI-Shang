package com.mizifelix.novelaishang

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONException
import org.json.JSONObject
import java.util.Locale
import java.util.UUID
import kotlin.math.abs
import kotlin.math.roundToInt

private const val HOME = "https://appassets.androidplatform.net/assets/web/index.html"
private const val CSP = "default-src 'none'; connect-src blob: data:; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' blob: data:; font-src 'self'; base-uri 'none'; form-action 'none'"

class MainActivity : AppCompatActivity() {
    private lateinit var root: FrameLayout
    private lateinit var webView: WebView
    private lateinit var bridge: ShangBridge
    private var codexView: WebView? = null
    private var homeReady = false
    private var codexReturnPending = false
    private val pickerScript by lazy { assets.open("codex-picker.js").bufferedReader().use { it.readText() } }
    private var selection: ValueCallback<Array<Uri>>? = null
    private var selectingJson = false
    private val exportPicker = registerForActivityResult(
        ActivityResultContracts.CreateDocument("application/json")
    ) { uri -> bridge.finishExport(uri) }

    private val picker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val callback = selection ?: return@registerForActivityResult
        selection = null
        val data = result.data
        val images = if (result.resultCode == RESULT_OK && data != null) {
            val clip = data.clipData
            val uris = if (clip != null) {
                List(clip.itemCount) { clip.getItemAt(it).uri }
            } else {
                listOfNotNull(data.data)
            }
            uris.filterNotNull().filter {
                it.scheme == "content" && it.authority != "$packageName.files" &&
                    if (selectingJson) contentResolver.getType(it) in setOf("application/json", "text/json", "text/plain")
                    else contentResolver.getType(it)?.startsWith("image/") == true
            }.toTypedArray()
        } else null
        callback.onReceiveValue(images)
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        codexReturnPending = savedInstanceState?.getBoolean("codexReturnPending") ?: isCodexReturn(intent)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT < 35) {
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = Color.TRANSPARENT
        }
        root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#F6F6F7"))
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val safe = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            WindowInsetsCompat.CONSUMED
        }
        webView = WebView(this).apply {
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
        }
        root.addView(webView)
        setContentView(root)

        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        webView.settings.apply {
            cacheMode = WebSettings.LOAD_DEFAULT
            setSupportZoom(false)
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
        }
        // The JS interface belongs to the bundled UI only. No remote documents, frames
        // or scripts; the app's network requests go through OkHttp, never this WebView.
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                if (url == HOME) {
                    homeReady = true
                    deliverCodexReturn()
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                !request.isForMainFrame || request.url.toString() != HOME

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                val url = request.url
                if (url.scheme == "https" && url.authority == "appassets.androidplatform.net" &&
                    url.path?.startsWith("/assets/web/") == true
                ) {
                    assets.shouldInterceptRequest(url)?.let { response ->
                        when (url.lastPathSegment?.substringAfterLast('.')) {
                            "js" -> response.mimeType = "application/javascript"
                            "svg" -> response.mimeType = "image/svg+xml"
                        }
                        response.responseHeaders = mapOf("Content-Security-Policy" to CSP)
                        return response
                    }
                }
                return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), null)
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: WebChromeClient.FileChooserParams
            ): Boolean {
                selection?.onReceiveValue(null)
                selection = filePathCallback
                selectingJson = fileChooserParams.acceptTypes.any { it.contains("json", ignoreCase = true) }
                picker.launch(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = if (selectingJson) "application/json" else "image/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE,
                        fileChooserParams.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)
                })
                return true
            }
        }
        bridge = ShangBridge(this, webView, root, ::showCodex) { filename -> exportPicker.launch(filename) }
        webView.addJavascriptInterface(bridge, "ShangAndroid")
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                codexView?.let {
                    if (it.canGoBack()) it.goBack() else closeCodex()
                    return
                }
                webView.evaluateJavascript("!!(window.__shangHandleBack && window.__shangHandleBack())") {
                    if (it != "true") finish()
                }
            }
        })
        webView.loadUrl(HOME)
    }

    private fun isCodexReturn(intent: Intent): Boolean {
        val uri = intent.data ?: return false
        return intent.action == Intent.ACTION_VIEW && uri.scheme == "novelaishang" &&
            uri.encodedAuthority in setOf("return", "quicktag")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (isCodexReturn(intent)) codexReturnPending = true
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean("codexReturnPending", codexReturnPending)
        super.onSaveInstanceState(outState)
    }

    override fun onResume() {
        super.onResume()
        deliverCodexReturn()
    }

    private fun deliverCodexReturn() {
        if (!codexReturnPending || !homeReady) return
        codexReturnPending = false
        closeCodex()
        webView.evaluateJavascript("window.__shangCodexReturn()", null)
    }

    private fun showCodex(url: String, dark: Boolean) {
        webView.evaluateJavascript("document.documentElement.lang") { lang ->
            if (webView.isAttachedToWindow && codexView == null) {
                openCodex(url, dark, Locale.forLanguageTag(lang.trim('"')))
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun openCodex(url: String, dark: Boolean, locale: Locale) {
        val labels = createConfigurationContext(Configuration(resources.configuration).apply { setLocale(locale) })
        fun dp(value: Int) = (resources.displayMetrics.density * value).roundToInt()
        val ink = Color.parseColor(if (dark) "#F5F5F7" else "#111113")
        val surface = Color.parseColor(if (dark) "#121216" else "#FFFFFF")
        val line = Color.parseColor(if (dark) "#14FFFFFF" else "#14111113")
        val overlay = FrameLayout(this).apply { setBackgroundColor(surface) }
        val browser = WebView(this).apply {
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            setBackgroundColor(surface)
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            }
        }
        val toolbar = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        fun item(label: Int, action: (() -> Unit)? = null) {
            val title = action == null
            val back = label == R.string.codex_back
            val cell = TextView(this).apply {
                setTextColor(if (back) surface else ink)
                text = labels.getString(label)
                textSize = if (title) 15f else if (back) 14f else 13f
                gravity = Gravity.CENTER
                setSingleLine()
                minWidth = dp(44)
                if (action != null) {
                    background = if (back) {
                        typeface = Typeface.DEFAULT_BOLD
                        val pill = GradientDrawable().apply {
                            cornerRadius = dp(22).toFloat()
                            setColor(ink)
                        }
                        RippleDrawable(ColorStateList.valueOf(if (dark) 0x33000000 else 0x33FFFFFF), pill, null)
                    } else RippleDrawable(ColorStateList.valueOf(line), null, ColorDrawable(Color.WHITE))
                    isFocusable = true
                    setOnClickListener { action() }
                } else {
                    typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
                }
                val pad = dp(if (back) 14 else 8)
                setPadding(pad, 0, pad, 0)
            }
            toolbar.addView(cell, LinearLayout.LayoutParams(if (title) 0 else -2, dp(44), if (title) 1f else 0f).apply {
                if (back) marginStart = dp(6)
            })
        }
        item(R.string.codex_back) { closeCodex() }
        item(R.string.codex_title)
        item(R.string.codex_reload) { browser.reload() }
        item(R.string.codex_external) {
            val target = browser.url ?: url
            if (isCodexPage(target)) {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(target)).addCategory(Intent.CATEGORY_BROWSABLE))
                    codexReturnPending = true
                } catch (_: ActivityNotFoundException) {
                    Toast.makeText(this, labels.getString(R.string.codex_unavailable), Toast.LENGTH_SHORT).show()
                }
            }
        }

        // Three-button navigation has no system edge gesture. Leave scrolling,
        // pinching and swipes that start inside the gallery to the page.
        var edge = false
        var startX = 0f
        var startY = 0f
        browser.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    startX = event.x
                    startY = event.y
                    edge = startX <= dp(24) && !browser.canScrollHorizontally(-1)
                }
                MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_CANCEL -> edge = false
                MotionEvent.ACTION_MOVE -> if (abs(event.y - startY) > dp(32)) edge = false
                MotionEvent.ACTION_UP -> if (edge && event.x - startX >= dp(64) && abs(event.y - startY) <= dp(32)) {
                    browser.post {
                        if (browser === codexView) onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
            false
        }

        // A remote document never receives ShangAndroid. Only the injected main frame
        // knows this WebView's nonce; JS interfaces are otherwise visible in every frame.
        val nonce = UUID.randomUUID().toString()
        val options = JSONObject().put("nonce", nonce).put("dark", dark)
            .put("back", labels.getString(R.string.codex_back))
            .put("save", labels.getString(R.string.codex_save))
            .put("saving", labels.getString(R.string.codex_saving))
            .put("ai", labels.getString(R.string.codex_ai))
            .put("toggle", labels.getString(R.string.codex_toggle))
        browser.addJavascriptInterface(CodexPicker(browser, nonce), "ShangCodex")
        browser.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                !request.isForMainFrame || !isCodexPage(request.url.toString())

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                if (request.isForMainFrame && !isCodexPage(request.url.toString())) {
                    return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), null)
                }
                return null
            }

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                if (view === codexView && !isCodexPage(url)) closeCodex()
            }

            override fun onPageCommitVisible(view: WebView, url: String) = installPicker(view, url)
            override fun onPageFinished(view: WebView, url: String) = installPicker(view, url)

            private fun installPicker(view: WebView, url: String) {
                if (view === codexView && view.url == url && isCodexPage(url)) {
                    options.put("origin", "https://" + Uri.parse(url).encodedAuthority)
                    view.evaluateJavascript("($pickerScript)($options)", null)
                }
            }
        }
        codexView = browser
        overlay.addView(toolbar, FrameLayout.LayoutParams(-1, dp(48)))
        overlay.addView(View(this).apply { setBackgroundColor(line) },
            FrameLayout.LayoutParams(-1, 1).apply { topMargin = dp(48) - 1 })
        overlay.addView(browser, FrameLayout.LayoutParams(-1, -1).apply { topMargin = dp(48) })
        webView.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        root.addView(overlay)
        browser.requestFocus()
        browser.loadUrl(url)
    }

    private inner class CodexPicker(private val browser: WebView, private val nonce: String) {
        @JavascriptInterface
        fun closeBrowser(nonce: String) {
            if (nonce != this.nonce) return
            webView.post {
                if (browser === codexView && browser.url?.let(::isCodexPage) == true) closeCodex()
            }
        }

        @JavascriptInterface
        fun sendPick(json: String) {
            if (json.length > 131072) return
            val pick = try {
                JSONObject(json)
            } catch (_: JSONException) {
                return
            }
            if (pick.remove("nonce") != nonce || pick.optString("action") !in setOf("save", "ai")) return
            val argument = JSONObject.quote(pick.toString())
            webView.post {
                if (browser !== codexView || browser.url?.let(::isCodexPage) != true) return@post
                if (pick.getString("action") == "ai") closeCodex()
                webView.evaluateJavascript("window.__shangCodexPick($argument)", null)
            }
        }
    }

    private fun closeCodex() {
        val browser = codexView ?: return
        codexView = null
        browser.removeJavascriptInterface("ShangCodex")
        browser.stopLoading()
        val overlay = browser.parent as FrameLayout
        overlay.removeView(browser)
        root.removeView(overlay)
        browser.destroy()
        webView.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        webView.requestFocus()
    }

    override fun onDestroy() {
        closeCodex()
        selection?.onReceiveValue(null)
        bridge.close()
        webView.removeJavascriptInterface("ShangAndroid")
        (webView.parent as FrameLayout).removeView(webView)
        webView.destroy()
        super.onDestroy()
    }
}
