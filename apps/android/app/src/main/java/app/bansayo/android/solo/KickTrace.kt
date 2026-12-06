package app.bansayo.android.solo

data class KickTrace(
    val reason: String,
    val deltaMs: Long?,
    val torsoPx: Double? = null,
    val unreliable: List<Int> = emptyList(),
    val gapReset: Boolean = false,
    /** Knee and ankle labels were swapped back to keep leg identity continuous. */
    val legSwap: Boolean = false,
    val left: LegTrace? = null,
    val right: LegTrace? = null,
    val config: KickConfig? = null,
)

data class LegTrace(
    val before: KickPhase,
    val after: KickPhase,
    val reason: String,
    val kneeDrop: Double,
    val ankleLift: Double,
    val supportDrop: Double,
    val kneeAngle: Double?,
    val support: Boolean,
    val stance: Boolean,
    val chamber: Boolean,
    val extended: Boolean,
    val retracted: Boolean,
    val elapsedMs: Long?,
    val stanceAgeMs: Long,
)
