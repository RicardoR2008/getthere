package com.getthere.app.widget

import android.Manifest
import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Bundle
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.getthere.app.AppWeb
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors
import kotlin.math.roundToInt

/**
 * Opens when you add a GetThere widget (or choose "Edit" on one): pick the stop, the line and the direction in
 * the setup page (assets/web/widget.html), see a live preview, then "Add widget".
 */
class WidgetSetupActivity : ComponentActivity() {

    private lateinit var web: WebView
    private var widgetId = AppWidgetManager.INVALID_APPWIDGET_ID
    private var type = WidgetType.APPROACH
    private val io = Executors.newSingleThreadExecutor()
    private var pendingGeo: Pair<String, GeolocationPermissions.Callback>? = null

    private val locationPermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        val granted = result[Manifest.permission.ACCESS_FINE_LOCATION] == true || result[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        pendingGeo?.let { (origin, callback) -> callback.invoke(origin, granted, false) }
        pendingGeo = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT)
        )
        super.onCreate(savedInstanceState)
        widgetId = intent?.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID) ?: AppWidgetManager.INVALID_APPWIDGET_ID
        // Backing out without saving removes a widget that is being added.
        setResult(Activity.RESULT_CANCELED, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId))
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish()
            return
        }
        type = WidgetEngine.typeOf(this, widgetId)

        val dark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val bg = Color.parseColor(if (dark) "#0E0E0F" else "#EFEEEA")
        val root = FrameLayout(this).apply { setBackgroundColor(bg) }
        web = WebView(this).apply { setBackgroundColor(bg) }
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            WindowInsetsCompat.CONSUMED
        }

        AppWeb.configure(web, onRendererGone = { recreate() })
        // text follows the phone's font size setting, as in the map (MainActivity.textZoomFor)
        web.settings.textZoom = (resources.configuration.fontScale * 100f).roundToInt().coerceIn(85, 200)
        web.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
                if (!origin.startsWith(AppWeb.ORIGIN)) return callback.invoke(origin, false, false)
                val has = ContextCompat.checkSelfPermission(this@WidgetSetupActivity, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                    ContextCompat.checkSelfPermission(this@WidgetSetupActivity, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                if (has) callback.invoke(origin, true, false) else {
                    pendingGeo = origin to callback
                    locationPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
                }
            }
        }
        web.addJavascriptInterface(SetupBridge(), "GetThereWidget")
        web.loadUrl("${AppWeb.ORIGIN}/widget.html?type=${if (type == WidgetType.COUNTDOWN) "countdown" else "approach"}")
    }

    override fun onDestroy() {
        io.shutdown()
        if (::web.isInitialized) {
            web.removeJavascriptInterface("GetThereWidget")
            web.destroy()
        }
        super.onDestroy()
    }

    private fun callJs(fn: String, vararg args: String) {
        val list = args.joinToString(",") { JSONObject.quote(it) }
        runOnUiThread { if (::web.isInitialized) web.evaluateJavascript("window.GTW&&GTW.$fn($list)", null) }
    }

    /** Draws the widget as it will look, with live data, so the setup page can show it: at the size the home screen
     *  gives it (the launcher reports it for a widget being added or edited), else at the default size. */
    private fun previewPng(cfg: WidgetConfig, data: WidgetData, now: Long): String {
        val d = resources.displayMetrics.density
        val (wDp, hDp) = WidgetViews.sizeDp(AppWidgetManager.getInstance(this), widgetId, type)
        val views = WidgetViews.build(this, widgetId, type, cfg, data, now, wDp, hDp)
        val parent = FrameLayout(this)
        val v = views.apply(this, parent)
        val w = (wDp * d).roundToInt(); val h = (hDp * d).roundToInt()
        v.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY))
        v.layout(0, 0, w, h)
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        v.draw(Canvas(bmp))
        val out = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
        return "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    /** What the setup page may ask. */
    private inner class SetupBridge {
        @JavascriptInterface
        fun info(): String = JSONObject()
            .put("id", widgetId)
            .put("type", if (type == WidgetType.COUNTDOWN) "countdown" else "approach")
            .put("theme", if ((resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES) "dark" else "light")
            .put("transit", packageManager.getLaunchIntentForPackage(WidgetViews.TRANSIT_PACKAGE) != null)
            .put("config", WidgetStore.config(this@WidgetSetupActivity, widgetId)?.toJson() ?: JSONObject.NULL)
            .toString()

        @JavascriptInterface
        fun setKeys(bus: String, train: String) {
            WidgetStore.saveKeys(this@WidgetSetupActivity, bus, train)
        }

        /** Live preview: fetches the stop's arrivals and answers GTW.onPreview(token, pngDataUrl, summaryJson). */
        @JavascriptInterface
        fun preview(json: String, token: String) {
            val cfg = WidgetConfig.parse(json) ?: return
            io.execute {
                val now = System.currentTimeMillis()
                val data = try {
                    WidgetEngine.fetch(this@WidgetSetupActivity, listOf(cfg), now)[cfg] ?: WidgetData(emptyList(), now, "No data")
                } catch (e: Exception) {
                    WidgetData(emptyList(), now, "Can't reach CTA right now")
                }
                runOnUiThread {
                    val png = try { previewPng(cfg, data, now) } catch (e: Exception) { "" }
                    val summary = JSONObject().put("count", data.arrivals.size).put("error", data.error ?: "")
                        .put("next", data.arrivals.firstOrNull()?.minutes(now) ?: JSONObject.NULL)
                    callJs("onPreview", token, png, summary.toString())
                }
            }
        }

        @JavascriptInterface
        fun save(json: String) {
            val cfg = WidgetConfig.parse(json) ?: return
            io.execute {
                WidgetStore.save(this@WidgetSetupActivity, widgetId, cfg)
                WidgetEngine.refresh(this@WidgetSetupActivity, listOf(widgetId))
                WidgetEngine.schedule(this@WidgetSetupActivity)
                runOnUiThread {
                    setResult(Activity.RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId))
                    finish()
                }
            }
        }

        @JavascriptInterface
        fun cancel() = runOnUiThread { finish() }

        @JavascriptInterface
        fun openExternal(url: String) = runOnUiThread { AppWeb.openExternal(this@WidgetSetupActivity, url) }
    }
}
