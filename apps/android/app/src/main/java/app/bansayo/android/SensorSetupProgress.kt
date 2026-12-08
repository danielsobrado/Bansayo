package app.bansayo.android

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout

internal val SENSOR_SETUP_STAGES = listOf("Scan", "Wi-Fi", "Mount", "Calibrate")
internal val SENSOR_CALIBRATION_STAGES = listOf("Sensor", "Mount", "Calibrate")

internal class SensorSetupProgress(context: Context) : LinearLayout(context) {
    init {
        orientation = VERTICAL
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    }

    fun show(stages: List<String>, current: Int) {
        contentDescription = "Step ${current + 1} of ${stages.size}, ${stages[current]}"
        removeAllViews()
        val segments = stages.mapIndexed { index, name ->
            val color = when {
                index == current -> Palette.ACCENT
                index < current -> Palette.alpha(Palette.ACCENT, 144)
                else -> Palette.STROKE
            }
            val line = View(context).apply {
                background = context.rounded(color, 2)
                layoutParams = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(4))
            }
            val caption = context.eyebrow(name, if (index == current) Palette.TEXT else Palette.MUTED)
            if (index == current) caption.typeface = Fonts.display
            context.column(line, caption, padding = 0, gap = 6)
        }
        add(context.row(*segments.toTypedArray()).apply {
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        }, 0)
    }
}
