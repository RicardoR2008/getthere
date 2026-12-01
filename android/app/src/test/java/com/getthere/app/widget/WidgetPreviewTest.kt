package com.getthere.app.widget

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Runs the widget logic on the PC: reads saved CTA replies (src/test/resources/fixtures), works out the trains
 * coming to a stop, and draws the widgets as SVG pictures in build/widget-previews so they can be looked at.
 *   gradlew testReleaseUnitTest
 */
class WidgetPreviewTest {

    private val data = File("src/main/assets/web/data")
    private val rail = JSONObject(File(data, "rail.json").readText())
    private val dirs = JSONObject(File(data, "rail-dirs.json").readText()).getJSONObject("stations")
    private val out = File("build/widget-previews").apply { mkdirs() }
    private fun fixture(name: String) = JSONObject(javaClass.getResource("/fixtures/$name")!!.readText())

    private val stations: Map<Int, JSONObject> = rail.getJSONArray("stations").let { a ->
        (0 until a.length()).map { a.getJSONObject(it) }.associateBy { it.getInt("id") }
    }

    private fun ref(id: Int, m: Int): StopRef {
        val s = stations.getValue(id)
        return StopRef(id, s.getString("name"), s.getDouble("lat"), s.getDouble("lon"), m)
    }

    /** What the setup screen builds for "station, line, towards ...". */
    private fun trainConfig(station: Int, line: String, toward: String): WidgetConfig {
        val opts = dirs.getJSONArray(station.toString())
        val o = (0 until opts.length()).map { opts.getJSONObject(it) }
            .first { it.getString("line") == line && (0 until it.getJSONArray("to").length()).any { i -> it.getJSONArray("to").getString(i).contains(toward) } }
        val seq = o.getJSONArray("seq")
        val approach = (1 until seq.length()).map { val e = seq.getJSONArray(it); ref(e.getInt(0), e.getInt(1)) }
        val to = List(o.getJSONArray("to").length()) { o.getJSONArray("to").getString(it) }
        val lineName = line.replaceFirstChar { it.uppercase() } + " Line"
        return WidgetConfig("train", line, lineName, "", to.joinToString(" & "), to, "", ref(station, 0), approach)
    }

    private val now = 1_800_000_000_000L

    @Test
    fun redLineTrainsComingToBelmont() {
        val cfg = trainConfig(41320, "red", "Howard")
        val list = Feeds.trainsFromPublic(cfg, fixture("public-R.json"), now)
        assertTrue("some northbound trains", list.isNotEmpty())
        assertTrue("sorted by arrival", list.zipWithNext().all { (a, b) -> (a.eta ?: 0) <= (b.eta ?: 0) })
        for (a in list) {
            assertTrue("placed on the line", a.meters != null && a.meters!! >= 0)
            assertTrue("heading to Howard: ${a.dest}", a.dest.contains("Howard"))
        }
        // more stops away means further away
        val placed = list.filter { it.stopsAway != null }.sortedBy { it.stopsAway }
        assertTrue(placed.zipWithNext().all { (a, b) -> a.meters!! <= b.meters!! + 1 })
        render("approach-red-belmont-dark", cfg, list, dark = true)
        render("approach-red-belmont-light", cfg, list, dark = false)
        renderCountdown("countdown-red-belmont-dark", cfg, list, dark = true)
        println("Red to Howard at Belmont: " + list.joinToString { "${it.id} ${it.minutes(now)} min ${it.stopsAway} stops ${it.meters?.toInt()} m" })
    }

    @Test
    fun theOtherDirectionIsSeparate() {
        val north = Feeds.trainsFromPublic(trainConfig(41320, "red", "Howard"), fixture("public-R.json"), now).map { it.id }.toSet()
        val south = Feeds.trainsFromPublic(trainConfig(41320, "red", "95th"), fixture("public-R.json"), now).map { it.id }.toSet()
        assertTrue("no train in both lists", north.intersect(south).isEmpty())
        assertTrue(south.isNotEmpty())
    }

