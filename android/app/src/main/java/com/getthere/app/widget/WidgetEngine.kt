package com.getthere.app.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import com.getthere.app.AppWeb
import com.getthere.app.CtaProxy
import com.getthere.app.Http
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Keeps the widgets current.
 *
 * While the screen is on, every widget refreshes about once a minute (every ~20 s for a few minutes after you tap
 * its refresh button), so you watch the train creep towards your stop; the countdown in between ticks by itself.
 * The timer is a non-waking alarm: with the screen off nothing runs, and the overdue refresh fires the moment
 * the phone wakes up. One request per line (trains) or per 10 stops (buses) covers all widgets.
 * The countdown can't stop itself at zero, so the timer also comes back as a countdown is about to turn to "Due"
 * (see [Countdown]), and a countdown found run out is redrawn before anything is fetched.
 */
object WidgetEngine {
    const val ACTION_TICK = "com.getthere.app.action.WIDGET_TICK"
    const val ACTION_REFRESH = "com.getthere.app.action.WIDGET_REFRESH"
    const val EXTRA_ID = "com.getthere.app.extra.WIDGET_ID"
    private const val TAG = "GetThereWidgets"

    private val worker = Executors.newSingleThreadExecutor()
    private val net = Executors.newFixedThreadPool(4)

    fun ids(ctx: Context): Map<Int, WidgetType> {
        val mgr = AppWidgetManager.getInstance(ctx)
        val out = LinkedHashMap<Int, WidgetType>()
        mgr.getAppWidgetIds(ComponentName(ctx, ApproachWidget::class.java)).forEach { out[it] = WidgetType.APPROACH }
        mgr.getAppWidgetIds(ComponentName(ctx, CountdownWidget::class.java)).forEach { out[it] = WidgetType.COUNTDOWN }
        return out
    }

    fun typeOf(ctx: Context, id: Int): WidgetType {
        val cls = AppWidgetManager.getInstance(ctx).getAppWidgetInfo(id)?.provider?.className.orEmpty()
        return if (cls.endsWith("CountdownWidget")) WidgetType.COUNTDOWN else WidgetType.APPROACH
    }

    /** Runs [work] off the main thread for a broadcast receiver, keeping the receiver alive until it's done. */
    fun inBackground(receiver: BroadcastReceiver, work: () -> Unit) {
        val pending = receiver.goAsync()
        worker.execute {
            try { work() } catch (t: Throwable) { Log.w(TAG, "widget update failed", t) } finally { pending.finish() }
        }
    }

    /** From the app (e.g. a new bus key): refresh everything shortly, off the main thread. */
    fun refreshSoon(ctx: Context) {
        val app = ctx.applicationContext
        worker.execute {
            try { refresh(app); schedule(app) } catch (t: Throwable) { Log.w(TAG, "widget refresh failed", t) }
        }
    }

    /** The last good reply for each widget, to redraw from while offline or the moment a countdown turns to "Due". */
    private val lastGood = ConcurrentHashMap<Int, WidgetData>()

