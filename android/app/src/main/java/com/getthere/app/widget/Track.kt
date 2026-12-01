package com.getthere.app.widget

import kotlin.math.max
import kotlin.math.min

/*
 * The picture in the middle of a widget: the line running into your stop, the stops before it as ticks (like a
 * station diagram), and each train or bus drawn where it is now, moving towards you from the left. Drawn through
 * [Painter], so the same code paints the real widget (Android Canvas) and the previews made on the PC (src/test).
 * All sizes are in dp and multiplied by the density; colours are 0xAARRGGBB. Look: "platform sign" (DESIGN.md).
 */

enum class Align { LEFT, CENTER, RIGHT }

/** REGULAR / BOLD: Barlow Semi Condensed (stop names). DISPLAY: Big Shoulders (times on the tags). */
enum class Face { REGULAR, BOLD, DISPLAY }

interface Painter {
    fun line(x1: Float, y1: Float, x2: Float, y2: Float, width: Float, color: Int)
    fun circle(cx: Float, cy: Float, r: Float, color: Int)
    fun ring(cx: Float, cy: Float, r: Float, width: Float, color: Int)
    fun roundRect(l: Float, t: Float, r: Float, b: Float, radius: Float, color: Int)
    fun polygon(xs: FloatArray, ys: FloatArray, color: Int)
    /** y is the text baseline. */
    fun text(s: String, x: Float, y: Float, size: Float, color: Int, face: Face, align: Align)
    fun textWidth(s: String, size: Float, face: Face): Float
}

object Palette {
    fun parse(hex: String?, fallback: Int): Int {
        val h = (hex ?: "").trim().removePrefix("#")
        return when (h.length) {
            6 -> (0xFF000000 or h.toLong(16)).toInt()
            8 -> h.toLong(16).toInt()
            else -> fallback
        }
    }

    fun alpha(c: Int, a: Float): Int = ((a.coerceIn(0f, 1f) * 255).toInt() shl 24) or (c and 0xFFFFFF)

    // Brown, Purple and Blue are too dark to read on the night card; their night shades keep the hue.
    // Same values as NIGHT_SHADE in assets/web/js/map.js.
    private val NIGHT = mapOf("brown" to "#A0663F", "purple" to "#8C5BD8", "blue" to "#1AB2F0")
    private val LINES = mapOf(
        "red" to "#C60C30", "blue" to "#00A1DE", "brown" to "#62361B", "green" to "#009B3A",
        "orange" to "#F9461C", "pink" to "#E27EA6", "purple" to "#522398", "yellow" to "#F9E300",
    )

    /** Colour only ever means a line. A bus route has none, so it is drawn in the card's ink. */
    fun lineColor(cfg: WidgetConfig, dark: Boolean): Int = when {
        !cfg.isTrain -> if (dark) 0xFFF3F2EE.toInt() else 0xFF121212.toInt()
        dark && NIGHT.containsKey(cfg.line) -> parse(NIGHT[cfg.line], 0xFF888888.toInt())
        else -> parse(LINES[cfg.line] ?: cfg.color, 0xFF888888.toInt())
    }

    /** Ink for a glyph or label sitting on the line colour. */
    fun inkOn(cfg: WidgetConfig, dark: Boolean): Int = when {
        !cfg.isTrain -> if (dark) 0xFF0E0E0F.toInt() else 0xFFFFFFFF.toInt()
        else -> inkFor(lineColor(cfg, dark))
    }

    private const val WHITE = 0xFFFFFFFF.toInt()
    private const val INK = 0xFF121212.toInt()

    /** White or near-black, whichever has more contrast on [bg]: the same rule as inkOn() in assets/web/js/ui.js. */
    fun inkFor(bg: Int): Int = if (contrast(bg, WHITE) >= contrast(bg, INK)) WHITE else INK

    /** WCAG relative luminance of an opaque colour. */
    fun luminance(c: Int): Double {
        fun lin(v: Int): Double { val s = v / 255.0; return if (s <= 0.04045) s / 12.92 else Math.pow((s + 0.055) / 1.055, 2.4) }
        return 0.2126 * lin((c shr 16) and 0xFF) + 0.7152 * lin((c shr 8) and 0xFF) + 0.0722 * lin(c and 0xFF)
    }

    fun contrast(a: Int, b: Int): Double {
        val x = luminance(a); val y = luminance(b)
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }
}

class Theme(val dark: Boolean) {
    val card = if (dark) 0xFF161618.toInt() else 0xFFFFFFFF.toInt()     // must match res/drawable/widget_bg_*.xml
    val text = if (dark) 0xFFF3F2EE.toInt() else 0xFF121212.toInt()
    val sub = if (dark) 0xFFABAAA4.toInt() else 0xFF55544E.toInt()
    val chip = if (dark) 0xFF29292D.toInt() else 0xFFE8E6E0.toInt()
}

