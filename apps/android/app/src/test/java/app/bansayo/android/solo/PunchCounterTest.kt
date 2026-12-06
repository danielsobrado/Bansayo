package app.bansayo.android.solo

import org.junit.Assert.assertEquals
import org.junit.Test

class PunchCounterTest {
    private val config = java.io.File("src/main/assets/solo-training.yaml").inputStream().use(PunchConfig::load)
    private enum class Arm { GUARD, EXTENDED, PARTIAL, HANGING }

    /** Torso 100 px; the left arm is posed, the right stays in guard. */
    private fun frame(t: Long, arm: Arm, wrist: Boolean = true): PoseObservation {
        val p = MutableList<Landmark?>(Body.LANDMARK_COUNT) { null }
        fun put(i: Int, x: Float, y: Float) { p[i] = Landmark(x, y, 1f) }
        put(Body.LEFT_SHOULDER, 0f, 0f); put(Body.RIGHT_SHOULDER, 20f, 0f)
        put(Body.LEFT_HIP, 0f, 100f); put(Body.RIGHT_HIP, 20f, 100f)
        put(Body.RIGHT_ELBOW, 30f, 40f); put(Body.RIGHT_WRIST, 25f, -10f)
        when (arm) {
            Arm.GUARD -> { put(Body.LEFT_ELBOW, -10f, 40f); put(Body.LEFT_WRIST, -5f, -10f) }
            Arm.EXTENDED -> { put(Body.LEFT_ELBOW, -50f, 0f); put(Body.LEFT_WRIST, -105f, 0f) }
            // Straight-looking arm but only 0.6 torso from the shoulder: a small push, not a punch.
            Arm.PARTIAL -> { put(Body.LEFT_ELBOW, -30f, 0f); put(Body.LEFT_WRIST, -60f, 0f) }
            Arm.HANGING -> { put(Body.LEFT_ELBOW, 0f, 45f); put(Body.LEFT_WRIST, 0f, 90f) }
        }
        if (!wrist) p[Body.LEFT_WRIST] = null
        return PoseObservation("test", t, 640, 480, p)
    }

    private fun run(vararg poses: Pair<Long, Arm>): PunchUpdate {
        val counter = PunchCounter(config)
        return poses.map { (t, arm) -> counter.accept(frame(t, arm)) }.last()
    }

    @Test fun countsStraightPunchPerHand() {
        val done = run(0L to Arm.GUARD, 100L to Arm.EXTENDED, 200L to Arm.EXTENDED, 300L to Arm.GUARD)
        assertEquals(PunchCounts(left = 1, right = 0), done.counts)
        assertEquals(listOf(Hand.LEFT), done.completed)
        assertEquals("jab", Stance.ORTHODOX.punchName(Hand.LEFT))
        assertEquals("cross", Stance.SOUTHPAW.punchName(Hand.LEFT))
    }

    @Test fun ignoresDroppedArmPartialPunchAndSlowExtension() {
        assertEquals(0, run(0L to Arm.GUARD, 100L to Arm.HANGING, 200L to Arm.GUARD).counts.left)
        assertEquals(0, run(0L to Arm.GUARD, 100L to Arm.PARTIAL, 200L to Arm.GUARD).counts.left)
        val slow = (0L..1200L step 100).map { it to if (it == 0L || it == 1200L) Arm.GUARD else Arm.EXTENDED }
        assertEquals(0, run(*slow.toTypedArray()).counts.left)
    }

    @Test fun blurredWristFramesHoldThePunch() {
        val counter = PunchCounter(config)
        counter.accept(frame(0, Arm.GUARD))
        counter.accept(frame(100, Arm.EXTENDED, wrist = false))
        counter.accept(frame(150, Arm.EXTENDED))
        counter.accept(frame(200, Arm.EXTENDED, wrist = false))
        assertEquals(1, counter.accept(frame(300, Arm.GUARD)).counts.left)
        // A wrist lost for longer than a punch takes never counts.
        counter.accept(frame(400, Arm.EXTENDED))
        counter.accept(frame(1500, Arm.EXTENDED, wrist = false))
        assertEquals(1, counter.accept(frame(1550, Arm.GUARD)).counts.left)
    }

    /** Jab straight at the camera: 2D shows a short bent arm, depth shows it straight and long. */
    @Test fun depthCountsAPunchTowardTheCamera() {
        fun toward(t: Long, guard: Boolean, depth: Boolean) = frame(t, Arm.GUARD).let { f ->
            val p = f.landmarks.toMutableList()
            fun z(i: Int, z: Float) { p[i] = p[i]!!.copy(z = if (depth) z else Float.NaN) }
            z(Body.LEFT_SHOULDER, 0f); z(Body.RIGHT_SHOULDER, 0f); z(Body.RIGHT_ELBOW, 0f); z(Body.RIGHT_WRIST, 0f)
            if (guard) { z(Body.LEFT_ELBOW, 0f); z(Body.LEFT_WRIST, 0f) }
            else {
                p[Body.LEFT_ELBOW] = Landmark(-5f, 10f, 1f, if (depth) -45f else Float.NaN)
                p[Body.LEFT_WRIST] = Landmark(-10f, 20f, 1f, if (depth) -95f else Float.NaN)
            }
            f.copy(landmarks = p)
        }
        fun count(depth: Boolean) = PunchCounter(config).let { c ->
            listOf(toward(0, true, depth), toward(100, false, depth), toward(200, false, depth), toward(300, true, depth))
                .map(c::accept).last().counts.left
        }
        assertEquals(0, count(depth = false))
        assertEquals(1, count(depth = true))
    }
}
