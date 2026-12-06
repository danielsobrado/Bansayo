package app.bansayo.android

import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.view.WindowManager
import android.view.View
import com.google.zxing.BarcodeFormat
import com.google.zxing.Result
import com.google.zxing.client.result.ResultParser
import com.google.zxing.client.result.WifiParsedResult
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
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
    private val code by lazy { secret("Pairing code or link") }
    private val ssid by lazy { field("Training Wi-Fi name") }
    private val password by lazy { secret("Training Wi-Fi password") }
    private val codeField by lazy { labelled("Or paste pairing link", code) }
    private val ssidField by lazy { labelled("Wi-Fi name", ssid) }
    private val passwordField by lazy { labelled("Wi-Fi password", password) }
    private val target by lazy { field("Receiver IPv4") }
    private val port by lazy { field("UDP port", number = true) }
    private val status by lazy { label("Scan the QR code displayed by the sensor.") }
    private val submit by lazy { primaryButton("Next") { advance() } }
    private val previous by lazy { button("Back") { if (!sending && step > 0) { step--; render() } } }
    private val stage by lazy { column(padding = 0) }
    private val stepTitle by lazy { title("", 22f) }
    private var step = 0
    private var sending = false
    private val sensorScanner = registerForActivityResult(ScanContract()) { result ->
        if (step == 0 && !sending) result.contents?.let(::acceptCode)
    }
    private val wifiScanner = registerForActivityResult(ScanContract()) { result ->
        if (step == 1 && !sending) result.contents?.let(::acceptWifi)
    }
    private val stop by lazy { button("Stop setup") { finish() } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val config = runCatching { assets.open("sensor-lab.yaml").use { LabConfig.load(it) } }.getOrNull()
        port.setText(config?.port?.toString().orEmpty())
        if (config == null) Log.e(TAG, "Invalid sensor lab configuration")
        trainingAddress()?.let(target::setText)
        screen(scroll(column(stepTitle, stage, status, row(previous, submit),
            stop)), title = "Sensor setup", settingsAction = false)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (sending) return
                if (step > 0) { step--; render() } else finish()
            }
        })
        render()
        intent.data?.toString()?.let(::acceptCode)
        intent.data = null
    }

    private fun scan(wifi: Boolean) {
        val options = ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setBeepEnabled(false)
        if (wifi) wifiScanner.launch(options) else sensorScanner.launch(options)
    }

    private fun acceptWifi(text: String) {
        val parsed = ResultParser.parseResult(Result(text, null, null, BarcodeFormat.QR_CODE)) as? WifiParsedResult
        if (parsed == null || parsed.networkEncryption != "WPA" || parsed.ssid.isNullOrBlank() || parsed.password.isNullOrBlank()) {
            status.text = "Scan a password-protected Wi-Fi sharing QR code."; return
        }
        ssid.setText(parsed.ssid)
        password.setText(parsed.password)
        status.text = "Training network details captured."
    }

    private fun render() {
        stage.removeAllViews()
        status.text = ""
        stepTitle.text = when (step) {
            0 -> "1 of 3 · Scan sensor"
            1 -> "2 of 3 · Training network"
            else -> "3 of 3 · Connect"
        }
        when (step) {
            0 -> {
                stage.addView(label("Tap Wi-Fi setup on the sensor, then scan its QR code."))
                stage.addView(primaryButton("Scan sensor QR") { scan(false) })
                stage.addView(codeField)
            }
            1 -> {
                stage.addView(label("Stay on your training Wi-Fi. Scan its Wi-Fi sharing QR code or enter its details once."))
                stage.addView(primaryButton("Scan Wi-Fi QR") { scan(true) })
                stage.addView(ssidField)
                stage.addView(passwordField)
                stage.addView(button("Wi-Fi settings") { startActivity(Intent(Settings.ACTION_WIFI_SETTINGS)) })
                stage.addView(label("The receiver address and port are detected automatically."))
            }
            2 -> {
                stage.addView(label("Join the temporary network shown on the sensor. Return here and tap Connect to send encrypted settings."))
                stage.addView(button("Open Wi-Fi settings") { startActivity(Intent(Settings.ACTION_WIFI_SETTINGS)) })
                stage.addView(label("Setup is encrypted. Training UDP itself is not yet encrypted; use a trusted private network."))
            }
        }
        previous.visibility = if (step == 0) View.INVISIBLE else View.VISIBLE
        previous.isEnabled = !sending
        stop.isEnabled = !sending
        submit.isEnabled = !sending
        submit.text = if (step == 2) "Connect" else "Next"
    }

    private fun advance() {
        if (sending) return
        when (step) {
            0 -> acceptCode(code.text.toString())
            1 -> {
                val ip = trainingAddress()
                if (ip == null || !validIpv4(ip) || ssid.text.toString().toByteArray().size !in 1..32 ||
                    password.text.toString().toByteArray().size !in 8..63 || (port.text.toString().toIntOrNull() ?: 0) !in 1024..65535) {
                    status.text = "Connect to your training Wi-Fi and scan or enter its details first."; return
                }
                target.setText(ip)
                step = 2
                render()
            }
            2 -> send()
        }
    }

    private fun secret(hint: String) = field(hint).apply {
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        isSaveEnabled = false
        importantForAutofill = android.view.View.IMPORTANT_FOR_AUTOFILL_NO
    }

    private fun acceptCode(text: String) {
        val parsed = runCatching { SensorPairingCrypto.key(text) }.getOrNull()
        if (parsed == null) { status.text = "Invalid sensor pairing code."; return }
        parsed.fill(0)
        code.setText(text)
        step = 1
        render()
        status.text = "Code accepted."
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

    private fun setupNetwork(): Network? = wifiNetworks().singleOrNull {
        connectivity?.getLinkProperties(it)?.linkAddresses.orEmpty().any { address ->
            address.address is Inet4Address && address.address.hostAddress.orEmpty().startsWith("192.168.4.")
        }
    }

    private fun send() {
        val key = runCatching { SensorPairingCrypto.key(code.text.toString()) }.getOrElse {
            status.text = "Scan or enter a valid pairing code."; return
        }
        val network = setupNetwork()
        val name = ssid.text.toString()
        val pass = password.text.toString()
        val ip = target.text.toString().trim()
        val udpPort = port.text.toString().toIntOrNull()
        if (network == null || name.toByteArray().size !in 1..32 || pass.toByteArray().size !in 8..63 ||
            !validIpv4(ip) || udpPort == null || udpPort !in 1024..65535) {
            key.fill(0)
            status.text = "Check Wi-Fi credentials, receiver IPv4 and port; join the sensor setup Wi-Fi first."
            return
        }
        sending = true
        submit.isEnabled = false
        previous.isEnabled = false
        stop.isEnabled = false
        status.text = "Sending encrypted setup… Please keep this screen open."
        worker.execute {
            val result = runCatching {
                val plain = listOf("ssid" to name, "password" to pass, "target" to ip, "port" to udpPort.toString())
                    .joinToString("&") { (k, v) -> "$k=" + URLEncoder.encode(v, "UTF-8") }.toByteArray(Charsets.UTF_8)
                val request = try { SensorPairingCrypto.encrypt(key, plain) } finally { plain.fill(0) }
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
                } finally { connection.disconnect() }
            }
            key.fill(0)
            runOnUiThread {
                if (isDestroyed || isFinishing) return@runOnUiThread
                sending = false
                submit.isEnabled = true
                previous.isEnabled = true
                stop.isEnabled = true
                if (result.isSuccess) {
                    code.text.clear()
                    password.text.clear()
                    startActivity(Intent(this, SensorLabActivity::class.java)
                        .putExtra(SensorLabActivity.EXTRA_GUIDED, true)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                    finish()
                } else {
                    Log.w(TAG, "Sensor setup failed: " + result.exceptionOrNull()?.javaClass?.simpleName)
                    status.text = "Setup not confirmed. Check the sensor and retry with a fresh code if needed."
                }
            }
        }
    }

    private fun validIpv4(text: String): Boolean {
        val parts = text.split('.')
        return parts.size == 4 && parts.all { it.matches(Regex("[0-9]{1,3}")) && it.toInt() in 0..255 } &&
            parts.first().toInt() in 1..223 && parts.first().toInt() != 127 && !text.startsWith("192.168.4.")
    }

    override fun finish() {
        if (!sending) super.finish()
    }

    override fun onDestroy() {
        code.text.clear()
        password.text.clear()
        worker.shutdown()
        super.onDestroy()
    }

    companion object { private const val TAG = "SensorPairing" }
}
