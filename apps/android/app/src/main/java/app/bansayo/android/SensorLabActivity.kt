package app.bansayo.android

import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.content.ClipboardManager
import android.app.AlertDialog
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.widget.AdapterView
import android.widget.Toast
import androidx.activity.ComponentActivity
import app.bansayo.android.sensors.ImuRegistry
import app.bansayo.android.sensors.ImuSnapshot
import app.bansayo.android.sensors.LabConfig
import app.bansayo.android.sensors.UdpImuReceiver
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.Collections
import java.util.Locale

class SensorLabActivity : ComponentActivity() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var config: LabConfig
    private var registry: ImuRegistry? = null
    private var receiver: UdpImuReceiver? = null
    private var errorMessage: String? = null
    private var known = emptyList<String>()
    private var lastAddressCheck = Long.MIN_VALUE
    private var localAddresses = emptyList<String>()
    private val prefs by lazy { getSharedPreferences("sensor-lab", MODE_PRIVATE) }
    private val address by lazy { label() }
    private val checklist by lazy { label() }
    private val details by lazy { label("Waiting for BIMU packets") }
    private val devices by lazy { spinner(emptyList()) }
    private val positions = listOf("Unassigned", "Right shin", "Left shin", "Right thigh", "Left thigh",
        "Right wrist", "Left wrist", "Right forearm", "Left forearm", "Right upper arm", "Left upper arm", "Torso")
    private val placement by lazy { spinner(positions) }
    private val save by lazy { button("Save mounting location") { saveAssignment() } }
    private val calibrate by lazy { primaryButton("Capture stationary reference") { capture() } }
    private val tick = object : Runnable {
        override fun run() {
            refresh()
            handler.postDelayed(this, config.refreshMs)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        screen(scroll(column(
            heading("1 · Connect"),
            label("Join the same trusted 2.4 GHz-capable Wi-Fi network. Use its IPv4 below (not cellular or VPN). Phone hotspot is experimental."),
            address,
            button("Copy receiver address") { getSystemService(ClipboardManager::class.java)
                ?.setPrimaryClip(ClipData.newPlainText("Bansayo receiver", address.text)) },
            label("Write down the training Wi-Fi IPv4 and port first. On the updated Mosaico, tap Wi-Fi setup, join its temporary network using the displayed password, then open the setup page. Save the training network and receiver address. Rejoin training Wi-Fi and verify live packets. Older firmware still uses menuconfig."),
            button("Open Mosaico Wi-Fi setup") {
                try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("http://192.168.4.1/"))) }
                catch (error: Exception) { Toast.makeText(this, "Open http://192.168.4.1 in your browser", Toast.LENGTH_LONG).show() }
            },
            heading("2 · Discover and assign"),
            devices, placement, save,
            button("Clear saved assignments") {
                AlertDialog.Builder(this).setTitle("Clear all mounting locations?")
                    .setMessage("This also clears captured orientation references.")
                    .setNegativeButton("Cancel", null).setPositiveButton("Clear") { _, _ ->
                        prefs.edit().clear().apply()
                        registry?.snapshots(SystemClock.elapsedRealtime())?.forEach { registry?.clearReference(it.packet.id) }
                        placement.setSelection(0)
                        refresh()
                    }.show()
            },
            heading("3 · Reference check"),
            label("Secure the sensor and hold the limb still in a neutral standing pose. Capture records the sensor orientation, not a full anatomical mounting calibration."),
            calibrate, checklist,
            heading("Live diagnostics"), details,
            label("UDP is unauthenticated; use a private network. MAC identification is not secure pairing. Camera fusion is not enabled."),
        )), title = "Sensor Lab", settingsAction = false)
        devices.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: AdapterView<*>?) {}
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                val key = devices.selected() ?: return
                placement.setSelection(positions.indexOf(prefs.getString(key, "Unassigned")).coerceAtLeast(0))
                refresh()
            }
        }
        try { config = assets.open("sensor-lab.yaml").use { LabConfig.load(it) } }
        catch (error: Exception) {
            Log.e(TAG, "Invalid sensor lab configuration", error)
            details.text = "Invalid sensor configuration."
            save.isEnabled = false
            calibrate.isEnabled = false
        }
    }

    override fun onStart() {
        super.onStart()
        if (!::config.isInitialized) return
        errorMessage = null
        val state = ImuRegistry(config)
        registry = state
        try {
            receiver = UdpImuReceiver(config.port, state) { error ->
                runOnUiThread {
                    if (registry === state) { errorMessage = error.message ?: "Receive failed"; refresh() }
                }
            }
        } catch (error: Exception) {
            Log.e(TAG, "Could not bind UDP receiver", error)
            errorMessage = error.message ?: "Port unavailable"
        }
        known = emptyList()
        lastAddressCheck = Long.MIN_VALUE
        devices.setItems(emptyList())
        handler.post(tick)
    }

    override fun onStop() {
        handler.removeCallbacks(tick)
        receiver?.close()
        receiver = null
        registry = null
        super.onStop()
    }

    private fun saveAssignment() {
        val id = devices.selected() ?: return
        val position = placement.selected() ?: return
        if (position != "Unassigned" && prefs.all.any { it.key != id && it.value == position }) {
            Toast.makeText(this, "Location already assigned. Unassign the other device first.", Toast.LENGTH_LONG).show()
            return
        }
        if (prefs.getString(id, "Unassigned") != position) registry?.clearReference(id)
        prefs.edit().putString(id, position).apply()
        refresh()
    }

    private fun capture() {
        val id = devices.selected() ?: return
        if (registry?.captureReference(id, SystemClock.elapsedRealtime()) != true) {
            Toast.makeText(this, "Hold still until the sensor is ready.", Toast.LENGTH_SHORT).show()
        }
        refresh()
    }

    private fun refresh() {
        if (!::config.isInitialized) return
        val now = SystemClock.elapsedRealtime()
        if (lastAddressCheck == Long.MIN_VALUE || now - lastAddressCheck >= 2000L) {
            lastAddressCheck = now
            localAddresses = runCatching {
            Collections.list(NetworkInterface.getNetworkInterfaces()).filter { it.isUp && !it.isLoopback }
                .flatMap { network -> Collections.list(network.inetAddresses).filterIsInstance<Inet4Address>()
                    .mapNotNull { ip -> ip.hostAddress?.let { "$it (${network.name})" } } }
                .distinct().sorted()
            }.getOrDefault(emptyList())
        }
        val ips = localAddresses
        address.text = if (ips.isEmpty()) "No local IPv4 detected · UDP ${config.port}"
            else ips.joinToString("\n") { "$it · UDP ${config.port}" }
        val snapshots = registry?.snapshots(now).orEmpty()
        val keys = snapshots.map { it.packet.id }
        if (known != keys) {
            val previous = devices.selected()
            known = keys
            devices.setItems(keys)
            if (keys.isNotEmpty()) devices.setSelection(keys.indexOf(previous).coerceAtLeast(0))
        }
        val selected = snapshots.firstOrNull { it.packet.id == devices.selected() }
        val live = selected != null && now - selected.receivedMs <= config.staleMs && errorMessage == null
        val assigned = selected?.let { prefs.getString(it.packet.id, "Unassigned") != "Unassigned" } == true
        save.isEnabled = selected != null
        calibrate.isEnabled = live && assigned && selected?.stationary == true
        fun step(ok: Boolean, text: String) = (if (ok) "Done" else "Pending") + " — " + text
        checklist.text = listOf(
            step(ips.isNotEmpty(), "Local IPv4 available"),
            step(receiver != null && errorMessage == null, "UDP receiver listening"),
            step(live, "Live sensor packets"),
            step(assigned, "Body location saved"),
            step(live && selected?.referencePose != null, "Stationary reference captured"),
        ).joinToString("\n")
        details.text = errorMessage?.let { "Receiver error: $it" } ?: selected?.let { describe(it, live) }
            ?: "Waiting for BIMU v1/v2 packets on port ${config.port}."
    }

    private fun describe(s: ImuSnapshot, live: Boolean): String {
        val p = s.packet
        fun vector(v: List<Float>?) = v?.joinToString(", ") { String.format(Locale.ROOT, "%.3f", it) } ?: "Unavailable"
        val gaps = s.missing.toDouble() / (s.accepted.toDouble() + s.missing).coerceAtLeast(1.0) * 100
        return listOf(
            "${if (live) "LIVE" else "STALE"} · ${p.id} · status ${p.status}",
            "Estimated sender sample rate: ${String.format(Locale.ROOT, "%.1f", s.hz)} Hz",
            "Received accepted rate: ${String.format(Locale.ROOT, "%.1f", s.receiveHz)} Hz",
            "Accepted: ${s.accepted} · sequence gaps: ${s.missing} (${String.format(Locale.ROOT, "%.1f", gaps)}%) · rejected: ${s.rejected}",
            "Battery: ${p.battery?.let { "$it%" } ?: "Unknown"} · RSSI: ${p.rssi?.let { "$it dBm" } ?: "Unknown"}",
            "Quaternion XYZW: ${vector(p.quaternion)}",
            "Gyroscope rad/s: ${vector(p.gyro)}",
            "Specific force m/s²: ${vector(p.accel)}",
            "Stationary: ${if (live && s.stationary) "Yes" else "No"} · reference: ${if (s.referencePose != null) "Captured" else "Not captured"}",
        ).joinToString("\n")
    }

    companion object { private const val TAG = "BansayoSensorLab" }
}
