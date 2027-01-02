package com.mizifelix.novelaishang

import android.app.Activity
import android.app.Dialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import java.io.ByteArrayInputStream

/** A separate, bridge-free view. Only a single-use proof crosses from the local app. */
internal class AccountPortal(private val activity: Activity) {
    private val entry = "https://nai.shangworlds.com/v1/account/portal-entry"
    private var sheet: Dialog? = null

    fun close() = sheet?.dismiss()

    fun open(ticket: String, finished: (Boolean) -> Unit) {
        if (!Regex("[A-Za-z0-9_-]{43}").matches(ticket) || sheet != null ||
            activity.isFinishing || activity.isDestroyed) return finished(false)

        val dialog = Dialog(activity, android.R.style.Theme_DeviceDefault_Light_NoActionBar)
        val root = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        val bar = LinearLayout(activity).apply { gravity = Gravity.CENTER_VERTICAL }
        val spinner = ProgressBar(activity, null, android.R.attr.progressBarStyleSmall)
        bar.addView(Button(activity).apply {
            setText(android.R.string.cancel)
            setOnClickListener { dialog.dismiss() }
        })
        bar.addView(TextView(activity).apply {
            text = Uri.parse(entry).host
            gravity = Gravity.CENTER
            setTextColor(android.graphics.Color.DKGRAY)
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(spinner)
        root.addView(bar)
        val browser = WebView(activity).apply {
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = false
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                cacheMode = WebSettings.LOAD_NO_CACHE
                userAgentString = userAgentString + " ShangPortal/1"
                setSupportMultipleWindows(false)
                javaScriptCanOpenWindowsAutomatically = true
            }
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
        }
        root.addView(browser, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        dialog.setContentView(root)
        var failed = false
        fun fail() {
            failed = true
            dialog.dismiss()
        }
        val timeout = Runnable { fail() }
        browser.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val uri = request.url
                if (uri.scheme == "https" && uri.encodedAuthority == "nai.shangworlds.com" &&
                    (!request.isForMainFrame || (uri.toString() == entry && request.method == "POST"))) return null
                return WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(byteArrayOf()))
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                if (request.isForMainFrame && uri.scheme == "https" &&
                    (uri.encodedAuthority == "ezfu.cn" ||
                        (uri.encodedAuthority == "nai.shangworlds.com" && uri.path in listOf("/pricing", "/downloads/", "/")))) {
                    try {
                        activity.startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
                    } catch (_: ActivityNotFoundException) {
                        fail()
                    }
                }
                return true
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (url.substringBefore('#') == entry) {
                    browser.removeCallbacks(timeout)
                    spinner.visibility = View.INVISIBLE
                }
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) fail()
            }

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, error: WebResourceResponse) {
                if (request.isForMainFrame) fail()
            }
        }
        dialog.setOnDismissListener {
            browser.removeCallbacks(timeout)
            browser.stopLoading()
            root.removeView(browser)
            browser.destroy()
            sheet = null
            finished(!failed)
        }
        sheet = dialog
        dialog.show()
        browser.postDelayed(timeout, 20000)
        browser.postUrl(entry, ("ticket=" + ticket).toByteArray(Charsets.US_ASCII))
    }
}
