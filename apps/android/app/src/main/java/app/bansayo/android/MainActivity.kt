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
        if (intent?.data != null) startActivity(Intent(this, SettingsActivity::class.java).setData(intent.data))
        val modes = scroll(
                column(
                    header(),
                    banner(),
                    notice,
                    hero(),
                    heading("Choose a mode"),
                    row(
                        tile(R.drawable.ic_train, "Solo training", "Offline front kicks · left / right", Palette.OK, SoloTrainingActivity::class.java),
                        tile(R.drawable.ic_settings, "Sensor Lab", "Offline Wi-Fi sensor setup and diagnostics", Palette.ACCENT, SensorLabActivity::class.java),
                    ),
                    row(
                        tile(R.drawable.ic_camera, "Camera", "Stream this camera to the pose engine", Palette.ACCENT, CameraActivity::class.java),
                        tile(R.drawable.ic_viewer, "Live view", "Skeleton, reps, phases and cues", Palette.STRIKE, ViewerActivity::class.java),
                    ),
                    row(
                        tile(R.drawable.ic_train, "Train", "Sessions, history and review", Palette.GOLD, TrainingHistoryActivity::class.java),
                        tile(R.drawable.ic_admin, "Coach", "Athletes, plans and session control", Palette.ACCENT_DEEP, AdminActivity::class.java),
                    ),
                ).apply { setPadding(paddingLeft, paddingTop, paddingRight, dp(112)) }, // clear of the floating menu
            )
        screen(
            FrameLayout(this).apply {
                addView(modes)
                addView(menu(), FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM).apply { setMargins(dp(20), 0, dp(20), dp(16)) })
            },
        )
    }

    /** Floating pill menu: the current screen is a blue pill with its name, the rest are round icons. */
    private fun menu() = LinearLayout(this).apply {
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(8), dp(8), dp(8), dp(8))
        background = rounded(Palette.SURFACE, 40)
        lift(8)
        addView(LinearLayout(context).apply {
            gravity = Gravity.CENTER
            setPadding(dp(14), 0, dp(18), 0)
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Palette.ACCENT, Palette.ACCENT_DEEP)).apply { cornerRadius = dp(28).toFloat() }
            addView(iconView(R.drawable.ic_train, android.graphics.Color.WHITE, 20))
            addView(TextView(context).apply { text = "Home"; textSize = 14f; typeface = Fonts.display; setTextColor(android.graphics.Color.WHITE); setPadding(dp(8), 0, 0, 0) })
        }, LinearLayout.LayoutParams(-2, dp(52)))
        listOf(
            Triple(R.drawable.ic_viewer, "Live view") { open("Live view", ViewerActivity::class.java) },
            Triple(R.drawable.ic_camera, "Camera") { open("Camera", CameraActivity::class.java) },
            Triple(R.drawable.ic_settings, "Connection settings") { openSettings() },
        ).forEach { (res, name, go) ->
            addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
            addView(android.widget.ImageButton(context).apply {
                setImageDrawable(icon(res, Palette.MUTED))
                contentDescription = name
                background = android.graphics.drawable.RippleDrawable(
                    android.content.res.ColorStateList.valueOf(Palette.alpha(Palette.ACCENT, 60)), rounded(Palette.SURFACE_HI, 26), null,
                )
                setOnClickListener { go() }
            }, LinearLayout.LayoutParams(dp(52), dp(52)))
        }
    }

    /** Blue gradient status strip, like the reference's energy summary card. */
    private fun banner() = LinearLayout(this).apply {
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(14), dp(14), dp(14), dp(14))
        background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Palette.ACCENT, Palette.ACCENT_DEEP)).apply { cornerRadius = dp(26).toFloat() }
        lift(6)
        addView(FrameLayout(context).apply {
            background = rounded(Palette.alpha(android.graphics.Color.WHITE, 50), 22)
            addView(iconView(R.drawable.ic_viewer, android.graphics.Color.WHITE, 22), FrameLayout.LayoutParams(dp(22), dp(22), Gravity.CENTER))
        }, LinearLayout.LayoutParams(dp(44), dp(44)))
        addView(column(
            title("Pose engine", 17f).apply { setTextColor(android.graphics.Color.WHITE) },
            summary.apply { textSize = 13f; setTextColor(Palette.alpha(android.graphics.Color.WHITE, 210)) },
            padding = 0, gap = 2,
        ).apply { setPadding(dp(12), 0, dp(8), 0) }, LinearLayout.LayoutParams(0, -2, 1f))
        // The chip keeps its state color, so it sits on white to stay readable on the blue.
        addView(frame(state).apply { background = rounded(android.graphics.Color.WHITE, 50) })
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.data != null) startActivity(Intent(this, SettingsActivity::class.java).setData(intent.data))
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    private fun header() = LinearLayout(this).apply {
        gravity = Gravity.CENTER_VERTICAL
        addView(
            column(
                eyebrow("Bansayo · martial arts motion AI", Palette.MUTED),
                TextView(context).apply {
                    text = "Ready to train?\nEvery strike, tracked."
                    textSize = 26f
                    setLineSpacing(0f, 1.05f)
                    typeface = Fonts.display
                    setTextColor(Palette.TEXT)
                },
                padding = 0, gap = 4,
            ),
            LinearLayout.LayoutParams(0, -2, 1f),
        )
        addView(iconButton(R.drawable.ic_settings, "Connection settings") { openSettings() })
    }

    private fun hero(): View {
        val pose = SkeletonView(this).apply {
            setLandmarks(SkeletonView.SIDE_KICK, 560 to 460, "coco17.body")
            strikeBones = SkeletonView.KICK_BONES
        }
        val shade = View(this).apply {
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                intArrayOf(0, 0, Palette.alpha(Palette.SURFACE, 235)),
            )
        }
        val text = column(
            eyebrow("Side kick · live skeleton", Palette.MUTED),
            title("Pose tracking", 20f),
            padding = 18, gap = 2,
        )
        return FrameLayout(this).apply {
            background = rounded(Palette.SURFACE, 24)
            lift()
            addView(pose, FrameLayout.LayoutParams(-1, dp(200)))
            addView(shade, FrameLayout.LayoutParams(-1, -1))
            addView(text, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
            layoutParams = LinearLayout.LayoutParams(-1, dp(250))
            post { roundCorners(dp(24).toFloat()) }
        }
    }

    private fun tile(icon: Int, name: String, about: String, color: Int, target: Class<*>) =
        column(
            FrameLayout(this).apply {
                background = rounded(Palette.alpha(color, 36), 14)
                addView(iconView(icon, color), FrameLayout.LayoutParams(dp(24), dp(24), Gravity.CENTER))
                layoutParams = LinearLayout.LayoutParams(dp(44), dp(44))
            },
            title(name, 18f),
            TextView(this).apply {
                text = about
                textSize = 13f
                setTextColor(Palette.MUTED)
                minLines = 2
            },
            padding = 16, gap = 10,
        ).apply {
            background = android.graphics.drawable.RippleDrawable(
                android.content.res.ColorStateList.valueOf(Palette.alpha(color, 70)),
                rounded(Palette.SURFACE, 24),
                null,
            )
            lift()
            isClickable = true
            contentDescription = "$name: $about"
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
            state.setPill("Not paired", Palette.GOLD)
            summary.text = "Pair your PC for live modes"
            notice.show("Solo training and Sensor Lab work offline. Pair your PC to use engine modes.", settings = true, tone = Palette.GOLD)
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
