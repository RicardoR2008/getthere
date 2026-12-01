package com.getthere.app

import android.net.Uri
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.IOException

/**
 * Answers the page's /api/... requests by fetching from CTA (and Transitous for trip planning), so the page never
 * needs those servers to allow cross-site requests. Only these exact endpoints can be reached; anything else is a 404.
 * tools/serve.mjs does the same on a PC.
 *
 *   /api/trains/map        Train Tracker's public map feed (no key)
 *   /api/tt/<name>         Train Tracker API (your key travels in the query string)
 *   /api/bus/<name>        Bus Tracker API v3 (your key travels in the query string)
 *   /api/trip/<name>       Transitous (plan, geocode): addresses and routes. Its rules ask every request to name the
 *                          app, its version and a contact (the project page), which [tripAgent] does.
 *
 * Runs on the WebView's network thread (shouldInterceptRequest), so blocking I/O is fine here.
 */
class CtaProxy(private val userAgent: String, private val tripAgent: String) {

    fun handle(url: Uri): WebResourceResponse {
        val key = (url.path ?: "").removePrefix("/api/").trimEnd('/')
        val target = ROUTES[key] ?: return json(404, "Not Found", """{"error":"unknown api path"}""")
        val query = url.encodedQuery
        val full = if (query.isNullOrEmpty()) target else "$target?$query"
        return try {
            val reply = Http.get(full, if (key.startsWith("trip/")) tripAgent else userAgent)
            if (reply.ok) {
                WebResourceResponse("application/json", "utf-8", 200, "OK", NO_STORE, ByteArrayInputStream(reply.body))
            } else {
                json(502, "Bad Gateway", """{"error":"upstream answered ${reply.code}"}""")
            }
        } catch (e: IOException) {
            json(504, "Gateway Timeout", """{"error":"network"}""")
        }
    }

    private fun json(code: Int, reason: String, body: String) =
        WebResourceResponse("application/json", "utf-8", code, reason, NO_STORE, ByteArrayInputStream(body.toByteArray()))

    companion object {
        const val PUBLIC_TRAINS = "https://www.transitchicago.com/traintracker/PredictionMap/tmTrains.aspx"
        const val TRAIN_TRACKER = "https://lapi.transitchicago.com/api/1.0/"
        const val BUS_TRACKER = "https://www.ctabustracker.com/bustime/api/v3/"
        const val TRANSITOUS = "https://api.transitous.org/api/v1/"

        private val ROUTES: Map<String, String> = buildMap {
            put("trains/map", PUBLIC_TRAINS)
            for (n in listOf("ttpositions", "ttarrivals", "ttfollow")) put("tt/$n", "$TRAIN_TRACKER$n.aspx")
            for (n in listOf("getvehicles", "getpredictions", "gettime", "getroutes", "getdirections", "getstops", "getpatterns")) {
                put("bus/$n", "$BUS_TRACKER$n")
            }
            for (n in listOf("plan", "geocode")) put("trip/$n", "$TRANSITOUS$n")
        }
        private val NO_STORE = mapOf("Cache-Control" to "no-store")
    }
}
