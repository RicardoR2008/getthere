package com.getthere.app.widget

import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * Reads CTA's replies and works out which trains or buses are on their way to the widget's stop, how far they
 * still have to go and when they arrive. Plain Kotlin + org.json, so src/test runs it on the PC.
 *
 * Trains, no key: Train Tracker's public map feed for one line. Each train lists its next stations in order, so
 *   a train is coming our way when our stop is on its list and the station just before ours on its list is the
 *   station before ours on our side ([WidgetConfig.approach] [0]).
 * Trains, with a key: Train Tracker's arrivals for our station; each one is placed on our side by position.
 * Buses: Bus Tracker's predictions for our stop, which already say how far each bus is ("dstp", in feet).
 */
object Feeds {
    val PUBLIC_CODE = mapOf("red" to "R", "blue" to "B", "brown" to "T", "green" to "G", "orange" to "O", "purple" to "P", "pink" to "V", "yellow" to "Y")
    val TT_ROUTE = mapOf("red" to "Red", "blue" to "Blue", "brown" to "Brn", "green" to "G", "orange" to "Org", "purple" to "P", "pink" to "Pink", "yellow" to "Y")
    private val CHICAGO: ZoneId = ZoneId.of("America/Chicago")

    // ---- small helpers ----------------------------------------------------------------------------------------
    /** Plain text from feed strings that may carry HTML (the public feed adds a plane icon to O'Hare and Midway). */
    fun clean(s: String?): String = (s ?: "")
        .replace(Regex("<[^>]*>"), " ")
        .replace("&nbsp;", " ").replace("&amp;", "&").replace("&#39;", "'").replace("&quot;", "\"")
        .replace(Regex("\\s+"), " ").trim()

    /** "<b>4</b> min" -> 4, "<b>Due</b>" -> 0, anything else -> null */
    fun minutesOf(text: String?): Int? {
        val s = clean(text)
        if (s.startsWith("due", ignoreCase = true) || s.startsWith("approaching", ignoreCase = true)) return 0
        return Regex("(\\d+)").find(s)?.groupValues?.get(1)?.toIntOrNull()
    }

    fun chicagoMillis(s: String?): Long? = try {
        LocalDateTime.parse((s ?: "").trim().replace(' ', 'T')).atZone(CHICAGO).toInstant().toEpochMilli()
    } catch (e: Exception) { null }

    private fun norm(s: String) = clean(s).lowercase().replace(Regex("[^a-z0-9]+"), "")

    /** Does a feed's destination ("Dempster-Skokie", "O'Hare") match one of ours ("Skokie", "O'Hare")? */
    fun destMatches(dest: String, names: List<String>): Boolean {
        val d = norm(dest)
        if (d.isEmpty()) return false
        return names.any { val n = norm(it); n.isNotEmpty() && (d == n || d.contains(n) || n.contains(d)) }
    }

    // Flat metres around Chicago: plenty for distances along a few kilometres of track.
    private const val KY = 111195.0
    private val KX = KY * cos(Math.toRadians(41.88))

    private class Hit(val t: Double, val dist: Double, val len: Double)

    /** Where (lat, lon) falls on the segment a -> b: t (0 at a, 1 at b, unclamped), distance off it, segment length. */
    private fun onSegment(lat: Double, lon: Double, a: StopRef, b: StopRef): Hit {
        val ax = a.lon * KX; val ay = a.lat * KY
        val bx = b.lon * KX; val by = b.lat * KY
        val px = lon * KX; val py = lat * KY
        val dx = bx - ax; val dy = by - ay
        val len2 = dx * dx + dy * dy
        val t = if (len2 > 0) ((px - ax) * dx + (py - ay) * dy) / len2 else 0.0
        val tc = t.coerceIn(0.0, 1.0)
        return Hit(t, hypot(px - (ax + tc * dx), py - (ay + tc * dy)), Math.sqrt(len2))
    }

    private fun metersBetween(lat: Double, lon: Double, s: StopRef) = hypot((lon - s.lon) * KX, (lat - s.lat) * KY)

    /** Our stop first, then the stops before it, nearest first. */
    private fun line(cfg: WidgetConfig): List<StopRef> = listOf(cfg.stop) + cfg.approach

