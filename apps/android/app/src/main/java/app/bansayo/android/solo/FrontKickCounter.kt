package app.bansayo.android.solo

import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.hypot

enum class Leg { LEFT, RIGHT }
enum class KickPhase { SEEK_STANCE, READY, CHAMBER, EXTENDED, RETRACTED }
data class KickCounts(val left: Int = 0, val right: Int = 0) {
    val total get() = left + right
}
data class KickUpdate(val counts: KickCounts, val leftPhase: KickPhase, val rightPhase: KickPhase,
                      val tracking: Boolean, val completed: Leg? = null,
                      val trace: KickTrace? = null)

class FrontKickCounter(private val config: KickConfig) {
    private val left = LegState()
    private val right = LegState()
    private var counts = KickCounts()
    private var lastTimestamp: Long? = null

    fun interrupt() {
        left.reset()
        right.reset()
        lastTimestamp = null
    }

    fun reset() {
        interrupt()
        counts = KickCounts()
    }

    fun accept(frame: PoseObservation): KickUpdate {
        val time = frame.timestampMs
        val previous = lastTimestamp
        if (previous != null && time <= previous) return update(false, trace = KickTrace("NON_MONOTONIC", time - previous))
        val gap = previous != null && time - previous > config.maxGapMs
        if (gap) interrupt()
        lastTimestamp = time
        val p = frame.landmarks
        fun point(index: Int) = p.getOrNull(index)?.takeIf { it.reliable(config.minConfidence) }
        val ls = point(Body.LEFT_SHOULDER)
        val rs = point(Body.RIGHT_SHOULDER)
        val lh = point(Body.LEFT_HIP)
        val rh = point(Body.RIGHT_HIP)
        val lk = point(Body.LEFT_KNEE)
        val rk = point(Body.RIGHT_KNEE)
        val la = point(Body.LEFT_ANKLE)
        val ra = point(Body.RIGHT_ANKLE)
        if (ls == null || rs == null || lh == null || rh == null ||
            lk == null || rk == null || la == null || ra == null) {
            // Never bridge an unobserved phase or a potentially swapped identity.
            left.reset()
            right.reset()
            return update(false, trace = KickTrace("UNRELIABLE_LANDMARKS", previous?.let { time - it },
                unreliable = Body.kickLandmarks.filter { point(it) == null }, gapReset = gap))
        }
        val torso = hypot(
            ((ls.x + rs.x - lh.x - rh.x) / 2).toDouble(),
            ((ls.y + rs.y - lh.y - rh.y) / 2).toDouble(),
        )
        if (!torso.isFinite() || torso < 1.0) {
            left.reset()
            right.reset()
            return update(false, trace = KickTrace("INVALID_TORSO", previous?.let { time - it }, gapReset = gap))
        }
        val l = left.step(time, lh, lk, la, rh, rk, ra, torso)
        val r = right.step(time, rh, rk, ra, lh, lk, la, torso)
        val completed = when {
            l && !r -> Leg.LEFT
            r && !l -> Leg.RIGHT
            else -> null
        }
        counts = when (completed) {
            Leg.LEFT -> counts.copy(left = counts.left + 1)
            Leg.RIGHT -> counts.copy(right = counts.right + 1)
            null -> counts
        }
        return update(true, completed, KickTrace(if (l && r) "AMBIGUOUS_COMPLETION" else "OK",
            previous?.let { time - it }, torso, gapReset = gap, left = left.trace, right = right.trace))
    }

    private fun update(tracking: Boolean, completed: Leg? = null, trace: KickTrace? = null) =
        KickUpdate(counts, left.phase, right.phase, tracking, completed, trace?.copy(config = config))

    private inner class LegState {
        var phase = KickPhase.SEEK_STANCE
            private set
        private var started = 0L
        private var lastStance = 0L
        var trace: LegTrace? = null
            private set

        fun reset() { phase = KickPhase.SEEK_STANCE; started = 0; lastStance = 0 }

        fun step(t: Long, hip: Landmark, knee: Landmark, ankle: Landmark,
                 supportHip: Landmark, supportKnee: Landmark, supportAnkle: Landmark, scale: Double): Boolean {
            val before = phase
            val drop = (knee.y - hip.y) / scale
            val lift = (supportAnkle.y - ankle.y) / scale
            val supportDrop = (supportKnee.y - supportHip.y) / scale
            val support = supportDrop >= config.stanceKneeDrop && supportAnkle.y > supportKnee.y
            val angle = angle(hip, knee, ankle)
            val stance = drop >= config.stanceKneeDrop && abs(lift) <= config.stanceAnkleDelta &&
                ankle.y > knee.y && angle >= config.extensionAngle
            val chamber = drop <= config.chamberKneeDrop && lift >= config.minAnkleLift && angle <= config.chamberAngle
            val extended = lift >= config.minAnkleLift && angle >= config.extensionAngle
            val retracted = lift >= config.minAnkleLift && angle <= config.retractionAngle
            val elapsed = if (before in listOf(KickPhase.CHAMBER, KickPhase.EXTENDED, KickPhase.RETRACTED)) t - started else null
            if (stance && support && angle.isFinite()) lastStance = t
            val stanceAge = t - lastStance
            var reason = "WAITING"
            var completed = false
            if (!angle.isFinite() || !support) {
                reason = if (!angle.isFinite()) "INVALID_ANGLE" else "SUPPORT_LOST"
                reset()
            } else {
                val timedOut = elapsed != null && elapsed > config.maxKickMs
                if (timedOut) reset()
                reason = when (phase) {
                    KickPhase.SEEK_STANCE -> if (stance) { phase = KickPhase.READY; "STANCE_FOUND" } else "WAIT_STANCE"
                    KickPhase.READY -> if (stanceAge > config.maxStanceExitMs) { reset(); "STANCE_EXPIRED" }
                        else if (chamber) { started = t; phase = KickPhase.CHAMBER; "CHAMBER_FOUND" } else "WAIT_CHAMBER"
                    KickPhase.CHAMBER -> if (extended) { phase = KickPhase.EXTENDED; "EXTENSION_FOUND" }
                        else if (stance) { reset(); "RETURN_WITHOUT_EXTENSION" } else "WAIT_EXTENSION"
                    KickPhase.EXTENDED -> if (stance) { reset(); "RETURN_WITHOUT_RETRACTION" }
                        else if (retracted) { phase = KickPhase.RETRACTED; "RETRACTION_FOUND" } else "WAIT_RETRACTION"
                    KickPhase.RETRACTED -> if (stance) {
                        completed = t - started >= config.minKickMs
                        phase = KickPhase.READY
                        if (completed) "COUNTED" else "TOO_SHORT"
                    } else if (extended) { phase = KickPhase.EXTENDED; "REEXTENDED" } else "WAIT_RECOVERY"
                }
                if (timedOut) reason = "KICK_TIMEOUT/" + reason
            }
            trace = LegTrace(before, phase, reason, drop, lift, supportDrop, angle.takeIf { it.isFinite() },
                support, stance, chamber, extended, retracted, elapsed, stanceAge)
            return completed
        }
    }

    private fun angle(a: Landmark, b: Landmark, c: Landmark): Double {
        val x = (a.x - b.x).toDouble()
        val y = (a.y - b.y).toDouble()
        val u = (c.x - b.x).toDouble()
        val v = (c.y - b.y).toDouble()
        val norm = hypot(x, y) * hypot(u, v)
        if (norm < 1e-6) return Double.NaN
        return Math.toDegrees(acos(((x * u + y * v) / norm).coerceIn(-1.0, 1.0)))
    }
}
