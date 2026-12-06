package app.bansayo.android.solo

import java.io.InputStream
import kotlin.math.acos
import kotlin.math.hypot
import kotlin.math.sqrt
import org.yaml.snakeyaml.LoaderOptions
import org.yaml.snakeyaml.Yaml
import org.yaml.snakeyaml.constructor.SafeConstructor

enum class Hand { LEFT, RIGHT }
enum class PunchPhase { SEEK_GUARD, GUARD, EXTENDED }
data class PunchCounts(val left: Int = 0, val right: Int = 0)
data class PunchUpdate(val counts: PunchCounts, val leftPhase: PunchPhase, val rightPhase: PunchPhase,
                       val completed: List<Hand> = emptyList())

/** Distances in torso lengths, angles at the elbow in degrees. */
data class PunchConfig(
    val minConfidence: Double,
    val maxGapMs: Long,
    val guardAngle: Double,
    val extensionAngle: Double,
    val minReach: Double,
    val minTravel: Double,
    val maxWristDrop: Double,
    val minPunchMs: Long,
    val maxPunchMs: Long,
) {
    init {
        require(minConfidence in 0.0..1.0 && maxGapMs > 0)
        require(guardAngle in 0.0..180.0 && extensionAngle in 0.0..180.0 && extensionAngle > guardAngle)
        require(minReach > 0 && minTravel >= 0 && maxWristDrop.isFinite())
        require(minPunchMs > 0 && maxPunchMs > minPunchMs)
    }

    companion object {
        fun load(input: InputStream): PunchConfig {
            val values = Yaml(SafeConstructor(LoaderOptions())).load<Map<String, Any>>(input)
            fun n(key: String) = requireNotNull(values[key] as? Number) { "Missing numeric setting: $key" }
            return PunchConfig(
                n("min_confidence").toDouble(), n("max_gap_ms").toLong(),
                n("punch_guard_angle_deg").toDouble(), n("punch_extension_angle_deg").toDouble(),
                n("punch_min_reach").toDouble(), n("punch_min_travel").toDouble(), n("punch_max_wrist_drop").toDouble(),
                n("punch_min_ms").toLong(), n("punch_max_ms").toLong(),
            )
        }
    }
}

/**
 * Straight punch attempts per hand: guard (elbow bent) → near-full extension (arm straight, wrist
 * far from the shoulder and well beyond its guard position, no lower than chest height) → guard
 * again within the time limits. Which hand is the jab depends on [Stance]. When the shoulder, elbow
 * and wrist all carry ML Kit depth, angle and reach are 3D, so a punch toward the camera is not
 * foreshortened (2D otherwise). Missing arm joints, typical of a motion-blurred fist at full
 * extension, hold the phase; [PunchConfig.maxPunchMs] still bounds the attempt. Hooks and uppercuts
 * keep the elbow bent and are not counted.
 */
class PunchCounter(private val config: PunchConfig) {
    private val left = Arm()
    private val right = Arm()
    private var counts = PunchCounts()
    private var lastTimestamp: Long? = null

    fun interrupt() { left.reset(); right.reset(); lastTimestamp = null }
    fun reset() { interrupt(); counts = PunchCounts() }

    fun accept(frame: PoseObservation): PunchUpdate {
        val time = frame.timestampMs
        val previous = lastTimestamp
        if (previous != null && time <= previous) return update()
        if (previous != null && time - previous > config.maxGapMs) interrupt()
        lastTimestamp = time
        fun point(index: Int) = frame.landmarks.getOrNull(index)?.takeIf { it.reliable(config.minConfidence) }
        val ls = point(Body.LEFT_SHOULDER)
        val rs = point(Body.RIGHT_SHOULDER)
        val lh = point(Body.LEFT_HIP)
        val rh = point(Body.RIGHT_HIP)
        val torso = if (ls == null || rs == null || lh == null || rh == null) null
            else hypot(((ls.x + rs.x - lh.x - rh.x) / 2).toDouble(), ((ls.y + rs.y - lh.y - rh.y) / 2).toDouble())
        if (torso == null || !torso.isFinite() || torso < 1.0) { left.reset(); right.reset(); return update() }
        val done = buildList {
            if (left.step(time, ls!!, point(Body.LEFT_ELBOW), point(Body.LEFT_WRIST), torso)) add(Hand.LEFT)
            if (right.step(time, rs!!, point(Body.RIGHT_ELBOW), point(Body.RIGHT_WRIST), torso)) add(Hand.RIGHT)
        }
        counts = PunchCounts(counts.left + done.count { it == Hand.LEFT }, counts.right + done.count { it == Hand.RIGHT })
        return update(done)
    }

    private fun update(done: List<Hand> = emptyList()) = PunchUpdate(counts, left.phase, right.phase, done)

    private inner class Arm {
        var phase = PunchPhase.SEEK_GUARD
            private set
        private var lastGuard = 0L
        private var guardReach = 0.0

        fun reset() { phase = PunchPhase.SEEK_GUARD }

        /** True when a guard → extension → guard cycle completes on this frame. */
        fun step(t: Long, shoulder: Landmark, elbow: Landmark?, wrist: Landmark?, scale: Double): Boolean {
            if (elbow == null || wrist == null) {
                if (phase != PunchPhase.SEEK_GUARD && t - lastGuard > config.maxPunchMs) reset()
                return false
            }
            val depth = shoulder.z.isFinite() && elbow.z.isFinite() && wrist.z.isFinite()
            val angle = angle(shoulder, elbow, wrist, depth)
            if (!angle.isFinite()) { reset(); return false }
            val reach = norm(wrist.x - shoulder.x, wrist.y - shoulder.y, if (depth) wrist.z - shoulder.z else 0f) / scale
            val drop = (wrist.y - shoulder.y) / scale
            val guard = angle <= config.guardAngle
            val extended = angle >= config.extensionAngle && reach >= config.minReach &&
                reach - guardReach >= config.minTravel && drop <= config.maxWristDrop
            when (phase) {
                PunchPhase.SEEK_GUARD -> if (guard) { phase = PunchPhase.GUARD; lastGuard = t; guardReach = reach }
                PunchPhase.GUARD -> when {
                    guard -> { lastGuard = t; guardReach = reach }
                    extended -> phase = PunchPhase.EXTENDED
                    t - lastGuard > config.maxPunchMs -> reset() // arm left guard without punching
                }
                PunchPhase.EXTENDED -> when {
                    guard -> {
                        val elapsed = t - lastGuard
                        phase = PunchPhase.GUARD
                        lastGuard = t
                        guardReach = reach
                        return elapsed in config.minPunchMs..config.maxPunchMs
                    }
                    t - lastGuard > config.maxPunchMs -> reset()
                }
            }
            return false
        }
    }

    private fun norm(x: Float, y: Float, z: Float) = sqrt((x * x + y * y + z * z).toDouble())

    private fun angle(a: Landmark, b: Landmark, c: Landmark, depth: Boolean): Double {
        val az = if (depth) a.z - b.z else 0f
        val cz = if (depth) c.z - b.z else 0f
        val x = a.x - b.x; val y = a.y - b.y; val u = c.x - b.x; val v = c.y - b.y
        val n = norm(x, y, az) * norm(u, v, cz)
        if (n < 1e-6) return Double.NaN
        return Math.toDegrees(acos(((x * u + y * v + az * cz) / n).coerceIn(-1.0, 1.0)))
    }
}
