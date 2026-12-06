package app.bansayo.android

import android.content.Intent
import app.bansayo.android.solo.PoseModel
import app.bansayo.android.solo.Stance
import android.os.Bundle
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import org.json.JSONObject

/**
 * Everything about connectivity, in one place (ADR-042): pairing with the engine (QR link
 * `bansayo://pair?host=&port=&token=` or typed), the connection test, the engine's devices and
 * USB camera exposure. Other screens link here when the connection is missing or failing.
 */
class SettingsActivity : ComponentActivity() {
    private val host by lazy { field("e.g. 192.168.1.20") }
    private val port by lazy { field("443", "443", number = true) }
    private val token by lazy { field("Pairing token").apply {
        inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
        isSaveEnabled = false
        importantForAutofill = android.view.View.IMPORTANT_FOR_AUTOFILL_NO
    } }
    private val state by lazy { pill("Not configured", Palette.MUTED) }
    private val status by lazy { label() }
    private val notice by lazy { Notice(this) }
    private val devices by lazy { LinearLayout(this).apply { orientation = LinearLayout.VERTICAL } }
    private val camera by lazy { spinner(emptyList()) }
    private val exposure by lazy { field("e.g. 0.004", number = true) }
    private val gain by lazy { field("Optional", number = true) }
    private val cameraMessage by lazy { Notice(this) }
    private var connectionAttempt = 0
    private val poseModel by lazy {
        choice(PoseModel.values().map { it.label }, PoseModel.load(this).ordinal) { PoseModel.save(this, PoseModel.values()[it]) }
    }
    private val stance by lazy {
        choice(Stance.values().map { it.label }, Stance.load(this).ordinal) { Stance.save(this, Stance.values()[it]) }
    }

