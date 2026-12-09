package app.bansayo.android

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Typeface
import android.graphics.drawable.StateListDrawable
import android.os.Build
import androidx.activity.result.contract.ActivityResultContracts
import app.bansayo.android.sensors.SetupWifiConnection
import app.bansayo.android.sensors.SensorCredentialStore
import app.bansayo.android.sensors.CalibrationReferenceStore
import app.bansayo.android.sensors.SecureImuWire
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.view.WindowManager
import android.view.View
import android.view.inputmethod.EditorInfo
import com.google.zxing.BarcodeFormat
import com.google.zxing.Result
import com.google.zxing.client.result.ResultParser
import com.google.zxing.client.result.WifiParsedResult
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import android.util.Log
import java.net.Proxy
import app.bansayo.android.sensors.LabConfig
import app.bansayo.android.sensors.SensorPairingCrypto
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors

class SensorPairingActivity : ComponentActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val connectivity by lazy { getSystemService(ConnectivityManager::class.java) }
    private val code by lazy { secret("Paste pairing link") }
    private val ssid by lazy { setupField("Network name") }
    private val password by lazy { secret("Enter password").apply {
        imeOptions = EditorInfo.IME_ACTION_DONE
        setOnEditorActionListener { _, action, _ ->
            if (action != EditorInfo.IME_ACTION_DONE) false else { connect(); true }
        }
    } }
    private val codeField by lazy { labelled("Pairing link", code) }
    private val ssidField by lazy { labelled("Wi-Fi name", ssid) }
    private val passwordField by lazy { labelled("Wi-Fi password", password) }
    private val status by lazy { Notice(this).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE } }
    private val progress by lazy { SensorSetupProgress(this) }
    private val stepTitle by lazy { title("", 26f) }
    private val instructions by lazy { label().apply { setTextIsSelectable(false) } }
    private val scanForm by lazy { column(primaryButton("Scan sensor QR") { scan(false) }, codeField,
        button("Use pairing link") { acceptCode(code.text.toString()) }, padding = 0, gap = 12) }
    private val wifiForm by lazy { column(ssidField, passwordField, padding = 0, gap = 12) }
    private val submit by lazy { primaryButton("Connect sensor") { connect() } }
    private val previous by lazy { button("Change sensor") { goBack() } }
    private val scanWifiButton by lazy { button("Scan Wi-Fi QR") { scan(true) } }
    private val useWifiButton by lazy { button("Use current Wi-Fi") {
        if (canReadWifiName()) useCurrentWifi() else wifiNamePermission.launch(wifiNamePermissions())
    } }
    private val manualWifiButton by lazy { button("Join sensor Wi-Fi manually") {
        validateTrainingNetwork(trainingAddress())?.let(::openManualWifi)
    } }
    private val wifiOptions by lazy { column(row(useWifiButton, scanWifiButton), manualWifiButton, padding = 0) }
    private var hasSensorCode = false
    private var port: Int? = null
    private var manualReceiver: Pair<String, String>? = null
    private var sending = false
    private var connecting = false
    private var pendingTelemetry: ByteArray? = null
    private var pendingTelemetryCode: String? = null
    private var connectionGeneration = 0
    private var setupWifi: SetupWifiConnection? = null
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        if (!hasSensorCode || sending || isFinishing) return@registerForActivityResult
        if (hasWifiPermission()) connect()
        else showStatus("Join sensor Wi-Fi manually or allow the Android Wi-Fi permission.", Palette.GOLD)
    }
    private val wifiNamePermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        if (!hasSensorCode || connecting || sending || isFinishing) return@registerForActivityResult
        if (it[Manifest.permission.ACCESS_FINE_LOCATION] == true) useCurrentWifi()
        else showStatus("Allow precise location to read the Wi-Fi name, or enter it manually.", Palette.GOLD)
    }
    private val sensorScanner = registerForActivityResult(ScanContract()) { result ->
        if (!hasSensorCode && !isFinishing) result.contents?.let(::acceptCode)
    }
    private val wifiScanner = registerForActivityResult(ScanContract()) { result ->
        if (hasSensorCode && !connecting && !sending && !isFinishing) result.contents?.let(::acceptWifi)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        port = runCatching { assets.open("sensor-lab.yaml").use { LabConfig.load(it).port } }.getOrNull()
        if (port == null) Log.e(TAG, "Invalid sensor lab configuration")
        screen(scroll(column(progress, card(stepTitle, instructions, scanForm, wifiForm, status, submit,
            padding = 20, gap = 14), wifiOptions, previous, padding = 18, gap = 16)),
            title = "Sensor setup", settingsAction = false)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                goBack()
            }
        })
        val link = intent.data?.toString()
        intent.data = null
        render()
        if (link != null) acceptCode(link)
        else if (savedInstanceState == null) window.decorView.post {
            if (!hasSensorCode && !isFinishing && !isDestroyed) scan(false)
        }
    }

    override fun onResume() {
        super.onResume()
        if (hasSensorCode && !connecting && !sending) prefillWifiName()
    }

    private fun goBack() {
        if (sending) return
        releaseWifi()
        if (!hasSensorCode) { finish(); return }
        hasSensorCode = false
        manualReceiver = null
        code.text.clear()
        render()
    }

    private fun releaseWifi() {
        connectionGeneration++
        connecting = false
        setupWifi?.close()
        setupWifi = null
    }

    private fun wifiPermissions(): Array<String> = if (Build.VERSION.SDK_INT >= 33)
        arrayOf(Manifest.permission.NEARBY_WIFI_DEVICES)
    else wifiNamePermissions()

    private fun wifiNamePermissions() =
        arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)

    private fun canReadWifiName() =
        checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

    private fun hasWifiPermission(): Boolean =
        checkSelfPermission(wifiPermissions().first()) == PackageManager.PERMISSION_GRANTED

    private fun connectAutomatically(ip: String) {
        if (Build.VERSION.SDK_INT < 29 || connecting || sending) return
        val setupSsid = SensorPairingCrypto.setupSsid(code.text.toString()) ?: return
        if (!hasWifiPermission()) {
            permissions.launch(wifiPermissions())
            return
        }
        val manager = connectivity ?: return
        val key = runCatching { SensorPairingCrypto.key(code.text.toString()) }.getOrNull() ?: return
        val passphrase = try { SensorPairingCrypto.apPassword(key) } finally { key.fill(0) }
        releaseWifi()
        val generation = connectionGeneration
        connecting = true
        updateControls()
        showStatus("Approve the Android request to join the sensor's Wi-Fi.")
        try {
            setupWifi = SetupWifiConnection(manager).also { wifi ->
                wifi.connect(setupSsid, passphrase, available = { network ->
                    runOnUiThread {
                        if (generation == connectionGeneration && connecting && !isDestroyed && !isFinishing) {
                            connecting = false
                            send(network, ip)
                        }
                    }
                }, unavailable = {
                    runOnUiThread {
                        if (generation == connectionGeneration && connecting && !isDestroyed && !isFinishing) {
                            releaseWifi()
                            updateControls()
                            showStatus("Could not join the sensor. Check its QR is still active, then retry or join manually.", Palette.STRIKE)
                        }
                    }
                })
            }
        } catch (error: Exception) {
            releaseWifi()
            updateControls()
            Log.w(TAG, "Automatic Wi-Fi connection unavailable: " + error.javaClass.simpleName)
            showStatus("Automatic connection unavailable. Retry or join the sensor Wi-Fi manually.", Palette.STRIKE)
        }
    }

    private fun scan(wifi: Boolean) {
        val options = ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setBeepEnabled(false)
            .setPrompt(if (wifi) "Scan your training Wi-Fi sharing QR code."
                else "Tap Wi-Fi setup on the sensor to show its QR code.")
        if (wifi) wifiScanner.launch(options) else sensorScanner.launch(options)
    }

    private fun acceptWifi(text: String) {
        val parsed = ResultParser.parseResult(Result(text, null, null, BarcodeFormat.QR_CODE)) as? WifiParsedResult
        if (parsed == null || parsed.networkEncryption != "WPA" || parsed.ssid.isNullOrBlank() || parsed.password.isNullOrBlank()) {
            showStatus("Scan a password-protected Wi-Fi sharing QR code.", Palette.STRIKE)
            return
        }
        ssid.setText(parsed.ssid)
        password.setText(parsed.password)
        showStatus("Wi-Fi details added.", Palette.OK)
    }

    private fun render() {
        showStatus()
        progress.show(SENSOR_SETUP_STAGES, if (hasSensorCode) 1 else 0)
        if (hasSensorCode) {
            stepTitle.text = "Training Wi-Fi"
            instructions.text = "Use the network your phone is on. Android will ask to join the sensor briefly."
            prefillWifiName()
        } else {
            stepTitle.text = "Scan sensor"
            instructions.text = "Tap Wi-Fi setup on the sensor to show its QR code."
        }
        scanForm.visibility = if (hasSensorCode) View.GONE else View.VISIBLE
        wifiForm.visibility = if (hasSensorCode) View.VISIBLE else View.GONE
        submit.visibility = wifiForm.visibility
        wifiOptions.visibility = if (hasSensorCode) View.VISIBLE else View.GONE
        previous.visibility = wifiForm.visibility
        updateControls()
    }

    private fun showStatus(text: String? = null, tone: Int = Palette.ACCENT) =
        status.show(text, settings = false, tone = tone)

    private fun updateControls() {
        val editing = !sending && !connecting
        previous.isEnabled = !sending
        submit.isEnabled = editing
        submit.alpha = if (editing) 1f else 0.65f
        submit.text = when {
            sending -> "Saving Wi-Fi…"
            connecting -> "Connecting…"
            else -> "Connect sensor"
        }
        ssid.isEnabled = editing
        password.isEnabled = editing
        scanWifiButton.isEnabled = editing
        useWifiButton.isEnabled = editing
        manualWifiButton.isEnabled = editing
    }

    private fun connect() {
        if (!hasSensorCode || sending || connecting) return
        val manualIp = manualReceiver?.takeIf { it.first == ssid.text.toString() }?.second
        val manual = manualIp?.let { setupNetwork() }
        val ip = validateTrainingNetwork(if (manual == null) trainingAddress() else manualIp) ?: return
        WindowCompat.getInsetsController(window, window.decorView).hide(WindowInsetsCompat.Type.ime())
        when {
            manual != null -> send(manual, ip)
            Build.VERSION.SDK_INT >= 29 -> connectAutomatically(ip)
            else -> openManualWifi(ip)
        }
    }

    private fun validateTrainingNetwork(ip: String?): String? {
        val udpPort = port
        val error = when {
            udpPort == null || udpPort !in 1024..65535 -> "Sensor Lab's receiver configuration is unavailable."
            ip == null -> "Connect your phone to the training Wi-Fi and try again."
            ssid.text.toString().toByteArray().size !in 1..32 -> "Enter the training Wi-Fi name."
            password.text.toString().toByteArray().size !in 8..63 -> "Enter the training Wi-Fi password."
            else -> return ip
        }
        showStatus(error, Palette.STRIKE)
        return null
    }

    private fun openManualWifi(ip: String) {
        manualReceiver = ssid.text.toString() to ip
        showStatus("Join the temporary Wi-Fi shown on the sensor, then return and tap Connect sensor.")
        startActivity(Intent(Settings.ACTION_WIFI_SETTINGS))
    }

    private fun setupField(hint: String) = field(hint).apply {
        background = StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), rounded(Palette.SURFACE_HI, 16, Palette.ACCENT))
            addState(intArrayOf(), rounded(Palette.SURFACE_HI, 16, Palette.STROKE))
        }
    }

    private fun secret(hint: String) = setupField(hint).apply {
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        typeface = Typeface.DEFAULT
        isSaveEnabled = false
        importantForAutofill = android.view.View.IMPORTANT_FOR_AUTOFILL_NO
    }

    private fun acceptCode(text: String) {
        val parsed = runCatching { SensorPairingCrypto.key(text) }.getOrNull()
        if (parsed == null) {
            showStatus("Invalid sensor pairing code.", Palette.STRIKE)
            return
        }
        parsed.fill(0)
        if (SensorPairingCrypto.sensorId(text) == null) {
            showStatus("Update the sensor firmware to enable secure telemetry pairing.", Palette.STRIKE)
            return
        }
        if (pendingTelemetryCode != text.trim()) {
            pendingTelemetry?.fill(0)
            pendingTelemetry = null
            pendingTelemetryCode = null
        }
        code.setText(text)
        hasSensorCode = true
        render()
    }

    private fun wifiNetworks(): List<Network> = connectivity?.allNetworks.orEmpty().filter {
        val capabilities = connectivity?.getNetworkCapabilities(it)
        capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true &&
            !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
    }

    private fun trainingAddress(): String? {
        val networks = wifiNetworks()
        val active = connectivity?.activeNetwork
        val candidates = if (active in networks) listOfNotNull(active) else networks
        return candidates.flatMap { connectivity?.getLinkProperties(it)?.linkAddresses.orEmpty() }
            .mapNotNull { (it.address as? Inet4Address)?.hostAddress }
            .filter(::validIpv4).distinct().singleOrNull()
    }

    private fun prefillWifiName() {
        if (ssid.text.isEmpty()) currentWifiName()?.let(ssid::setText)
    }

    private fun useCurrentWifi() {
        val name = currentWifiName()
        if (name == null) {
            showStatus("Wi-Fi name unavailable. Enter it manually or scan a Wi-Fi QR code.", Palette.GOLD)
            return
        }
        if (ssid.text.isNotEmpty() && ssid.text.toString() != name) password.text.clear()
        ssid.setText(name)
        showStatus()
    }

    @Suppress("DEPRECATION") // Read the primary Wi-Fi before joining the sensor's temporary network.
    private fun currentWifiName(): String? {
        if (!canReadWifiName() || trainingAddress() == null) return null
        val info = applicationContext.getSystemService(WifiManager::class.java) ?: return null
        val ssid = try { info.connectionInfo?.ssid } catch (_: SecurityException) { null }
        // Android quotes UTF-8 names and returns bare hex for names this wizard cannot send.
        return ssid?.takeIf { it.startsWith('"') && it.endsWith('"') }?.removeSurrounding("\"")
            ?.takeIf { it.isNotEmpty() && it != SensorPairingCrypto.setupSsid(code.text.toString()) }
    }

    private fun setupNetwork(): Network? = wifiNetworks().singleOrNull {
        connectivity?.getLinkProperties(it)?.linkAddresses.orEmpty().any { address ->
            address.address is Inet4Address && address.address.hostAddress.orEmpty().startsWith("192.168.4.")
        }
    }

    private fun send(network: Network, ip: String) {
        val udpPort = checkNotNull(port)
        val key = runCatching { SensorPairingCrypto.key(code.text.toString()) }.getOrElse {
            releaseWifi()
            updateControls()
            showStatus("Scan or enter a valid pairing code.", Palette.STRIKE)
            return
        }
        val sensorId = SensorPairingCrypto.sensorId(code.text.toString())
        if (sensorId == null) {
            key.fill(0)
            releaseWifi()
            updateControls()
            showStatus("Secure sensor firmware is required.", Palette.STRIKE)
            return
        }
        val name = ssid.text.toString()
        val pass = password.text.toString()
        sending = true
        updateControls()
        showStatus("Keep this screen open while the sensor saves its Wi-Fi settings.")
        val telemetry = (pendingTelemetry ?: SecureImuWire.freshKey().also {
            pendingTelemetry = it
            pendingTelemetryCode = code.text.toString().trim()
        }).copyOf()
        worker.execute {
            val result = runCatching {
                val request = run {
                    // Preserve the active key until setup or live telemetry confirms the staged key.
                    SensorCredentialStore(this).stage(sensorId, telemetry)
                    val hex = telemetry.joinToString("") { "%02x".format(java.util.Locale.ROOT, it.toInt() and 255) }
                    val plain = listOf("ssid" to name, "password" to pass, "target" to ip, "port" to udpPort.toString(), "sensor_id" to sensorId, "telemetry_key" to hex)
                        .joinToString("&") { (k, v) -> "$k=" + URLEncoder.encode(v, "UTF-8") }.toByteArray(Charsets.UTF_8)
                    try { SensorPairingCrypto.encrypt(key, plain) } finally { plain.fill(0) }
                }
                val connection = network.openConnection(URL("http://192.168.4.1/save"), Proxy.NO_PROXY) as HttpURLConnection
                try {
                    connection.instanceFollowRedirects = false
                    connection.connectTimeout = 5000
                    connection.readTimeout = 5000
                    connection.requestMethod = "POST"
                    connection.doOutput = true
                    connection.setRequestProperty("Content-Type", "application/octet-stream")
                    connection.setFixedLengthStreamingMode(request.size)
                    connection.outputStream.use { it.write(request) }
                    check(connection.responseCode == 200) { "Sensor rejected the encrypted request." }
                    val reply = connection.inputStream.use { input ->
                        val data = ByteArray(31)
                        var used = 0
                        while (used < data.size) {
                            val n = input.read(data, used, data.size - used)
                            if (n < 0) break
                            used += n
                        }
                        data.copyOf(used)
                    }
                    check(SensorPairingCrypto.verifyReply(key, request, reply)) { "Sensor confirmation could not be authenticated." }
                    SensorCredentialStore(this).confirm(sensorId, telemetry)
                    CalibrationReferenceStore(this).remove(sensorId)
                } finally { connection.disconnect() }
            }
            telemetry.fill(0)
            key.fill(0)
            runOnUiThread {
                if (isDestroyed || isFinishing) return@runOnUiThread
                releaseWifi()
                sending = false
                updateControls()
                if (result.isSuccess) {
                    code.text.clear()
                    password.text.clear()
                    startActivity(Intent(this, SensorLabActivity::class.java)
                        .putExtra(SensorLabActivity.EXTRA_GUIDED, true)
                        .putExtra(SensorLabActivity.EXTRA_SENSOR_ID, sensorId)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                    finish()
                } else {
                    Log.w(TAG, "Sensor setup failed: " + result.exceptionOrNull()?.javaClass?.simpleName)
                    showStatus("Setup could not be confirmed. If the sensor restarted, rejoin your training Wi-Fi and check Sensor Lab. Otherwise, try Connect sensor again.", Palette.STRIKE)
                }
            }
        }
    }

    private fun validIpv4(text: String): Boolean {
        val parts = text.split('.')
        return parts.size == 4 && parts.all { it.matches(Regex("[0-9]{1,3}")) && it.toInt() in 0..255 } &&
            parts.first().toInt() in 1..223 && parts.first().toInt() != 127 &&
            !text.startsWith("169.254.") && !text.startsWith("192.168.4.")
    }

    override fun finish() {
        if (!sending) {
            releaseWifi()
            super.finish()
        }
    }

    override fun onDestroy() {
        releaseWifi()
        pendingTelemetry?.fill(0)
        pendingTelemetry = null
        pendingTelemetryCode = null
        code.text.clear()
        password.text.clear()
        worker.shutdown()
        super.onDestroy()
    }

    companion object { private const val TAG = "SensorPairing" }
}
