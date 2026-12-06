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
    private val clocks = LinkedHashMap<String, ImuClock>(16, 0.75f, true)
    private val receiver = UdpImuReceiver(config.port, registry, onAccepted = { packet, receiveUs ->
        if (packet.id !in clocks && clocks.size >= config.maxDevices) clocks.remove(clocks.keys.first())
        val clock = clocks.getOrPut(packet.id) { ImuClock() }.observe(packet, receiveUs)
        journal?.appendImu(packet, clock, placements[packet.id] ?: "Unassigned")
    }, onError = onError)

    fun describe(): String {
        val now = SystemClock.elapsedRealtime()
        val live = registry.snapshots(now).filter { now - it.receivedMs <= config.staleMs }
        if (live.isEmpty()) return "Waiting for Wi-Fi IMUs on UDP ${config.port}"
        return live.joinToString("\n") { s ->
            val position = placements[s.packet.id] ?: "Unassigned"
            val hz = String.format(Locale.ROOT, "%.0f", s.receiveHz)
            "$position · ${s.packet.id} · $hz Hz · gaps ${s.missing}"
        }
    }

    override fun close() = receiver.close()
}
