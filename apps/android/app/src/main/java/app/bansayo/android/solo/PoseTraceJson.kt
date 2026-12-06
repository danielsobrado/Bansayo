package app.bansayo.android.solo

import org.json.JSONArray
import org.json.JSONObject

object PoseTraceJson {
    fun encode(frame: PoseObservation, update: KickUpdate): String {
        val points = JSONArray()
        frame.landmarks.forEach { p ->
            points.put(if (p == null || !p.reliable(0.0)) JSONObject.NULL
                else JSONArray().put(p.x.toDouble()).put(p.y.toDouble()).put(p.confidence.toDouble()))
        }
        return JSONObject()
            .put("schema", "bansayo.solo.pose.v1")
            .put("source", frame.sourceId).put("timestamp_ms", frame.timestampMs)
            .put("analyzer_arrival_us", frame.analyzerArrivalUs ?: JSONObject.NULL)
            .put("width", frame.width).put("height", frame.height).put("landmarks", points)
            .put("left", update.counts.left).put("right", update.counts.right)
            .put("left_phase", update.leftPhase.name).put("right_phase", update.rightPhase.name)
            .put("tracking", update.tracking).put("completed", update.completed?.name ?: JSONObject.NULL)
            .put("trace", update.trace?.let(::traceJson) ?: JSONObject.NULL)
            .toString()
    }

    private fun traceJson(trace: KickTrace) = JSONObject()
        .put("reason", trace.reason).put("delta_ms", trace.deltaMs ?: JSONObject.NULL)
        .put("torso_px", trace.torsoPx ?: JSONObject.NULL)
        .put("unreliable", JSONArray(trace.unreliable)).put("gap_reset", trace.gapReset)
        .put("left", trace.left?.let(::legJson) ?: JSONObject.NULL)
        .put("right", trace.right?.let(::legJson) ?: JSONObject.NULL)

    private fun legJson(leg: LegTrace) = JSONObject()
        .put("before", leg.before.name).put("after", leg.after.name).put("reason", leg.reason)
        .put("knee_drop", leg.kneeDrop).put("ankle_lift", leg.ankleLift)
        .put("support_drop", leg.supportDrop).put("knee_angle_deg", leg.kneeAngle ?: JSONObject.NULL)
        .put("support", leg.support).put("stance", leg.stance).put("chamber", leg.chamber)
        .put("extended", leg.extended).put("retracted", leg.retracted)
        .put("elapsed_ms", leg.elapsedMs ?: JSONObject.NULL).put("stance_age_ms", leg.stanceAgeMs)
}
