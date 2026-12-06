package app.bansayo.android.solo

import org.json.JSONArray
import org.json.JSONObject

object PoseTraceJson {
    fun encode(frame: PoseObservation, update: KickUpdate, sessionId: String? = null, sequence: Long? = null,
               punch: PunchUpdate? = null): String {
        val points = JSONArray()
        frame.landmarks.forEach { p ->
            points.put(if (p == null || !p.reliable(0.0)) JSONObject.NULL
                else JSONArray().put(p.x.toDouble()).put(p.y.toDouble()).put(p.confidence.toDouble())
                    .apply { if (p.z.isFinite()) put(p.z.toDouble()) })
        }
        return JSONObject()
            .put("schema", "bansayo.solo.pose.v1")
            .put("session_id", sessionId ?: JSONObject.NULL).put("sequence", sequence ?: JSONObject.NULL)
            .put("source", frame.sourceId).put("model", frame.model ?: JSONObject.NULL).put("timestamp_ms", frame.timestampMs)
            .put("analyzer_arrival_us", frame.analyzerArrivalUs ?: JSONObject.NULL)
            .put("width", frame.width).put("height", frame.height).put("landmarks", points)
            .put("left", update.counts.left).put("right", update.counts.right)
            .put("knee_left", update.counts.kneeLeft).put("knee_right", update.counts.kneeRight)
            .put("knee", update.knee?.name ?: JSONObject.NULL)
            .put("left_phase", update.leftPhase.name).put("right_phase", update.rightPhase.name)
            .put("tracking", update.tracking).put("completed", update.completed?.name ?: JSONObject.NULL)
            .put("trace", update.trace?.let(::traceJson) ?: JSONObject.NULL)
            .put("attempt", update.attempt?.let(::attemptJson) ?: JSONObject.NULL)
            .put("punch", punch?.let(::punchJson) ?: JSONObject.NULL)
            .toString()
    }

    private fun punchJson(p: PunchUpdate) = JSONObject()
        .put("left", p.counts.left).put("right", p.counts.right)
        .put("left_phase", p.leftPhase.name).put("right_phase", p.rightPhase.name)
        .put("completed", JSONArray(p.completed.map { it.name }))

    private fun attemptJson(a: KickAttempt) = JSONObject()
        .put("leg", a.leg.name).put("duration_ms", a.durationMs).put("peak_lift", a.peakLift)
        .put("peak_ankle_speed", a.peakAnkleSpeed).put("peak_knee_extension_dps", a.peakKneeExtensionDps)
        .put("straightness", a.straightness ?: JSONObject.NULL)

    private fun traceJson(trace: KickTrace) = JSONObject()
        .put("reason", trace.reason).put("delta_ms", trace.deltaMs ?: JSONObject.NULL)
        .put("torso_px", trace.torsoPx ?: JSONObject.NULL)
        .put("unreliable", JSONArray(trace.unreliable)).put("gap_reset", trace.gapReset).put("leg_swap", trace.legSwap)
        .put("left", trace.left?.let(::legJson) ?: JSONObject.NULL)
        .put("right", trace.right?.let(::legJson) ?: JSONObject.NULL)
        .put("thresholds", trace.config?.let(::configJson) ?: JSONObject.NULL)

    private fun configJson(c: KickConfig) = JSONObject()
        .put("min_confidence", c.minConfidence).put("stance_knee_drop", c.stanceKneeDrop)
        .put("stance_ankle_delta", c.stanceAnkleDelta).put("chamber_knee_drop", c.chamberKneeDrop)
        .put("min_ankle_lift", c.minAnkleLift).put("chamber_angle_deg", c.chamberAngle)
        .put("extension_angle_deg", c.extensionAngle).put("retraction_angle_deg", c.retractionAngle)
        .put("max_kick_ms", c.maxKickMs).put("max_gap_ms", c.maxGapMs)
        .put("min_kick_ms", c.minKickMs).put("max_stance_exit_ms", c.maxStanceExitMs).put("knee_strike_drop", c.kneeStrikeDrop).put("knee_strike_max_angle_deg", c.kneeStrikeMaxAngle)

    private fun legJson(leg: LegTrace) = JSONObject()
        .put("before", leg.before.name).put("after", leg.after.name).put("reason", leg.reason)
        .put("knee_drop", leg.kneeDrop).put("ankle_lift", leg.ankleLift)
        .put("support_drop", leg.supportDrop).put("knee_angle_deg", leg.kneeAngle ?: JSONObject.NULL)
        .put("support", leg.support).put("stance", leg.stance).put("chamber", leg.chamber)
        .put("extended", leg.extended).put("retracted", leg.retracted)
        .put("elapsed_ms", leg.elapsedMs ?: JSONObject.NULL).put("stance_age_ms", leg.stanceAgeMs)
}