    /**
     * Metres still to go for a vehicle at (lat, lon) whose next stop is stops[k] (k = 0 is our stop): it is somewhere
     * between stops[k+1] and stops[k]. Past the end of what we know, the straight-line distance is used.
     */
    private fun metersFrom(stops: List<StopRef>, k: Int, lat: Double, lon: Double): Double {
        val b = stops[k]
        val a = stops.getOrNull(k + 1) ?: return b.m + metersBetween(lat, lon, b)
        val h = onSegment(lat, lon, a, b)
        val along = (1 - h.t.coerceIn(0.0, 1.0)) * (a.m - b.m)
        return b.m + along
    }

    // ---- trains, public feed --------------------------------------------------------------------------------------
    fun trainsFromPublic(cfg: WidgetConfig, json: JSONObject, now: Long): List<Approach> {
        if (json.optString("status") != "OK") throw FeedException("Train feed said: ${json.optString("status", "nothing")}")
        val code = PUBLIC_CODE[cfg.line]
        val stops = line(cfg)
        val me = cfg.stop.id
        val prev = cfg.approach.firstOrNull()?.id
        val out = ArrayList<Approach>()
        val groups = json.optJSONArray("dataObject") ?: JSONArray()
        for (g in 0 until groups.length()) {
            val group = groups.optJSONObject(g) ?: continue
            if (group.optString("Line") != code) continue
            val markers = group.optJSONArray("Markers") ?: continue
            for (i in 0 until markers.length()) {
                val m = markers.optJSONObject(i) ?: continue
                val pos = m.optJSONObject("Position") ?: continue
                val lat = pos.optDouble("Lat"); val lon = pos.optDouble("Lng")
                if (lat.isNaN() || lon.isNaN()) continue
                val preds = m.optJSONArray("Predictions") ?: continue
                val ids = List(preds.length()) { preds.optJSONArray(it)?.optDouble(0)?.roundToInt() ?: 0 }
                val p = ids.indexOf(me)
                if (p < 0) continue
                val dest = clean(m.optString("DestName"))
                if (p >= 1) {
                    // the station it calls at just before ours must be the one on our side
                    if (prev != null && ids[p - 1] != prev) continue
                } else {
                    // ours is its very next stop: it has to be coming in from our side
                    val a = cfg.approach.firstOrNull() ?: continue
                    val h = onSegment(lat, lon, a, cfg.stop)
                    if (h.dist > 350 || h.t > 1.08) continue
                    if (h.t > 0.85 && !destMatches(dest, cfg.toNames) && cfg.toNames.isNotEmpty()) continue // at the platform: going which way?
                }
                // Its next station, ids[0], is p stops before ours: normally stops[p]. (A loop line can list a
                // station twice, so the position is tried first and only then a search by id.)
                val k = when {
                    p < stops.size && stops[p].id == ids[0] -> p
                    else -> stops.indexOfFirst { it.id == ids[0] }.let { if (it < 0) p else it }
                }
                val meters = metersFrom(stops, k.coerceAtMost(stops.size - 1), lat, lon)
                val pred = preds.optJSONArray(p)
                val min = minutesOf(pred?.optString(2))
                out += Approach(
                    id = m.optString("RunNumber"), dest = dest,
                    eta = min?.let { now + it * 60_000L }, due = min == 0,
                    meters = meters, stopsAway = p,
                    delayed = clean(pred?.optString(2)).contains("dly", ignoreCase = true),
                    scheduled = m.optBoolean("IsSched", false),
                )
            }
        }
        return out.sortedWith(compareBy({ it.eta ?: Long.MAX_VALUE }, { it.meters ?: Double.MAX_VALUE }))
    }

