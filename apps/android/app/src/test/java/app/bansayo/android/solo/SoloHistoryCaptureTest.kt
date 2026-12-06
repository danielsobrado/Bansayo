package app.bansayo.android.solo

import org.junit.Assert.*
import org.junit.Test

class SoloHistoryCaptureTest {
    private val attempt = KickAttempt(Leg.LEFT, 300, 0.8, 2.0, 100.0, null)

    @Test fun capturesElapsedTimeAndManualReference() {
        val capture = SoloHistoryCapture("id", 10000, 200)
        capture.add(attempt, 500)
        capture.manualMarked = true
        val result = capture.finish(1200, KickCounts(1, 0), 1, 0)
        assertEquals(1000L, result.summary.durationMs)
        assertEquals(300L, result.attempts.single().elapsedMs)
        assertEquals(attempt, result.attempts.single().attempt)
        assertTrue(result.summary.manualMarked)
        assertFalse(result.truncated)
    }

    @Test fun boundsMeasurementsWithoutLosingFinalCounts() {
        val capture = SoloHistoryCapture("id", 10000, 200)
        repeat(SoloHistoryCapture.MAX_ATTEMPTS + 1) { capture.add(attempt, 200L + it) }
        val result = capture.finish(1000, KickCounts(SoloHistoryCapture.MAX_ATTEMPTS + 1, 0), 0, 0)
        assertEquals(SoloHistoryCapture.MAX_ATTEMPTS, result.attempts.size)
        assertEquals(SoloHistoryCapture.MAX_ATTEMPTS + 1, result.summary.left)
        assertTrue(result.truncated)
        assertFalse(result.summary.manualMarked)
    }
}
