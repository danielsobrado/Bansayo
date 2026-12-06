package app.bansayo.android.sensors

import java.io.InputStream
import org.yaml.snakeyaml.LoaderOptions
import org.yaml.snakeyaml.Yaml
import org.yaml.snakeyaml.constructor.SafeConstructor

data class LabConfig(
    val port: Int, val maxDevices: Int, val staleMs: Long, val refreshMs: Long,
    val stationaryMs: Long, val maxGyro: Double, val minAccel: Double, val maxAccel: Double,
    val maxStationaryGapMs: Long = 100,
    val allowLegacyUdp: Boolean = false,
    val referenceReuseToleranceDeg: Double = 5.0,
) {
    init {
        require(port in 1024..65535 && maxDevices in 1..64)
        require(refreshMs in 100..1000 && staleMs >= refreshMs && stationaryMs > staleMs)
        require(maxStationaryGapMs in 1..staleMs)
        require(referenceReuseToleranceDeg.isFinite() && referenceReuseToleranceDeg in 0.5..15.0)
        require(maxGyro.isFinite() && maxGyro > 0 && minAccel > 0 && maxAccel > minAccel && maxAccel.isFinite())
    }
    companion object {
        fun load(input: InputStream): LabConfig {
            val values = Yaml(SafeConstructor(LoaderOptions())).load<Map<String, Any>>(input)
            fun n(k: String) = requireNotNull(values[k] as? Number) { "Missing sensor setting: $k" }
            return LabConfig(n("port").toInt(), n("max_devices").toInt(), n("stale_ms").toLong(),
                n("refresh_ms").toLong(), n("stationary_ms").toLong(), n("stationary_max_gyro_rad_s").toDouble(),
                n("stationary_min_accel_m_s2").toDouble(), n("stationary_max_accel_m_s2").toDouble(), n("max_stationary_gap_ms").toLong(),
                values["allow_legacy_udp"] as? Boolean ?: false,
                (values["reference_reuse_tolerance_deg"] as? Number)?.toDouble() ?: 5.0)
        }
    }
}
