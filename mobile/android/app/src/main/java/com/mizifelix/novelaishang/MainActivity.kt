package com.mizifelix.novelaishang

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ClipDescription
import android.content.ClipboardManager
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
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.CheckBox
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONException
import org.json.JSONObject
import java.io.FileNotFoundException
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
    private var codexState = JSONObject()
    private val clipboard by lazy { getSystemService(CLIPBOARD_SERVICE) as ClipboardManager }
    private var copyListener: ClipboardManager.OnPrimaryClipChangedListener? = null
    private var recentCopy: Pair<Int, Long>? = null
    private var homeReady = false
    private var codexReturnPending = false
    private val pickerScript by lazy { assets.open("codex-picker.js").bufferedReader().use { it.readText() } }
    private var selection: ValueCallback<Array<Uri>>? = null
    private var selectingJson = false
    private val exportPicker = registerForActivityResult(
        ActivityResultContracts.CreateDocument("application/json")
    ) { uri -> bridge.finishExport(uri) }

    private val photoPicker = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        finishSelection(listOfNotNull(uri), fromPhotoPicker = true)
    }
    private val photosPicker = registerForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris ->
        finishSelection(uris, fromPhotoPicker = true)
    }
    private val picker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        val uris = if (result.resultCode == RESULT_OK && data != null) {
            val clip = data.clipData
            if (clip != null) {
                (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
            } else {
                listOfNotNull(data.data)
            }
        } else emptyList()
        finishSelection(uris, fromPhotoPicker = false)
    }

    private val galleryTreePicker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        bridge.finishVaultChoice(if (result.resultCode == RESULT_OK) result.data?.data else null)
    }

    private fun chooseGalleryTree() {
        galleryTreePicker.launch(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            putExtra(Intent.EXTRA_LOCAL_ONLY, true)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
        })
    }

    private fun finishSelection(uris: List<Uri>, fromPhotoPicker: Boolean) {
        val callback = selection ?: return
        selection = null
        val allowed = uris.filter { uri ->
            val host = uri.host ?: return@filter false
            if (uri.scheme != "content" || host.equals("$packageName.files", ignoreCase = true)) return@filter false
            // The ImageOnly contract can return a picker URI without a MIME type.
            when {
                selectingJson -> isJsonDocument(uri)
                fromPhotoPicker -> true
                else -> contentResolver.getType(uri)?.startsWith("image/") == true
            }
        }
        callback.onReceiveValue(if (allowed.isEmpty()) null else allowed.toTypedArray())
    }

    private fun isJsonDocument(uri: Uri): Boolean {
        if (contentResolver.getType(uri) in setOf("application/json", "text/json")) return true
        // Some providers advertise .json as text/plain or application/octet-stream.
        return contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            it.moveToFirst() && it.getString(0)?.endsWith(".json", ignoreCase = true) == true
        } == true
    }

    private fun openSelection(multiple: Boolean) {
        when {
            selectingJson -> picker.launch(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*"
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
            })
            ActivityResultContracts.PickVisualMedia.isPhotoPickerAvailable(this) -> {
                val request = PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                if (multiple) photosPicker.launch(request) else photoPicker.launch(request)
            }
            else -> picker.launch(Intent(Intent.ACTION_PICK, MediaStore.Images.Media.EXTERNAL_CONTENT_URI).apply {
                // Assigning type alone would clear the gallery URI.
                setDataAndType(data, "image/*")
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
            })
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        codexReturnPending = savedInstanceState?.getBoolean("codexReturnPending") ?: isCodexReturn(intent)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT < 35) {
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = Color.TRANSPARENT
        }
        root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#F7F4EE"))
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

        val ota = OtaManager(filesDir)
        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/web/", WebViewAssetLoader.PathHandler { path ->
                try {
                    ota.open(path)?.let { stream ->
                        val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(path.substringAfterLast('.'))
                        WebResourceResponse(type, null, stream)
                    }
                } catch (_: FileNotFoundException) {
                    // Never splice APK files into a signed bundle.
                    WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), null)
                }
            })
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
        // The JS interface belongs only to the APK or a verified slot. No remote documents, frames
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
                    if (request.isForMainFrame && url.toString() == HOME) ota.beginLaunch()
                    assets.shouldInterceptRequest(url)?.let { response ->
                        when (url.lastPathSegment?.substringAfterLast('.')) {
                            "js" -> response.mimeType = "application/javascript"
                            "svg" -> response.mimeType = "image/svg+xml"
                        }
                        response.responseHeaders = mapOf("Content-Security-Policy" to CSP, "Cache-Control" to "no-store")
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
                try {
                    openSelection(fileChooserParams.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)
                } catch (_: ActivityNotFoundException) {
                    selection = null
                    return false
                }
                return true
            }
        }
        bridge = ShangBridge(this, webView, root, ota, ::showCodex, ::syncCodex, ::chooseGalleryTree) { filename -> exportPicker.launch(filename) }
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
        val site = codexView?.url?.let(::codexSite)?.id
        closeCodex()
        val argument = site?.let { JSONObject.quote(it) }.orEmpty()
        webView.evaluateJavascript("window.__shangCodexReturn($argument)", null)
    }

    private fun watchCopies(listener: ClipboardManager.OnPrimaryClipChangedListener?) {
        copyListener?.let(clipboard::removePrimaryClipChangedListener)
        copyListener = listener
        listener?.let(clipboard::addPrimaryClipChangedListener)
    }

    private fun syncCodex(state: JSONObject) {
        codexState = state
        val browser = codexView ?: return
        if (browser.url?.let(::isCodexPage) == true) {
            browser.evaluateJavascript("window.__shangCodexSync && window.__shangCodexSync($state)", null)
        }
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
        val ink = Color.parseColor(if (dark) "#F4EFE7" else "#1E1A17")
        val surface = Color.parseColor(if (dark) "#12100E" else "#F7F4EE")
        val line = Color.parseColor(if (dark) "#1AEBD4B4" else "#173A2B1C")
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
        val toolbar = LinearLayout(this).apply {
            setBackgroundColor(surface)
            gravity = Gravity.CENTER_VERTICAL
        }
        fun item(label: Int, row: LinearLayout = toolbar, action: (() -> Unit)? = null): TextView {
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
            row.addView(cell, LinearLayout.LayoutParams(if (title) 0 else -2, dp(44), if (title) 1f else 0f).apply {
                if (back) marginStart = dp(6)
            })
            return cell
        }
        item(R.string.codex_back) { closeCodex() }
        val title = item(R.string.codex_title)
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

        val sites = LinearLayout(this)
        val rail = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            addView(sites)
        }
        val chips = codexSites.associateWith { site -> item(site.label, sites) { browser.loadUrl(site.url) } }
        fun selectSite(site: CodexSite) {
            title.text = labels.getString(site.label)
            for ((entry, cell) in chips) {
                cell.isSelected = entry == site
                cell.setTextColor(if (cell.isSelected) surface else ink)
                cell.background = GradientDrawable().apply {
                    cornerRadius = dp(22).toFloat()
                    setColor(if (cell.isSelected) ink else Color.TRANSPARENT)
                }
                if (cell.isSelected) rail.post { rail.smoothScrollTo(cell.left - (rail.width - cell.width) / 2, 0) }
            }
        }

        // Clipboard text goes directly to the local library, never into a web page.
        fun importClipboard(auto: Boolean) {
            if (browser !== codexView || !browser.hasWindowFocus() || codexReturnPending ||
                browser.url?.let(::isCodexPage) != true) return
            if (auto && clipboard.primaryClipDescription?.extras?.getBoolean(ClipDescription.EXTRA_IS_SENSITIVE) == true) return
            val text = bridge.readCodexClipboard()?.trim()
            if (text.isNullOrEmpty() || text.length > 32000) {
                if (!auto) Toast.makeText(this, labels.getString(R.string.codex_empty), Toast.LENGTH_SHORT).show()
                return
            }
            deliverPick(browser, JSONObject().put("action", "save").put("clipboard", text).put("auto", auto))
        }
        val actions = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        val listener = ClipboardManager.OnPrimaryClipChangedListener { importClipboard(true) }
        val autoSave = CheckBox(this).apply {
            text = labels.getString(R.string.codex_auto)
            setTextColor(ink)
            textSize = 13f
            isChecked = codexState.optBoolean("autoSave")
            setOnCheckedChangeListener { _, enabled ->
                watchCopies(if (enabled) listener else null)
                syncCodex(codexState.put("autoSave", enabled))
                webView.evaluateJavascript("window.__shangCodexAutoSave($enabled)", null)
            }
        }
        actions.addView(autoSave, LinearLayout.LayoutParams(0, dp(48), 1f))
        item(R.string.codex_paste, actions) { importClipboard(false) }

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
                if (view !== codexView) return
                val site = codexSite(url) ?: return closeCodex()
                selectSite(site)
            }

            override fun onPageCommitVisible(view: WebView, url: String) = installPicker(view, url)
            override fun onPageFinished(view: WebView, url: String) = installPicker(view, url)

            private fun installPicker(view: WebView, url: String) {
                if (view === codexView && view.url == url && isCodexPage(url)) {
                    options.put("origin", "https://" + Uri.parse(url).encodedAuthority)
                    options.put("site", codexSite(url)?.id)
                    options.put("state", codexState)
                    view.evaluateJavascript("($pickerScript)($options)", null)
                }
            }
        }
        codexView = browser
        if (autoSave.isChecked) watchCopies(listener)
        overlay.addView(toolbar, FrameLayout.LayoutParams(-1, dp(48)))
        overlay.addView(rail, FrameLayout.LayoutParams(-1, dp(44)).apply { topMargin = dp(48) })
        overlay.addView(View(this).apply { setBackgroundColor(line) },
            FrameLayout.LayoutParams(-1, 1).apply { topMargin = dp(92) - 1 })
        overlay.addView(browser, FrameLayout.LayoutParams(-1, -1).apply {
            topMargin = dp(92)
            bottomMargin = dp(48)
        })
        overlay.addView(actions, FrameLayout.LayoutParams(-1, dp(48), Gravity.BOTTOM))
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
            if (pick.remove("nonce") != nonce || pick.optString("action") !in setOf("save", "ai", "draft")) return
            if (pick.has("clipboard") && !pick.optBoolean("auto")) return
            webView.post { deliverPick(browser, pick) }
        }
    }

    private fun deliverPick(browser: WebView, pick: JSONObject) {
        if (browser !== codexView || !browser.hasWindowFocus() || codexReturnPending) return
        val site = browser.url?.let(::codexSite) ?: return
        if (pick.optBoolean("auto")) {
            if (copyListener == null || pick.optString("action") != "save") return
            // The same copy can arrive as a DOM event and a native clipboard change.
            val text = pick.optString("clipboard").trim()
            if (text.length !in 1..32000) return
            val key = 31 * site.id.hashCode() + text.hashCode()
            val now = SystemClock.elapsedRealtime()
            recentCopy?.let { (hash, time) -> if (hash == key && now - time < 2500L) return }
            recentCopy = key to now
        } else {
            browser.performHapticFeedback(android.view.HapticFeedbackConstants.KEYBOARD_TAP)
        }
        pick.put("site", site.id)
        val argument = JSONObject.quote(pick.toString())
        if (pick.getString("action") != "save") closeCodex()
        webView.evaluateJavascript("window.__shangCodexPick($argument)", null)
    }

    private fun closeCodex() {
        val browser = codexView ?: return
        codexView = null
        watchCopies(null)
        recentCopy = null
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
