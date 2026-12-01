package com.getthere.app

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import java.io.ByteArrayInputStream
import java.io.IOException

/**
 * The web pages of GetThere (the map, the widget setup) are served from https://appassets.androidplatform.net/
 * straight out of the APK's assets/web, a secure origin so location and storage work. Their /api/... calls go
 * through [CtaProxy]; map tiles load from OpenFreeMap directly. Links to anywhere else open in the browser.
 */
object AppWeb {
    const val HOST = "appassets.androidplatform.net"
    const val ORIGIN = "https://$HOST"

    fun userAgent() = "GetThere/${BuildConfig.VERSION_NAME} (Android)"

    /** The project's public home: Transitous asks apps to name a contact in their User-Agent. */
    const val PROJECT_URL = "https://github.com/RicardoR2008/getthere"
    fun tripAgent() = "GetThere/${BuildConfig.VERSION_NAME} (Android; +$PROJECT_URL)"

    @SuppressLint("SetJavaScriptEnabled")
    fun configure(web: WebView, onPageFinished: () -> Unit = {}, onRendererGone: () -> Unit = {}) {
        val context = web.context
        val proxy = CtaProxy(userAgent(), tripAgent())
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            setGeolocationEnabled(true)
            allowFileAccess = false
            allowContentAccess = false
            mediaPlaybackRequiresUserGesture = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        web.isVerticalScrollBarEnabled = false
        web.isHorizontalScrollBarEnabled = false
        web.overScrollMode = WebView.OVER_SCROLL_NEVER
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val url = request.url
                if (url.scheme != "https" || url.host != HOST) return null // map tiles etc.: straight to the network
                val path = url.path ?: "/"
                return if (path.startsWith("/api/")) proxy.handle(url) else serveAsset(context, path)
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.host == HOST) return false
                openExternal(context, request.url.toString())
                return true
            }

            override fun onPageFinished(view: WebView, url: String) = onPageFinished()

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                // The page's process died (low memory). Start over instead of crashing.
                onRendererGone()
                return true
            }
        }
        val debuggable = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        WebView.setWebContentsDebuggingEnabled(debuggable)
    }

    private fun serveAsset(context: Context, path: String): WebResourceResponse {
        val p = if (path == "/") "/index.html" else path
        if (p.contains("..")) return notFound()
        return try {
            val stream = context.assets.open("web$p")
            val mime = mimeFor(p)
            val text = mime.startsWith("text/") || mime == "application/json" || mime == "image/svg+xml"
            WebResourceResponse(mime, if (text) "utf-8" else null, 200, "OK", mapOf("Cache-Control" to "no-cache"), stream)
        } catch (e: IOException) {
            notFound()
        }
    }

    private fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    private fun mimeFor(path: String): String = when (path.substringAfterLast('.', "").lowercase()) {
        "html" -> "text/html"
        "js", "mjs" -> "text/javascript"
        "css" -> "text/css"
        "json" -> "application/json"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "webp" -> "image/webp"
        "woff2" -> "font/woff2"
        "txt" -> "text/plain"
        else -> "application/octet-stream"
    }

    fun openExternal(context: Context, url: String) {
        val uri = Uri.parse(url)
        if (uri.scheme != "https") return
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(context, "No browser found", Toast.LENGTH_SHORT).show()
        }
    }
}