    // ---- trains, Train Tracker API (ttarrivals for our station) ------------------------------------------------
    fun trainsFromArrivals(cfg: WidgetConfig, json: JSONObject, now: Long): List<Approach> {
        val c = json.optJSONObject("ctatt") ?: throw FeedException("Train Tracker sent an unexpected reply")
        val err = c.optString("errCd", "0").toIntOrNull() ?: 0
        if (err != 0) throw FeedException(c.optString("errNm", "Train Tracker error $err"), keyProblem = err == 100 || err == 101 || err == 102)
        val skew = chicagoMillis(c.optString("tmst"))?.let { now - it } ?: 0L
        val stops = line(cfg)
        val want = TT_ROUTE[cfg.line]
        val etas = c.optJSONArray("eta") ?: c.optJSONObject("eta")?.let { JSONArray().put(it) } ?: JSONArray()
        val out = ArrayList<Approach>()
        for (i in 0 until etas.length()) {
            val e = etas.optJSONObject(i) ?: continue
            if (!e.optString("rt").equals(want, ignoreCase = true)) continue
            val dest = clean(e.optString("destNm"))
            val lat = e.optString("lat").toDoubleOrNull()
            val lon = e.optString("lon").toDoubleOrNull()
            var meters: Double? = null
            var stopsAway: Int? = null
            if (lat != null && lon != null && lat != 0.0) {
                // the stretch of our side it is on (k = index of the stop it reaches next)
                var best = -1; var bestHit: Hit? = null
                for (k in 0 until stops.size - 1) {
                    val h = onSegment(lat, lon, stops[k + 1], stops[k])
                    if (h.t < -0.08 || h.t > 1.08 || h.dist > 300) continue
                    if (bestHit == null || h.dist < bestHit.dist) { best = k; bestHit = h }
                }
                if (best >= 0) {
                    meters = stops[best].m + (1 - bestHit!!.t.coerceIn(0.0, 1.0)) * (stops[best + 1].m - stops[best].m)
                    stopsAway = best
                    if (best == 0 && bestHit.t > 0.85 && cfg.toNames.isNotEmpty() && !destMatches(dest, cfg.toNames)) continue
                } else if (!destMatches(dest, cfg.toNames)) continue // not on our side and not going our way
            } else if (!destMatches(dest, cfg.toNames)) continue
            val arr = chicagoMillis(e.optString("arrT")) ?: continue
            out += Approach(
                id = e.optString("rn"), dest = dest, eta = arr + skew, due = e.optString("isApp") == "1",
                meters = meters, stopsAway = stopsAway,
                delayed = e.optString("isDly") == "1", scheduled = e.optString("isSch") == "1",
            )
        }
        return out.sortedBy { it.eta }
    }

    // ---- buses, Bus Tracker getpredictions for our stop ----------------------------------------------------------
    fun busesFromPredictions(cfg: WidgetConfig, json: JSONObject, now: Long): List<Approach> {
        val r = json.optJSONObject("bustime-response") ?: throw FeedException("Bus Tracker sent an unexpected reply")
        val errors = r.optJSONArray("error") ?: r.optJSONObject("error")?.let { JSONArray().put(it) } ?: JSONArray()
        for (i in 0 until errors.length()) {
            val msg = errors.optJSONObject(i)?.optString("msg").orEmpty()
            if (msg.contains("key", true) || msg.contains("transaction", true)) throw FeedException(msg, keyProblem = true)
        }
        val prd = r.optJSONArray("prd") ?: r.optJSONObject("prd")?.let { JSONArray().put(it) } ?: JSONArray()
        val out = ArrayList<Approach>()
        for (i in 0 until prd.length()) {
            val p = prd.optJSONObject(i) ?: continue
            if (p.optString("rt") != cfg.line) continue
            if (p.optString("stpid").toIntOrNull() != cfg.stop.id) continue
            if (cfg.dir.isNotEmpty() && p.optString("rtdir").isNotEmpty() && !p.optString("rtdir").equals(cfg.dir, true)) continue
            val c = p.optString("prdctdn").trim().uppercase()
            val min = if (c == "DUE") 0 else c.toIntOrNull()
            val meters = p.optString("dstp").toDoubleOrNull()?.let { it * 0.3048 }
            out += Approach(
                id = p.optString("vid"), dest = clean(p.optString("des")),
                eta = min?.let { now + it * 60_000L }, due = c == "DUE",
                meters = meters, stopsAway = meters?.let { d -> cfg.approach.count { it.m < d - 15 } },
                delayed = c == "DLY" || p.optBoolean("dly", false),
            )
        }
        return out.sortedWith(compareBy({ it.eta ?: Long.MAX_VALUE }, { it.meters ?: Double.MAX_VALUE }))
    }
}

class FeedException(message: String, val keyProblem: Boolean = false) : Exception(message)
