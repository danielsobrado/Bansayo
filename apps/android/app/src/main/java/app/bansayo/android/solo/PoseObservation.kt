package app.bansayo.android.solo

data class Landmark(val x: Float, val y: Float, val confidence: Float) {
    fun reliable(min: Double) = x.isFinite() && y.isFinite() &&
        confidence.isFinite() && confidence >= min && confidence <= 1f
}

/** Image-space coordinates; time is monotonic within the source's clock domain. */
data class PoseObservation(
    val sourceId: String,
    val timestampMs: Long,
    val width: Int,
    val height: Int,
    val landmarks: List<Landmark?>,
    val analyzerArrivalUs: Long? = null,
)

fun interface PoseObservationSelector {
    fun select(observation: PoseObservation): PoseObservation?
}

/** Future fusion must align clocks and coordinates before emitting a single observation. */
class SingleSourceSelector(private val sourceId: String) : PoseObservationSelector {
    override fun select(observation: PoseObservation) = observation.takeIf { it.sourceId == sourceId }
}

object Body {
    const val LEFT_SHOULDER = 11
    const val RIGHT_SHOULDER = 12
    const val LEFT_HIP = 23
    const val RIGHT_HIP = 24
    const val LEFT_KNEE = 25
    const val RIGHT_KNEE = 26
    const val LEFT_ANKLE = 27
    const val RIGHT_ANKLE = 28
    const val LANDMARK_COUNT = 33
    val kickLandmarks = listOf(LEFT_SHOULDER, RIGHT_SHOULDER, LEFT_HIP, RIGHT_HIP, LEFT_KNEE, RIGHT_KNEE, LEFT_ANKLE, RIGHT_ANKLE)
    val coco17 = listOf(0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28)
}