    @Test
    fun brownLineAroundTheLoop() {
        val cfg = trainConfig(40380, "brown", "Kimball") // Clark/Lake: Brown trains come round the Loop
        val list = Feeds.trainsFromPublic(cfg, fixture("public-T.json"), now)
        render("approach-brown-clarklake-dark", cfg, list, dark = true)
        val cfg2 = trainConfig(40090, "brown", "Loop") // Damen (Brown) toward the Loop
        val list2 = Feeds.trainsFromPublic(cfg2, fixture("public-T.json"), now)
        render("approach-brown-damen-light", cfg2, list2, dark = false)
        println("Brown at Clark/Lake to Kimball: " + list.joinToString { "${it.id} ${it.minutes(now)} min ${it.stopsAway} stops" })
        println("Brown at Damen to Loop: " + list2.joinToString { "${it.id} ${it.minutes(now)} min ${it.stopsAway} stops" })
    }

    @Test
    fun busPredictions() {
        val cfg = WidgetConfig(
            "bus", "22", "22 Clark", "", "Northbound to Howard", emptyList(), "Northbound",
            StopRef(1066, "Clark & Dickens", 41.9203, -87.6379, 0),
            listOf("Clark & Armitage" to 380, "Clark & Wisconsin" to 560, "Clark & Lincoln" to 820, "Clark & North" to 1150, "Clark & Schiller" to 1500, "Clark & Division" to 1830, "Clark & Elm" to 2150)
                .mapIndexed { i, (n, m) -> StopRef(2000 + i, n, 0.0, 0.0, m) },
        )
        val json = JSONObject().put("bustime-response", JSONObject().put("prd", JSONArray()
            .put(JSONObject().put("stpid", "1066").put("rt", "22").put("rtdir", "Northbound").put("des", "Howard").put("vid", "1890").put("prdctdn", "4").put("dstp", "3200"))
            .put(JSONObject().put("stpid", "1066").put("rt", "22").put("rtdir", "Northbound").put("des", "Howard").put("vid", "1891").put("prdctdn", "DUE").put("dstp", "150"))
            .put(JSONObject().put("stpid", "1066").put("rt", "22").put("rtdir", "Southbound").put("des", "Harrison").put("vid", "1892").put("prdctdn", "2").put("dstp", "900"))
            .put(JSONObject().put("stpid", "1066").put("rt", "22").put("rtdir", "Northbound").put("des", "Howard").put("vid", "1893").put("prdctdn", "11").put("dstp", "7400"))))
        val list = Feeds.busesFromPredictions(cfg, json, now)
        assertEquals(listOf("1891", "1890", "1893"), list.map { it.id })
        assertTrue(list[0].due)
        assertEquals(3200 * 0.3048, list[1].meters!!, 0.01)
        assertEquals(3, list[1].stopsAway)
        render("approach-bus22-dark", cfg, list, dark = true)
        renderCountdown("countdown-bus22-light", cfg, list, dark = false)
    }

    @Test
    fun keyProblemsAreReported() {
        val cfg = trainConfig(41320, "red", "Howard")
        val bad = JSONObject().put("bustime-response", JSONObject().put("error", JSONArray().put(JSONObject().put("msg", "Invalid API access key supplied"))))
        try {
            Feeds.busesFromPredictions(cfg.copy(kind = "bus"), bad, now); throw AssertionError("expected an error")
        } catch (e: FeedException) { assertTrue(e.keyProblem) }
        val tt = JSONObject().put("ctatt", JSONObject().put("errCd", "101").put("errNm", "Invalid API key"))
        try {
            Feeds.trainsFromArrivals(cfg, tt, now); throw AssertionError("expected an error")
        } catch (e: FeedException) { assertTrue(e.keyProblem) }
    }

