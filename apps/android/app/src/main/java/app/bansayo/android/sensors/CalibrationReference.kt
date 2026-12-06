package app.bansayo.android.sensors

import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.sqrt

data class CalibrationReference(
    val id: String,
    val referenceId: Long,
    val location: String,
    val orientation: List<Float>,
) {
    init {
        require(referenceId != 0L && location.isNotBlank() && orientation.size == 4)
        require(orientation.all { it.isFinite() } && abs(norm(orientation) - 1.0) < 0.01)
    }

    fun matches(packet: ImuPacket, currentLocation: String, toleranceDeg: Double): Boolean {
        if (!packet.authenticated || packet.id != id || packet.reference != referenceId ||
            currentLocation != location || packet.quaternion.size != 4 ||
            !packet.quaternion.all { it.isFinite() }) return false
        val divisor = norm(orientation) * norm(packet.quaternion)
        if (divisor <= 0) return false
        val dot = orientation.indices.sumOf { orientation[it].toDouble() * packet.quaternion[it] } / divisor
        return Math.toDegrees(2.0 * acos(abs(dot).coerceIn(0.0, 1.0))) <= toleranceDeg
    }

    private fun norm(values: List<Float>) = sqrt(values.sumOf { it.toDouble() * it })
}