    /** Fetches and redraws [only] these widgets (all when null). Call off the main thread. */
    fun refresh(ctx: Context, only: Collection<Int>? = null) {
        val mgr = AppWidgetManager.getInstance(ctx)
        val all = ids(ctx).filterKeys { only == null || it in only }
        val now = System.currentTimeMillis()
        val configured = ArrayList<Triple<Int, WidgetType, WidgetConfig>>()
        for ((id, type) in all) {
            val cfg = WidgetStore.config(ctx, id)
            if (cfg == null) mgr.updateAppWidget(id, WidgetViews.needsSetup(ctx, id)) else configured += Triple(id, type, cfg)
        }
        if (configured.isEmpty()) return
        // A countdown that is about to run out (time for "Due", or the phone slept past it) is redrawn at once from
        // the last reply, so it never counts on below zero while the new times load.
        for ((id, type, cfg) in configured) {
            val end = WidgetStore.countdownEnd(ctx, id)
            if (end == 0L || end - Countdown.DUE_WITHIN > now) continue
            val cached = lastGood[id]
            if (cached != null) draw(ctx, mgr, id, type, cfg, cached)
            else if (end <= now + 2_000) draw(ctx, mgr, id, type, cfg, null) // "Updating…" rather than "−0:12"
        }
        val results = fetch(ctx, configured.map { it.third }, now)
        for ((id, type, cfg) in configured) {
            var data = results[cfg]
            if (data != null && data.error == null) {
                WidgetStore.markOk(ctx, id, now)
                lastGood[id] = data
            } else if (data?.error == NO_NETWORK && now - WidgetStore.lastOk(ctx, id) < 10 * 60_000L) {
                // offline for a moment: keep to the last good times (the ones gone by drop off) instead of a message
                val cached = lastGood[id]
                if (cached != null) data = cached
                else if (WidgetStore.countdownEnd(ctx, id).let { it == 0L || it > System.currentTimeMillis() + 2_000 }) continue
            }
            draw(ctx, mgr, id, type, cfg, data)
        }
    }

    /** Draws one widget as of now and notes when its countdown reaches zero, for [schedule]. */
    private fun draw(ctx: Context, mgr: AppWidgetManager, id: Int, type: WidgetType, cfg: WidgetConfig, data: WidgetData?) {
        val now = System.currentTimeMillis()
        val (w, h) = WidgetViews.sizeDp(mgr, id, type)
        try {
            mgr.updateAppWidget(id, WidgetViews.build(ctx, id, type, cfg, data, now, w, h))
            val end = Countdown.end(data?.upcoming(now).orEmpty(), now)
            WidgetStore.setCountdownEnd(ctx, id, end ?: 0L)
            val from = when { data == null -> "updating"; now - data.fetchedAt > 5_000 -> "last reply"; else -> "new reply" }
            Log.d(TAG, "widget $id drawn from $from: ${if (end == null) "no countdown" else "countdown reaches zero in ${(end - now) / 1000} s"}")
        } catch (t: Throwable) {
            Log.w(TAG, "could not update widget $id", t)
        }
    }

    /** Live data for each config: one request per line / station / 10 bus stops, run side by side. */
    fun fetch(ctx: Context, cfgs: List<WidgetConfig>, now: Long): Map<WidgetConfig, WidgetData> {
        val keys = WidgetStore.keys(ctx)
        val out = HashMap<WidgetConfig, WidgetData>()
        val jobs = ArrayList<Callable<Unit>>()

        val trains = cfgs.filter { it.isTrain }.distinct()
        val viaPublic = if (keys.train.isNotBlank()) ArrayList<WidgetConfig>() else ArrayList(trains)
        if (keys.train.isNotBlank()) {
            for ((station, list) in trains.groupBy { it.stop.id }) jobs += Callable<Unit> {
                try {
                    val json = getJson("${CtaProxy.TRAIN_TRACKER}ttarrivals.aspx?key=${enc(keys.train)}&mapid=$station&max=30&outputType=JSON")
                    synchronized(out) { for (c in list) out[c] = WidgetData(Feeds.trainsFromArrivals(c, json, now), now) }
                } catch (e: Exception) {
                    // the key failed: the public feed still knows where the trains are
                    synchronized(viaPublic) { viaPublic.addAll(list) }
                }
                Unit
            }
            runAll(jobs); jobs.clear()
        }
        for ((line, list) in viaPublic.groupBy { it.line }) jobs += Callable<Unit> {
            val code = Feeds.PUBLIC_CODE[line] ?: return@Callable
            val data = try {
                val json = getJson("${CtaProxy.PUBLIC_TRAINS}?line=$code&MaxPredictions=25")
                list.associateWith { WidgetData(Feeds.trainsFromPublic(it, json, now), now) }
            } catch (e: Exception) {
                list.associateWith { WidgetData(emptyList(), now, messageFor(e, bus = false)) }
            }
            synchronized(out) { out.putAll(data) }
        }

        val buses = cfgs.filter { !it.isTrain }.distinct()
        if (buses.isNotEmpty() && keys.bus.isBlank()) {
            for (c in buses) out[c] = WidgetData(emptyList(), now, "Add your Bus Tracker key in GetThere")
        } else {
            for (chunk in buses.map { it.stop.id }.distinct().chunked(10)) jobs += Callable<Unit> {
                val list = buses.filter { it.stop.id in chunk }
                val data = try {
                    val json = getJson("${CtaProxy.BUS_TRACKER}getpredictions?key=${enc(keys.bus)}&stpid=${chunk.joinToString(",")}&top=60&format=json")
                    list.associateWith { WidgetData(Feeds.busesFromPredictions(it, json, now), now) }
                } catch (e: Exception) {
                    list.associateWith { WidgetData(emptyList(), now, messageFor(e, bus = true)) }
                }
                synchronized(out) { out.putAll(data) }
            }
        }
        runAll(jobs)
        return out
    }

