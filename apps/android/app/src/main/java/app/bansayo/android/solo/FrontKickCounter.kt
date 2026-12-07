package app.bansayo.android.solo

import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.hypot

enum class Leg { LEFT, RIGHT }
enum class KickPhase { SEEK_STANCE, READY, CHAMBER, EXTENDED, RETRACTED }
data class KickCounts(val left: Int = 0, val right: Int = 0, val kneeLeft: Int = 0, val kneeRight: Int = 0) {
    /** Teeps only; knees are counted separately. */
    val total get() = left + right
}
data class KickUpdate(val counts: KickCounts, val leftPhase: KickPhase, val rightPhase: KickPhase,
                      val tracking: Boolean, val completed: Leg? = null,
                      val trace: KickTrace? = null, val attempt: KickAttempt? = null, val knee: Leg? = null)

class FrontKickCounter(private val config: KickConfig) {
    private val left = LegState(Leg.LEFT)
    private val right = LegState(Leg.RIGHT)
    private var counts = KickCounts()
    private var lastTimestamp: Long? = null
    private var lastTrackedTimestamp: Long? = null
    /** Previous frame's identity-corrected knees and ankles: left knee, right knee, left ankle, right ankle. */
    private var lastLegs: List<Landmark>? = null

    fun interrupt() {
        left.reset()
        right.reset()
        lastTimestamp = null
        lastTrackedTimestamp = null
        lastLegs = null
    }

    fun reset() {
        interrupt()
        counts = KickCounts()
    }

