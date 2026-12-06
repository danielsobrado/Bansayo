package app.bansayo.android.solo

import android.content.Context
import android.os.SystemClock
import app.bansayo.android.sensors.ImuClock
import app.bansayo.android.sensors.ImuRegistry
import app.bansayo.android.sensors.LabConfig
import app.bansayo.android.sensors.UdpImuReceiver
import java.util.Locale

class TrainingImuInput(context: Context, journal: SessionJournal?, onError: (Exception) -> Unit) : AutoCloseable {
    private val config = context.assets.open("sensor-lab.yaml").use { LabConfig.load(it) }
    private val registry = ImuRegistry(config)
    private val placements = context.getSharedPreferences("sensor-lab", Context.MODE_PRIVATE).all
        .mapValues { it.value.toString() }
    private val timing = java.util.concurrent.ConcurrentHashMap<String, app.bansayo.android.sensors.ClockEstimate>()
    private val clocks = LinkedHashMap<String, ImuClock>(16, 0.75f, true)
    private val receiver = UdpImuReceiver(context, config, registry, onAccepted = { packet, receiveUs ->
        if (packet.id !in clocks && clocks.size >= config.maxDevices) {
            val oldest = clocks.keys.first()
            clocks.remove(oldest)
            timing.remove(oldest)
        }
        val clock = clocks.getOrPut(packet.id) { ImuClock() }.observe(packet, receiveUs)
        timing[packet.id] = clock
        journal?.appendImu(packet, clock, placements[packet.id] ?: "Unassigned")
    }, onError = onError)

    fun describe(): String {
        val now = SystemClock.elapsedRealtime()
        val live = registry.snapshots(now).filter { now - it.receivedMs <= config.staleMs }
        if (live.isEmpty()) return "Waiting for paired Wi-Fi IMUs on UDP ${config.port}"
        return live.joinToString("\n") { s ->
            val position = placements[s.packet.id] ?: "Unassigned"
            val hz = String.format(Locale.ROOT, "%.0f", s.receiveHz)
            val estimate = timing[s.packet.id]
            val sync = if (estimate?.settled == true) "arrival spread ${estimate.spreadUs / 1000.0} ms" else "clock settling"
            "$position · ${s.packet.id} · ${if (s.packet.authenticated) "Secure" else "Legacy"} · $hz Hz · gaps ${s.missing} · $sync"
        }
    }

    override fun close() = receiver.close()
}