    private fun runAll(jobs: List<Callable<Unit>>) {
        if (jobs.isEmpty()) return
        for (f in net.invokeAll(jobs, 25, TimeUnit.SECONDS)) {
            try { f.get() } catch (e: Exception) { /* reported per widget already */ }
        }
    }

    private const val NO_NETWORK = "Can't reach CTA right now"

    private fun messageFor(e: Exception, bus: Boolean): String = when {
        e is FeedException && e.keyProblem -> if (bus) "CTA didn't accept your Bus Tracker key" else "CTA didn't accept your Train Tracker key"
        e is IOException -> NO_NETWORK
        else -> "CTA sent something unexpected"
    }

    private fun getJson(url: String): JSONObject {
        val reply = Http.get(url, AppWeb.userAgent(), connectTimeout = 8_000, readTimeout = 10_000)
        if (!reply.ok) throw IOException("HTTP ${reply.code}")
        return JSONObject(reply.text())
    }

    private fun enc(s: String) = Uri.encode(s.trim())

    // ---- the timer ------------------------------------------------------------------------------------------------
    private fun tickIntent(ctx: Context): PendingIntent = PendingIntent.getBroadcast(
        ctx, 1, Intent(ctx, WidgetUpdateReceiver::class.java).setAction(ACTION_TICK),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /** Books the next refresh (or cancels it when no widget is left). Never wakes the phone up. */
    fun schedule(ctx: Context) {
        val am = ctx.getSystemService(AlarmManager::class.java) ?: return
        val pi = tickIntent(ctx)
        val ids = ids(ctx)
        if (ids.isEmpty()) {
            am.cancel(pi)
            return
        }
        val interactive = ctx.getSystemService(PowerManager::class.java)?.isInteractive ?: true
        val now = System.currentTimeMillis()
        var delay = when {
            !interactive -> 15_000L // asleep: due again soon, so it fires as soon as the screen comes on
            WidgetStore.burstUntil(ctx) > now -> 20_000L
            else -> 60_000L
        }
        if (interactive) {
            // back in time to turn the next countdown to "Due" before it could reach zero
            for (id in ids.keys) {
                val end = WidgetStore.countdownEnd(ctx, id)
                if (end != 0L) delay = minOf(delay, Countdown.wait(end, now))
            }
        }
        Log.d(TAG, "next refresh in ${delay / 1000} s")
        am.set(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + delay, pi)
    }

    fun onTick(receiver: BroadcastReceiver, ctx: Context) {
        val interactive = ctx.getSystemService(PowerManager::class.java)?.isInteractive ?: true
        if (!interactive) {
            schedule(ctx) // nobody is looking; nothing to fetch
            return
        }
        inBackground(receiver) { refresh(ctx); schedule(ctx) }
    }
}