    private fun choice(items: List<String>, current: Int, save: (Int) -> Unit) = spinner(items).apply {
        setSelection(current)
        onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: android.view.View?, position: Int, id: Long) = save(position)
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) = Unit
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        screen(
            scroll(
                column(
                    heading("Engine connection"),
                    card(
                        LinearLayout(this).apply {
                            gravity = android.view.Gravity.CENTER_VERTICAL
                            addView(title("Pair with your PC", 18f), LinearLayout.LayoutParams(0, -2, 1f))
                            addView(state)
                        },
                        label(
                            "Configure the desktop HTTPS endpoint, then scan its secure pairing QR. " +
                                "Alternatively enter the HTTPS hostname, port and token.",
                        ),
                        labelled("HTTPS hostname", host),
                        row(labelled("Port", port), labelled("Token", token)),
                        primaryButton("Test and save connection") { connect() },
                        status,
                    ),
                    notice,
                    card(
                        eyebrow("Network", Palette.GOLD),
                        label(
                            "HTTPS/WSS and a trusted certificate are required. Unencrypted desktop pairing is blocked.",
                        ),
                        padding = 16, gap = 6,
                    ),
                    heading("Engine devices"),
                    devices,
                    button("Refresh devices") { refreshDevices() },
                    heading("USB camera exposure"),
                    card(
                        labelled("Camera", camera),
                        row(labelled("Exposure, s", exposure), labelled("Gain", gain)),
                        button("Apply camera settings") { cameraSettings() },
                        cameraMessage,
                    ),
                    heading("Solo training"),
                    card(
                        labelled("Pose model", poseModel),
                        labelled("Stance (jab = lead hand)", stance),
                        label("Runs on the phone. Accurate tracks crossing legs better at a lower frame rate. " +
                            "Applies the next time Solo training opens or returns to the screen."),
                    ),
                ),
            ),
            title = "Settings",
            settingsAction = false,
            tab = Tab.SETTINGS,
        )
        status.visibility = android.view.View.GONE
        showDevices(null)
        Connection.load(this)?.let { show(it) }
        if (!handle(intent)) Connection.load(this)?.let { connect() }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    /** A pairing link from the desktop's QR code: fill in, save and test. */
    private fun handle(intent: Intent?): Boolean {
        val uri = intent?.data ?: return false
        intent.data = null
        val c = Connection.fromPairingUri(uri)
        if (c == null) {
            notice.show("Invalid or insecure pairing link. Configure a trusted HTTPS endpoint on the desktop.", settings = false)
            return true
        }
        connectionAttempt++
        show(c)
        state.setPill("Confirm pairing", Palette.GOLD)
        notice.show("Verify the HTTPS hostname before tapping Test and save connection.", settings = false, tone = Palette.GOLD)
        return true
    }

    private fun show(c: Connection) {
        host.setText(c.host)
        port.setText(c.port.toString())
        token.setText(c.token)
    }

    private fun connect() {
        val h = host.text.toString().trim()
        val p = port.text.toString().trim().toIntOrNull()
        if (h.isEmpty() || p == null) {
            notice.show("Enter the PC address and port.", settings = false, tone = Palette.GOLD)
            return
        }
        val c = Connection.validated(h, p, token.text.toString().trim()) ?: run {
            notice.show("Invalid PC address, port or token.", settings = false, tone = Palette.GOLD)
            return
        }
        val attempt = ++connectionAttempt
        state.setPill("Connecting", Palette.GOLD)
        notice.show(null)
        status.text = ""
        Engine.call(this, c, "GET", "state") { data, error ->
            if (attempt != connectionAttempt) return@call
            if (error != null || data !is JSONObject) {
                state.setPill("Offline", Palette.STRIKE)
                notice.show(error ?: "Invalid engine state", settings = false, tone = Palette.STRIKE)
                showDevices(null)
                return@call
            }
            val s = data
            if (runCatching { Connection.save(this, c) }.isFailure) {
                state.setPill("Not saved", Palette.STRIKE)
                notice.show("The encrypted credential could not be saved. Pair again.", settings = false)
                return@call
            }
            state.setPill("Connected", Palette.OK)
            val phones = Engine.networkCameras(s).joinToString { Engine.id(it) }
            status.text = buildString {
                append("Engine ").append(s?.optJSONObject("engine")?.optString("state") ?: "?").append(" at $h:$p.\n")
                append(
                    if (phones.isEmpty()) "No phone camera slot is configured on the engine (network: true)."
                    else "Phone camera slots: $phones.",
                )
            }
            status.visibility = android.view.View.VISIBLE
            showDevices(s)
        }
    }

    private fun refreshDevices() {
        val c = Connection.load(this) ?: return notice.show("Save a connection first.", settings = false, tone = Palette.GOLD)
        Engine.call(this, c, "GET", "state") { data, error ->
            notice.show(error, settings = false, tone = Palette.STRIKE)
            showDevices(data as? JSONObject)
        }
    }

    private fun showDevices(state: JSONObject?) {
        devices.removeAllViews()
        val list = Engine.devices(state)
        if (list.isEmpty()) devices.add(label(if (state == null) "Connect to see the engine's devices." else "No devices."), 0)
        list.forEachIndexed { i, d -> devices.add(deviceRow(d), if (i == 0) 0 else 8) }
        camera.setItems(
            Engine.cameras(state).filter { it.getJSONObject("descriptor").optString("transport") == "usb" }.map { Engine.id(it) },
        )
    }

    private fun deviceRow(d: JSONObject): LinearLayout {
        val st = d.optString("state")
        val color = when (st) {
            "tracking", "streaming", "ready" -> Palette.OK
            "error", "lost", "offline" -> Palette.STRIKE
            else -> Palette.GOLD
        }
        val hz = d.optJSONObject("stream")?.optDouble("measured_rate_hz") ?: 0.0
        val exposureText = d.optJSONObject("camera_settings")?.let { s ->
            if (s.isNull("exposure_s")) "" else " · exposure %.4f s".format(s.optDouble("exposure_s"))
        }.orEmpty()
        val reasons = d.optJSONArray("reasons")?.let { r ->
            (0 until r.length()).joinToString("; ") { r.getJSONObject(it).optString("message") }
        }.orEmpty()
        val head = LinearLayout(this).apply {
            addView(title(Engine.id(d), 17f), LinearLayout.LayoutParams(0, -2, 1f))
            addView(pill(st.ifEmpty { "unknown" }, color))
        }
        val meta = TextView(this).apply {
            text = "%.1f Hz".format(hz) + exposureText
            typeface = Fonts.mono
            textSize = 13f
            setTextColor(Palette.MUTED)
        }
        return card(head, meta, padding = 14, gap = 6).apply {
            if (reasons.isNotEmpty()) add(label(reasons), 4)
        }
    }

    private fun cameraSettings() {
        val c = Connection.load(this) ?: return cameraMessage.show("Save a connection first.", settings = false)
        val id = camera.selected() ?: return cameraMessage.show("No USB camera on the engine.", settings = false, tone = Palette.GOLD)
        val body = JSONObject()
        exposure.text.toString().toDoubleOrNull()?.let { body.put("exposure_s", it) }
        gain.text.toString().toDoubleOrNull()?.let { body.put("gain", it) }
        Engine.call(this, c, "PUT", "cameras/$id/settings", body) { data, e ->
            val s = (data as? JSONObject)?.optJSONObject("camera_settings")
            cameraMessage.show(
                e ?: s?.let { "In effect: exposure ${it.opt("exposure_s")} s, gain ${it.opt("gain")}" },
                settings = false,
                tone = if (e != null) Palette.STRIKE else Palette.OK,
            )
            refreshDevices()
        }
    }
}
