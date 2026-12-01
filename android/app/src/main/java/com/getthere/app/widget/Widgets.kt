package com.getthere.app.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Bundle

/** Shared behaviour of the two home-screen widgets. */
abstract class BaseWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        WidgetEngine.inBackground(this) {
            WidgetEngine.refresh(context, ids.toList())
            WidgetEngine.schedule(context)
        }
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, newOptions: Bundle) {
        // resized: redraw the picture at the new size
        WidgetEngine.inBackground(this) { WidgetEngine.refresh(context, listOf(id)) }
    }

    override fun onDeleted(context: Context, ids: IntArray) {
        for (id in ids) WidgetStore.delete(context, id)
    }

    override fun onDisabled(context: Context) {
        WidgetEngine.schedule(context) // stops the timer once no widget is left
    }
}

/** "Train approaching": the line into your stop with every train on it, and a countdown. */
class ApproachWidget : BaseWidget()

/** "Countdown": the next train or bus in big numbers, with a small strip of the line. */
class CountdownWidget : BaseWidget()

/** The refresh timer, the refresh button, and app updates. */
class WidgetUpdateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            WidgetEngine.ACTION_TICK -> WidgetEngine.onTick(this, context)
            WidgetEngine.ACTION_REFRESH -> {
                val id = intent.getIntExtra(WidgetEngine.EXTRA_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
                WidgetStore.setBurst(context, System.currentTimeMillis() + 3 * 60_000L)
                WidgetEngine.inBackground(this) {
                    WidgetEngine.refresh(context, if (id == AppWidgetManager.INVALID_APPWIDGET_ID) null else listOf(id))
                    WidgetEngine.schedule(context)
                }
            }
            Intent.ACTION_MY_PACKAGE_REPLACED -> WidgetEngine.inBackground(this) {
                WidgetEngine.refresh(context)
                WidgetEngine.schedule(context)
            }
        }
    }
}
