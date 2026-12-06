package app.bansayo.android

import android.os.Bundle
import android.widget.LinearLayout
import androidx.activity.ComponentActivity
import app.bansayo.android.solo.KickAttempt
import app.bansayo.android.solo.Leg
import app.bansayo.android.solo.SoloHistoryStore
import app.bansayo.android.solo.SoloSession
import java.util.Locale

class SoloSessionDetailActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val content = column()
        screen(scroll(content), title = "Solo session", settingsAction = false)
        val session = intent.getStringExtra(EXTRA_SESSION_ID)?.let { SoloHistoryStore(this).load(it) }
        if (session == null) {
            content.add(card(label("Session not available.")))
            return
        }
        showSession(content, session)
    }

    private fun showSession(content: LinearLayout, session: SoloSession) {
        val s = session.summary
        content.add(card(
            eyebrow("Saved solo set"), title(s.dateLabel(), 19f),
            row(column(eyebrow("Teeps"), title((s.left + s.right).toString(), 30f), padding = 0),
                column(eyebrow("Duration"), title(s.durationLabel(), 30f), padding = 0)),
            label("L ${s.left} / R ${s.right}" + if (s.manualMarked) " · Manual L ${s.manualLeft} / R ${s.manualRight}" else ""),
            label(if (s.manualMarked) "Camera minus manual: L ${s.left - s.manualLeft} / R ${s.right - s.manualRight}"
                else "Manual reference was not entered; accuracy cannot be assessed."),
        ))
        content.add(card(heading("Teep balance"),
            balanceRow("Left", s.left, s.left + s.right, Palette.ACCENT_DEEP),
            balanceRow("Right", s.right, s.left + s.right, Palette.STRIKE)))
        if (s.kneeLeft != null && s.kneeRight != null) {
            content.add(card(heading("Knee strikes"),
                balanceRow("Left", s.kneeLeft, s.kneeLeft + s.kneeRight, Palette.ACCENT_DEEP),
                balanceRow("Right", s.kneeRight, s.kneeLeft + s.kneeRight, Palette.STRIKE)))
        }
        if (s.punchLeft != null && s.punchRight != null) {
            content.add(card(heading("Straight punches"),
                balanceRow("Left", s.punchLeft, s.punchLeft + s.punchRight, Palette.ACCENT_DEEP),
                balanceRow("Right", s.punchRight, s.punchLeft + s.punchRight, Palette.STRIKE)))
        }
        if (s.kneeLeft == null || s.punchLeft == null) content.add(label("Older sessions may not include knee or punch totals."))
        if (session.truncated) content.add(card(label("Detailed recording is incomplete. Totals are saved independently.")))
        if (session.attempts.isEmpty()) {
            content.add(card(label("No per-kick measurements were saved for this session.")))
            return
        }
        val attempts = session.attempts.sortedBy { it.elapsedMs }
        val timeline = mutableListOf<SoloChartPoint>()
        var left = 0
        var right = 0
        attempts.forEach {
            val side = it.attempt.leg
            val count = if (side == Leg.LEFT) ++left else ++right
            timeline.add(SoloChartPoint(it.elapsedMs / 1000.0, count.toDouble(), side))
        }
        val lastRecorded = timeline.maxOfOrNull { it.x } ?: 0.0
        val sessionSeconds = maxOf(s.durationMs / 1000.0, lastRecorded, 1.0)
        val incomplete = session.truncated || left != s.left || right != s.right
        content.add(card(heading("Cumulative kicks"), legend(),
            SoloHistoryChart(this, timeline, sessionSeconds, step = true,
                stepEnd = if (incomplete) lastRecorded else sessionSeconds),
            label(if (incomplete) "Recorded kicks only; final counts may be higher." else "Elapsed session time (seconds).")))
        metric(content, session, "Kick duration", "ms") { it.durationMs.toDouble() }
        metric(content, session, "Peak foot lift", "torso lengths") { it.peakLift }
        metric(content, session, "Peak ankle speed", "torso lengths/s") { it.peakAnkleSpeed }
        metric(content, session, "Knee extension rate", "°/s") { it.peakKneeExtensionDps }
        metric(content, session, "Trajectory straightness", "ratio (0–1)", 1.0) { it.straightness }
        content.add(card(label("Camera-derived 2D measurements. Speed and height are body-relative, not calibrated 3D values.")))
    }

    private fun balanceRow(name: String, count: Int, total: Int, color: Int): LinearLayout {
        val fraction = if (total > 0) count.toFloat() / total else 0f
        val bar = LinearLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(12))
            background = rounded(Palette.SURFACE_HI, 6)
            if (fraction > 0f) {
                addView(android.view.View(context).apply { background = rounded(color, 6) },
                    LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, fraction))
                if (fraction < 1f) addView(android.view.View(context),
                    LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f - fraction))
            }
        }
        return column(label("$name · $count"), bar, padding = 0, gap = 4)
    }

    private fun legend() = row(eyebrow("● Left", Palette.ACCENT_DEEP), eyebrow("● Right", Palette.STRIKE))

    private fun metric(content: LinearLayout, session: SoloSession, name: String, unit: String,
                       max: Double? = null, value: (KickAttempt) -> Double?) {
        val points = session.attempts.mapIndexedNotNull { index, timed ->
            value(timed.attempt)?.takeIf { it.isFinite() && it >= 0 }?.let {
                SoloChartPoint((index + 1).toDouble(), it, timed.attempt.leg)
            }
        }
        if (points.isEmpty()) {
            content.add(card(heading(name), label("No valid measurements.")))
            return
        }
        fun mean(leg: Leg): String {
            val side = points.filter { it.leg == leg }
            return if (side.isEmpty()) "—" else String.format(Locale.ROOT, "%.2f", side.map { it.y }.average())
        }
        content.add(card(heading(name), label(unit), legend(),
            SoloHistoryChart(this, points, session.attempts.size.toDouble(), fixedMax = max),
            label("Mean L ${mean(Leg.LEFT)} / R ${mean(Leg.RIGHT)}"),
            label("Valid measurements: L ${points.count { it.leg == Leg.LEFT }} / R ${points.count { it.leg == Leg.RIGHT }} · ${points.size}/${session.attempts.size} kicks")))
    }

    companion object {
        const val EXTRA_SESSION_ID = "solo_session_id"
    }
}
