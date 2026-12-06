package app.bansayo.android.solo

import java.io.InputStream
import org.yaml.snakeyaml.LoaderOptions
import org.yaml.snakeyaml.Yaml
import org.yaml.snakeyaml.constructor.SafeConstructor

data class KickConfig(
    val minConfidence: Double,
    val stanceKneeDrop: Double,
    val stanceAnkleDelta: Double,
    val chamberKneeDrop: Double,
    val minAnkleLift: Double,
    val chamberAngle: Double,
    val extensionAngle: Double,
    val retractionAngle: Double,
    val maxKickMs: Long,
    val maxGapMs: Long,
    val minKickMs: Long,
    val maxStanceExitMs: Long = 700,
    /** Knee strike: the knee must rise to at most this far below the hip (torso lengths). */
    val kneeStrikeDrop: Double = 0.15,
    /** Knee strike: the knee angle must stay at or below this; a half-extended teep opens wider. */
    val kneeStrikeMaxAngle: Double = 110.0,
) {
    init {
        require(minConfidence in 0.0..1.0)
        require(listOf(stanceKneeDrop, stanceAnkleDelta, chamberKneeDrop, minAnkleLift).all { it.isFinite() })
        require(maxStanceExitMs >= maxGapMs && maxStanceExitMs <= maxKickMs)
        require(stanceKneeDrop > chamberKneeDrop && chamberKneeDrop >= 0)
        require(kneeStrikeDrop.isFinite() && kneeStrikeDrop <= chamberKneeDrop)
        require(kneeStrikeMaxAngle in 0.0..extensionAngle)
        require(minAnkleLift > stanceAnkleDelta && stanceAnkleDelta >= 0)
        require(chamberAngle in 0.0..180.0 && retractionAngle in 0.0..180.0)
        require(extensionAngle in 0.0..180.0 && extensionAngle > maxOf(chamberAngle, retractionAngle))
        require(minKickMs > 0 && maxGapMs > 0 && maxKickMs > maxOf(minKickMs, maxGapMs))
    }

    companion object {
        fun load(input: InputStream): KickConfig {
            val values = Yaml(SafeConstructor(LoaderOptions())).load<Map<String, Any>>(input)
            fun n(key: String) = requireNotNull(values[key] as? Number) { "Missing numeric setting: $key" }
            return KickConfig(
                n("min_confidence").toDouble(), n("stance_knee_drop").toDouble(),
                n("stance_ankle_delta").toDouble(), n("chamber_knee_drop").toDouble(),
                n("min_ankle_lift").toDouble(), n("chamber_angle_deg").toDouble(),
                n("extension_angle_deg").toDouble(), n("retraction_angle_deg").toDouble(),
                n("max_kick_ms").toLong(), n("max_gap_ms").toLong(), n("min_kick_ms").toLong(),
                n("max_stance_exit_ms").toLong(), n("knee_strike_drop").toDouble(),
                n("knee_strike_max_angle_deg").toDouble(),
            )
        }
    }
}
