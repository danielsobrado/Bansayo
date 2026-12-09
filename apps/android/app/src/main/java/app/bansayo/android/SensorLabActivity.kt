package app.bansayo.android

import android.content.ClipData
import android.content.Intent
import android.content.ClipboardManager
import android.app.AlertDialog
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.TextUtils
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.widget.AdapterView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import app.bansayo.android.sensors.ImuRegistry
import app.bansayo.android.sensors.CalibrationReferenceStore
import app.bansayo.android.sensors.SensorCredentialStore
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
    private val profiles by lazy { CalibrationReferenceStore(this) }
    private val address by lazy { label() }
    private val checklist by lazy { label() }
    private val details by lazy { label("Waiting for BIMU packets") }
    private val devices by lazy { spinner(emptyList()) }
    private val positions = listOf("Unassigned", "Right shin", "Left shin", "Right thigh", "Left thigh",
        "Right wrist", "Left wrist", "Right forearm", "Left forearm", "Right upper arm", "Left upper arm", "Torso")
    private val placement by lazy { spinner(positions) }
    private val calibrate by lazy { primaryButton("Capture reference") { capture() }.apply { isEnabled = false } }
    private val reuse by lazy { button("Reuse saved reference") { reuseReference() } }
    private val referenceHint by lazy { label() }
    private var step = -1
    private var selectedId: String? = null
    private var expectedId: String? = null
    private var advanced = false
    private val setupProgress by lazy { SensorSetupProgress(this) }
    private val stepTitle by lazy { title("", 26f) }
    private val guidance by lazy { label().apply {
        setTextIsSelectable(false)
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    } }
    private val next by lazy { primaryButton("Next") { advance() } }
    private val back by lazy { button("Back") { if (step > 0) step--; if (step == 0) selectedId = null; render() } }
    private val exitSetup by lazy { button("Exit setup") { step = -1; selectedId = null; expectedId = null; render() } }
    private val wizard by lazy { column(setupProgress,
        card(stepTitle, guidance, pick, mount, reference, next, padding = 20, gap = 14),
        row(back, exitSetup), padding = 0, gap = 14) }
    private val securityNotice by lazy { label("Paired sensor telemetry is encrypted. Legacy devices require explicit diagnostic configuration.") }
    private val savedDevices by lazy { label() }
    private val home by lazy { column(
        primaryButton("Add new sensor") { startActivity(Intent(this, SensorPairingActivity::class.java)) },
        button("Use or recalibrate existing sensor") { startWizard() },
        savedDevices,
        button("Manage mounting locations") { manageAssignments() },
        button("Forget paired sensor") { forgetSensor() }, padding = 0) }
    private val pick by lazy { labelled("Sensor", devices) }
    private val mount by lazy { labelled("Mounting location", placement) }
    private val reference by lazy { column(calibrate, reuse, referenceHint, padding = 0) }
    private val diagnostics by lazy { column(address,
        button("Copy receiver address") { getSystemService(ClipboardManager::class.java)
            ?.setPrimaryClip(ClipData.newPlainText("Bansayo receiver", address.text)) },
        checklist, heading("Live diagnostics"), details,
        label("Camera fusion is not enabled. Legacy packets are not trusted as secure."),
        button("Clear saved assignments") {
            AlertDialog.Builder(this).setTitle("Clear all mounting locations?")
                .setMessage("This also clears captured orientation references.")
                .setNegativeButton("Cancel", null).setPositiveButton("Clear") { _, _ ->
                    prefs.edit().clear().apply()
                    profiles.clear()
                    registry?.snapshots(SystemClock.elapsedRealtime())?.forEach { registry?.clearReference(it.packet.id) }
                    placement.setSelection(0)
                    refresh()
                }.show()
        }, padding = 0) }
    private val tick = object : Runnable {
        override fun run() {
            refresh()
            handler.postDelayed(this, config.refreshMs)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        screen(scroll(column(securityNotice, home, wizard,
            button("Show / hide advanced diagnostics") {
                advanced = !advanced
                render()
                if (advanced) refresh()
            },
            diagnostics)), title = "Sensor Lab", settingsAction = false)
        if (!handleGuidedIntent(intent)) {
            if (savedInstanceState != null) {
                expectedId = savedInstanceState.getString(EXTRA_SENSOR_ID)
                step = if (savedInstanceState.getBoolean(STATE_IN_SETUP)) 0 else -1
                advanced = savedInstanceState.getBoolean(STATE_ADVANCED)
            }
            render()
        }
        devices.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: AdapterView<*>?) {}
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                val key = devices.selected() ?: return
                placement.setSelection(positions.indexOf(prefs.getString(key, "Unassigned")).coerceAtLeast(0))
                refresh()
            }
        }
        placement.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: AdapterView<*>?) = updateWizard()
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) = updateWizard()
        }
        try { config = assets.open("sensor-lab.yaml").use { LabConfig.load(it) } }
        catch (error: Exception) {
            Log.e(TAG, "Invalid sensor lab configuration", error)
            details.text = "Invalid sensor configuration."
            next.isEnabled = false
            calibrate.isEnabled = false
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleGuidedIntent(intent)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(STATE_IN_SETUP, step >= 0)
        outState.putString(EXTRA_SENSOR_ID, expectedId)
        outState.putBoolean(STATE_ADVANCED, advanced)
    }

    private fun handleGuidedIntent(intent: Intent): Boolean {
        if (!intent.getBooleanExtra(EXTRA_GUIDED, false)) return false
        val expected = intent.getStringExtra(EXTRA_SENSOR_ID)
        intent.removeExtra(EXTRA_GUIDED)
        intent.removeExtra(EXTRA_SENSOR_ID)
        startWizard(expected)
        return true
    }

    private fun manageAssignments() {
        val assignments = prefs.all.entries.filter { it.value is String && it.value != "Unassigned" }
            .sortedBy { it.value.toString() }
        if (assignments.isEmpty()) {
            Toast.makeText(this, "No saved mounting locations.", Toast.LENGTH_SHORT).show()
            return
        }
        AlertDialog.Builder(this).setTitle("Remove a mounting assignment")
            .setItems(assignments.map { "${it.value} · ${it.key}" }.toTypedArray()) { _, index ->
                val entry = assignments[index]
                AlertDialog.Builder(this).setTitle("Remove ${entry.value}?")
                    .setMessage("This clears the mounting location and reference for this sensor only.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Remove") { _, _ ->
                        prefs.edit().remove(entry.key).apply()
                        profiles.remove(entry.key)
                        registry?.clearReference(entry.key)
                        if (devices.selected() == entry.key) placement.setSelection(0)
                        refresh()
                    }.show()
            }.setNegativeButton("Cancel", null).show()
    }

    private fun forgetSensor() {
        val credentials = SensorCredentialStore(this)
        val ids = credentials.ids().sorted()
        if (ids.isEmpty()) {
            Toast.makeText(this, "No paired sensors.", Toast.LENGTH_SHORT).show()
            return
        }
        AlertDialog.Builder(this).setTitle("Forget paired sensor")
            .setItems(ids.map { "${prefs.getString(it, "Unassigned")} · $it" }.toTypedArray()) { _, index ->
                val id = ids[index]
                AlertDialog.Builder(this).setTitle("Forget this sensor?")
                    .setMessage("Its credential, mounting and reference will be removed. Scan a new QR to use it again.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Forget") { _, _ ->
                        if (runCatching { credentials.remove(id) }.isFailure) {
                            Toast.makeText(this, "Could not remove sensor credential.", Toast.LENGTH_LONG).show()
                            return@setPositiveButton
                        }
                        profiles.remove(id)
                        prefs.edit().remove(id).apply()
                        // Recreate the receiver so the revoked key is no longer in its memory.
                        recreate()
                    }.show()
            }.setNegativeButton("Cancel", null).show()
    }

    private fun startWizard(expected: String? = null) {
        expectedId = expected
        selectedId = null
        step = 0
        if (expected != null && expected in known) devices.setSelection(known.indexOf(expected))
        render()
    }

    private fun render() {
        val guided = expectedId != null
        home.visibility = if (step < 0) View.VISIBLE else View.GONE
        securityNotice.visibility = home.visibility
        wizard.visibility = if (step >= 0) View.VISIBLE else View.GONE
        pick.visibility = if (step == 0 && !guided) View.VISIBLE else View.GONE
        mount.visibility = if (step == 1) View.VISIBLE else View.GONE
        reference.visibility = if (step == 2) View.VISIBLE else View.GONE
        diagnostics.visibility = if (advanced) View.VISIBLE else View.GONE
        val showBack = step > (if (guided) 1 else 0)
        back.visibility = if (showBack) View.VISIBLE else View.GONE
        exitSetup.layoutParams = (exitSetup.layoutParams as ViewGroup.MarginLayoutParams).apply {
            marginStart = if (showBack) dp(8) else 0
        }
        next.visibility = if (step == 2 || (step == 0 && guided)) View.GONE else View.VISIBLE
        if (step in 0..2) {
            val stages = if (guided) SENSOR_SETUP_STAGES else SENSOR_CALIBRATION_STAGES
            setupProgress.show(stages, if (guided) step + 1 else step)
        }
        stepTitle.text = when (step) {
            0 -> if (guided) "Connecting to your sensor" else "Find your sensor"
            1 -> "Mount your sensor"
            2 -> "Calibrate"
            else -> ""
        }
        next.text = when (step) {
            0 -> "Use sensor"
            1 -> "Continue to calibration"
            else -> "Finish setup"
        }
        updateWizard()
    }

    private fun updateWizard(
        now: Long = SystemClock.elapsedRealtime(),
        snapshots: List<ImuSnapshot> = registry?.snapshots(now).orEmpty(),
    ) {
        if (step < 0) return
        if (!::config.isInitialized) {
            next.isEnabled = false
            next.alpha = 0.55f
            guidance.text = "Sensor configuration unavailable."
            return
        }
        val id = if (step == 0) devices.selected() else selectedId
        val sensor = snapshots.firstOrNull { it.packet.id == id }
        val live = sensor != null && now - sensor.receivedMs <= config.staleMs && errorMessage == null
        if (step == 0 && expectedId != null && id == expectedId && live && sensor?.packet?.authenticated == true) {
            selectedId = id
            step = 1
            render()
            return
        }
        val assigned = id != null && prefs.getString(id, "Unassigned") != "Unassigned"
        next.isEnabled = when (step) {
            0 -> live && (expectedId == null || (sensor?.packet?.authenticated == true && id == expectedId))
            1 -> live && id == devices.selected() && placement.selected() != null && placement.selected() != "Unassigned"
            2 -> live && assigned && id == devices.selected() && sensor?.referencePose != null
            else -> false
        }
        next.alpha = if (next.isEnabled) 1f else 0.55f
        if (step == 2) next.visibility = if (next.isEnabled) View.VISIBLE else View.GONE
        val message = when (step) {
            0 -> if (live && next.isEnabled) "Select the sensor you want to set up." else errorMessage?.let { "Receiver unavailable. Reopen Sensor Lab to retry." }
                ?: "Waiting for sensor data. Keep the phone on your training Wi-Fi."
            1 -> if (live) "Choose where you’ll wear the sensor and attach it securely." else "Reconnect your sensor to continue."
            2 -> when {
                !live -> "Reconnect your sensor to continue."
                sensor?.referencePose != null -> "Reference captured. You can finish setup."
                sensor?.stationary == true -> "Hold your neutral pose and capture a reference."
                else -> "Stand still in a neutral pose until capture is ready."
            }
            else -> ""
        }
        guidance.showText(message)
    }

    private fun advance() {
        updateWizard()
        if (!next.isEnabled) return
        when (step) {
            0 -> { selectedId = devices.selected(); step = 1 }
            1 -> {
                if (selectedId != devices.selected() || !saveAssignment()) return
                selectedId?.let { registry?.clearReference(it) }
                step = 2
            }
            2 -> {
                step = -1
                selectedId = null
                expectedId = null
                Toast.makeText(this, "Reference validated for this Sensor Lab visit.", Toast.LENGTH_LONG).show()
            }
        }
        render()
    }

    override fun onStart() {
        super.onStart()
        if (!::config.isInitialized) return
        errorMessage = null
        val state = ImuRegistry(config)
        registry = state
        try {
            receiver = UdpImuReceiver(this, config, state) { error ->
                runOnUiThread {
                    if (registry === state) { errorMessage = error.message ?: "Receive failed"; refresh() }
                }
            }
        } catch (error: Exception) {
            Log.e(TAG, "Could not bind UDP receiver", error)
            errorMessage = error.message ?: "Port unavailable"
        }
        known = emptyList()
        if (step > 0) { step = 0; selectedId = null; render() }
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

    private fun saveAssignment(): Boolean {
        val id = devices.selected() ?: return false
        val position = placement.selected() ?: return false
        if (position == "Unassigned") return false
        val conflict = prefs.all.entries.firstOrNull { it.key != id && it.value == position }
        if (conflict != null) {
            AlertDialog.Builder(this).setTitle("Replace sensor at $position?")
                .setMessage("The previous sensor's mounting assignment and reference will be removed.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Replace") { _, _ ->
                    if (step != 1 || selectedId != id || devices.selected() != id || placement.selected() != position) return@setPositiveButton
                    val now = SystemClock.elapsedRealtime()
                    val live = registry?.snapshots(now)?.any { it.packet.id == id && now - it.receivedMs <= config.staleMs } == true
                    if (!live || errorMessage != null) return@setPositiveButton
                    prefs.edit().remove(conflict.key).putString(id, position).apply()
                    profiles.remove(conflict.key)
                    profiles.remove(id)
                    registry?.clearReference(conflict.key)
                    registry?.clearReference(id)
                    step = 2
                    render()
                    refresh()
                }.show()
            return false
        }
        if (prefs.getString(id, "Unassigned") != position) {
            profiles.remove(id)
            registry?.clearReference(id)
        }
        prefs.edit().putString(id, position).apply()
        refresh()
        return true
    }

    private fun capture() {
        val id = selectedId ?: return
        if (step != 2 || id != devices.selected() || prefs.getString(id, "Unassigned") == "Unassigned" || errorMessage != null) return
        val now = SystemClock.elapsedRealtime()
        val location = prefs.getString(id, "Unassigned") ?: return
        val state = registry ?: return
        val profile = state.captureProfile(id, location, now)
        if (profile != null) profiles.save(profile)
        else if (state.snapshots(now).firstOrNull { it.packet.id == id }?.packet?.authenticated == true ||
            !state.captureReference(id, now)) {
            Toast.makeText(this, "Hold still until the sensor is ready.", Toast.LENGTH_SHORT).show()
        }
        refresh()
    }

    private fun reuseReference() {
        val id = selectedId ?: return
        if (step != 2 || devices.selected() != id || errorMessage != null) return
        val profile = profiles.get(id) ?: return
        val location = prefs.getString(id, "Unassigned") ?: return
        AlertDialog.Builder(this).setTitle("Same mounting?")
            .setMessage("Reuse only if the sensor has not moved in its mount since the saved reference. Stand still in the same neutral pose.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Confirm") { _, _ ->
                if (step != 2 || selectedId != id || devices.selected() != id || errorMessage != null ||
                    prefs.getString(id, "Unassigned") != location ||
                    registry?.restoreProfile(profile, location, SystemClock.elapsedRealtime()) != true) {
                    Toast.makeText(this, "Reference no longer matches. Capture a new one.", Toast.LENGTH_LONG).show()
                }
                refresh()
            }.show()
    }

    private fun refresh() {
        if (!::config.isInitialized) return
        val now = SystemClock.elapsedRealtime()
        val snapshots = registry?.snapshots(now).orEmpty()
        val liveSensors = snapshots.filter { now - it.receivedMs <= config.staleMs }
        if (step < 0) {
            val liveIds = liveSensors.map { it.packet.id }.toSet()
            val assignments = prefs.all.entries.filter { it.value is String && it.value != "Unassigned" }
                .sortedBy { it.value.toString() }
            savedDevices.showText(if (assignments.isEmpty()) "No saved mounting locations"
                else assignments.joinToString("\n") { "${it.value} · ${if (it.key in liveIds) "Online" else "Offline"}" })
        }
        val keys = liveSensors.filter {
            (expectedId == null || it.packet.id == expectedId) }.map { it.packet.id }.sorted()
        if (known != keys) {
            val previous = if (step > 0) selectedId else expectedId ?: devices.selected()
            known = keys
            devices.setItems(keys)
            if (keys.isNotEmpty()) devices.setSelection(keys.indexOf(previous).coerceAtLeast(0))
        }
        val selected = snapshots.firstOrNull { it.packet.id == devices.selected() }
        val live = selected != null && now - selected.receivedMs <= config.staleMs && errorMessage == null
        val assigned = selected?.let { prefs.getString(it.packet.id, "Unassigned") != "Unassigned" } == true
        if (step == 2) refreshReference(selected, live, assigned, now)
        if (advanced) refreshDiagnostics(selected, live, assigned, now)
        if (step > 0 && selectedId != devices.selected()) { selectedId = null; step = 0; render() }
        updateWizard(now, snapshots)
    }

    private fun refreshReference(selected: ImuSnapshot?, live: Boolean, assigned: Boolean, now: Long) {
        calibrate.isEnabled = step == 2 && selectedId == devices.selected() && live && assigned && selected?.stationary == true
        calibrate.alpha = if (calibrate.isEnabled) 1f else 0.55f
        val profile = selectedId?.let(profiles::get)
        val location = selectedId?.let { prefs.getString(it, "Unassigned") }
        val eligible = profile != null && location != null && selected != null &&
            selected.packet.authenticated && selected.packet.reference == profile.referenceId && location == profile.location
        reuse.visibility = if (eligible) View.VISIBLE else View.GONE
        reuse.isEnabled = eligible && calibrate.isEnabled &&
            registry?.canRestoreProfile(requireNotNull(profile), requireNotNull(location), now) == true
        reuse.alpha = if (reuse.isEnabled) 1f else 0.55f
        referenceHint.visibility = if (profile == null) View.GONE else View.VISIBLE
        referenceHint.showText(when {
            profile == null -> ""
            !eligible -> "Saved reference invalidated by sensor or mounting change. Capture a new one."
            reuse.isEnabled -> "Saved reference matches the live neutral pose; reuse only if mounting is unchanged."
            else -> "Hold the original neutral pose or capture a new reference."
        })
    }

    private fun refreshDiagnostics(selected: ImuSnapshot?, live: Boolean, assigned: Boolean, now: Long) {
        if (lastAddressCheck == Long.MIN_VALUE || now - lastAddressCheck >= 2000L) {
            lastAddressCheck = now
            localAddresses = runCatching {
                Collections.list(NetworkInterface.getNetworkInterfaces()).filter { it.isUp && !it.isLoopback }
                    .flatMap { network ->
                        Collections.list(network.inetAddresses).filterIsInstance<Inet4Address>()
                            .mapNotNull { ip -> ip.hostAddress?.let { "$it (${network.name})" } }
                    }
                    .distinct().sorted()
            }.getOrDefault(emptyList())
            address.showText(if (localAddresses.isEmpty()) "No local IPv4 detected · UDP ${config.port}"
                else localAddresses.joinToString("\n") { "$it · UDP ${config.port}" })
        }
        fun step(ok: Boolean, text: String) = (if (ok) "Done" else "Pending") + " — " + text
        checklist.showText(listOf(
            step(localAddresses.isNotEmpty(), "Local IPv4 available"),
            step(receiver != null && errorMessage == null, "UDP receiver listening"),
            step(live, "Live sensor packets"),
            step(assigned, "Body location saved"),
            step(live && selected?.referencePose != null, "Stationary reference captured"),
        ).joinToString("\n"))
        details.showText(errorMessage?.let { "Receiver error: $it" } ?: selected?.let { describe(it, live) }
            ?: "Waiting for paired sensors on port ${config.port}.")
    }

    private fun TextView.showText(message: String) {
        if (!TextUtils.equals(text, message)) text = message
    }

    private fun describe(s: ImuSnapshot, live: Boolean): String {
        val p = s.packet
        fun vector(v: List<Float>?) = v?.joinToString(", ") { String.format(Locale.ROOT, "%.3f", it) } ?: "Unavailable"
        val gaps = s.missing.toDouble() / (s.accepted.toDouble() + s.missing).coerceAtLeast(1.0) * 100
        return listOf(
            "${if (live) "LIVE" else "STALE"} · ${p.id} · ${if (p.authenticated) "Secure" else "Legacy"} · status ${p.status}",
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

    companion object {
        const val EXTRA_GUIDED = "sensor_setup_guided"
        const val EXTRA_SENSOR_ID = "sensor_setup_id"
        private const val STATE_IN_SETUP = "in_sensor_setup"
        private const val STATE_ADVANCED = "sensor_diagnostics_open"
        private const val TAG = "BansayoSensorLab"
    }
}
