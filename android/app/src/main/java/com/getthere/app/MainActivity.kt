package com.getthere.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Bundle
import android.view.HapticFeedbackConstants
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.getthere.app.widget.WidgetEngine
import com.getthere.app.widget.WidgetStore
import kotlin.math.roundToInt

/**
 * Thin native shell around the GetThere map (assets/web, served by [AppWeb]).
 *
 * Edge to edge: the map runs under the status and navigation bars. The bar sizes go to the page as CSS
 * variables (GT.setInsets), so the search bar and tab bar sit clear of them. When the keyboard opens, the
 * WebView is shortened by the keyboard's height instead.
 */
class MainActivity : ComponentActivity() {

    private lateinit var root: FrameLayout
    private lateinit var web: WebView
    private var insetsJs = "0,0,0,0"
    private var pageReady = false
    private var pendingFocus: String? = null
    private var pendingGeo: Pair<String, GeolocationPermissions.Callback>? = null

    private val locationPermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        val granted = result[Manifest.permission.ACCESS_FINE_LOCATION] == true || result[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        pendingGeo?.let { (origin, callback) -> callback.invoke(origin, granted, false) }
        pendingGeo = null
    }

    private val backCallback = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
            web.evaluateJavascript("(function(){try{return !!(window.GT&&GT.handleBack())}catch(e){return false}})()") { result ->
                if (result != "true") {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    isEnabled = true
                }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT)
        )
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false

        val bg = if (isSystemDark(resources.configuration)) DARK_BG else LIGHT_BG
        root = FrameLayout(this).apply { setBackgroundColor(bg) }
        web = WebView(this).apply { setBackgroundColor(bg) }
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)

        installInsets()
        AppWeb.configure(web, onPageFinished = {
            pageReady = true
            pushInsets()
            pushTheme()
            pendingFocus?.let { web.evaluateJavascript(it, null) }
            pendingFocus = null
        }, onRendererGone = { recreate() })
        web.settings.textZoom = textZoomFor(resources.configuration)
        web.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
                if (!origin.startsWith(AppWeb.ORIGIN)) {
                    callback.invoke(origin, false, false)
                    return
                }
                if (hasLocationPermission()) {
                    callback.invoke(origin, true, false)
                } else {
                    pendingGeo = origin to callback
                    locationPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
                }
            }

            override fun onGeolocationPermissionsHidePrompt() {
                pendingGeo = null
            }
        }
        web.addJavascriptInterface(Bridge(), "GetThereNative")
        onBackPressedDispatcher.addCallback(this, backCallback)
        handleFocus(intent)
        web.loadUrl("${AppWeb.ORIGIN}/index.html")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleFocus(intent)
    }

    /** A widget tapped with "Tap opens: GetThere map" lands here with the stop to show. */
    private fun handleFocus(intent: Intent?) {
        val kind = intent?.getStringExtra(EXTRA_FOCUS_KIND) ?: return
        val id = intent.getIntExtra(EXTRA_FOCUS_ID, 0)
        if (id <= 0 || (kind != "station" && kind != "stop")) return
        val js = "window.GT&&GT.focus('$kind',$id)"
        if (pageReady) web.evaluateJavascript(js, null) else pendingFocus = js
    }

    private fun installInsets() {
        val bars = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val safe = insets.getInsets(bars)
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val imeOpen = ime.bottom > safe.bottom
            // Absolute values on every pass, so repeated callbacks never stack.
            view.setPadding(0, 0, 0, if (imeOpen) ime.bottom else 0)
            val d = resources.displayMetrics.density
            fun css(px: Int) = (px / d).roundToInt()
            insetsJs = "${css(safe.top)},${css(safe.right)},${if (imeOpen) 0 else css(safe.bottom)},${css(safe.left)}"
            pushInsets()
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(root)
    }

    private fun pushInsets() {
        if (::web.isInitialized) web.evaluateJavascript("window.GT&&GT.setInsets($insetsJs)", null)
    }

    private fun pushTheme(config: Configuration = resources.configuration) {
        if (::web.isInitialized) web.evaluateJavascript("window.GT&&GT.onSystemTheme('${if (isSystemDark(config)) "dark" else "light"}')", null)
    }

    private fun hasLocationPermission() =
        ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    override fun onPause() {
        // Stop polling CTA and animating while GetThere isn't on screen.
        if (::web.isInitialized) {
            web.evaluateJavascript("window.GT&&GT.onPause()", null)
            web.onPause()
        }
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        if (::web.isInitialized) {
            web.onResume()
            web.evaluateJavascript("window.GT&&GT.onResume()", null)
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        web.settings.textZoom = textZoomFor(newConfig)
        pushTheme(newConfig)
    }

    override fun onDestroy() {
        if (::web.isInitialized) {
            web.removeJavascriptInterface("GetThereNative")
            web.destroy()
        }
        super.onDestroy()
    }

    private fun isSystemDark(config: Configuration): Boolean =
        (config.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private fun textZoomFor(config: Configuration): Int = (config.fontScale * 100f).roundToInt().coerceIn(85, 200)

    private fun applyBars(dark: Boolean, bg: String) {
        val color = runCatching { Color.parseColor(bg) }.getOrDefault(if (dark) DARK_BG else LIGHT_BG)
        root.setBackgroundColor(color)
        web.setBackgroundColor(color)
        window.setBackgroundDrawable(ColorDrawable(color))
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    /** What the page may ask of the phone. Nothing here reads or sends your data anywhere. */
    private inner class Bridge {
        @JavascriptInterface
        fun systemTheme(): String = if (isSystemDark(resources.configuration)) "dark" else "light"

        @JavascriptInterface
        fun setBars(dark: Boolean, bg: String) = runOnUiThread { applyBars(dark, bg) }

        @JavascriptInterface
        fun openExternal(url: String) = runOnUiThread { AppWeb.openExternal(this@MainActivity, url) }

        @JavascriptInterface
        fun haptic() = runOnUiThread { web.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP) }

        @JavascriptInterface
        fun appVersion(): String = BuildConfig.VERSION_NAME

        /** The page keeps your CTA keys; the widgets need them too, outside the page. */
        @JavascriptInterface
        fun setKeys(bus: String, train: String) {
            if (WidgetStore.saveKeys(this@MainActivity, bus, train)) WidgetEngine.refreshSoon(this@MainActivity)
        }
    }

    companion object {
        const val EXTRA_FOCUS_KIND = "com.getthere.app.FOCUS_KIND"
        const val EXTRA_FOCUS_ID = "com.getthere.app.FOCUS_ID"
        private val DARK_BG = Color.parseColor("#0E0E0F")
        private val LIGHT_BG = Color.parseColor("#EFEEEA")
    }
}
