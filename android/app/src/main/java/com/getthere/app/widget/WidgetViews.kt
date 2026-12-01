package com.getthere.app.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.os.SystemClock
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import com.getthere.app.MainActivity
import com.getthere.app.R
import kotlin.math.roundToInt
import kotlin.math.sqrt

enum class WidgetType { APPROACH, COUNTDOWN }

/** Builds what the home screen shows for one widget. */
object WidgetViews {
    const val TRANSIT_PACKAGE = "com.thetransitapp.droid"

    fun isDark(ctx: Context, cfg: WidgetConfig?): Boolean = when (cfg?.theme) {
        "dark" -> true
        "light" -> false
        else -> (ctx.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    }

    /** The widget's size in dp as the launcher reports it (portrait: min width, max height). */
    fun sizeDp(mgr: AppWidgetManager, id: Int, type: WidgetType): Pair<Int, Int> {
        val o = mgr.getAppWidgetOptions(id)
        val w = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0)
        val h = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)
        val (dw, dh) = if (type == WidgetType.APPROACH) 320 to 150 else 150 to 150
        return (if (w >= 60) w else dw) to (if (h >= 40) h else dh)
    }

    fun build(ctx: Context, id: Int, type: WidgetType, cfg: WidgetConfig, data: WidgetData?, now: Long, wDp: Int, hDp: Int): RemoteViews =
        if (type == WidgetType.APPROACH) approach(ctx, id, cfg, data, now, wDp, hDp) else countdown(ctx, id, cfg, data, now, wDp, hDp)

    private fun approach(ctx: Context, id: Int, cfg: WidgetConfig, data: WidgetData?, now: Long, wDp: Int, hDp: Int): RemoteViews {
        val dark = isDark(ctx, cfg)
        val theme = Theme(dark)
        val rv = RemoteViews(ctx.packageName, R.layout.widget_approach)
        header(rv, cfg, theme, dark, WidgetType.APPROACH)
        // A note too long for one line gets a second one when the widget is tall enough to spare it. On a short
        // widget it stays one line and ends in "…", so the track isn't squeezed.
        val lines = if (hDp >= 170 && !headerFits(ctx, cfg, wDp)) 2 else 1
        if (lines == 2) rv.setInt(R.id.toward, "setMaxLines", 2)
        val list = data?.upcoming(now).orEmpty()
        val trackW = (wDp - 28).coerceAtLeast(140)
        val trackH = (hDp - 102 - (lines - 1) * 18).coerceIn(44, 130)
        rv.setImageViewBitmap(R.id.track, track(ctx, cfg, list, now, dark, trackW, trackH, compact = false))
        rv.setContentDescription(R.id.track, describe(cfg, list, now))
        bigTime(rv, list.firstOrNull(), now, theme)
        rv.setTextViewText(R.id.then, statusOr(data, cfg, list) ?: Texts.then(list, now))
        rv.setTextColor(R.id.then, theme.sub)
        rv.setTextViewText(R.id.away, if (statusOr(data, cfg, list) == null) Texts.away(list.firstOrNull(), cfg) else "")
        rv.setTextColor(R.id.away, theme.sub)
        clicks(ctx, rv, id, cfg)
        return rv
    }

    private fun countdown(ctx: Context, id: Int, cfg: WidgetConfig, data: WidgetData?, now: Long, wDp: Int, hDp: Int): RemoteViews {
        val dark = isDark(ctx, cfg)
        val theme = Theme(dark)
        val rv = RemoteViews(ctx.packageName, R.layout.widget_countdown)
        header(rv, cfg, theme, dark, WidgetType.COUNTDOWN)
        val list = data?.upcoming(now).orEmpty()
        rv.setImageViewBitmap(R.id.track, track(ctx, cfg, list, now, dark, (wDp - 24).coerceAtLeast(90), 26, compact = true))
        rv.setContentDescription(R.id.track, describe(cfg, list, now))
        bigTime(rv, list.firstOrNull(), now, theme)
        rv.setTextViewText(R.id.away, statusOr(data, cfg, list) ?: Texts.away(list.firstOrNull(), cfg).ifEmpty { Texts.then(list, now) })
        rv.setTextColor(R.id.away, theme.sub)
        clicks(ctx, rv, id, cfg)
        return rv
    }

    /** Shown until the widget has a stop: tapping opens the setup screen. */
    fun needsSetup(ctx: Context, id: Int): RemoteViews {
        val dark = isDark(ctx, null)
        val theme = Theme(dark)
        val rv = RemoteViews(ctx.packageName, R.layout.widget_message)
        rv.setInt(android.R.id.background, "setBackgroundResource", if (dark) R.drawable.widget_bg_dark else R.drawable.widget_bg_light)
        rv.setTextViewText(R.id.message, ctx.getString(R.string.widget_setup))
        rv.setTextColor(R.id.message, theme.text)
        val intent = Intent(ctx, WidgetSetupActivity::class.java)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        rv.setOnClickPendingIntent(android.R.id.background, PendingIntent.getActivity(ctx, 30000 + id, intent, FLAGS))
        return rv
    }

    // ---- pieces -------------------------------------------------------------------------------------------------
    private fun header(rv: RemoteViews, cfg: WidgetConfig, theme: Theme, dark: Boolean, type: WidgetType) {
        rv.setInt(android.R.id.background, "setBackgroundResource", if (dark) R.drawable.widget_bg_dark else R.drawable.widget_bg_light)
        // the line's colour as a bar, like the strip on a platform sign; the name in plain ink. Your note (if you gave
        // one) sits next to it on the big widget and takes the header of the small one.
        val big = type == WidgetType.APPROACH
        rv.setInt(R.id.bar, "setBackgroundColor", Palette.lineColor(cfg, dark))
        rv.setTextViewText(R.id.line, if (big) cfg.lineName else Texts.countdownHeader(cfg))
        rv.setTextColor(R.id.line, theme.text)
        rv.setTextViewText(R.id.toward, if (big) Texts.headerAside(cfg) else Texts.countdownWay(cfg))
        rv.setTextColor(R.id.toward, theme.sub)
        rv.setTextViewText(R.id.station, if (big) Texts.stopLine(cfg) else Texts.title(cfg))
        rv.setTextColor(R.id.station, theme.text)
        rv.setInt(R.id.refresh, "setColorFilter", theme.sub)
    }

    /** Whether the big widget's header (the line's name, then your note or the direction) fits on one line. */
    private fun headerFits(ctx: Context, cfg: WidgetConfig, wDp: Int): Boolean {
        val m = ctx.resources.displayMetrics
        val size = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 14f, m)
        val bold = Paint().apply { textSize = size; typeface = Typeface.create("sans-serif-condensed", Typeface.BOLD) }
        val plain = Paint().apply { textSize = size; typeface = Typeface.create("sans-serif-condensed", Typeface.NORMAL) }
        // widget_approach.xml: 14 + 6dp padding, 42dp kept for the refresh button, the 5dp bar and its 8dp gap, 6dp before the aside
        val room = (wDp - 14 - 6 - 42 - 5 - 8 - 6) * m.density - bold.measureText(cfg.lineName)
        return plain.measureText(Texts.headerAside(cfg)) <= room
    }

    /** The big countdown: a ticking clock while it's minutes away, "Due" when it's here. */
    private fun bigTime(rv: RemoteViews, next: Approach?, now: Long, theme: Theme) {
        val eta = next?.eta
        if (next == null || eta == null || next.due || eta - now < Countdown.DUE_WITHIN) {
            rv.setViewVisibility(R.id.countdown, View.GONE)
            rv.setViewVisibility(R.id.big, View.VISIBLE)
            rv.setTextViewText(R.id.big, if (next == null || eta == null) "—" else "Due")
            rv.setTextColor(R.id.big, theme.text)
            return
        }
        rv.setViewVisibility(R.id.big, View.GONE)
        rv.setViewVisibility(R.id.countdown, View.VISIBLE)
        rv.setChronometer(R.id.countdown, SystemClock.elapsedRealtime() + (eta - now), null, true)
        rv.setChronometerCountDown(R.id.countdown, true)
        rv.setTextColor(R.id.countdown, theme.text)
    }

    /** A problem worth showing instead of times (no key, key refused, CTA unreachable, nothing coming). */
    private fun statusOr(data: WidgetData?, cfg: WidgetConfig, list: List<Approach>): String? = when {
        data == null -> "Updating…"
        data.error != null -> data.error
        list.isEmpty() -> if (cfg.isTrain) "No trains coming this way right now" else "No buses predicted in the next 30 min"
        else -> null
    }

    private fun describe(cfg: WidgetConfig, list: List<Approach>, now: Long): String {
        val label = Texts.note(cfg).let { if (it.isEmpty()) "" else "$it. " }
        val off = Texts.offName(cfg)?.let { ", getting off at $it" } ?: ""
        val where = "$label${cfg.lineName} ${Texts.toward(cfg)} at ${Texts.title(cfg)}$off"
        val next = list.firstOrNull() ?: return "$where: nothing coming right now"
        val m = next.minutes(now)
        return "$where: next one ${if (next.due || m == 0) "is due" else "in $m minutes"}, ${Texts.away(next, cfg)}"
    }

    /**
     * The line picture as a bitmap, drawn at the widget's real size. Kept under ~300k pixels so the update stays
     * well inside what Android lets one widget update carry.
     */
    private fun track(ctx: Context, cfg: WidgetConfig, list: List<Approach>, now: Long, dark: Boolean, wDp: Int, hDp: Int, compact: Boolean): Bitmap {
        val dm = ctx.resources.displayMetrics
        var d = dm.density
        val px = wDp * hDp * d * d
        if (px > 300_000f) d *= sqrt(300_000f / px)
        val w = (wDp * d).roundToInt().coerceAtLeast(1)
        val h = (hDp * d).roundToInt().coerceAtLeast(1)
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        Track.draw(AndroidPainter(Canvas(bmp), WidgetFonts.get(ctx)), w.toFloat(), h.toFloat(), Track.model(cfg, list, now, dark), Theme(dark), d, ctx.resources.configuration.fontScale, compact)
        return bmp
    }

    private fun clicks(ctx: Context, rv: RemoteViews, id: Int, cfg: WidgetConfig) {
        rv.setOnClickPendingIntent(android.R.id.background, tapIntent(ctx, id, cfg))
        val refresh = Intent(ctx, WidgetUpdateReceiver::class.java).setAction(WidgetEngine.ACTION_REFRESH).putExtra(WidgetEngine.EXTRA_ID, id)
        rv.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(ctx, 10000 + id, refresh, FLAGS))
    }

    /** Tapping the widget opens Transit (if it's installed and chosen), else GetThere's map at your stop. */
    private fun tapIntent(ctx: Context, id: Int, cfg: WidgetConfig): PendingIntent {
        val transit = if (cfg.tap == "transit") ctx.packageManager.getLaunchIntentForPackage(TRANSIT_PACKAGE) else null
        val intent = transit?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) ?: Intent(ctx, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(MainActivity.EXTRA_FOCUS_KIND, if (cfg.isTrain) "station" else "stop")
            .putExtra(MainActivity.EXTRA_FOCUS_ID, cfg.stop.id)
        return PendingIntent.getActivity(ctx, 20000 + id, intent, FLAGS)
    }

    private const val FLAGS = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
}
