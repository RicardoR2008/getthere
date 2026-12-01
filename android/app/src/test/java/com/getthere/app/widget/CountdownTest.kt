package com.getthere.app.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The widget countdown never shows time below zero: when the widget timer has to be back, and what a reply still
 * holds when it is drawn again later.
 */
class CountdownTest {
    private val now = 1_800_000_000_000L
    private fun train(id: String, inSec: Int?, due: Boolean = false, at: Long = now) =
        Approach(id, "Howard", inSec?.let { at + it * 1000L }, due, null, null)

    @Test
    fun aTickingCountdownEndsAtItsTrainsTime() {
        assertEquals(now + 180_000, Countdown.end(listOf(train("1", 180), train("2", 600)), now))
        assertNull("a due train shows Due, not a clock", Countdown.end(listOf(train("1", 120, due = true)), now))
        assertNull("within 40 s it shows Due", Countdown.end(listOf(train("1", 30)), now))
        assertNull("nothing coming", Countdown.end(emptyList(), now))
        assertNull("no time known", Countdown.end(listOf(train("1", null)), now))
    }

    @Test
    fun theTimerIsBackBeforeZeroEvenWhenAndroidDeliversItLate() {
        // Android may deliver an inexact alarm up to 3/4 of its delay late; under 10 s it doesn't defer it
        for (sec in 41..1800) {
            val end = now + sec * 1000L
            val wait = Countdown.wait(end, now)
            val latest = now + if (wait < 10_000) wait else wait + wait * 3 / 4
            assertTrue("a $sec s countdown: waiting $wait ms could land at zero", latest < end)
            assertTrue("never sooner than 5 s", wait >= 5_000)
            if (sec >= 45) assertTrue("back no later than the moment it turns to Due", now + wait <= end - Countdown.DUE_WITHIN)
        }
        assertTrue("a countdown 10 minutes off doesn't bring the timer back sooner than its minute", Countdown.wait(now + 600_000, now) >= 60_000)
        assertEquals("already run out: back right away", 5_000L, Countdown.wait(now - 20_000, now))
    }

    @Test
    fun aReplyDrawnAgainLaterDropsWhatHasGoneBy() {
        val later = now + 60_000
        val data = WidgetData(
            listOf(train("gone", -45, at = later), train("just in", -10, at = later), train("next", 200, at = later), train("no time", null)),
            fetchedAt = now,
        )
        assertEquals("a fresh reply is drawn whole", 4, data.upcoming(now + 2_000).size)
        assertEquals("a minute on: the one 45 s past its time has gone", listOf("just in", "next", "no time"), data.upcoming(later).map { it.id })
        assertEquals("one with no time goes once the reply is 2 min old", listOf("next"), data.upcoming(now + 180_000).map { it.id })
        assertEquals("and what's left counts down to its own time", later + 200_000, Countdown.end(data.upcoming(later).drop(1), later))
    }
}
