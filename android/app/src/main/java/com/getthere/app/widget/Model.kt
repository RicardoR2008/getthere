package com.getthere.app.widget

import org.json.JSONArray
import org.json.JSONObject

// Plain Kotlin (no android.* here): the PC tests in src/test run this code as-is.

/** A stop on the way in: [m] is how many metres before your stop it is (0 for your stop). */
data class StopRef(val id: Int, val name: String, val lat: Double, val lon: Double, val m: Int) {
    fun toJson(): JSONObject = JSONObject().put("id", id).put("name", name).put("lat", lat).put("lon", lon).put("m", m)

    companion object {
        fun from(o: JSONObject) = StopRef(o.getInt("id"), o.getString("name"), o.getDouble("lat"), o.getDouble("lon"), o.optInt("m", 0))
    }
}

/**
 * What one widget shows, chosen in the setup screen (widget.html) and stored per widget.
 * Everything needed to draw it travels with it, so updates never have to read the big map data files.
 */
data class WidgetConfig(
    val kind: String,            // "train" | "bus"
    val line: String,            // train: red, blue, brown, green, orange, pink, purple, yellow; bus: route, e.g. "22"
    val lineName: String,        // "Red Line", "22 Clark"
    val color: String,           // line colour "#C60C30" (buses: "" = theme colour)
    val to: String,              // "Howard", "Northbound to Howard"
    val toNames: List<String>,   // destinations that count as this direction (trains)
    val dir: String,             // bus direction as Bus Tracker words it ("Northbound"); "" for trains
    val stop: StopRef,           // your stop (m = 0)
    val approach: List<StopRef>, // stops before yours, nearest first, m rising
    val tap: String = "transit", // what a tap opens: "transit" | "app"
    val theme: String = "auto",  // "auto" | "dark" | "light"
    val off: StopRef? = null,    // where you get off (m = distance past your stop), if you chose one
    val note: String = "",       // your own label for the widget, e.g. "Trip from work to home"
    val tripFrom: String = "",   // the trip it came from, as you picked it (for editing): start ...
    val tripTo: String = "",     // ... and destination
) {
    val isTrain get() = kind == "train"

    fun toJson(): JSONObject = JSONObject()
        .put("kind", kind).put("line", line).put("lineName", lineName).put("color", color)
        .put("to", to).put("toNames", JSONArray(toNames)).put("dir", dir)
        .put("stop", stop.toJson()).put("approach", JSONArray(approach.map { it.toJson() }))
        .put("tap", tap).put("theme", theme)
        .put("off", off?.toJson() ?: JSONObject.NULL).put("note", note).put("tripFrom", tripFrom).put("tripTo", tripTo)

    companion object {
        fun from(o: JSONObject): WidgetConfig {
            val names = o.optJSONArray("toNames") ?: JSONArray()
            val ap = o.optJSONArray("approach") ?: JSONArray()
            return WidgetConfig(
                kind = o.getString("kind"),
                line = o.getString("line"),
                lineName = o.optString("lineName", ""),
                color = o.optString("color", ""),
                to = o.optString("to", ""),
                toNames = List(names.length()) { names.getString(it) },
                dir = o.optString("dir", ""),
                stop = StopRef.from(o.getJSONObject("stop")),
                approach = List(ap.length()) { StopRef.from(ap.getJSONObject(it)) }.sortedBy { it.m },
                tap = o.optString("tap", "transit"),
                theme = o.optString("theme", "auto"),
                off = o.optJSONObject("off")?.let { StopRef.from(it) },
                note = o.optString("note", "").trim().take(NOTE_MAX),
                tripFrom = o.optString("tripFrom", ""),
                tripTo = o.optString("tripTo", ""),
            )
        }

        fun parse(json: String): WidgetConfig? = try { from(JSONObject(json)) } catch (e: Exception) { null }

        /** Notes are any text you like, kept to what fits on a widget line. */
        const val NOTE_MAX = 60
    }
}

/** One train or bus on its way to your stop. */
data class Approach(
    val id: String,          // run or bus number
    val dest: String,
    val eta: Long?,          // when it reaches your stop (epoch ms), null if unknown
    val due: Boolean,
    val meters: Double?,     // how far it still has to go, null if we can't place it
    val stopsAway: Int?,     // stops between it and yours
    val delayed: Boolean = false,
    val scheduled: Boolean = false,
) {
    fun minutes(now: Long): Int? = eta?.let { ((it - now) / 60000.0).let { m -> if (m < 0) 0 else Math.round(m).toInt() } }
}

/** What a refresh produced for one widget. */
data class WidgetData(val arrivals: List<Approach>, val fetchedAt: Long, val error: String? = null)
