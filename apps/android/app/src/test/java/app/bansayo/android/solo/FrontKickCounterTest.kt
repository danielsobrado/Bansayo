package app.bansayo.android.solo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FrontKickCounterTest {
    private val config = KickConfig(0.65, 0.55, 0.30, 0.35, 0.40, 125.0, 150.0, 130.0, 2500, 250, 120)
    private enum class Pose { STANCE, CHAMBER, EXTENDED, KNEE, LOW_KNEE }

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
            Pose.KNEE -> { put(knee, x + 60, 100f); put(ankle, x + 60, 160f) }
            Pose.LOW_KNEE -> { put(knee, x + 40, 130f); put(ankle, x + 10, 175f) }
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

    private fun replay(name: String): KickUpdate {
        val joints = listOf(11, 12, 23, 24, 25, 26, 27, 28)
        val counter = FrontKickCounter(java.io.File("src/main/assets/solo-training.yaml").inputStream().use(KickConfig::load))
        var last: KickUpdate? = null
        javaClass.getResourceAsStream("/solo/$name")!!.bufferedReader().useLines { lines ->
            lines.filterNot { it.startsWith("#") }.forEach { line ->
                val v = line.split(",")
                val points = MutableList<Landmark?>(Body.LANDMARK_COUNT) { null }
                joints.forEachIndexed { i, j ->
                    if (v[1 + i * 3].isNotEmpty()) points[j] = Landmark(v[1 + i * 3].toFloat(), v[2 + i * 3].toFloat(), v[3 + i * 3].toFloat())
                }
                last = counter.accept(PoseObservation("android.front", v[0].toLong(), 480, 640, points))
            }
        }
        return last!!
    }

    @Test fun recordedLeftKicksSurviveMlKitLegLabelSwaps() {
        // Real phone capture: ML Kit swapped knee/ankle labels mid-kick on every left kick.
        val last = replay("right5-left5-front-diagonal.csv")
        // Before identity correction: left 0. The fourth left kick peaks at a 149° knee angle
        // (extension needs 150°) with its peak frame dropped, so it is a genuine near-miss.
        assertEquals(KickCounts(left = 4, right = 5), last.counts)
    }

    @Test fun recordedMuayThaiKneesCount() {
        // Real knees flick the shin out to 118-145° in 2D, then land feet-together (merged legs for
        // ~300 ms) or staggered (ankles not level).
        // The right knee at 40 s starts while the left ankle is out of frame, so it is not counted.
        assertEquals(KickCounts(kneeLeft = 4), replay("knees-front-portrait.csv").counts)
    }

    @Test fun mergedLandmarksMustShowALandingAndCannotMoveTimeBackwards() {
        val counter = FrontKickCounter(config)
        counter.accept(frame(0, Leg.LEFT, Pose.STANCE))
        val raised = frame(80, Leg.LEFT, Pose.KNEE)
        counter.accept(raised)
        val merged = raised.landmarks.toMutableList().apply {
            this[26] = this[25]
            this[28] = this[27]
        }
        val update = counter.accept(raised.copy(timestampMs = 240, landmarks = merged))
        assertEquals("LEGS_MERGED", update.trace?.reason)
        assertEquals(KickCounts(), update.counts)
        assertEquals("NON_MONOTONIC", counter.accept(frame(200, Leg.LEFT, Pose.STANCE)).trace?.reason)
        assertEquals(Leg.LEFT, counter.accept(frame(320, Leg.LEFT, Pose.STANCE)).knee)
    }

    @Test fun swappedLegLabelsKeepIdentity() {
        val counter = FrontKickCounter(config)
        counter.accept(frame(0, Leg.LEFT, Pose.STANCE))
        counter.accept(frame(80, Leg.LEFT, Pose.CHAMBER))
        val raised = frame(160, Leg.LEFT, Pose.EXTENDED)
        val swapped = raised.landmarks.toMutableList().apply {
            this[25] = raised.landmarks[26].also { this[26] = raised.landmarks[25] }
            this[27] = raised.landmarks[28].also { this[28] = raised.landmarks[27] }
        }
        val update = counter.accept(raised.copy(landmarks = swapped))
        assertTrue(update.trace!!.legSwap)
        assertEquals(KickPhase.EXTENDED, update.leftPhase)
    }

    @Test fun countsMuayThaiKneeSeparatelyFromTeeps() {
        val counter = FrontKickCounter(config)
        val done = listOf(Pose.STANCE, Pose.KNEE, Pose.KNEE, Pose.KNEE, Pose.STANCE)
            .mapIndexed { i, pose -> counter.accept(frame(i * 80L, Leg.RIGHT, pose)) }.last()
        assertEquals(Leg.RIGHT, done.knee)
        assertEquals(KickCounts(kneeRight = 1), done.counts)
        assertEquals("KNEE_COUNTED", done.trace?.right?.reason)
        // A teep still counts as a teep, not a knee.
        val teep = kick(FrontKickCounter(config), Leg.LEFT, 0)
        assertEquals(KickCounts(left = 1), teep.counts)
    }

    @Test fun lowKneeLiftIsNotAKneeStrike() {
        val counter = FrontKickCounter(config)
        val done = listOf(Pose.STANCE, Pose.LOW_KNEE, Pose.LOW_KNEE, Pose.LOW_KNEE, Pose.STANCE)
            .mapIndexed { i, pose -> counter.accept(frame(i * 80L, Leg.LEFT, pose)) }.last()
        assertEquals(KickCounts(), done.counts)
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
