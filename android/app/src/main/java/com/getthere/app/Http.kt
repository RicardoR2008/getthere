package com.getthere.app

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

/** Plain HTTPS GET used by the page's CTA proxy and by the widgets. CTA replies are small; anything huge is refused. */
object Http {
    class Reply(val code: Int, val body: ByteArray) {
        val ok get() = code in 200..299
        fun text() = String(body, Charsets.UTF_8)
    }

    @Throws(IOException::class)
    fun get(url: String, userAgent: String, connectTimeout: Int = 10_000, readTimeout: Int = 15_000): Reply {
        if (!url.startsWith("https://")) throw IOException("https only")
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = connectTimeout
            conn.readTimeout = readTimeout
            conn.instanceFollowRedirects = true
            conn.setRequestProperty("User-Agent", userAgent)
            conn.setRequestProperty("Accept", "application/json, text/plain, */*")
            val code = conn.responseCode
            val body = (if (code in 200..299) conn.inputStream else conn.errorStream)?.use { readCapped(it) } ?: ByteArray(0)
            return Reply(code, body)
        } finally {
            conn.disconnect()
        }
    }

    private const val MAX_BYTES = 4 * 1024 * 1024

    private fun readCapped(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            if (out.size() > MAX_BYTES) throw IOException("reply too large")
        }
        return out.toByteArray()
    }
}
