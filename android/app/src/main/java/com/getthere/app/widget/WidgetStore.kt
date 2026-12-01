package com.getthere.app.widget

import android.content.Context

/** Per-widget settings and the CTA keys the widgets use, kept in the app's private storage. */
object WidgetStore {
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("widgets", Context.MODE_PRIVATE)

    fun config(ctx: Context, id: Int): WidgetConfig? = prefs(ctx).getString("cfg_$id", null)?.let { WidgetConfig.parse(it) }

    fun save(ctx: Context, id: Int, cfg: WidgetConfig) {
        prefs(ctx).edit().putString("cfg_$id", cfg.toJson().toString()).commit()
    }

    fun delete(ctx: Context, id: Int) {
        prefs(ctx).edit().remove("cfg_$id").remove("ok_$id").remove("end_$id").apply()
    }

    fun lastOk(ctx: Context, id: Int): Long = prefs(ctx).getLong("ok_$id", 0L)
    fun markOk(ctx: Context, id: Int, at: Long) = prefs(ctx).edit().putLong("ok_$id", at).apply()

    /** When the countdown on a widget reaches zero (epoch ms), 0 when none is ticking. Kept across app restarts. */
    fun countdownEnd(ctx: Context, id: Int): Long = prefs(ctx).getLong("end_$id", 0L)
    fun setCountdownEnd(ctx: Context, id: Int, at: Long) = prefs(ctx).edit().putLong("end_$id", at).apply()

    /** After you tap refresh, update every ~20 s for a few minutes (you're probably watching). */
    fun burstUntil(ctx: Context): Long = prefs(ctx).getLong("burst", 0L)
    fun setBurst(ctx: Context, until: Long) = prefs(ctx).edit().putLong("burst", until).apply()

    data class Keys(val bus: String, val train: String)

    fun keys(ctx: Context): Keys = prefs(ctx).let { Keys(it.getString("busKey", "").orEmpty(), it.getString("trainKey", "").orEmpty()) }

    /** Saves the keys the page passes along; true when they changed. */
    fun saveKeys(ctx: Context, bus: String, train: String): Boolean {
        val old = keys(ctx)
        val b = bus.trim().take(80); val t = train.trim().take(80)
        if (old.bus == b && old.train == t) return false
        prefs(ctx).edit().putString("busKey", b).putString("trainKey", t).apply()
        return true
    }
}