    @Test
    fun trainTrackerArrivalsArePlacedOnOurSide() {
        val cfg = trainConfig(41320, "red", "Howard")
        val fullerton = stations.getValue(41220)
        val addison = stations.getValue(41420)
        val etas = JSONArray()
            .put(JSONObject().put("rn", "901").put("rt", "Red").put("destNm", "Howard").put("arrT", "2026-11-30T07:05:00").put("isApp", "0").put("lat", fullerton.getDouble("lat").toString()).put("lon", fullerton.getDouble("lon").toString()))
            .put(JSONObject().put("rn", "902").put("rt", "Red").put("destNm", "95th/Dan Ryan").put("arrT", "2026-11-30T07:03:00").put("isApp", "0").put("lat", addison.getDouble("lat").toString()).put("lon", addison.getDouble("lon").toString()))
        val json = JSONObject().put("ctatt", JSONObject().put("tmst", "2026-11-30T07:00:00").put("errCd", "0").put("eta", etas))
        val list = Feeds.trainsFromArrivals(cfg, json, now)
        assertEquals(listOf("901"), list.map { it.id })
        assertEquals(now + 5 * 60_000L, list[0].eta)
        assertTrue(list[0].meters!! in 1200.0..2000.0)
    }

    @Test
    fun setupPageConfigIsReadable() {
        // exactly what widget.html saved for "Clark & Dickens, 22 Clark Northbound"
        val cfg = WidgetConfig.parse(javaClass.getResource("/fixtures/setup-bus22-dickens.json")!!.readText())!!
        assertEquals("bus", cfg.kind)
        assertEquals(1908, cfg.stop.id)
        assertEquals("Northbound", cfg.dir)
        assertTrue(cfg.approach.zipWithNext().all { (a, b) -> a.m <= b.m })
        val streets = cfg.approach.size
        assertTrue(streets > 20)
        val json = JSONObject().put("bustime-response", JSONObject().put("prd", JSONArray()
            .put(JSONObject().put("stpid", "1908").put("rt", "22").put("rtdir", "Northbound").put("des", "Howard").put("vid", "8101").put("prdctdn", "3").put("dstp", "2600"))
            .put(JSONObject().put("stpid", "1908").put("rt", "22").put("rtdir", "Northbound").put("des", "Howard").put("vid", "8102").put("prdctdn", "12").put("dstp", "9800"))))
        val list = Feeds.busesFromPredictions(cfg, json, now)
        assertEquals(2, list.size)
        assertEquals(3, list[0].stopsAway) // 2600 ft = 792 m: past Armitage, Wisconsin, Lincoln, LaSalle is at 785 m
        val model = Track.model(cfg, list, now, true)
        assertTrue("street names dropped: ${model.stops.map { it.name }}", model.stops.any { it.name == "Armitage" } && model.stops.none { it.name.contains("&") })
        render("approach-bus22-setup-dark", cfg.copy(theme = "dark"), list, dark = true)
        renderCountdown("countdown-bus22-setup-dark", cfg, list, dark = true)
    }

    @Test
    fun busStopNamesDropTheRouteStreet() {
        val counts = mapOf("Clark" to 12, "Walton" to 1, "Dearborn" to 16, "Delaware" to 1, "Division" to 1)
        assertEquals("Walton", Track.shortName("Walton & Clark", true, counts))
        assertEquals("Delaware", Track.shortName("Dearborn & Delaware", true, counts))
        assertEquals("Division", Track.shortName("Clark & Division (Red Line)", true, counts))
        assertEquals("Chicago", Track.shortName("Chicago (Brown/Purple)", false))
    }

    @Test
    fun configRoundTrip() {
        val cfg = trainConfig(41320, "red", "Howard")
        assertEquals(cfg, WidgetConfig.parse(cfg.toJson().toString()))
    }