data class TrackStop(val name: String, val m: Double, val you: Boolean)
data class TrackVehicle(val m: Double, val tag: String, val next: Boolean, val beyond: Boolean)
data class TrackModel(
    val bus: Boolean, val color: Int, val ink: Int,
    val stops: List<TrackStop>, val vehicles: List<TrackVehicle>, val window: Double,
)

/** The words on a widget, shared by the real widget and the PC previews so both say the same thing. */
object Texts {
    /** "Belmont (Red/Brown/Purple)" -> "Belmont": the line is right there in the header. */
    fun title(cfg: WidgetConfig): String = title(cfg.stop.name)
    fun title(name: String): String = name.replace(Regex("\\s*\\([^)]*\\)\\s*$"), "").trim()

    /** Your own label for the widget ("Trip from work to home"), or "". */
    fun note(cfg: WidgetConfig): String = cfg.note.trim()

    /** Where you get off, as short as the picture names it ("Jackson"; for a bus, the cross street), or null. */
    fun offName(cfg: WidgetConfig): String? = cfg.off?.let { if (cfg.isTrain) title(it.name) else Track.shortName(it.name, true, Track.streets(cfg)) }

    /** Train approaching widget, after the line name in the header: your note, or the direction. */
    fun headerAside(cfg: WidgetConfig): String = note(cfg).ifEmpty { toward(cfg) }

    /**
     * The line under the header: where you get on, then where you get off ("Belmont to Jackson"). With a note in
     * the header and no stop to get off at, the direction moves here ("Belmont toward Howard").
     */
    fun stopLine(cfg: WidgetConfig): String {
        val off = offName(cfg)
        val on = if (off != null && !cfg.isTrain) Track.shortName(cfg.stop.name, true, Track.streets(cfg)) else title(cfg)
        return when {
            off != null -> "$on to $off"
            note(cfg).isNotEmpty() -> if (cfg.isTrain) "$on toward ${cfg.to}" else "$on, ${cfg.to.replaceFirstChar { it.lowercase() }}"
            else -> on
        }
    }

    /** Countdown widget header: your note when there is one, else the line. */
    fun countdownHeader(cfg: WidgetConfig): String = note(cfg).ifEmpty { cfg.lineName }

    /** Countdown widget, last line: which way, or where you get off (and the line, when the note took the header). */
    fun countdownWay(cfg: WidgetConfig): String {
        val way = offName(cfg)?.let { "to $it" } ?: toward(cfg)
        return if (note(cfg).isNotEmpty()) "${cfg.lineName} $way" else way
    }

    /** "to Howard" for trains; buses already read "Northbound to Howard". */
    fun toward(cfg: WidgetConfig): String = if (cfg.isTrain) "to ${cfg.to}" else cfg.to

    fun then(list: List<Approach>, now: Long): String {
        val mins = list.drop(1).take(2).mapNotNull { it.minutes(now) }
        return if (mins.isEmpty()) "" else "then ${mins.joinToString(", ")} min"
    }

    fun away(a: Approach?, cfg: WidgetConfig): String {
        if (a == null) return ""
        val n = a.stopsAway
        return when {
            a.due -> if (cfg.isTrain) "at the platform" else "arriving"
            n == null -> a.meters?.let { miles(it) } ?: ""
            n == 0 -> "next stop is yours"
            n == 1 -> "1 stop away"
            else -> "$n stops away"
        }
    }

    fun miles(m: Double): String {
        val mi = m / 1609.344
        return if (mi < 0.1) "${(m * 3.28084 / 50).toInt() * 50} ft away" else String.format(java.util.Locale.US, "%.1f mi away", mi)
    }
}

object Track {

    /**
     * "Chicago (Brown/Purple)" -> "Chicago". Bus stops are "street & cross street": the street the bus runs on
     * ([busStreets] counts how often each street appears along the route) is dropped, so "Clark & Diversey" and
     * "Walton & Clark" become "Diversey" and "Walton".
     */
    fun shortName(name: String, bus: Boolean, busStreets: Map<String, Int> = emptyMap()): String {
        var s = name
        if (bus && s.contains(" & ")) {
            val (a, b) = s.split(" & ", limit = 2).map { it.trim() }
            s = if ((busStreets[a] ?: 0) >= (busStreets[b] ?: 0)) b else a
        }
        s = s.replace(Regex("\\s*\\([^)]*\\)\\s*$"), "").trim()
        return s.replace("Harold Washington Library-State/Van Buren", "HW Library")
    }

    /** How often each street appears in the stops of a bus widget: the busiest one is the street the bus runs on. */
    fun streets(cfg: WidgetConfig): Map<String, Int> = streetCounts(cfg)

