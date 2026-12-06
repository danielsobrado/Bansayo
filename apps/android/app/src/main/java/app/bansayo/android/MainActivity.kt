package app.bansayo.android

import android.content.Intent
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import org.json.JSONObject

/**
 * Home (ADR-042): a hero pose, the engine's connection state, and the four ways to use the phone.
 * Connectivity is configured only in [SettingsActivity]; this screen links there when it is
 * missing or failing.
 */
class MainActivity : ComponentActivity() {
    private val state by lazy { pill("Checking", Palette.GOLD) }
    private val summary by lazy { label().apply { setTextIsSelectable(false) } }
    private val notice by lazy { Notice(this) }
    private var check = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Pairing links used to open this screen; Settings owns them now.
        intent?.let(::routePairing)
        // Fits one phone screen; the scroll is only a fallback for large fonts or small displays.
        screen(
            scroll(
                column(
                    header(),
                    hero(),
                    heading("Tools"),
                    row(
                        tile(R.drawable.ic_settings, "Sensor Lab", "No PC", Palette.OK, SensorLabActivity::class.java),
                        tile(R.drawable.ic_camera, "Camera", "Needs PC", Palette.ACCENT, CameraActivity::class.java),
                        tile(R.drawable.ic_admin, "Coach", "Needs PC", Palette.ACCENT_DEEP, AdminActivity::class.java),
                    ),
                    heading("With your PC"),
                    banner(),
                    notice,
                    gap = 10,
                ),
            ),
            tab = Tab.HOME,
        )
    }

    /** Blue gradient status strip, like the reference's energy summary card. */
    private fun banner() = LinearLayout(this).apply {
        setOnClickListener { openSettings() }
        contentDescription = "Pose engine connection settings"
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(12), dp(12), dp(12), dp(12))
        background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Palette.ACCENT, Palette.ACCENT_DEEP)).apply { cornerRadius = dp(26).toFloat() }
        lift(6)
        addView(FrameLayout(context).apply {
            background = rounded(Palette.alpha(android.graphics.Color.WHITE, 50), 22)
            addView(iconView(R.drawable.ic_viewer, android.graphics.Color.WHITE, 22), FrameLayout.LayoutParams(dp(22), dp(22), Gravity.CENTER))
        }, LinearLayout.LayoutParams(dp(40), dp(40)))
        addView(column(
            title("Pose engine", 16f).apply { setTextColor(android.graphics.Color.WHITE) },
            summary.apply { textSize = 13f; maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END; setTextColor(Palette.alpha(android.graphics.Color.WHITE, 210)) },
            padding = 0, gap = 2,
        ).apply { setPadding(dp(12), 0, dp(8), 0) }, LinearLayout.LayoutParams(0, -2, 1f))
        // The chip keeps its state color, so it sits on white to stay readable on the blue.
        addView(frame(state).apply { background = rounded(android.graphics.Color.WHITE, 50) })
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        routePairing(intent)
    }

    private fun routePairing(intent: Intent) {
        val uri = intent.data ?: return
        intent.data = null
        if (uri.scheme != "bansayo") return
        val target = when (uri.host) {
            "sensor-pair" -> SensorPairingActivity::class.java
            "pair" -> SettingsActivity::class.java
            else -> return
        }
        startActivity(Intent(this, target).setData(uri))
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    private fun header() = column(
        eyebrow("Bansayo · martial arts motion AI", Palette.MUTED),
        title("Ready to train?", 26f),
        padding = 0, gap = 2,
    ).apply { setPadding(dp(4), dp(8), 0, 0) }

    /** The standalone path: phone camera + on-device pose tracking, no PC or pairing. */
    private fun hero() = LinearLayout(this).apply {
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(12), dp(12), dp(14), dp(12))
        background = rounded(Palette.SURFACE, 24)
        lift()
        addView(FrameLayout(context).apply {
            background = rounded(Palette.SURFACE_HI, 18)
            addView(SkeletonView(context).apply {
                setLandmarks(SkeletonView.SIDE_KICK, 560 to 460, "coco17.body")
                strikeBones = SkeletonView.KICK_BONES
            }, FrameLayout.LayoutParams(-1, -1))
            post { roundCorners(dp(18).toFloat()) }
        }, LinearLayout.LayoutParams(dp(118), dp(150)))
        addView(column(
            pill("No PC needed", Palette.OK).apply { layoutParams = LinearLayout.LayoutParams(-2, -2) },
            title("Solo training", 20f),
            TextView(context).apply {
                text = "Front kicks, counted on-device"
                textSize = 13f
                setTextColor(Palette.MUTED)
            },
            primaryButton("Start") { startActivity(Intent(context, SoloTrainingActivity::class.java)) },
            padding = 0, gap = 6,
        ).apply { setPadding(dp(14), 0, 0, 0) }, LinearLayout.LayoutParams(0, -2, 1f))
    }

    /** Compact icon tile; [badge] says whether it needs the PC. */
    private fun tile(icon: Int, name: String, badge: String, color: Int, target: Class<*>) =
        column(
            FrameLayout(this).apply {
                background = rounded(Palette.alpha(color, 36), 14)
                addView(iconView(icon, color), FrameLayout.LayoutParams(dp(22), dp(22), Gravity.CENTER))
                layoutParams = LinearLayout.LayoutParams(dp(42), dp(42))
            },
            title(name, 14f).apply { maxLines = 1 },
            TextView(this).apply {
                text = badge
                textSize = 11f
                setTextColor(if (badge == "No PC") Palette.OK else Palette.MUTED)
            },
            padding = 12, gap = 6,
        ).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            background = android.graphics.drawable.RippleDrawable(
                android.content.res.ColorStateList.valueOf(Palette.alpha(color, 70)),
                rounded(Palette.SURFACE, 22),
                null,
            )
            lift(4)
            isClickable = true
            contentDescription = "$name, $badge"
            setOnClickListener { open(name, target) }
        }

    private fun open(name: String, target: Class<*>) {
        if (target != SoloTrainingActivity::class.java && target != SensorLabActivity::class.java && Connection.load(this) == null) {
            notice.show("Connect to your engine first to use $name.", settings = true, tone = Palette.GOLD)
        } else {
            startActivity(Intent(this, target))
        }
    }

    private fun refresh() {
        val c = Connection.load(this)
        if (c == null) {
            state.setPill("Not paired", Palette.MUTED)
            summary.text = "Optional · stream and coach"
            notice.show(null)
            return
        }
        val request = ++check
        state.setPill("Checking", Palette.GOLD)
        Engine.call(this, c, "GET", "state") { data, error ->
            if (request != check || isFinishing) return@call
            if (error != null) {
                state.setPill("Offline", Palette.STRIKE)
                summary.text = "${c.host}:${c.port}"
                notice.show(error, settings = true)
                return@call
            }
            val s = data as? JSONObject
            val cams = Engine.cameras(s).size
            state.setPill("Engine online", Palette.OK)
            summary.text = "$cams camera${if (cams == 1) "" else "s"} · ${s?.optJSONObject("athlete")?.optString("display_name") ?: "no athlete"}"
            notice.show(null)
        }
    }
}