    /** A widget made from a trip: your note in the header, "Belmont to Jackson" under it; old widgets still load. */
    @Test
    fun tripWidgetsShowTheNoteAndWhereYouGetOff() {
        val base = trainConfig(41320, "red", "95th") // Belmont, southbound
        val cfg = base.copy(note = "Trip from home to work", off = ref(40560, 9600), tripFrom = "3300 N Clark St", tripTo = "233 South Wacker Drive")
        assertEquals("Trip from home to work", Texts.headerAside(cfg))
        assertEquals("Belmont to Jackson", Texts.stopLine(cfg))
        assertEquals("Trip from home to work", Texts.countdownHeader(cfg))
        assertEquals("Red Line to Jackson", Texts.countdownWay(cfg))
        // a note but no stop to get off at: the direction moves under the note
        val noOff = cfg.copy(off = null)
        assertEquals("Belmont toward 95th/Dan Ryan", Texts.stopLine(noOff))
        assertEquals("Red Line to 95th/Dan Ryan", Texts.countdownWay(noOff))
        // no note, no stop to get off at: exactly as before
        val plain = base
        assertEquals("to 95th/Dan Ryan", Texts.headerAside(plain))
        assertEquals("Belmont", Texts.stopLine(plain))
        assertEquals("Red Line", Texts.countdownHeader(plain))
        assertEquals("to 95th/Dan Ryan", Texts.countdownWay(plain))
        // a bus: the street the bus runs on is dropped from both stops
        val bus = WidgetConfig(
            "bus", "22", "22 Clark", "", "Northbound to Howard", emptyList(), "Northbound",
            StopRef(1908, "Clark & Dickens", 41.9203, -87.6379, 0),
            listOf(StopRef(1, "Clark & Armitage", 41.918, -87.636, 300), StopRef(2, "Clark & Wisconsin", 41.916, -87.635, 500)),
            off = StopRef(3, "Clark & Diversey", 41.932, -87.646, 1600), note = "Lunch",
        )
        assertEquals("Dickens to Diversey", Texts.stopLine(bus))
        assertEquals("22 Clark to Diversey", Texts.countdownWay(bus))
        assertEquals("Clark & Dickens, northbound to Howard", Texts.stopLine(bus.copy(off = null)))
        // saved and read back unchanged; a long note is cut to a widget line; widgets saved before 1.3 still load
        assertEquals(cfg, WidgetConfig.parse(cfg.toJson().toString()))
        assertEquals(WidgetConfig.NOTE_MAX, WidgetConfig.parse(cfg.copy(note = "x".repeat(200)).toJson().toString())!!.note.length)
        val old = JSONObject(base.toJson().toString()).apply { remove("off"); remove("note"); remove("tripFrom"); remove("tripTo") }
        assertEquals(base, WidgetConfig.from(old))
        // pictures with the note, for a look
        val list = Feeds.trainsFromPublic(cfg, fixture("public-R.json"), now)
        render("approach-red-trip-note-dark", cfg, list, dark = true)
        renderCountdown("countdown-red-trip-note-light", cfg, list, dark = false)
    }

    /** The picture follows the phone's text size up to 2x: labels that no longer fit are dropped, never cut off or overlapped. */
    @Test
    fun trackLabelsFitAtLargeTextSizes() {
        val red = trainConfig(41320, "red", "Howard")
        val brown = trainConfig(40380, "brown", "Kimball")
        val cases = listOf(red to Feeds.trainsFromPublic(red, fixture("public-R.json"), now), brown to Feeds.trainsFromPublic(brown, fixture("public-T.json"), now))
        val d = density
        var checked = 0
        var labels = 0
        for ((cfg, list) in cases) for (scale in listOf(1f, 1.3f, 2f)) for (wDp in listOf(250f, 330f)) for (hDp in listOf(48f, 62f)) {
            val w = (wDp - 28) * d
            val h = hDp * d
            val g = SvgPainter(w, h)
            Track.draw(g, w, h, Track.model(cfg, list, now, true), Theme(true), d, scale)
            assertTrue("your stop is always named", g.boxes.isNotEmpty())
            for (b in g.boxes) {
                assertTrue("inside the picture at ${scale}x ${wDp}dp: $b", b.l >= -0.5f && b.r <= w + 0.5f && b.t >= -0.5f && b.b <= h + 0.5f)
                assertTrue("no text under 11dp: $b", b.size >= 11 * d - 0.01f)
            }
            for (i in g.boxes.indices) for (j in i + 1 until g.boxes.size) {
                val a = g.boxes[i]; val b = g.boxes[j]
                assertTrue("labels overlap at ${scale}x ${wDp}dp: $a / $b", a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t)
            }
            labels += g.boxes.size
            checked++
        }
        assertEquals(24, checked)
        println("track labels checked: $checked pictures, $labels labels")
    }

