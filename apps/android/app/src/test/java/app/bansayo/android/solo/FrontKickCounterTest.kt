package app.bansayo.android.solo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FrontKickCounterTest {
    private val config = KickConfig(0.65, 0.55, 0.30, 0.35, 0.40, 125.0, 150.0, 130.0, 2500, 250, 120)
    private enum class Pose { STANCE, CHAMBER, EXTENDED }

    private fun frame(t: Long, leg: Leg, pose: Pose, confidence: Float = 1f): PoseObservation {
        val points = MutableList<Landmark?>(Body.LANDMARK_COUNT) { null }
        fun put(i: Int, x: Float, y: Float) { points[i] = Landmark(x, y, confidence) }
        put(11, 0f, 0f); put(12, 20f, 0f)
        put(23, 0f, 100f); put(24, 20f, 100f)
        put(25, 0f, 160f); put(26, 20f, 160f)
        put(27, 0f, 220f); put(28, 20f, 220f)
        val x = if (leg == Leg.LEFT) 0f else 20f
        val knee = if (leg == Leg.LEFT) 25 else 26
        val ankle = if (leg == Leg.LEFT) 27 else 28
        when (pose) {
            Pose.STANCE -> Unit
            Pose.CHAMBER -> { put(knee, x + 60, 110f); put(ankle, x + 60, 170f) }
            Pose.EXTENDED -> { put(knee, x + 60, 110f); put(ankle, x + 120, 120f) }
        }
        return PoseObservation("android.rear", t, 640, 480, points)
    }

    private fun kick(counter: FrontKickCounter, leg: Leg, start: Long): KickUpdate {
        val sequence = listOf(Pose.STANCE, Pose.CHAMBER, Pose.EXTENDED, Pose.EXTENDED, Pose.CHAMBER, Pose.STANCE)
        return sequence.mapIndexed { index, pose -> counter.accept(frame(start + index * 80, leg, pose)) }.last()
    }

    @Test fun countsAnatomicalSidesAndDoesNotDoubleCount() {
        val counter = FrontKickCounter(config)
        assertEquals(Leg.LEFT, kick(counter, Leg.LEFT, 0).completed)
        val right = kick(counter, Leg.RIGHT, 480)
        assertEquals(Leg.RIGHT, right.completed)
        assertEquals(KickCounts(1, 1), right.counts)
        assertNull(counter.accept(frame(960, Leg.RIGHT, Pose.STANCE)).completed)
    }

    @Test fun rejectsIncompleteKickAndTrackingLoss() {
        val counter = FrontKickCounter(config)
        listOf(Pose.STANCE, Pose.CHAMBER, Pose.STANCE).forEachIndexed { i, pose ->
            assertEquals(0, counter.accept(frame(i * 80L, Leg.LEFT, pose)).counts.total)
        }
        counter.accept(frame(240, Leg.LEFT, Pose.STANCE))
        counter.accept(frame(320, Leg.LEFT, Pose.CHAMBER))
        counter.accept(frame(400, Leg.LEFT, Pose.EXTENDED))
        counter.accept(frame(480, Leg.LEFT, Pose.CHAMBER, 0.1f))
        assertEquals(0, counter.accept(frame(560, Leg.LEFT, Pose.STANCE)).counts.total)
    }

    @Test fun rejectsTimestampGapAndForeignSources() {
        val counter = FrontKickCounter(config)
        counter.accept(frame(0, Leg.LEFT, Pose.STANCE))
        counter.accept(frame(80, Leg.LEFT, Pose.CHAMBER))
        counter.accept(frame(500, Leg.LEFT, Pose.EXTENDED))
        counter.accept(frame(580, Leg.LEFT, Pose.CHAMBER))
        assertEquals(0, counter.accept(frame(660, Leg.LEFT, Pose.STANCE)).counts.total)
        assertNull(SingleSourceSelector("external").select(frame(0, Leg.LEFT, Pose.STANCE)))
    }

    @Test fun oldStanceCannotArmUnrelatedMotion() {
        val counter = FrontKickCounter(config)
        counter.accept(frame(0, Leg.LEFT, Pose.STANCE))
        for (t in 100L..800L step 100) counter.accept(frame(t, Leg.LEFT, Pose.EXTENDED))
        counter.accept(frame(900, Leg.LEFT, Pose.CHAMBER))
        counter.accept(frame(1000, Leg.LEFT, Pose.EXTENDED))
        counter.accept(frame(1100, Leg.LEFT, Pose.CHAMBER))
        assertEquals(0, counter.accept(frame(1200, Leg.LEFT, Pose.STANCE)).counts.total)
    }

    @Test fun tracesActualTransitionsAndTrackingFailures() {
        val counter = FrontKickCounter(config)
        val ready = counter.accept(frame(0, Leg.LEFT, Pose.STANCE))
        assertEquals("STANCE_FOUND", ready.trace?.left?.reason)
        val chamber = counter.accept(frame(80, Leg.LEFT, Pose.CHAMBER))
        assertEquals("CHAMBER_FOUND", chamber.trace?.left?.reason)
        assertEquals(true, chamber.trace?.left?.chamber)
        val bad = counter.accept(frame(160, Leg.LEFT, Pose.EXTENDED, 0.1f))
        assertEquals("UNRELIABLE_LANDMARKS", bad.trace?.reason)
        assertEquals(Body.kickLandmarks, bad.trace?.unreliable)
        assertEquals("NON_MONOTONIC", counter.accept(frame(160, Leg.LEFT, Pose.STANCE)).trace?.reason)
        assertEquals(true, counter.accept(frame(500, Leg.LEFT, Pose.STANCE)).trace?.gapReset)
    }

    @Test fun countedKickCarriesAttemptKinematics() {
        val done = kick(FrontKickCounter(config), Leg.RIGHT, 0)
        val attempt = requireNotNull(done.attempt)
        assertEquals(Leg.RIGHT, attempt.leg)
        assertEquals(320L, attempt.durationMs)
        // Torso is 100 px; extended ankle sits 1.0 above the support ankle.
        assertEquals(1.0, attempt.peakLift, 1e-6)
        assertTrue(attempt.peakAnkleSpeed > 0 && attempt.peakKneeExtensionDps > 0)
        assertEquals(1.0, attempt.straightness!!, 1e-6)
        assertNull(FrontKickCounter(config).accept(frame(0, Leg.LEFT, Pose.STANCE)).attempt)
    }

    @Test fun arcedTrajectoryIsLessStraightThanLinear() {
        fun run(vararg points: Pair<Double, Double>): Double {
            val b = AttemptBuilder(Leg.LEFT, 0, 0.0, 0.0, 90.0, 0.5)
            points.forEachIndexed { i, (x, y) -> b.add((i + 1) * 33L, x, y, 90.0 + (i + 1) * 20, 0.8) }
            return b.finish(400).straightness!!
        }
        val line = run(0.3 to 0.0, 0.6 to 0.0, 0.9 to 0.0)
        val arc = run(0.3 to 0.4, 0.6 to 0.5, 0.9 to 0.0)
        assertEquals(1.0, line, 1e-6)
        assertTrue(arc < 0.7)
    }

    @Test fun framingHintNamesWhatIsOutOfView() {
        assertNull(KickTraceReadout.framingHint(emptyList()))
        assertEquals("Feet out of view · step back", KickTraceReadout.framingHint(listOf(Body.LEFT_KNEE, Body.RIGHT_ANKLE)))
        assertEquals("Move your whole body into view", KickTraceReadout.framingHint(listOf(Body.LEFT_HIP, Body.LEFT_ANKLE)))
        assertEquals("Knees unclear · add light or step back", KickTraceReadout.framingHint(listOf(Body.RIGHT_KNEE)))
    }

    @Test fun resetClearsCountsAndRequiresFreshStance() {
        val counter = FrontKickCounter(config)
        kick(counter, Leg.LEFT, 0)
        counter.reset()
        assertEquals(0, counter.accept(frame(480, Leg.LEFT, Pose.EXTENDED)).counts.total)
    }
}
