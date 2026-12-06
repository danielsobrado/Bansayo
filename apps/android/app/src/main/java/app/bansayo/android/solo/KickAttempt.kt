package app.bansayo.android.solo

import kotlin.math.hypot
import kotlin.math.max

/**
 * Kinematics of one counted attempt, chamber to recovery. Positions are the ankle relative to the
 * kicking hip in torso lengths, so body translation and camera distance cancel out.
 * Features follow the kick-recognition literature (limb speed, joint angular velocity, trajectory
 * shape); they are 2D image projections, so straightness depends on camera angle. Recorded for
 * labelling and classifier training, not used to accept or reject a count.
 */
data class KickAttempt(
    val leg: Leg,
    val durationMs: Long,
    /** Highest ankle lift above the support ankle, torso lengths. */
    val peakLift: Double,
    /** Peak ankle speed relative to the hip, torso lengths per second. */
    val peakAnkleSpeed: Double,
    /** Peak knee extension rate, degrees per second. */
    val peakKneeExtensionDps: Double,
    /** Chord / path length from chamber to the most extended frame; 1 = straight (teep-like), lower = arc. */
    val straightness: Double?,
)

internal class AttemptBuilder(private val leg: Leg, private val start: Long, x: Double, y: Double,
                              angle: Double, lift: Double) {
    private val x0 = x
    private val y0 = y
    private var lastT = start
    private var lastX = x
    private var lastY = y
    private var lastAngle = angle
    private var path = 0.0
    private var peakAngle = angle
    private var chordAtPeak = 0.0
    private var pathAtPeak = 0.0
    private var peakLift = lift
    private var peakSpeed = 0.0
    private var peakExtension = 0.0

    fun add(t: Long, x: Double, y: Double, angle: Double, lift: Double) {
        val dt = (t - lastT) / 1000.0
        if (dt <= 0) return
        val step = hypot(x - lastX, y - lastY)
        path += step
        peakSpeed = max(peakSpeed, step / dt)
        peakExtension = max(peakExtension, (angle - lastAngle) / dt)
        peakLift = max(peakLift, lift)
        if (angle > peakAngle) {
            peakAngle = angle
            pathAtPeak = path
            chordAtPeak = hypot(x - x0, y - y0)
        }
        lastT = t; lastX = x; lastY = y; lastAngle = angle
    }

    fun finish(t: Long) = KickAttempt(leg, t - start, peakLift, peakSpeed, peakExtension,
        if (pathAtPeak > 1e-6) chordAtPeak / pathAtPeak else null)
}
