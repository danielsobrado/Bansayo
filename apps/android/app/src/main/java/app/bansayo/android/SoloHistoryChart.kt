package app.bansayo.android

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.view.View
import app.bansayo.android.solo.Leg
import java.util.Locale

internal data class SoloChartPoint(val x: Double, val y: Double, val leg: Leg)

internal class SoloHistoryChart(
    context: Context,
    private val points: List<SoloChartPoint>,
    private val xMax: Double,
    private val step: Boolean = false,
    private val fixedMax: Double? = null,
) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val values = points.filter { it.x.isFinite() && it.y.isFinite() && it.x >= 0 && it.y >= 0 }
    private val yMax = maxOf(fixedMax ?: 0.0, values.maxOfOrNull { it.y } ?: 0.0).takeIf { it > 0 } ?: 1.0

    init {
        layoutParams = android.widget.LinearLayout.LayoutParams(
            android.view.ViewGroup.LayoutParams.MATCH_PARENT, context.dp(160))
        contentDescription = if (values.isEmpty()) "No chart data" else "Left and right series. Maximum " +
            String.format(Locale.ROOT, "%.2f", yMax) + ", " + values.size + " observations."
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val l = context.dp(48).toFloat()
        val r = width - context.dp(12).toFloat()
        val top = context.dp(14).toFloat()
        val bottom = height - context.dp(24).toFloat()
        if (r <= l || bottom <= top) return
        fun px(x: Double) = l + (r - l) * (x / xMax.coerceAtLeast(1.0)).coerceIn(0.0, 1.0).toFloat()
        fun py(y: Double) = bottom - (bottom - top) * (y / yMax).coerceIn(0.0, 1.0).toFloat()
        paint.textSize = 11 * resources.displayMetrics.scaledDensity
        paint.strokeWidth = context.dp(1).toFloat()
        for (i in 0..4) {
            val y = yMax * i / 4
            paint.color = Palette.STROKE
            canvas.drawLine(l, py(y), r, py(y), paint)
            paint.color = Palette.MUTED
            paint.textAlign = Paint.Align.RIGHT
            canvas.drawText(String.format(Locale.ROOT, if (yMax >= 100) "%.0f" else "%.2f", y),
                l - context.dp(5), py(y) + context.dp(4), paint)
        }
        paint.textAlign = Paint.Align.LEFT
        canvas.drawText(if (step) "0 s" else "Kick 1", l, height - context.dp(5).toFloat(), paint)
        paint.textAlign = Paint.Align.RIGHT
        canvas.drawText(if (step) "${xMax.toInt()} s" else "Kick ${xMax.toInt().coerceAtLeast(1)}",
            r, height - context.dp(5).toFloat(), paint)
        for (leg in Leg.values()) {
            paint.color = if (leg == Leg.LEFT) Palette.ACCENT_DEEP else Palette.STRIKE
            paint.strokeWidth = context.dp(2).toFloat()
            val series = values.filter { it.leg == leg }.sortedBy { it.x }
            if (step) {
                var x = 0.0
                var y = 0.0
                for (point in series) {
                    canvas.drawLine(px(x), py(y), px(point.x), py(y), paint)
                    canvas.drawLine(px(point.x), py(y), px(point.x), py(point.y), paint)
                    x = point.x
                    y = point.y
                }
                if (series.isNotEmpty()) canvas.drawLine(px(x), py(y), px(xMax), py(y), paint)
            } else {
                for (point in series) canvas.drawCircle(px(point.x), py(point.y), context.dp(3).toFloat(), paint)
            }
        }
    }
}
