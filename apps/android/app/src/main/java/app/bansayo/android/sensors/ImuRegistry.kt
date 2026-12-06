package app.bansayo.android.sensors

import kotlin.math.sqrt

data class ImuSnapshot(
    val packet: ImuPacket, val receivedMs: Long, val accepted: Long, val missing: Long,
    val rejected: Long, val hz: Double, val stationary: Boolean,
    val referencePose: List<Float>?,
)

class ImuRegistry(private val config: LabConfig) {
    private class Track(var packet: ImuPacket, var received: Long) {
        var accepted = 0L
        var missing = 0L
        var rejected = 0L
        var hz = 0.0
        var steadySince: Long? = null
        var steadyDeviceUs = 0L
        var referencePose: List<Float>? = null
        val retired = ArrayDeque<Long>()
    }

    private val tracks = linkedMapOf<String, Track>()
    private fun delta(a: Long, b: Long) = (a - b) and 0xffffffffL
    private fun magnitude(v: List<Float>) = sqrt(v.sumOf { (it * it).toDouble() })
    private fun steady(track: Track, now: Long): Boolean =
        now - track.received <= config.staleMs &&
            track.steadySince?.let { track.received - it >= config.stationaryMs } == true &&
            track.steadyDeviceUs >= config.stationaryMs * 1000

    @Synchronized fun accept(packet: ImuPacket, now: Long) {
        val old = tracks[packet.id]
        if (old == null && tracks.size >= config.maxDevices) return
        val t = old ?: Track(packet, now).also { tracks[packet.id] = it }
        var continuousDeviceUs = 0L
        if (old != null) {
            val previous = t.packet
            val changed = packet.reference != previous.reference
            if (changed && (packet.reference == null || packet.reference in t.retired)) { t.rejected++; return }
            val seq = delta(packet.sequence, previous.sequence)
            val clock = delta(packet.deviceUs, previous.deviceUs)
            val legacyRestart = previous.reference == null && packet.reference == null &&
                now - t.received > config.staleMs && packet.sequence < previous.sequence &&
                packet.deviceUs < previous.deviceUs && clock >= 0x80000000L
            if (changed || legacyRestart) {
                previous.reference?.let {
                    if (t.retired.size >= 16) t.retired.removeFirst()
                    t.retired.addLast(it)
                }
                t.referencePose = null
                t.steadySince = null
                t.hz = 0.0
            } else {
                if (seq == 0L || seq >= 0x80000000L || clock >= 0x80000000L) { t.rejected++; return }
                t.missing += seq - 1
                if (clock > 0 && now - t.received <= config.staleMs) {
                    val rate = 1_000_000.0 * seq / clock
                    t.hz = if (t.hz == 0.0) rate else 0.9 * t.hz + 0.1 * rate
                } else t.hz = 0.0
                if (now - t.received > config.staleMs) t.referencePose = null
                if (now - t.received > config.staleMs || seq > 1 || clock == 0L || clock > config.staleMs * 1000) {
                    t.steadySince = null
                } else continuousDeviceUs = clock
            }
        }
        t.packet = packet
        t.received = now
        t.accepted++
        val stationary = packet.status == 0 &&
            packet.gyro?.let { magnitude(it) <= config.maxGyro } == true &&
            packet.accel?.let { magnitude(it) in config.minAccel..config.maxAccel } == true
        if (!stationary) { t.steadySince = null; t.steadyDeviceUs = 0L }
        else if (t.steadySince == null) { t.steadySince = now; t.steadyDeviceUs = 0L }
        else t.steadyDeviceUs += continuousDeviceUs
        if (packet.status != 0) t.referencePose = null
    }

    @Synchronized fun clearReference(id: String) { tracks[id]?.referencePose = null }

    @Synchronized fun captureReference(id: String, now: Long): Boolean {
        val t = tracks[id] ?: return false
        if (!steady(t, now)) return false
        t.referencePose = t.packet.quaternion.toList()
        return true
    }

    @Synchronized fun snapshots(now: Long): List<ImuSnapshot> = tracks.values.map {
        ImuSnapshot(it.packet, it.received, it.accepted, it.missing, it.rejected, if (now - it.received <= config.staleMs) it.hz else 0.0, steady(it, now),
            it.referencePose.takeIf { _ -> now - it.received <= config.staleMs })
    }
}
