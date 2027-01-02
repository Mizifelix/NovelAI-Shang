"""Offline structural checks. The Kotlin compiler and APK checks run in the Gradle CI job."""

import re
import struct
import unittest
import xml.etree.ElementTree as ET
import zlib
from pathlib import Path
from textwrap import dedent


MOBILE = Path(__file__).resolve().parents[1]
ANDROID = MOBILE / "android"
MAIN = ANDROID / "app/src/main"
PACKAGE = "com.mizifelix.novelaishang"
KOTLIN = MAIN / "java" / PACKAGE.replace(".", "/")
WORKFLOW = MOBILE.parent / ".github/workflows/android-apk.yml"
RELEASE = WORKFLOW.with_name("release.yml")
A = "{http://schemas.android.com/apk/res/android}"


def read(path):
    return path.read_text(encoding="utf-8")


class AndroidProject(unittest.TestCase):
    def test_gradle(self):
        settings = read(ANDROID / "settings.gradle.kts")
        for entry in ('include(":app")', "google()", "mavenCentral()", "gradlePluginPortal()"):
            self.assertIn(entry, settings)
        self.assertIn("android.useAndroidX=true", read(ANDROID / "gradle.properties"))
        root = read(ANDROID / "build.gradle.kts")
        app = read(ANDROID / "app/build.gradle.kts")
        version = "2.0.172"
        self.assertIn("APP_VERSION = '2.0.178'", read(MOBILE.parent / "source/app.py"))
        self.assertIn("t('brand') + ' · 2.0.172'", read(MOBILE / "web/i18n.js"))
        for plugin in ("com.android.application", "org.jetbrains.kotlin.android"):
            self.assertRegex(root, rf'id\("{re.escape(plugin)}"\) version "\d+\.\d+\.\d+" apply false')
            self.assertIn(f'id("{plugin}")', app)
        for key, value in {
            "namespace": f'"{PACKAGE}"', "applicationId": f'"{PACKAGE}"',
            "compileSdk": "35", "minSdk": "26", "targetSdk": "35",
            "versionCode": "200172", "versionName": f'"{version}"',
        }.items():
            self.assertRegex(app, rf"(?m)^\s*{key}\s*=\s*{re.escape(value)}\s*$")
        for dep in ("androidx.core:core-ktx:", "androidx.appcompat:appcompat:",
                    "androidx.webkit:webkit:", "com.squareup.okhttp3:okhttp:4.12.0"):
            self.assertIn(f'implementation("{dep}', app)
        for entry in ("buildConfig = true", "jvmToolchain(17)", 'dependsOn("packageDebug")',
                      'it.name == "assembleDebug"', 'finalizedBy(copyDebugApk)',
                      'rename { "NovelAI-Shang-android.apk" }', 'dir("outputs/shang")',
                      'buildTypes.getByName("release").signingConfig'):
            self.assertIn(entry, app)
        for env in ("KEYSTORE_FILE", "KEYSTORE_PASSWORD", "KEY_ALIAS", "KEY_PASSWORD"):
            self.assertIn(f'environmentVariable("SHANG_{env}")', app)

    def test_single_web_source(self):
        app = read(ANDROID / "app/build.gradle.kts")
        for entry in ("val syncWebAssets by tasks.registering(Sync::class)",
                      'from(rootProject.file("../web"))', 'into(layout.projectDirectory.dir("src/main/assets/web"))',
                      'it.name == "preBuild" }.configureEach { dependsOn(syncWebAssets) }'):
            self.assertIn(entry, app)
        self.assertIn("/app/src/main/assets/web/", read(ANDROID / ".gitignore"))
        web = MOBILE / "web"
        for filename in ("index.html", "style.css", "app.js", "novelai-client.js", "tag-chips.js", "tag-lexicon.js",
                         "ai-client.js", "model-switcher.js", "gallery-store.js", "png-meta.js", "http.js",
                         "artist-store.js", "reference-store.js", "gestures.js", "icons.js", "quicktag-client.js",
                         "send-filter.js", "prompt-store.js"):
            self.assertTrue((web / filename).stat().st_size, filename)
        self.assertFalse((web / "artist-plates.svg").exists())
        for path in web.iterdir():
            if path.is_file():
                self.assertNotIn("artist-plates.svg", read(path))
        # A clean checkout has no generated assets. The CI job also compares the APK bytes.
        synced = MAIN / "assets/web"
        if synced.exists():
            def files(folder):
                return {p.relative_to(folder) for p in folder.rglob("*") if p.is_file()}
            self.assertEqual(files(web), files(synced))
            for path in files(web):
                self.assertTrue((web / path).read_bytes() == (synced / path).read_bytes(), path)

    def test_manifest_and_provider(self):
        manifest = ET.parse(MAIN / "AndroidManifest.xml")
        self.assertEqual([p.get(A + "name") for p in manifest.findall("uses-permission")],
                         ["android.permission.INTERNET"])
        app = manifest.find("application")
        self.assertEqual(app.get(A + "allowBackup"), "false")
        self.assertEqual(app.get(A + "hasFragileUserData"), "true")
        self.assertEqual(app.get(A + "hardwareAccelerated"), "true")
        self.assertEqual(app.get(A + "largeHeap"), "true")
        self.assertEqual(app.get(A + "label"), "@string/app_name")
        for locale, label in (("", "NovelAI-Shang Studio"), ("-zh-rCN", "NovelAI-Shang 工作台"),
                              ("-ja", "NovelAI-Shang スタジオ")):
            strings = ET.parse(MAIN / "res" / ("values" + locale) / "strings.xml")
            self.assertEqual(strings.findtext("string[@name='app_name']"), label)
        self.assertEqual(app.get(A + "icon"), "@mipmap/ic_launcher")
        self.assertEqual(app.get(A + "roundIcon"), "@mipmap/ic_launcher_round")
        activity = app.find("activity")
        self.assertEqual(activity.get(A + "name"), ".MainActivity")
        self.assertEqual(activity.get(A + "exported"), "true")
        self.assertEqual(activity.get(A + "launchMode"), "singleTask")
        self.assertNotIn(A + "screenOrientation", activity.attrib)
        self.assertCountEqual(activity.get(A + "configChanges").split("|"),
                              ["orientation", "screenSize", "screenLayout", "smallestScreenSize", "keyboardHidden"])
        self.assertEqual(activity.find("intent-filter/action").get(A + "name"), "android.intent.action.MAIN")
        self.assertEqual(activity.find("intent-filter/category").get(A + "name"), "android.intent.category.LAUNCHER")
        link = activity.findall("intent-filter")[1]
        self.assertEqual(link.find("action").get(A + "name"), "android.intent.action.VIEW")
        self.assertCountEqual([c.get(A + "name") for c in link.findall("category")],
                              ["android.intent.category.DEFAULT", "android.intent.category.BROWSABLE"])
        self.assertCountEqual([(d.get(A + "scheme"), d.get(A + "host")) for d in link.findall("data")],
                              [("novelaishang", "return"), ("novelaishang", "quicktag")])
        provider = app.find("provider")
        self.assertEqual(provider.get(A + "name"), "androidx.core.content.FileProvider")
        self.assertEqual(provider.get(A + "authorities"), "${applicationId}.files")
        self.assertEqual(provider.get(A + "exported"), "false")
        self.assertEqual(provider.get(A + "grantUriPermissions"), "true")
        self.assertEqual(provider.find("meta-data").get(A + "resource"), "@xml/file_paths")
        paths = ET.parse(MAIN / "res/xml/file_paths.xml")
        self.assertEqual([(p.tag, p.get("path")) for p in paths.getroot()], [("cache-path", "shared/")])

    def test_kotlin_structure(self):
        # Ignore literals and comments when checking the source and build script delimiters.
        token = re.compile(r'""".*?"""|"(?:\\.|[^"\n\\])*"|\'(?:\\.|[^\'\n\\])\'|//[^\n]*|/\*.*?\*/|[{}()\[\]"\']', re.S)
        closers = {"(": ")", "{": "}", "[": "]"}
        for path in [*ANDROID.glob("*.kts"), ANDROID / "app/build.gradle.kts", *KOTLIN.glob("*.kt")]:
            with self.subTest(file=path.name):
                source = read(path)
                if path.suffix == ".kt":
                    self.assertTrue(source.startswith(f"package {PACKAGE}\n"))
                    self.assertIn(f"class {path.stem}", source)
                stack = []
                for part in token.findall(source):
                    if part in closers:
                        stack.append(closers[part])
                    elif len(part) == 1:
                        self.assertTrue(stack)
                        self.assertEqual(stack.pop(), part)
                self.assertEqual(stack, [])

    def test_webview(self):
        source = read(KOTLIN / "MainActivity.kt")
        for entry in ("https://appassets.androidplatform.net/assets/web/index.html",
                      'addPathHandler("/assets/"', "WebViewAssetLoader.AssetsPathHandler",
                      "application/javascript", "javaScriptEnabled = true", "domStorageEnabled = true",
                      "setLayerType(View.LAYER_TYPE_HARDWARE, null)", "overScrollMode = View.OVER_SCROLL_NEVER",
                      "isVerticalScrollBarEnabled = false", "cacheMode = WebSettings.LOAD_DEFAULT", "setSupportZoom(false)",
                      "allowFileAccess = false", "allowContentAccess = false", 'addJavascriptInterface(bridge, "ShangAndroid")',
                      "shouldOverrideUrlLoading", "shouldInterceptRequest", "Content-Security-Policy",
                      "script-src 'self'", "onShowFileChooser", "ActivityResultContracts.StartActivityForResult()",
                      "Intent.ACTION_OPEN_DOCUMENT", '"image/*"', "window.__shangHandleBack()",
                      'ActivityResultContracts.CreateDocument("application/json")', "fileChooserParams.acceptTypes",
                      "onBackPressedDispatcher", "WindowInsetsCompat.Type.ime()", "webView.destroy()"):
            self.assertIn(entry, source)
        self.assertNotRegex(source, r"file://|allow(?:Universal|File)AccessFromFileURLs\s*=\s*true")

    def test_mobile_ota_verifies_before_staging(self):
        source = read(KOTLIN / "OtaManager.kt")
        for entry in ("fG6bE3fzxfJVINjG3xyWEPSF7FepF2CatYKfQfdTcFs=", "java.math.BigInteger",
                      'MessageDigest.getInstance("SHA-512")', 'MessageDigest.getInstance("SHA-256")',
                      "if (s >= order)", "if (y >= p)", "publicPoint.same(identity)",
                      "(publicPoint * order).same(identity)", "(base * s).same(r + publicPoint * h)",
                      'manifest.get("algorithm") == "ed25519"', 'manifest.get("channel") == "stable"',
                      'manifest.getString("min_shell_version")', "version(BuildConfig.VERSION_NAME)",
                      '".." !in path', "path.split('/').all(pathPart::matches)", 'files.has("index.html")',
                      'setOf("html", "js", "css", "json", "svg", "png", "webp")',
                      "bytes.size.toLong() == size", "body.source().request(limit + 1)", "target.isHttps",
                      "otaBadSignature", "otaShellOld", "otaNotPublished", "otaRollback", "otaUnchanged"):
            self.assertIn(entry, source)
        self.assertLess(source.index("Ed25519.verify(key, raw, sig)"), source.index("JSONObject(raw."))
        install = source.split("private fun install(", 1)[1].split("private fun load(", 1)[0]
        order = [install.index(token) for token in (
            "/v1/ota/mobile/manifest", "$url.sig", "verify(raw, signature, publicKey)",
            "bundle.sequence <= currentSequence", 'File(root, "staging")',
            "entry.sha256.take(8)", "/ota-mobile/$hashed", "entry.checkBytes(bytes)",
            "write(File(directory, path), bytes)", 'write(File(directory, ".manifest"), raw)',
            'if (active == "slot_a") "slot_b" else "slot_a"', 'slot != active',
            'directory.renameTo(targetDir)', 'commit(state.put("pendingSlot", slot).put("attempts", 0))',
            '"otaApplied")\n    }')]
        self.assertEqual(order, sorted(order))
        self.assertNotRegex(source, r"Signature.getInstance|BigInteger.TWO|java.net.http|\.readAllBytes\(")

    def test_mobile_ota_boot_guard(self):
        source = read(KOTLIN / "OtaManager.kt")
        for entry in ('File(filesDir, "ota")', 'AtomicFile(File(root, "state.json"))',
                      "stateFile.startWrite()", "stream.fd.sync()", "stateFile.finishWrite(stream)",
                      "stateFile.failWrite(stream)", "verify(raw.readBytes()", "entry.checkBytes(file.readBytes())",
                      "path !in running.bundle.files", 'running.slot != state.optString("pendingSlot")',
                      'running.bundle.sequence != state.getLong("currentSequence")',
                      'commit(state.put("activeSlot", running.slot).put("attempts", 0))'):
            self.assertIn(entry, source)
        launch = source.split("fun beginLaunch()", 1)[1].split("fun confirmOtaReady()", 1)[0]
        order = [launch.index(token) for token in (
            'state.getInt("attempts") + 1', "attempts <= 2", "load(state, pending)",
            'commit(state.put("attempts", attempts))', 'state.remove("pendingSlot")', 'load(state, state.optString("activeSlot"))')]
        self.assertEqual(order, sorted(order))
        self.assertNotIn('put("currentSequence"', launch)
        self.assertIn("if (load(snapshot, latest) != null)", source)
        self.assertIn('record.getLong("sequence") <= BUNDLED_THROUGH', source)
        self.assertIn("val remaining = deadline - System.nanoTime()", source)
        activity = read(KOTLIN / "MainActivity.kt")
        self.assertLess(activity.index('addPathHandler("/assets/web/"'), activity.index('addPathHandler("/assets/"'))
        self.assertLess(activity.index("ota.beginLaunch()"), activity.index("assets.shouldInterceptRequest(url)"))
        for entry in ("WebViewAssetLoader.PathHandler", "ota.open(path)", '"Cache-Control" to "no-store"'):
            self.assertIn(entry, activity)
        bridge = read(KOTLIN / "ShangBridge.kt")
        for entry in ("updates.execute", "ota.apply(thirdClient, base, key)", "OtaManager.DEFAULT_KEY",
                      "R.string.ota_trust_key", "window.__shangOtaCallback($args)", "ota.confirmOtaReady()",
                      "ota.status().toString()", "webView.post { webView.reload() }"):
            self.assertIn(entry, bridge)

    def test_photo_and_json_pickers(self):
        source = read(KOTLIN / "MainActivity.kt")
        for entry in ("registerForActivityResult(ActivityResultContracts.PickVisualMedia())",
                      "registerForActivityResult(ActivityResultContracts.PickMultipleVisualMedia())",
                      "openSelection(fileChooserParams.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)",
                      "finishSelection(listOfNotNull(uri), fromPhotoPicker = true)",
                      "finishSelection(uris, fromPhotoPicker = true)",
                      "finishSelection(uris, fromPhotoPicker = false)"):
            self.assertIn(entry, source)
        choose = source.split("private fun openSelection(", 1)[1].split("\n    }", 1)[0]
        json, images = choose.split("ActivityResultContracts.PickVisualMedia.isPhotoPickerAvailable(this) ->")
        self.assertIn("selectingJson -> picker.launch(Intent(Intent.ACTION_OPEN_DOCUMENT)", json)
        self.assertIn('type = "*/*"', json)
        self.assertNotIn("ACTION_OPEN_DOCUMENT", images)
        for entry in ("PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)",
                      "if (multiple) photosPicker.launch(request) else photoPicker.launch(request)",
                      "Intent(Intent.ACTION_PICK, MediaStore.Images.Media.EXTERNAL_CONTENT_URI)",
                      'setDataAndType(data, "image/*")', "putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)"):
            self.assertIn(entry, images)
        result = source.split("private fun finishSelection(", 1)[1].split("private fun openSelection(", 1)[0]
        for entry in ('uri.scheme != "content"', 'host.equals("$packageName.files", ignoreCase = true)',
                      "selectingJson -> isJsonDocument(uri)", 'startsWith("image/")',
                      'setOf("application/json", "text/json")', "OpenableColumns.DISPLAY_NAME",
                      'endsWith(".json", ignoreCase = true)', "if (allowed.isEmpty()) null else allowed.toTypedArray()"):
            self.assertIn(entry, result)
        self.assertLess(result.index('uri.scheme != "content"'), result.index("fromPhotoPicker -> true"))
        self.assertLess(result.index('$packageName.files'), result.index("fromPhotoPicker -> true"))

    def test_http_body_and_diagnostics(self):
        source = read(KOTLIN / "ShangBridge.kt")
        method = source.split("fun httpRequest(", 1)[1].split("fun cancelRequest(", 1)[0]
        for entry in ('key.equals("Content-Type", ignoreCase = true)', "mediaType = value.toMediaType()",
                      "body?.toRequestBody(mediaType)", "!it.isSuccessful -> it.peekBody(16384L).string()",
                      "binary -> Base64.encodeToString(content.bytes(), Base64.NO_WRAP)"):
            self.assertIn(entry, method)
        self.assertEqual(method.count("networkFailure(e)"), 2)
        self.assertIn(".readTimeout(5, TimeUnit.MINUTES)", source)
        self.assertIn(".writeTimeout(2, TimeUnit.MINUTES)", source)
        diagnosis = source.split("private fun networkFailure(", 1)[1].split("\n    }", 1)[0]
        for entry in ("SocketTimeoutException", "UnknownHostException", "ConnectException", "SSLException",
                      "SocketException", "EOFException", "error.javaClass.simpleName"):
            self.assertIn(entry, diagnosis)
        self.assertNotRegex(diagnosis, r"error\.(?:message|localizedMessage|toString)")

    def test_mobile_network_routes_and_retry_budget(self):
        source = read(KOTLIN / "ShangBridge.kt")
        for entry in (".connectTimeout(45, TimeUnit.SECONDS)", ".connectionPool(ConnectionPool(5, 2, TimeUnit.MINUTES))",
                      ".retryOnConnectionFailure(false)", ".followRedirects(false)", ".dns(MobileDns)",
                      "Dns.SYSTEM.lookup(hostname).sortedBy { if (it is Inet4Address) 0 else 1 }",
                      ".proxySelector(proxySelector)", "ProxySelector.getDefault()?.select(uri)",
                      "connectivity.defaultProxy", "Proxy.NO_PROXY", "Proxy(Proxy.Type.HTTP",
                      "proxy.pacFileUrl", "proxy.exclusionList", "lastProxy.getAndSet(routes)",
                      "client.connectionPool.evictAll()", "override fun isOneShot() = true"):
            self.assertIn(entry, source)
        before, updater = source.split("private val officialOtaClient = client.newBuilder()", 1)
        updater, after = updater.split("private val thirdClient =", 1)
        self.assertNotIn(".retryOnConnectionFailure(true)", before + after)
        self.assertIn(".retryOnConnectionFailure(true)", updater)
        self.assertIn('require(request.method == "GET")', updater)
        self.assertNotIn("officialOtaClient", source.split("fun httpRequest(", 1)[1].split("fun cancelRequest(", 1)[0])
        self.assertIn("ota.apply(officialOtaClient, base, key)", after)
        self.assertIn('key == OtaManager.DEFAULT_KEY &&', after)
        self.assertIn('(base == "https://nai.shangworlds.com" || base == "https://nai.shangworlds.com/")', after)
        self.assertIn(".dns(ThirdPartyDns)", after)
        method = source.split("fun httpRequest(", 1)[1].split("fun cancelRequest(", 1)[0]
        self.assertIn('if (method == "GET") AtomicInteger(2) else null', method)
        self.assertIn("remaining.decrementAndGet() < 0", source)
        self.assertIn("body?.toRequestBody(mediaType)?.let(::SingleUseBody)", method)
        retry = method.split("private fun failed(", 1)[1].split("override fun onFailure", 1)[0]
        for check in ("evictConnections()", "getBudget != null && getBudget.get() > 0 && !retried && error.retryable",
                      "!call.isCanceled() && calls[reqId] === call", "retried = true", "calls[reqId] = retry"):
            self.assertLess(retry.index(check), retry.index("retry.enqueue(this)"))
        self.assertEqual(method.count("retry.enqueue("), 1)
        self.assertIn("response.isSuccessful && (error.retryable || e is ProtocolException)", method)
        self.assertIn("calls.remove(reqId, call)", method)
        self.assertIn("failure(error, wireRequest.url.host)", retry)
        diagnostics = source.split("private fun failure(error: NetworkError", 1)[1].split("private fun respond(", 1)[0]
        self.assertEqual(re.findall(r'\.put\("(\w+)"', diagnostics), ["error", "errorKind", "host"])
        for kind in ("offline", "timeout", "dns", "ssl", "refused", "io"):
            self.assertIn('"' + kind + '"', diagnostics)
        self.assertNotRegex(diagnostics, r"error\.(?:message|localizedMessage|toString)|\.url|\.headers")

    def test_third_party_ssrf_and_bounded_responses(self):
        source = read(KOTLIN / "ShangBridge.kt")
        policy = source.split("private fun isPublicAddress(", 1)[1].split("private class MobileProxySelector", 1)[0]
        for entry in ("isAnyLocalAddress", "isLoopbackAddress", "isSiteLocalAddress", "isLinkLocalAddress",
                      "isMulticastAddress", "a == 100 && b in 64..127", "a >= 224", "b in 18..19",
                      "prefix in 0x2000..0x3fff", "prefix != 0x2002", "c == 0x0d && d == 0xb8",
                      "prefix == 0x3fff", "OsConstants.AF_INET6", "OsConstants.AF_INET",
                      "isPublicAddress(requireNotNull(Os.inet_pton(family, host)))",
                      "val addresses = MobileDns.lookup(hostname)", "!addresses.all(::isPublicAddress)"):
            self.assertIn(entry, policy)
        self.assertLess(policy.index("!addresses.all("), policy.index("return addresses"))
        direct = source.split("private val thirdClient =", 1)[1].split(".build()", 1)[0]
        for entry in ("baseClient.newBuilder()", ".connectionPool(ConnectionPool())",
                      ".proxy(Proxy.NO_PROXY)", ".dns(ThirdPartyDns)"):
            self.assertIn(entry, direct)
        self.assertIn(".followSslRedirects(false)", source)
        self.assertIn("PROBE_LIMIT = 256L * 1024", source)
        self.assertIn("IMAGE_LIMIT = 32L * 1024 * 1024", source)
        method = source.split("fun httpRequest(", 1)[1].split("fun cancelRequest(", 1)[0]
        for entry in ('payload.optBoolean("thirdParty")', '"user/subscription"', '"user/data"',
                      '"ai/generate-image"', '"ai/augment-image"', '"ai/upscale"', "require(target.isHttps",
                      "checkThirdHost(target.host)", "if (thirdParty) thirdClient else client"):
            self.assertLess(method.index(entry), method.index("transport.newCall("))
        self.assertIn("if (!thirdParty && getBudget != null", method)
        self.assertIn("if (thirdParty && query) call.timeout().timeout(10, TimeUnit.SECONDS)", method)
        for entry in ("if (query) PROBE_LIMIT else IMAGE_LIMIT", "content.contentLength() > limit",
                      "content.source().request(limit + 1)"):
            self.assertLess(method.index(entry), method.index("content.bytes()"))

    def test_bridge(self):
        source = read(KOTLIN / "ShangBridge.kt")
        methods = re.findall(r"@JavascriptInterface\s+fun (\w+\([^)]*\))", source)
        self.assertCountEqual(methods, [
            "httpRequest(reqId: String, payloadJson: String)", "cancelRequest(reqId: String)",
            "applyMobileOta(id: String, payloadJson: String)", "confirmOtaReady()", "getOtaStatus()", "reloadApp()",
            "openPaymentUrl(url: String)", "openAccountPortal(reqId: String, ticket: String)",
            "vaultAutoSupported()", "vaultAsync(reqId: String, operation: String, payloadJson: String)",
            "saveToGallery(filename: String, base64Data: String)", "shareImage(filename: String, base64Data: String)",
            "saveToGalleryAsync(reqId: String, filename: String, base64Data: String)",
            "shareImageAsync(reqId: String, filename: String, base64Data: String)",
            "exportJsonAsync(reqId: String, filename: String, base64Data: String)",
            "openCodexBrowser(url: String)", "syncCodexState(json: String)", "readCodexClipboard()", "showCodexToast(message: String)",
            "haptic(kind: String)", "setSystemBars(isDark: Boolean)", "getAppInfo()",
        ])
        haptic = source.split("fun haptic(kind: String)", 1)[1].split("@JavascriptInterface", 1)[0]
        for entry in ('"tick" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE)',
                      "HapticFeedbackConstants.SEGMENT_TICK", "HapticFeedbackConstants.CLOCK_TICK",
                      '"tap" -> HapticFeedbackConstants.VIRTUAL_KEY', '"light" -> HapticFeedbackConstants.KEYBOARD_TAP',
                      '"success", "confirm" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)',
                      "HapticFeedbackConstants.CONFIRM", "HapticFeedbackConstants.CONTEXT_CLICK",
                      '"error" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)',
                      "HapticFeedbackConstants.REJECT", "HapticFeedbackConstants.LONG_PRESS",
                      "webView.post", "webView.performHapticFeedback(feedback)"):
            self.assertIn(entry, haptic)
        self.assertNotIn("FLAG_IGNORE_", haptic)
        for entry in ("OkHttpClient.Builder()", 'startsWith("https://"', 'startsWith("http://"',
                      ".toHttpUrl()", ".followRedirects(false)", ".connectionPool(ConnectionPool(",
                      '"GET", "POST", "PUT", "DELETE"', "request.header(", '"bodyBase64"', "Charsets.UTF_8",
                      '"responseType"', '"base64"', 'put("body", data)', 'put("status", it.code)',
                      "call.enqueue(", "calls[reqId]?.cancel()", "webView.post", "JSONObject.quote(result.toString())",
                      "webView.evaluateJavascript", "window.__shangHttpCallback", "MediaStore.Images.Media.IS_PENDING",
                      '"Pictures/NovelAI-Shang/"', "getExternalFilesDir", "MediaScannerConnection.scanFile",
                      'File(activity.cacheDir, "shared")', "FileProvider.getUriForFile", "Intent.ACTION_SEND",
                      "Intent.FLAG_GRANT_READ_URI_PERMISSION", "Intent.createChooser", "isAppearanceLightStatusBars",
                      "isAppearanceLightNavigationBars", 'Color.parseColor(if (isDark) "#12100E" else "#F7F4EE")',
                      'put("standalone", true)', 'put("platform", "android")',
                      'put("version", BuildConfig.VERSION_NAME)', 'put("versionCode", BuildConfig.VERSION_CODE)',
                      'put("sdk", Build.VERSION.SDK_INT)', 'openOutputStream(uri, "wt")', 'createDocument(filename)'):
            self.assertIn(entry, source)

    def test_relay_binary_transport_and_external_checkout(self):
        source = read(KOTLIN / "ShangBridge.kt")
        method = source.split("fun httpRequest(", 1)[1].split("fun cancelRequest(", 1)[0]
        for entry in ('require(target.username.isEmpty() && target.password.isEmpty())',
                      'if (key.equals("X-Claim-Token", ignoreCase = true)) require(target.isHttps)',
                      'if (key.equals("Range", ignoreCase = true)) range = true',
                      'request.header(key, value)', 'if (range) request.header("Accept-Encoding", "identity")',
                      'Base64.decode(payload.getString("bodyBase64"), Base64.DEFAULT)',
                      'if (mediaType == null) mediaType = "application/octet-stream".toMediaType()',
                      'val binary = payload.optString("responseType") == "base64"',
                      'binary -> Base64.encodeToString(content.bytes(), Base64.NO_WRAP)'):
            self.assertIn(entry, method)
        payment = source.split("fun openPaymentUrl(", 1)[1].split("\n    }", 1)[0]
        for entry in ('url.toHttpUrlOrNull() ?: return false', '!target.isHttps', 'target.username.isNotEmpty()',
                      'target.password.isNotEmpty()', 'Intent.ACTION_VIEW', 'Intent.CATEGORY_BROWSABLE'):
            self.assertLess(payment.index(entry), payment.index("activity.startActivity(intent)"))
        self.assertNotRegex(payment, r"loadUrl|showCodex|parseUri|evaluateJavascript")

    def test_codex_browser(self):
        bridge = read(KOTLIN / "ShangBridge.kt")
        sites = re.findall(r'CodexSite\("(\w+)", "([^"]+)", R.string.(\w+)\)', bridge)
        self.assertEqual(sites, [
            ("quicktag", "https://novelai.quicktagcloud.com/?c=artist_nai5_personal", "codex_title"),
            ("tags_gallery", "https://tags.gallery/", "codex_tags_gallery"),
            ("nai_bot", "https://nai-bot.pages.dev/", "codex_nai_bot"),
            ("taste_universe", "https://taste-universe.vercel.app/", "codex_taste_universe"),
            ("prompt_vault", "https://prompt-vault-gallery.pages.dev/", "codex_prompt_vault"),
        ])
        for entry in ('url.startsWith("https://")', 'codexHosts[Uri.parse(url).encodedAuthority]',
                      'codexSites.associateBy { Uri.parse(it.url).encodedAuthority }',
                      'url.none { it == \'\\\\\' || it.isWhitespace() || it.isISOControl() }',
                      'isCodexPage(url: String): Boolean = codexSite(url) != null',
                      'if (!isCodexPage(url)) return false', 'showCodex(url, dark)'):
            self.assertIn(entry, bridge)
        activity = read(KOTLIN / "MainActivity.kt")
        self.assertIn('root.setBackgroundColor(Color.parseColor("#F7F4EE"))', activity)
        self.assertIn('Color.parseColor(if (dark) "#12100E" else "#F7F4EE")', activity)
        self.assertIn('window.__shangCodexSync($state)', activity)
        self.assertIn('options.put("state", codexState)', activity)
        self.assertIn('webView.post { syncCodex(state) }', bridge)
        self.assertEqual(activity.count('.addJavascriptInterface('), 2)
        self.assertEqual(re.findall(r'@JavascriptInterface\s+fun (\w+)', activity), ["closeBrowser", "sendPick"])
        remote = activity.split("private fun openCodex(", 1)[1]
        for entry in ('val overlay = FrameLayout(this)', 'val browser = WebView(this)',
                      'setLayerType(View.LAYER_TYPE_HARDWARE, null)', 'allowFileAccess = false',
                      'allowContentAccess = false', 'MIXED_CONTENT_NEVER_ALLOW', 'root.addView(overlay)',
                      'browser.addJavascriptInterface(CodexPicker(browser, nonce), "ShangCodex")',
                      'UUID.randomUUID()', 'pick.remove("nonce") != nonce', 'JSONObject.quote(pick.toString())',
                      'fun closeBrowser(nonce: String)', 'if (nonce != this.nonce) return',
                      'browser === codexView && browser.url?.let(::isCodexPage) == true',
                      'MotionEvent.ACTION_UP', 'onBackPressedDispatcher.onBackPressed()',
                      'onPageCommitVisible', 'GradientDrawable()', 'codexReturnPending = true',
                      'window.__shangCodexPick($argument)', 'browser !== codexView', 'isCodexPage(target)',
                      'shouldOverrideUrlLoading', 'shouldInterceptRequest', 'onPageStarted', 'onPageFinished',
                      'view.url == url && isCodexPage(url)', 'browser.reload()', 'Intent.ACTION_VIEW',
                      'browser.removeJavascriptInterface("ShangCodex")', 'browser.destroy()'):
            self.assertIn(entry, remote)
        self.assertNotIn('browser.addJavascriptInterface(bridge', remote)
        send = remote.split('fun sendPick(', 1)[1].split('private fun closeCodex()', 1)[0]
        self.assertEqual(send.count('closeCodex()'), 1)
        self.assertIn('pick.optString("action") !in setOf("save", "ai", "draft")', send)
        self.assertIn('if (pick.getString("action") != "save") closeCodex()', send)
        self.assertLess(send.index('closeCodex()'), send.index('window.__shangCodexPick'))
        self.assertLess(activity.index('if (it.canGoBack()) it.goBack() else closeCodex()'),
                        activity.index('window.__shangHandleBack'))

    def test_codex_external_return(self):
        activity = read(KOTLIN / "MainActivity.kt")
        for entry in ('override fun onNewIntent(intent: Intent)', 'uri.scheme == "novelaishang"',
                      'uri.encodedAuthority in setOf("return", "quicktag")', 'override fun onResume()',
                      'if (!codexReturnPending || !homeReady) return', 'window.__shangCodexReturn($argument)'):
            self.assertIn(entry, activity)
        self.assertEqual(activity.count('webView.loadUrl(HOME)'), 1)
        self.assertNotRegex(activity, r'\.primaryClip\b')
        returning = activity.split('private fun deliverCodexReturn()', 1)[1].split('\n    }', 1)[0]
        self.assertNotIn('readCodexClipboard', returning)
        self.assertIn('codexView?.url?.let(::codexSite)?.id', returning)
        self.assertIn('clipboard.primaryClip', read(KOTLIN / "ShangBridge.kt"))
        web = read(MOBILE / "web/artist-store.js")
        self.assertIn("← 返回创作", web)
        self.assertIn('window.__shangCodexReturn', web)
        self.assertLess(web.index('paste.onclick'), web.index('readCodexClipboard()'))

    def test_codex_copy_scope_and_source(self):
        activity = read(KOTLIN / "MainActivity.kt")
        for entry in ('codexSites.associateWith', 'browser.loadUrl(site.url)', 'selectSite(site)',
                      'clipboard::addPrimaryClipChangedListener', 'clipboard::removePrimaryClipChangedListener',
                      'isChecked = codexState.optBoolean("autoSave")', 'if (autoSave.isChecked) watchCopies(listener)',
                      'watchCopies(if (enabled) listener else null)', 'window.__shangCodexAutoSave($enabled)',
                      'ClipboardManager.OnPrimaryClipChangedListener { importClipboard(true) }',
                      'item(R.string.codex_paste, actions) { importClipboard(false) }',
                      'if (pick.has("clipboard") && !pick.optBoolean("auto")) return'):
            self.assertIn(entry, activity)
        collect = activity.split('fun importClipboard(auto: Boolean)', 1)[1].split('val actions =', 1)[0]
        self.assertEqual(activity.count('readCodexClipboard()'), 1)
        for check in ('browser !== codexView', '!browser.hasWindowFocus()', 'codexReturnPending',
                      'browser.url?.let(::isCodexPage) != true', 'ClipDescription.EXTRA_IS_SENSITIVE'):
            self.assertLess(collect.index(check), collect.index('bridge.readCodexClipboard()'))
        self.assertNotIn('browser.evaluateJavascript', collect)
        delivery = activity.split('private fun deliverPick(', 1)[1].split('private fun closeCodex()', 1)[0]
        for check in ('val site = browser.url?.let(::codexSite) ?: return', 'copyListener == null',
                      'text.length !in 1..32000', 'hash == key && now - time < 2500L', 'pick.put("site", site.id)'):
            self.assertLess(delivery.index(check), delivery.index('JSONObject.quote(pick.toString())'))
        self.assertNotIn('browser.evaluateJavascript', delivery)
        self.assertIn('watchCopies(null)', activity.split('private fun closeCodex()', 1)[1])

    def test_codex_picker(self):
        self.assertIn('assets.open("codex-picker.js")', read(KOTLIN / "MainActivity.kt"))
        picker = read(MAIN / "assets/codex-picker.js")
        for entry in ('location.origin !== origin', 'pointer-events:none', 'pointer-events:auto',
                      'aria-expanded', 'data-zoom', 'event.isTrusted', 'window.ShangCodex.sendPick(',
                      'shangCodexBadges', 'new IntersectionObserver', 'new MutationObserver',
                      'window.__shangCodexSync', "button('draft', draft)", 'event.stopPropagation()',
                      'window.ShangCodex.closeBrowser(nonce)'):
            self.assertIn(entry, picker)
        self.assertNotIn('ShangAndroid', picker)
        self.assertNotIn('readText(', picker)
        for locale, names in (
            ('values', ['Codex Gallery', 'TAGs Gallery', 'NAI-Bot Codex', 'Taste Universe', 'PromptVault']),
            ('values-zh-rCN', ['法典图鉴', 'TAGs 见本帐', 'NAI-Bot 法典', '品味宇宙', 'PromptVault']),
            ('values-ja', ['法典図鑑', 'TAGs 見本帳', 'NAI-Bot 法典', '嗜好の宇宙', 'PromptVault']),
        ):
            strings = ET.parse(MAIN / "res" / locale / "strings.xml")
            sites = ('title', 'tags_gallery', 'nai_bot', 'taste_universe', 'prompt_vault')
            self.assertEqual([strings.findtext(f"string[@name='codex_{key}']") for key in sites], names)
            for key in ('back', 'title', 'reload', 'external', 'save', 'saving', 'ai', 'toggle', 'auto', 'paste', 'empty'):
                self.assertTrue(strings.findtext(f"string[@name='codex_{key}']"))
        for label in ('← 返回 App', '法典图鉴', '刷新', '外开', '收藏到画师串', 'AI 填入'):
            self.assertIn(label, read(MAIN / "res/values-zh-rCN/strings.xml"))

    def test_async_image_actions(self):
        source = read(KOTLIN / "ShangBridge.kt")
        for name, share in (("saveToGalleryAsync", "false"), ("shareImageAsync", "true")):
            method = source.split(f"fun {name}(", 1)[1].split("\n    }", 1)[0]
            self.assertIn(f"media.execute {{ imageOperation(reqId, filename, base64Data, share = {share}) }}", method)
        for entry in ("Executors.newSingleThreadExecutor()", "media.shutdown()", "activity.runOnUiThread",
                      "window.__shangActionCallback($args)", "JSONObject.quote(reqId)", "JSONObject.quote(outcome)",
                      "media.execute { cleanShares() }", "file.lastModified() < cutoff", "file.delete()"):
            self.assertIn(entry, source)

    def test_launcher_icons(self):
        for density, size in zip(("mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"), (48, 72, 96, 144, 192)):
            for icon in ("ic_launcher.png", "ic_launcher_round.png"):
                with self.subTest(density=density, icon=icon):
                    data = (MAIN / "res" / f"mipmap-{density}" / icon).read_bytes()
                    self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
                    offset, pixels = 8, bytearray()
                    while offset < len(data):
                        size_bytes, tag = struct.unpack_from(">I4s", data, offset)
                        end = offset + size_bytes + 8
                        expected_crc, = struct.unpack_from(">I", data, end)
                        self.assertEqual(zlib.crc32(data[offset + 4:end]), expected_crc)
                        content = data[offset + 8:end]
                        if tag == b"IHDR":
                            self.assertEqual(struct.unpack(">IIBBBBB", content), (size, size, 8, 6, 0, 0, 0))
                        if tag == b"IDAT":
                            pixels.extend(content)
                        offset = end + 4
                    self.assertEqual(tag, b"IEND")
                    self.assertEqual(len(zlib.decompress(pixels)), size * (1 + size * 4))

    def test_workflow(self):
        # Check this workflow's indentation and ordered steps, not arbitrary YAML.
        header, steps = read(WORKFLOW).rstrip().split("\n    steps:\n")
        self.assertEqual(header, dedent("""
            name: Android APK

            "on":
              push:
                paths:
                  - 'mobile/**'
                  - '.github/workflows/android-apk.yml'
              pull_request:
              workflow_dispatch:

            permissions:
              contents: read

            jobs:
              apk:
                runs-on: ubuntu-latest
        """).strip())
        checkout, python, node, tests, java, gradle, build, package, upload = re.split(
            r"^      - ", steps, flags=re.M)[1:]
        self.assertRegex(checkout, r"^uses: actions/checkout@[a-f0-9]{40}\n        with:\n          persist-credentials: false\n$")
        self.assertRegex(python, r"^uses: actions/setup-python@[a-f0-9]{40}\n        with:\n          python-version: '3.12'\n$")
        self.assertEqual(node, "uses: actions/setup-node@v4\n        with:\n          node-version: '24'\n")
        self.assertIn("        run: |\n          node mobile/tests/test_mobile_standalone.mjs\n"
                      "          python3 -B -m unittest mobile/tests/test_android_project.py\n", tests)
        self.assertEqual(java, "uses: actions/setup-java@v4\n        with:\n"
                         "          distribution: temurin\n          java-version: '17'\n")
        self.assertEqual(gradle, "uses: gradle/actions/setup-gradle@v4\n        with:\n          gradle-version: '8.10.2'\n")
        self.assertEqual(build.splitlines(), [
            "name: Build debug APK",
            "        shell: bash",
            "        working-directory: mobile/android",
            "        run: |",
            "          for attempt in 1 2 3; do",
            "            if gradle assembleDebug --no-daemon --stacktrace; then",
            "              break",
            "            fi",
            '            if [ "$attempt" -eq 3 ]; then exit 1; fi',
            '            echo "Gradle attempt $attempt failed. Retrying in 10 seconds..."',
            "            sleep 10",
            "          done",
        ])
        prefix = "mobile/android/app/build/outputs/shang"
        self.assertIn("        id: package\n        shell: bash\n        run: |\n", package)
        commands = dedent(package.split("        run: |\n")[1]).splitlines()
        self.assertEqual(commands, [
            "version=$(python3 -B tools/package_release.py --version)",
            'echo "version=$version" >> "$GITHUB_OUTPUT"',
            f"dir={prefix}",
            'apk="$dir/NovelAI-Shang-$version-android.apk"',
            'mv "$dir/NovelAI-Shang-android.apk" "$apk"',
            'test -s "$apk"', 'unzip -tq "$apk"',
            "for file in mobile/web/*; do",
            '  cmp "$file" <(unzip -p "$apk" "assets/web/$(basename "$file")")',
            "done", 'cd "$dir"',
            'sha256sum "NovelAI-Shang-$version-android.apk" > SHA256SUMS-android.txt',
            "sha256sum --check SHA256SUMS-android.txt",
        ])
        self.assertEqual(upload.splitlines(), [
            "uses: actions/upload-artifact@v4", "        with:", "          name: NovelAI-Shang-android",
            "          if-no-files-found: error", "          path: |",
            "            " + prefix + "/NovelAI-Shang-${{ steps.package.outputs.version }}-android.apk",
            "            " + prefix + "/SHA256SUMS-android.txt",
        ])

    def test_dual_release(self):
        windows, android = read(RELEASE).split("\n  android-build:\n")
        android, publish = android.split("\n  publish:\n")
        gate = ("    if: github.ref == 'refs/heads/main' && (github.event_name == 'workflow_dispatch' || "
                "startsWith(github.event.head_commit.message, 'Release '))\n")
        self.assertIn("  windows-build:\n" + gate + "    runs-on: windows-latest\n", windows)
        self.assertNotIn("unittest discover", windows)
        self.assertIn("working-directory: source", windows)
        self.assertIn("python -B -m unittest test_app.py test_ai_providers.py test_workflow.py "
                      "test_character_coords.py test_locale.py", windows)
        self.assertIn("python -B source/build.py", windows)
        self.assertIn("python -B tools/package_release.py", windows)
        self.assertEqual(android.rstrip(), gate + read(WORKFLOW).split("\n  apk:\n")[1].rstrip())
        self.assertIn("    needs: [windows-build, android-build]\n", publish)
        self.assertEqual(publish.count("uses: actions/download-artifact@"), 2)
        self.assertIn("cat windows/SHA256SUMS.txt android/SHA256SUMS-android.txt > SHA256SUMS.txt", publish)
        self.assertIn("sha256sum --check --strict SHA256SUMS.txt", publish)
        self.assertIn("not release['draft'] or release['target_commitish'] != sha", publish)
        self.assertNotIn("--clobber", publish)
        compile(dedent(publish.rsplit("        run: |\n", 1)[1]), RELEASE.name, "exec")

    def test_no_embedded_credentials_or_machine_paths(self):
        forbidden = re.compile(
            r"-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|sk-|AIza|pst-)[\w-]{20,}"
            r"|Bearer\s+[A-Za-z0-9_.-]{24,}|(?:api[_-]?key|token|password)\s*[:=]\s*['\"][\w.-]{20,}"
            r"|[a-z]:[\\/]+(?:Users|Documents and Settings|Codex)[^'\"]*|/(?:home|Users)/[^/\s]+/"
            r"|[\w.%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"
            r"|\ufffd", re.I
        )
        for path in [WORKFLOW, RELEASE, *MOBILE.rglob("*")]:
            if not path.is_file() or set(path.parts) & {".gradle", ".kotlin", "build", "__pycache__", "node_modules"}:
                continue
            self.assertNotIn(path.suffix, {".jks", ".keystore", ".pem", ".p12"})
            if path.suffix in {".kt", ".kts", ".js", ".mjs", ".html", ".css", ".svg", ".json",
                               ".xml", ".properties", ".yml", ".py"}:
                self.assertFalse(forbidden.search(read(path)), f"Inspect {path.name} for sensitive literals")


if __name__ == "__main__":
    unittest.main()