    /** Text on the widget meets 4.5:1: ink on every line colour (day and night shades), and the card's own text. */
    @Test
    fun widgetColoursMeetContrast() {
        val lines = listOf("red", "blue", "brown", "green", "orange", "pink", "purple", "yellow")
        var pairs = 0
        for (dark in listOf(true, false)) {
            val t = Theme(dark)
            for ((name, fg, bg) in listOf(Triple("text/card", t.text, t.card), Triple("sub/card", t.sub, t.card), Triple("text/chip", t.text, t.chip))) {
                assertTrue("$name dark=$dark: ${Palette.contrast(fg, bg)}", Palette.contrast(fg, bg) >= 4.5); pairs++
            }
            for (l in lines) {
                val cfg = WidgetConfig("train", l, "", "", "", emptyList(), "", StopRef(1, "x", 0.0, 0.0, 0), emptyList())
                val c = Palette.lineColor(cfg, dark)
                val ratio = Palette.contrast(c, Palette.inkOn(cfg, dark))
                assertTrue("$l dark=$dark: $ratio", ratio >= 4.5); pairs++
            }
            val bus = WidgetConfig("bus", "22", "22 Clark", "", "", emptyList(), "", StopRef(1, "x", 0.0, 0.0, 0), emptyList())
            assertTrue(Palette.contrast(Palette.lineColor(bus, dark), Palette.inkOn(bus, dark)) >= 4.5); pairs++
        }
        assertEquals(24, pairs)
        // the tags read like CTA's own signs: sentence case
        val due = Approach("1", "Howard", now, true, 0.0, 0)
        val five = Approach("2", "Howard", now + 5 * 60_000, false, 900.0, 2)
        assertEquals("Due", Track.tag(due, now))
        assertEquals("5 min", Track.tag(five, now))
        assertEquals("then 5, 9 min", Texts.then(listOf(due, five, five.copy(eta = now + 9 * 60_000)), now))
    }

    // ---- drawing ------------------------------------------------------------------------------------------------
    private val density = 2.75f

    /**
     * build/widget-previews/index.html: every preview on one page with the app's own fonts (copied next to it).
     * Open it through a local web server (e.g. python -m http.server) so the fonts load.
     */
    private fun writeIndex() {
        val fonts = File(out, "fonts").apply { mkdirs() }
        File("src/main/assets/web/fonts").listFiles { f -> f.name.endsWith(".ttf") }!!.forEach { it.copyTo(File(fonts, it.name), overwrite = true) }
        val figs = out.listFiles { f -> f.name.endsWith(".svg") }!!.sortedBy { it.name }
            .joinToString("\n") { "<figure>${it.readText()}<figcaption>${it.nameWithoutExtension}</figcaption></figure>" }
        File(out, "index.html").writeText(
            "<!doctype html><meta charset=\"utf-8\"><title>GetThere widget previews</title><style>" +
                "@font-face{font-family:'Big Shoulders';src:url(fonts/BigShoulders-var.ttf);font-weight:100 900}" +
                "@font-face{font-family:'Barlow Semi Condensed';src:url(fonts/BarlowSemiCondensed-Medium.ttf);font-weight:500}" +
                "@font-face{font-family:'Barlow Semi Condensed';src:url(fonts/BarlowSemiCondensed-SemiBold.ttf);font-weight:600}" +
                "body{margin:0;padding:24px;background:#3a3a3e;font:500 14px 'Barlow Semi Condensed';color:#eee;display:flex;flex-wrap:wrap;gap:22px;align-items:flex-start}" +
                "figure{margin:0}svg{display:block;border-radius:26px;box-shadow:0 8px 30px rgba(0,0,0,.35)}figcaption{margin-top:6px;opacity:.8}</style>\n$figs",
        )
    }

