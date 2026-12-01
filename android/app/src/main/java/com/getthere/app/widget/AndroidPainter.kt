package com.getthere.app.widget

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Typeface

/** The app's two faces for the widget picture, loaded once from assets/web/fonts (the map uses the same files). */
object WidgetFonts {
    class Set(val regular: Typeface, val bold: Typeface, val display: Typeface)

    @Volatile private var cache: Set? = null

    fun get(ctx: Context): Set = cache ?: synchronized(this) { cache ?: load(ctx).also { cache = it } }

    private fun load(ctx: Context): Set {
        val am = ctx.assets
        val fallback = Typeface.create("sans-serif-condensed", Typeface.NORMAL)
        val fallbackBold = Typeface.create("sans-serif-condensed", Typeface.BOLD)
        val regular = runCatching { Typeface.createFromAsset(am, "web/fonts/BarlowSemiCondensed-Medium.ttf") }.getOrNull() ?: fallback
        val bold = runCatching { Typeface.createFromAsset(am, "web/fonts/BarlowSemiCondensed-SemiBold.ttf") }.getOrNull() ?: fallbackBold
        val display = runCatching {
            Typeface.Builder(am, "web/fonts/BigShoulders-var.ttf").setFontVariationSettings("'wght' 800, 'opsz' 36").build()
        }.getOrNull() ?: bold
        return Set(regular, bold, display)
    }
}

/** [Painter] on an Android Canvas: what draws the picture in the real widgets. */
class AndroidPainter(private val canvas: Canvas, private val fonts: WidgetFonts.Set) : Painter {
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val ink = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply { fontFeatureSettings = "tnum" }

    override fun line(x1: Float, y1: Float, x2: Float, y2: Float, width: Float, color: Int) {
        stroke.color = color
        stroke.strokeWidth = width
        canvas.drawLine(x1, y1, x2, y2, stroke)
    }

    override fun circle(cx: Float, cy: Float, r: Float, color: Int) {
        fill.color = color
        canvas.drawCircle(cx, cy, r, fill)
    }

    override fun ring(cx: Float, cy: Float, r: Float, width: Float, color: Int) {
        ring.color = color
        ring.strokeWidth = width
        canvas.drawCircle(cx, cy, r, ring)
    }

    override fun roundRect(l: Float, t: Float, r: Float, b: Float, radius: Float, color: Int) {
        fill.color = color
        canvas.drawRoundRect(l, t, r, b, radius, radius, fill)
    }

    override fun polygon(xs: FloatArray, ys: FloatArray, color: Int) {
        val p = Path()
        p.moveTo(xs[0], ys[0])
        for (i in 1 until xs.size) p.lineTo(xs[i], ys[i])
        p.close()
        fill.color = color
        canvas.drawPath(p, fill)
    }

    private fun font(size: Float, face: Face) {
        ink.textSize = size
        ink.typeface = when (face) {
            Face.REGULAR -> fonts.regular
            Face.BOLD -> fonts.bold
            Face.DISPLAY -> fonts.display
        }
    }

    override fun text(s: String, x: Float, y: Float, size: Float, color: Int, face: Face, align: Align) {
        font(size, face)
        ink.color = color
        ink.textAlign = when (align) {
            Align.LEFT -> Paint.Align.LEFT
            Align.CENTER -> Paint.Align.CENTER
            Align.RIGHT -> Paint.Align.RIGHT
        }
        canvas.drawText(s, x, y, ink)
    }

    override fun textWidth(s: String, size: Float, face: Face): Float {
        font(size, face)
        return ink.measureText(s)
    }
}
