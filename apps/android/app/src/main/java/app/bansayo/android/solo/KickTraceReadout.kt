package app.bansayo.android.solo

import java.util.Locale

object KickTraceReadout {
    private fun n(value: Double?) = value?.let { String.format(Locale.ROOT, "%.2f", it) } ?: "—"

    /** Tells the athlete how to fix framing from the joints below the confidence limit; null when all are visible. */
    fun framingHint(unreliable: Collection<Int>): String? = when {
        unreliable.isEmpty() -> null
        unreliable.any { it in torso } -> "Move your whole body into view"
        unreliable.any { it == Body.LEFT_ANKLE || it == Body.RIGHT_ANKLE } -> "Feet out of view · step back"
        else -> "Knees unclear · add light or step back"
    }

    private val torso = setOf(Body.LEFT_SHOULDER, Body.RIGHT_SHOULDER, Body.LEFT_HIP, Body.RIGHT_HIP)

    /** One line for the athlete after a counted kick. */
    fun attempt(a: KickAttempt) = "${a.leg.name.lowercase()} ${a.durationMs} ms · lift ${n(a.peakLift)}" +
        " · speed ${n(a.peakAnkleSpeed)}/s · knee ${a.peakKneeExtensionDps.toInt()}°/s · line ${n(a.straightness)}"

    fun describe(update: KickUpdate, config: KickConfig): String {
        val trace = update.trace ?: return "No decision trace"
        fun leg(name: String, leg: LegTrace?): String {
            if (leg == null) return "$name —"
            val gates = listOf("support" to leg.support, "stance" to leg.stance,
                "chamber" to leg.chamber, "extension" to leg.extended, "retraction" to leg.retracted)
                .joinToString(" · ") { (gate, passed) -> "$gate:${if (passed) "yes" else "no"}" }
            return "$name ${leg.before} → ${leg.after}\n${leg.reason}\n" +
                "Knee ${n(leg.kneeAngle)}° · lift ${n(leg.ankleLift)} · drop ${n(leg.kneeDrop)}\n$gates"
        }
        return "${trace.reason} · Δt ${trace.deltaMs ?: "—"} ms" +
            (if (trace.gapReset) " · GAP RESET" else "") +
            (if (trace.unreliable.isNotEmpty()) "\nUnreliable joints: ${trace.unreliable.joinToString()}" else "") +
            "\n" + leg("LEFT", trace.left) + "\n\n" + leg("RIGHT", trace.right) +
            "\n\nLimits: lift ≥ ${n(config.minAnkleLift)} · chamber ≤ ${n(config.chamberAngle)}°" +
            " · extension ≥ ${n(config.extensionAngle)}° · retract ≤ ${n(config.retractionAngle)}°"
    }
}