    /** The parts the real widget lays out with views (res/layout/widget_approach.xml), drawn the same way here. */
    /** The colour bar and the bold first words; on the big widget the note or the direction follows in grey. */
    private fun header(g: SvgPainter, cfg: WidgetConfig, theme: Theme, dark: Boolean, x: Float, y: Float, size: Float, big: Boolean) {
        val d = density
        g.roundRect(x, y - size * 0.95f, x + 5 * d, y + size * 0.2f, 0f, Palette.lineColor(cfg, dark))
        val lx = x + 13 * d
        val first = if (big) cfg.lineName else Texts.countdownHeader(cfg)
        g.text(first, lx, y, size, theme.text, Face.BOLD, Align.LEFT)
        if (big) g.text(Texts.headerAside(cfg), lx + g.textWidth(first, size, Face.BOLD) + 6 * d, y, size, theme.sub, Face.REGULAR, Align.LEFT)
    }

    private fun render(name: String, cfg: WidgetConfig, list: List<Approach>, dark: Boolean) {
        val theme = Theme(dark)
        val d = density
        val wDp = 330f; val hDp = 160f
        val g = SvgPainter(wDp * d, hDp * d)
        g.roundRect(0f, 0f, wDp * d, hDp * d, 16 * d, theme.card)
        header(g, cfg, theme, dark, 14 * d, 29 * d, 14 * d, big = true)
        g.text(Texts.stopLine(cfg), 14 * d, 54 * d, 20 * d, theme.text, Face.BOLD, Align.LEFT)
        g.translate(14 * d, 58 * d)
        Track.draw(g, (wDp - 28) * d, 62 * d, Track.model(cfg, list, now, dark), theme, d)
        g.translate(-14 * d, -58 * d)
        val next = list.firstOrNull()
        g.text(next?.let { if (it.due) "Due" else "${it.minutes(now)}:00" } ?: "—", 14 * d, 148 * d, 29 * d, theme.text, Face.BOLD, Align.LEFT)
        g.text(Texts.then(list, now), 100 * d, 144 * d, 14 * d, theme.sub, Face.REGULAR, Align.LEFT)
        g.text(Texts.away(next, cfg), (wDp - 14) * d, 144 * d, 14 * d, theme.sub, Face.REGULAR, Align.RIGHT)
        File(out, "$name.svg").writeText(g.svg()); writeIndex()
    }

    private fun renderCountdown(name: String, cfg: WidgetConfig, list: List<Approach>, dark: Boolean) {
        val theme = Theme(dark)
        val d = density
        val g = SvgPainter(160 * d, 160 * d)
        g.roundRect(0f, 0f, 160 * d, 160 * d, 16 * d, theme.card)
        header(g, cfg, theme, dark, 12 * d, 25 * d, 14 * d, big = false)
        g.text(Texts.title(cfg), 12 * d, 46 * d, 17 * d, theme.text, Face.BOLD, Align.LEFT)
        val next = list.firstOrNull()
        g.text(next?.let { if (it.due) "Due" else "${it.minutes(now)}:00" } ?: "—", 12 * d, 90 * d, 35 * d, theme.text, Face.BOLD, Align.LEFT)
        g.translate(8 * d, 98 * d)
        Track.draw(g, 144 * d, 26 * d, Track.model(cfg, list, now, dark), theme, d, compact = true)
        g.translate(-8 * d, -98 * d)
        g.text(Texts.away(next, cfg), 12 * d, 140 * d, 14 * d, theme.sub, Face.REGULAR, Align.LEFT)
        g.text(Texts.countdownWay(cfg), 12 * d, 153 * d, 12 * d, theme.sub, Face.REGULAR, Align.LEFT)
        File(out, "$name.svg").writeText(g.svg()); writeIndex()
    }
}

/**
 * [Painter] that writes SVG, for previews on the PC. Text widths are estimated from the faces' typical letter
 * widths (both are condensed), close enough to check that labels fit.
 */
class SvgPainter(private val w: Float, private val h: Float) : Painter {
    private val sb = StringBuilder()
    private var tx = 0f
    private var ty = 0f

    /** Where each label landed (px, after translate), so tests can check fit and overlap. */
    data class Box(val s: String, val l: Float, val t: Float, val r: Float, val b: Float, val size: Float)
    val boxes = mutableListOf<Box>()