    fun accept(frame: PoseObservation): KickUpdate {
        val time = frame.timestampMs
        val previous = lastTimestamp
        if (previous != null && time <= previous) return update(false, trace = KickTrace("NON_MONOTONIC", time - previous))
        val gap = lastTrackedTimestamp?.let { time - it > config.maxGapMs } == true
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
            lastLegs = null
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
            lastLegs = null
            return update(false, trace = KickTrace("INVALID_TORSO", previous?.let { time - it }, gapReset = gap))
        }
        // ML Kit sometimes emits a bad single frame around a kick: both legs collapsed onto one
        // position, or the planted foot lost with both ankles mid-air. Hold the phase instead of
        // resetting; skipped frames still count toward the max_gap_ms limit.
        // shortcut: fixed torso-relative distances, move to solo-training.yaml if tuning is needed.
        // Planted feet from the last accepted frame: the support foot mid-kick, either foot when ready.
        val planted = lastLegs?.let { (_, _, pla, pra) ->
            when {
                left.phase in active -> listOf(pra)
                right.phase in active -> listOf(pla)
                KickPhase.READY in setOf(left.phase, right.phase) -> listOf(pla, pra)
                else -> null
            }
        }
        val plantedFootVisible = planted?.any { minOf(dist(la, it), dist(ra, it)) <= SUPPORT_SLIP * torso } == true
        val skip = when {
            planted == null -> null
            dist(lk, rk) < MERGED_LEGS * torso && dist(la, ra) < MERGED_LEGS * torso -> "LEGS_MERGED"
            !plantedFootVisible -> "SUPPORT_FOOT_LOST"
            else -> null
        }
        if (skip != null) {
            val trace = KickTrace(skip, previous?.let { time - it }, torso, gapReset = gap)
            if (skip == "LEGS_MERGED" && plantedFootVisible &&
                minOf(lk.y, rk.y) - maxOf(lh.y, rh.y) > config.chamberKneeDrop * torso) {
                val l = left.land(time)
                val r = right.land(time)
                if (l != null || r != null || left.kneeDone || right.kneeDone) {
                    lastTrackedTimestamp = time
                    return finish(l, r, trace)
                }
            }
            return update(true, trace = trace)
        }
        // ML Kit can swap the leg labels between frames mid-kick (seen on left kicks from a diagonal
        // front camera), resetting both legs. During a kick one foot stays planted, so keep the
        // assignment whose best-matching ankle stayed closest to its last reliable position; the
        // kicking leg moves too fast to match on. Hips and shoulders keep their labels.
        val legSwap = lastLegs?.let { (_, _, pla, pra) ->
            minOf(dist(ra, pla), dist(la, pra)) < minOf(dist(la, pla), dist(ra, pra))
        } == true
        val legs = if (legSwap) listOf(rk, lk, ra, la) else listOf(lk, rk, la, ra)
        lastLegs = legs
        lastTrackedTimestamp = time
        val (leftKnee, rightKnee, leftAnkle, rightAnkle) = legs
        val l = left.step(time, lh, leftKnee, leftAnkle, rh, rightKnee, rightAnkle, torso)
        val r = right.step(time, rh, rightKnee, rightAnkle, lh, leftKnee, leftAnkle, torso)
        return finish(l, r, KickTrace("OK",
            previous?.let { time - it }, torso, gapReset = gap, legSwap = legSwap, left = left.trace, right = right.trace))
    }

    private fun finish(leftAttempt: KickAttempt?, rightAttempt: KickAttempt?, trace: KickTrace): KickUpdate {
        val ambiguous = leftAttempt != null && rightAttempt != null
        val attempt = if (ambiguous) null else leftAttempt ?: rightAttempt
        val completed = attempt?.leg
        val knee = when {
            left.kneeDone && !right.kneeDone -> Leg.LEFT
            right.kneeDone && !left.kneeDone -> Leg.RIGHT
            else -> null
        }
        counts = when (completed) {
            Leg.LEFT -> counts.copy(left = counts.left + 1)
            Leg.RIGHT -> counts.copy(right = counts.right + 1)
            null -> counts
        }
        counts = when (knee) {
            Leg.LEFT -> counts.copy(kneeLeft = counts.kneeLeft + 1)
            Leg.RIGHT -> counts.copy(kneeRight = counts.kneeRight + 1)
            null -> counts
        }
        return update(true, completed, if (ambiguous) trace.copy(reason = "AMBIGUOUS_COMPLETION") else trace, attempt, knee)
    }

    private fun update(tracking: Boolean, completed: Leg? = null, trace: KickTrace? = null, attempt: KickAttempt? = null,
                       knee: Leg? = null) =
        KickUpdate(counts, left.phase, right.phase, tracking, completed, trace?.copy(config = config), attempt, knee)

    private inner class LegState(private val leg: Leg) {
        var phase = KickPhase.SEEK_STANCE
            private set
        private var started = 0L
        private var lastStance = 0L
        var trace: LegTrace? = null
            private set
        private var attempt: AttemptBuilder? = null
        /** Highest knee (smallest knee drop below the hip) since the chamber started. */
        private var peakKnee = Double.MAX_VALUE
        /** Most open knee angle since the chamber started; a knee strike keeps the leg folded. */
        private var peakAngle = 0.0
        /** A knee strike completed on the last step. */
        var kneeDone = false
            private set

        fun reset() { phase = KickPhase.SEEK_STANCE; started = 0; lastStance = 0; attempt = null; peakKnee = Double.MAX_VALUE; peakAngle = 0.0 }

        private fun kneeStrike(t: Long) = peakKnee <= config.kneeStrikeDrop && peakAngle <= config.kneeStrikeMaxAngle &&
            t - started >= config.minKickMs

        /** Both feet came down together: finish a knee or a retracted teep as if back in stance. */
        fun land(t: Long): KickAttempt? {
            kneeDone = false
            if (t - started !in config.minKickMs..config.maxKickMs) return null
            val result = when {
                phase == KickPhase.CHAMBER && kneeStrike(t) -> { kneeDone = true; null }
                phase == KickPhase.RETRACTED -> attempt?.finish(t)
                else -> return null
            }
            phase = KickPhase.READY
            lastStance = t
            attempt = null
            return result
        }

        fun step(t: Long, hip: Landmark, knee: Landmark, ankle: Landmark,
                 supportHip: Landmark, supportKnee: Landmark, supportAnkle: Landmark, scale: Double): KickAttempt? {
            val before = phase
            kneeDone = false
            val drop = (knee.y - hip.y) / scale
            val lift = (supportAnkle.y - ankle.y) / scale
            val supportDrop = (supportKnee.y - supportHip.y) / scale
            val support = supportDrop >= config.stanceKneeDrop && supportAnkle.y > supportKnee.y
            val angle = angle(hip, knee, ankle)
            val stance = drop >= config.stanceKneeDrop && abs(lift) <= config.stanceAnkleDelta &&
                ankle.y > knee.y && angle >= config.extensionAngle
            val chamber = drop <= config.chamberKneeDrop && lift >= config.minAnkleLift && angle <= config.chamberAngle
            // The knee stays raised at full extension; a straight leg with the knee down is a step.
            val extended = lift >= config.minAnkleLift && angle >= config.extensionAngle && drop < config.stanceKneeDrop
            val retracted = lift >= config.minAnkleLift && angle <= config.retractionAngle
            val elapsed = if (before in active) t - started else null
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
                // Peaks cover the strike while the knee is raised, not the landing where the leg straightens.
                if (phase in active && drop <= config.chamberKneeDrop) { peakKnee = minOf(peakKnee, drop); peakAngle = maxOf(peakAngle, angle) }
                reason = when (phase) {
                    KickPhase.SEEK_STANCE -> if (stance) { phase = KickPhase.READY; "STANCE_FOUND" } else "WAIT_STANCE"
                    KickPhase.READY -> if (stanceAge > config.maxStanceExitMs) { reset(); "STANCE_EXPIRED" }
                        else if (chamber) { started = t; peakKnee = drop; peakAngle = angle; phase = KickPhase.CHAMBER; "CHAMBER_FOUND" } else "WAIT_CHAMBER"
                    // A Muay Thai knee: the knee drives up to about hip height and returns without extending.
                    KickPhase.CHAMBER -> if (extended) { phase = KickPhase.EXTENDED; "EXTENSION_FOUND" }
                        // The knee is down again; the foot may land staggered, so ankles need not be level.
                        else if (drop >= config.stanceKneeDrop && kneeStrike(t)) { kneeDone = true; phase = KickPhase.READY; "KNEE_COUNTED" } else if (stance) { reset(); "RETURN_WITHOUT_EXTENSION" } else "WAIT_EXTENSION"
                    KickPhase.EXTENDED -> if (stance) { reset(); "RETURN_WITHOUT_RETRACTION" }
                        else if (retracted) { phase = KickPhase.RETRACTED; "RETRACTION_FOUND" } else "WAIT_RETRACTION"
                    KickPhase.RETRACTED -> if (stance) {
                        completed = t - started >= config.minKickMs
                        phase = KickPhase.READY
                        if (completed) "COUNTED" else "TOO_SHORT"
                    } else if (extended) { phase = KickPhase.EXTENDED; "REEXTENDED" } else "WAIT_RECOVERY"
                }
                if (timedOut) reason = "KICK_TIMEOUT/" + reason
                val ax = (ankle.x - hip.x) / scale
                val ay = (ankle.y - hip.y) / scale
                if (reason == "CHAMBER_FOUND") attempt = AttemptBuilder(leg, t, ax, ay, angle, lift)
                else if (phase in active) attempt?.add(t, ax, ay, angle, lift)
            }
            trace = LegTrace(before, phase, reason, drop, lift, supportDrop, angle.takeIf { it.isFinite() },
                support, stance, chamber, extended, retracted, elapsed, stanceAge)
            val result = if (completed) attempt?.finish(t) else null
            if (phase !in active) attempt = null
            return result
        }
    }

    private companion object {
        const val MERGED_LEGS = 0.2
        const val SUPPORT_SLIP = 0.3
    }

    private val active = setOf(KickPhase.CHAMBER, KickPhase.EXTENDED, KickPhase.RETRACTED)

    private fun dist(a: Landmark, b: Landmark) = hypot((a.x - b.x).toDouble(), (a.y - b.y).toDouble())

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
