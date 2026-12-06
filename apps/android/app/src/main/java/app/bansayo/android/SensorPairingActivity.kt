package app.bansayo.android

import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.view.WindowManager
import androidx.activity.ComponentActivity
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
    private val target by lazy { field("Receiver IPv4") }
    private val port by lazy { field("UDP port", number = true) }
    private val status by lazy { label("Scan the QR code displayed by the sensor.") }
    private val submit by lazy { primaryButton("Send encrypted setup") { send() } }
    private val scanner = registerForActivityResult(ScanContract()) { result ->
        result.contents?.let(::acceptCode)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val config = runCatching { assets.open("sensor-lab.yaml").use { LabConfig.load(it) } }.getOrNull()
        port.setText(config?.port?.toString().orEmpty())
        trainingAddress()?.let(target::setText)
        screen(scroll(column(
            heading("1 · Scan sensor QR"),
            label("Tap Wi-Fi setup on Mosaico. Its one-time code expires after five minutes."),
            button("Scan QR code") { scanner.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setBeepEnabled(false)) },
            labelled("Code (or paste pairing link)", code),
            heading("2 · Training network"),
            label("Enter the normal training Wi-Fi credentials before joining the sensor network. The receiver address is suggested from your current Wi-Fi."),
            labelled("Wi-Fi name", ssid), labelled("Wi-Fi password", password),
            row(labelled("Receiver IPv4", target), labelled("UDP port", port)),
            heading("3 · Join sensor setup Wi-Fi"),
            label("Use the temporary Wi-Fi name and password on the sensor display. Return here without closing the app."),
            button("Open Wi-Fi settings") { startActivity(Intent(Settings.ACTION_WIFI_SETTINGS)) },
            submit, status,
            label("Setup is encrypted and authenticated using the displayed code. Training UDP itself is not yet encrypted; use a trusted private network."),
        )), title = "Pair sensor", settingsAction = false)
        intent.data?.toString()?.let(::acceptCode)
        intent.data = null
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
        status.text = "Code accepted. Complete the network settings."
    }

    private fun wifiNetworks(): List<Network> = connectivity?.allNetworks.orEmpty().filter {
        val capabilities = connectivity?.getNetworkCapabilities(it)
        capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true &&
            !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
    }

    private fun trainingAddress(): String? = wifiNetworks().flatMap {
        connectivity?.getLinkProperties(it)?.linkAddresses.orEmpty()
    }.mapNotNull { it.address as? Inet4Address }.firstOrNull {
        !it.isLoopbackAddress && !it.hostAddress.orEmpty().startsWith("192.168.4.")
    }?.hostAddress

    private fun setupNetwork(): Network? = wifiNetworks().firstOrNull {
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
        submit.isEnabled = false
        status.text = "Sending encrypted setup…"
        worker.execute {
            val result = runCatching {
                val plain = listOf("ssid" to name, "password" to pass, "target" to ip, "port" to udpPort.toString())
                    .joinToString("&") { (k, v) -> "$k=" + URLEncoder.encode(v, "UTF-8") }.toByteArray(Charsets.UTF_8)
                val request = try { SensorPairingCrypto.encrypt(key, plain) } finally { plain.fill(0) }
                val connection = network.openConnection(URL("http://192.168.4.1/save")) as HttpURLConnection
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
                submit.isEnabled = true
                if (result.isSuccess) {
                    code.text.clear()
                    password.text.clear()
                    startActivity(Intent(this, SensorLabActivity::class.java)
                        .putExtra(SensorLabActivity.EXTRA_GUIDED, true)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                    finish()
                } else status.text = "Setup not confirmed. Check the sensor and retry with a fresh code if needed."
            }
        }
    }

    private fun validIpv4(text: String): Boolean {
        val parts = text.split('.')
        return parts.size == 4 && parts.all { it.matches(Regex("[0-9]{1,3}")) && it.toInt() in 0..255 } &&
            parts.first().toInt() in 1..223 && parts.first().toInt() != 127 && !text.startsWith("192.168.4.")
    }

    override fun onDestroy() {
        code.text.clear()
        password.text.clear()
        worker.shutdown()
        super.onDestroy()
    }
}