    fun translate(x: Float, y: Float) { tx += x; ty += y }
    fun svg() = """<svg xmlns="http://www.w3.org/2000/svg" width="${w / 2.75f * 1.6f}" height="${h / 2.75f * 1.6f}" viewBox="0 0 $w $h">$sb</svg>"""

    private fun f(v: Float) = String.format(java.util.Locale.US, "%.1f", v)
    private fun fill(c: Int) = "fill=\"#%06X\" fill-opacity=\"%.2f\"".format(java.util.Locale.US, c and 0xFFFFFF, ((c ushr 24) and 0xFF) / 255f)
    private fun stroke(c: Int, width: Float) = "fill=\"none\" stroke=\"#%06X\" stroke-opacity=\"%.2f\" stroke-width=\"${f(width)}\"".format(java.util.Locale.US, c and 0xFFFFFF, ((c ushr 24) and 0xFF) / 255f)
    private fun esc(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    override fun line(x1: Float, y1: Float, x2: Float, y2: Float, width: Float, color: Int) {
        sb.append("<line x1=\"${f(x1 + tx)}\" y1=\"${f(y1 + ty)}\" x2=\"${f(x2 + tx)}\" y2=\"${f(y2 + ty)}\" ${stroke(color, width)} stroke-linecap=\"round\"/>")
    }
    override fun circle(cx: Float, cy: Float, r: Float, color: Int) {
        sb.append("<circle cx=\"${f(cx + tx)}\" cy=\"${f(cy + ty)}\" r=\"${f(r)}\" ${fill(color)}/>")
    }
    override fun ring(cx: Float, cy: Float, r: Float, width: Float, color: Int) {
        sb.append("<circle cx=\"${f(cx + tx)}\" cy=\"${f(cy + ty)}\" r=\"${f(r)}\" ${stroke(color, width)}/>")
    }
    override fun roundRect(l: Float, t: Float, r: Float, b: Float, radius: Float, color: Int) {
        sb.append("<rect x=\"${f(l + tx)}\" y=\"${f(t + ty)}\" width=\"${f(r - l)}\" height=\"${f(b - t)}\" rx=\"${f(radius)}\" ${fill(color)}/>")
    }
    override fun polygon(xs: FloatArray, ys: FloatArray, color: Int) {
        val pts = xs.indices.joinToString(" ") { "${f(xs[it] + tx)},${f(ys[it] + ty)}" }
        sb.append("<polygon points=\"$pts\" ${fill(color)}/>")
    }
    override fun text(s: String, x: Float, y: Float, size: Float, color: Int, face: Face, align: Align) {
        val anchor = when (align) { Align.LEFT -> "start"; Align.CENTER -> "middle"; Align.RIGHT -> "end" }
        val tw = textWidth(s, size, face)
        val l = x + tx - when (align) { Align.LEFT -> 0f; Align.CENTER -> tw / 2; Align.RIGHT -> tw }
        boxes += Box(s, l, y + ty - size * 0.75f, l + tw, y + ty + size * 0.2f, size)
        val (family, weight) = when (face) {
            Face.REGULAR -> "'Barlow Semi Condensed'" to 500
            Face.BOLD -> "'Barlow Semi Condensed'" to 600
            Face.DISPLAY -> "'Big Shoulders'" to 800
        }
        sb.append("<text x=\"${f(x + tx)}\" y=\"${f(y + ty)}\" font-family=\"$family, sans-serif\" font-size=\"${f(size)}\" font-weight=\"$weight\" style=\"font-variant-numeric:tabular-nums\" text-anchor=\"$anchor\" ${fill(color)}>${esc(s)}</text>")
    }
    override fun textWidth(s: String, size: Float, face: Face): Float {
        var em = 0f
        for (c in s) em += when {
            c in "il.,:;|!'" -> 0.22f
            c in "fjrt()-/ " -> 0.3f
            c in "mwMW" -> 0.72f
            c.isDigit() -> 0.48f
            c.isUpperCase() -> 0.55f
            else -> 0.46f
        }
        return em * size * when (face) { Face.REGULAR -> 1f; Face.BOLD -> 1.04f; Face.DISPLAY -> 0.82f }
    }
}