    private fun streetCounts(cfg: WidgetConfig): Map<String, Int> {
        val counts = HashMap<String, Int>()
        for (s in cfg.approach + cfg.stop + listOfNotNull(cfg.off)) for (part in s.name.split(" & ")) {
            val k = part.trim()
            counts[k] = (counts[k] ?: 0) + 1
        }
        return counts
    }

    fun tag(a: Approach, now: Long): String {
        val m = a.minutes(now)
        return when {
            a.due || m == 0 -> "Due"
            m == null -> "—"
            else -> "$m min"
        }
    }

    fun model(cfg: WidgetConfig, arrivals: List<Approach>, now: Long, dark: Boolean): TrackModel {
        val bus = !cfg.isTrain
        val shown = arrivals.take(4)
        // Wide enough for the next two; anything further waits at the left edge. Never so narrow that the
        // last few stops are all you see, never wider than the stops we know.
        val far = shown.take(2).mapNotNull { it.meters }.maxOrNull() ?: 0.0
        val maxW = max(600.0, (cfg.approach.lastOrNull()?.m ?: 2500).toDouble())
        val minW = min(maxW, max(700.0, (cfg.approach.getOrNull(if (bus) 5 else 2)?.m ?: 1500).toDouble()))
        val window = (far * 1.15).coerceIn(minW, maxW)
        val streets = if (bus) streetCounts(cfg) else emptyMap()
        val stops = listOf(TrackStop(shortName(cfg.stop.name, bus, streets), 0.0, true)) +
            cfg.approach.filter { it.m <= window * 1.001 }.map { TrackStop(shortName(it.name, bus, streets), it.m.toDouble(), false) }
        val vehicles = shown.mapIndexed { i, a ->
            val beyond = a.meters == null || a.meters > window
            TrackVehicle(if (beyond) window else a.meters!!, tag(a, now), i == 0, beyond)
        }
        return TrackModel(bus, Palette.lineColor(cfg, dark), Palette.inkOn(cfg, dark), stops, vehicles, window)
    }

