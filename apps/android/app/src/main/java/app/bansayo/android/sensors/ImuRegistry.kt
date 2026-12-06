package app.bansayo.android.sensors

import kotlin.math.sqrt

data class ImuSnapshot(
    val packet: ImuPacket, val receivedMs: Long, val accepted: Long, val missing: Long,
    val rejected: Long, val hz: Double, val stationary: Boolean,
    val referencePose: List<Float>?, val receiveHz: Double,
)

class ImuRegistry(private val config: LabConfig) {
    private class Track(var packet: ImuPacket, var received: Long) {
        var accepted = 0L
        var missing = 0L
        var rejected = 0L
        var hz = 0.0
        val arrivalWindow = ArrayDeque<Long>()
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

    @Synchronized fun accept(packet: ImuPacket, now: Long): Boolean {
        val old = tracks[packet.id]
        if (old == null && tracks.size >= config.maxDevices) {
            val stale = tracks.entries.filter { now - it.value.received > config.staleMs }
                .minByOrNull { it.value.received } ?: return false
            tracks.remove(stale.key)
        }
        val t = old ?: Track(packet, now).also { tracks[packet.id] = it }
        var continuousDeviceUs = 0L
        if (old != null) {
            val previous = t.packet
            val changed = packet.reference != previous.reference
            if (changed && (packet.reference == null || packet.reference in t.retired)) { t.rejected++; return false }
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
                t.arrivalWindow.clear()
            } else {
                if (seq == 0L || seq >= 0x80000000L || clock >= 0x80000000L) { t.rejected++; return false }
                t.missing += seq - 1
                if (clock > 0 && now - t.received <= config.staleMs) {
                    val rate = 1_000_000.0 * seq / clock
                    t.hz = if (t.hz == 0.0) rate else 0.9 * t.hz + 0.1 * rate
                } else t.hz = 0.0
                if (now - t.received > config.staleMs) {
                    t.referencePose = null
                    t.arrivalWindow.clear()
                }
                if (now - t.received > config.maxStationaryGapMs || seq > 1 || clock == 0L || clock > config.maxStationaryGapMs * 1000) {
                    t.steadySince = null
                } else continuousDeviceUs = clock
            }
        }
        t.packet = packet
        t.received = now
        t.accepted++
        t.arrivalWindow.addLast(now)
        while (t.arrivalWindow.size > 1 && now - t.arrivalWindow.first() > RATE_WINDOW_MS) t.arrivalWindow.removeFirst()
        while (t.arrivalWindow.size > MAX_RATE_SAMPLES) t.arrivalWindow.removeFirst()
        val stationary = packet.status == 0 &&
            packet.gyro?.let { magnitude(it) <= config.maxGyro } == true &&
            packet.accel?.let { magnitude(it) in config.minAccel..config.maxAccel } == true
        if (!stationary) { t.steadySince = null; t.steadyDeviceUs = 0L }
        else if (t.steadySince == null) { t.steadySince = now; t.steadyDeviceUs = 0L }
        else t.steadyDeviceUs += continuousDeviceUs
        if (packet.status != 0) t.referencePose = null
        return true
    }

    @Synchronized fun clearReference(id: String) { tracks[id]?.referencePose = null }

    @Synchronized fun captureReference(id: String, now: Long): Boolean {
        val t = tracks[id] ?: return false
        if (!steady(t, now)) return false
        t.referencePose = t.packet.quaternion.toList()
        return true
    }

    @Synchronized fun captureProfile(id: String, location: String, now: Long): CalibrationReference? {
        val t = tracks[id] ?: return null
        val reference = t.packet.reference ?: return null
        if (!t.packet.authenticated || !steady(t, now)) return null
        val pose = t.packet.quaternion.toList()
        val profile = CalibrationReference(id, reference, location, pose)
        t.referencePose = pose
        return profile
    }

    @Synchronized fun canRestoreProfile(profile: CalibrationReference, location: String, now: Long): Boolean {
        val t = tracks[profile.id] ?: return false
        return steady(t, now) && profile.matches(t.packet, location, config.referenceReuseToleranceDeg)
    }

    @Synchronized fun restoreProfile(profile: CalibrationReference, location: String, now: Long): Boolean {
        if (!canRestoreProfile(profile, location, now)) return false
        tracks[profile.id]?.referencePose = profile.orientation.toList()
        return true
    }

    @Synchronized fun snapshots(now: Long): List<ImuSnapshot> = tracks.values.map {
        val live = now - it.received <= config.staleMs
        val span = (it.arrivalWindow.lastOrNull() ?: now) - (it.arrivalWindow.firstOrNull() ?: now)
        val receiveHz = if (live && span > 0) (it.arrivalWindow.size - 1) * 1000.0 / span else 0.0
        ImuSnapshot(it.packet, it.received, it.accepted, it.missing, it.rejected,
            if (live) it.hz else 0.0, steady(it, now), it.referencePose.takeIf { _ -> live }, receiveHz)
    }

    companion object {
        private const val RATE_WINDOW_MS = 1000L
        private const val MAX_RATE_SAMPLES = 1024
    }
}