    /**
     * Draws [m] into a w x h px area. [compact] is the small strip of the Countdown widget: no names and no tags
     * (the time is printed big above it). density = px per dp, fontScale = the phone's text size setting: text
     * grows with it (never below the 12/14 dp steps of the type scale), and labels that no longer fit are left out.
     */
    fun draw(p: Painter, w: Float, h: Float, m: TrackModel, theme: Theme, density: Float, fontScale: Float = 1f, compact: Boolean = false) {
        val d = density
        val fs = fontScale.coerceIn(1f, 2f)
        val xL = (if (compact) 6f else 14f) * d
        val xR = w - (if (compact) 12f else 18f) * d
        val tagSize = 14f * d * fs
        val nameSize = 12f * d * fs
        // room above the line for the next vehicle and its time tag, below it for stop names
        val topNeed = (18f / 2 + 5f + 6f + 2f) * d + tagSize
        val bottomNeed = 8f * d + nameSize * 1.25f
        val lineY = if (compact) h * 0.5f else if (h >= topNeed + bottomNeed) topNeed + (h - topNeed - bottomNeed) / 2 else h - bottomNeed
        val lineW = (if (compact) 4f else 5f) * d
        fun xOf(meters: Double): Float = xR - (meters / m.window).toFloat().coerceIn(0f, 1f) * (xR - xL)

        // the line, faint, with chevrons pointing the way the vehicles move
        p.line(xL - 2 * d, lineY, xR, lineY, lineW, Palette.alpha(m.color, if (theme.dark) 0.34f else 0.26f))
        if (!compact) {
            var x = xL + 22 * d
            while (x < xR - 26 * d) {
                val c = Palette.alpha(theme.card, 0.75f)
                p.line(x - 1.6f * d, lineY - 1.6f * d, x, lineY, 1.2f * d, c)
                p.line(x - 1.6f * d, lineY + 1.6f * d, x, lineY, 1.2f * d, c)
                x += 30 * d
            }
        }
        // the stretch still ahead of the next vehicle, in full colour
        val next = m.vehicles.firstOrNull { it.next }
        if (next != null) p.line(xOf(next.m), lineY, xR, lineY, lineW, m.color)

        // stops: ticks across the line, as on a station diagram
        val tickH = (if (compact) 9f else 13f) * d
        val tickW = (if (compact) 2.2f else 2.6f) * d
        for (s in m.stops) {
            if (s.you) continue
            val x = xOf(s.m)
            p.roundRect(x - tickW / 2, lineY - tickH / 2, x + tickW / 2, lineY + tickH / 2, tickW / 2, m.color)
        }
        // your stop: a solid disc in the card's ink, ringed in the line colour
        val youR = (if (compact) 5f else 7f) * d
        p.circle(xR, lineY, youR + (if (compact) 3f else 4.5f) * d, Palette.alpha(m.color, 0.22f))
        p.circle(xR, lineY, youR, theme.text)
        p.ring(xR, lineY, youR, (if (compact) 2.2f else 3f) * d, m.color)

        // stop names under the line: yours always, others where they fit
        if (!compact) {
            val y = lineY + 8f * d + nameSize
            val you = m.stops.first { it.you }
            val youW = p.textWidth(you.name, nameSize, Face.BOLD)
            val youRight = w - 2 * d
            p.text(you.name, youRight, y, nameSize, theme.text, Face.BOLD, Align.RIGHT)
            var freeRight = youRight - youW - 10 * d
            for (s in m.stops.filter { !it.you }.sortedBy { it.m }) {
                val x = xOf(s.m)
                val tw = p.textWidth(s.name, nameSize, Face.REGULAR)
                val l = x - tw / 2; val r = x + tw / 2
                if (r > freeRight || l < 2 * d) continue
                p.text(s.name, x, y, nameSize, theme.sub, Face.REGULAR, Align.CENTER)
                freeRight = l - 10 * d
            }
        }

        // vehicles, nearest last so the next one sits on top; tags above them where they fit
        var tagFreeRight = Float.MAX_VALUE
        for (v in m.vehicles.sortedBy { it.m }) {
            val x = if (v.beyond) xL else xOf(v.m)
            val big = v.next && !compact
            val cw = (if (big) 26f else if (compact) 18f else 22f) * d
            val ch = (if (big) 18f else if (compact) 13f else 15f) * d
            if (v.beyond) {
                // still further out than the picture shows: an arrow on the left edge
                p.polygon(floatArrayOf(x - 4 * d, x + 5 * d, x - 4 * d), floatArrayOf(lineY - 6 * d, lineY, lineY + 6 * d), m.color)
            } else {
                val r = 4f * d // a car, not a pill: the small radius, --r-s in DESIGN.md
                // a 2dp gap in the card colour around it; its corner is concentric (r + 2)
                p.roundRect(x - cw / 2 - 2 * d, lineY - ch / 2 - 2 * d, x + cw / 2 + 2 * d, lineY + ch / 2 + 2 * d, r + 2 * d, theme.card)
                p.roundRect(x - cw / 2, lineY - ch / 2, x + cw / 2, lineY + ch / 2, r, m.color)
                glyph(p, x, lineY, ch * 0.62f, m.ink, m.color, m.bus)
            }
            if (compact) continue // the Countdown widget prints the time in big type already
            val tw = p.textWidth(v.tag, tagSize, Face.DISPLAY) + 10 * d
            val th = tagSize + 6 * d
            var tx = x.coerceIn(tw / 2 + 1 * d, w - tw / 2 - 1 * d)
            if (v.beyond) tx = (xL + tw / 2 - 4 * d).coerceAtLeast(tw / 2 + 1 * d)
            if (tx + tw / 2 > tagFreeRight) continue // would cover a nearer vehicle's tag
            val tb = lineY - ch / 2 - 5f * d
            val tt = tb - th
            if (tt < 0) continue
            p.roundRect(tx - tw / 2, tt, tx + tw / 2, tb, 4f * d, if (v.next) m.color else theme.chip)
            p.text(v.tag, tx, tb - (th - tagSize) / 2 - tagSize * 0.12f, tagSize, if (v.next) m.ink else theme.text, Face.DISPLAY, Align.CENTER)
            tagFreeRight = tx - tw / 2 - 4 * d
        }
    }

    /** A train or bus seen from the front, [s] px tall, centred on (cx, cy). */
    private fun glyph(p: Painter, cx: Float, cy: Float, s: Float, ink: Int, body: Int, bus: Boolean) {
        val w = s * (if (bus) 0.95f else 0.82f)
        val l = cx - w / 2; val t = cy - s / 2
        p.roundRect(l, t, l + w, t + s * 0.86f, s * 0.18f, ink)
        // windscreen
        p.roundRect(l + w * 0.16f, t + s * 0.14f, l + w * 0.84f, t + s * 0.44f, s * 0.06f, body)
        // lights
        p.circle(l + w * 0.27f, t + s * 0.64f, s * 0.07f, body)
        p.circle(l + w * 0.73f, t + s * 0.64f, s * 0.07f, body)
        // wheels / bogies
        p.roundRect(l + w * 0.12f, t + s * 0.82f, l + w * 0.34f, t + s * 1.0f, s * 0.04f, ink)
        p.roundRect(l + w * 0.66f, t + s * 0.82f, l + w * 0.88f, t + s * 1.0f, s * 0.04f, ink)
    }
}
