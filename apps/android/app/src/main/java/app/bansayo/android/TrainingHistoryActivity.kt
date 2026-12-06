package app.bansayo.android

import android.content.Intent
import android.content.SharedPreferences.OnSharedPreferenceChangeListener
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import app.bansayo.android.solo.SoloHistoryStore
import app.bansayo.android.solo.SoloSessionSummary
import org.json.JSONObject
import java.util.Locale

class TrainingHistoryActivity : ComponentActivity() {
    private var conn: Connection? = null
    private lateinit var screen: ScrollView
    private val history by lazy { SoloHistoryStore(this) }
    private val historyChanged = OnSharedPreferenceChangeListener { _, _ -> refreshSolo() }
    private val soloList by lazy { column(padding = 0, gap = 8) }
    private var soloEntries = emptyList<SoloSessionSummary>()
    private var shownSoloEntries = 0
    private val olderSets by lazy { button("Show older sets") { appendSoloEntries(10) } }
    private val list by lazy { column(padding = 0, gap = 10) }
    private val details by lazy { label().apply { setTextColor(Palette.TEXT); typeface = Fonts.mono; textSize = 13f } }
    private val detailsCard by lazy { card(eyebrow("Session review", Palette.STRIKE), details).apply { visibility = View.GONE } }
    private val athlete by lazy { title("", 22f) }
    private val live by lazy { pill("No live session", Palette.MUTED) }
    private val notice by lazy { Notice(this) }
    private val enginePanel by lazy { column(
        card(eyebrow("Athlete"), athlete, live),
        notice,
        row(button("Refresh") { refresh() }, primaryButton("Live view") {
            startActivity(Intent(this, ViewerActivity::class.java))
        }),
        heading("Saved engine sessions"), list, padding = 0,
    ) }
    private var detailRequest = 0
    private var refreshRequest = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        screen = scroll(column(
            detailsCard, heading("Solo sets"), soloList, olderSets, enginePanel,
        ))
        screen(screen, title = "History", tab = Tab.HISTORY)
    }

    override fun onResume() {
        super.onResume()
        refreshSolo()
        conn = Connection.load(this)
        enginePanel.visibility = if (conn == null) View.GONE else View.VISIBLE
        refresh()
    }

    override fun onStart() {
        super.onStart()
        history.addListener(historyChanged)
    }

    override fun onStop() {
        history.removeListener(historyChanged)
        super.onStop()
    }

    private fun refreshSolo() {
        soloEntries = history.list()
        shownSoloEntries = 0
        soloList.removeAllViews()
        if (soloEntries.isEmpty()) soloList.add(label("No solo sets yet."), 0)
        appendSoloEntries(3)
    }

    private fun appendSoloEntries(count: Int) {
        val end = (shownSoloEntries + count).coerceAtMost(soloEntries.size)
        for (index in shownSoloEntries until end) {
            soloList.add(soloCard(soloEntries[index]), if (index == 0) 0 else 8)
        }
        shownSoloEntries = end
        olderSets.visibility = if (end < soloEntries.size) View.VISIBLE else View.GONE
    }

    private fun soloCard(session: SoloSessionSummary) = card(
        title(session.dateLabel(), 17f),
        label("${session.left + session.right} teeps · L ${session.left} / R ${session.right}"),
        label(listOfNotNull(session.kneeLeft?.let { left -> session.kneeRight?.let { "${left + it} knees" } },
            session.punchLeft?.let { left -> session.punchRight?.let { "${left + it} punches" } }).joinToString(" · ")).apply {
            visibility = if (text.isEmpty()) View.GONE else View.VISIBLE
        },
        label(session.durationLabel() + if (session.manualMarked) " · Manual teeps L ${session.manualLeft} / R ${session.manualRight}" else ""),
        eyebrow("View session ›"),
        padding = 16, gap = 4,
    ).apply {
        background = android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(Palette.alpha(Palette.ACCENT, 60)),
            rounded(Palette.SURFACE, 24), null,
        )
        isFocusable = true
        setOnClickListener {
            startActivity(Intent(this@TrainingHistoryActivity, SoloSessionDetailActivity::class.java)
                .putExtra(SoloSessionDetailActivity.EXTRA_SESSION_ID, session.id))
        }
    }

    private fun refresh() {
        val request = ++refreshRequest
        detailRequest++
        detailsCard.visibility = View.GONE
        list.removeAllViews()
        notice.show(null)
        val conn = conn ?: return
        athlete.text = "Loading…"
        Engine.call(this, conn, "GET", "state") { data, error ->
            if (request != refreshRequest || isFinishing || isDestroyed) return@call
            if (error != null) {
                athlete.text = "—"
                notice.show(error)
                return@call
            }
            val state = data as? JSONObject
            val athlete = state?.optJSONObject("athlete")
            val current = state?.optJSONObject("training")
            this.athlete.text = athlete?.optString("display_name") ?: "Select an athlete in Coach"
            if (current != null) live.setPill("${current.optString("title")} · ${current.optString("phase")}", Palette.OK)
            else live.setPill("No live session", Palette.MUTED)
            val id = athlete?.optString("id").orEmpty()
            if (id.isEmpty()) return@call
            Engine.call(this, conn, "GET", "training/sessions?athlete_id=${Uri.encode(id)}&limit=50") { sessions, problem ->
                if (request != refreshRequest || isFinishing || isDestroyed) return@call
                list.removeAllViews()
                val entries = Engine.list(sessions)
                if (entries.isEmpty()) list.add(label(problem ?: "No saved sessions yet."), 0)
                entries.forEachIndexed { i, entry -> list.add(sessionCard(entry), if (i == 0) 0 else 10) }
            }
        }
    }

    private fun openSession(entry: JSONObject) {
        val conn = conn ?: return
        val id = Uri.encode(entry.optString("id"))
        val request = ++detailRequest
        details.text = "Loading session…"
        detailsCard.visibility = View.VISIBLE
        screen.smoothScrollTo(0, 0)
        Engine.call(this, conn, "GET", "training/sessions/$id") { value, error ->
            if (request != detailRequest || isFinishing || isDestroyed) return@call
            val session = value as? JSONObject
            val saved = session?.optJSONObject("session") ?: entry
            val summary = session?.optJSONObject("summary")
            val intro = buildString {
                appendLine(saved.optString("title"))
                appendLine("${saved.optString("status")} · ${saved.optString("origin")}")
                if (saved.optString("plan_kind") == "workout") {
                    val totals = summary?.optJSONObject("totals")
                    if (totals != null && totals.has("active_ms")) {
                        val seconds = totals.optLong("active_ms") / 1000
                        appendLine("Class time %d:%02d".format(seconds / 60, seconds % 60))
                    }
                    if (summary != null && summary.has("blocks_completed")) {
                        appendLine("${summary.optInt("blocks_completed")} blocks completed")
                    }
                } else {
                    appendLine("${saved.optInt("sets")} sets · ${saved.optInt("reps_completed")} completed reps")
                }
            }
            details.text = error ?: intro
            if (error != null || saved.optString("plan_kind") != "technique") return@call
            Engine.call(this, conn, "GET", "training/sessions/$id/clinic-review") reviewCall@{ review, problem ->
                if (request != detailRequest || isFinishing || isDestroyed) return@reviewCall
                val result = review as? JSONObject
                val first = result?.optJSONObject("first")
                val second = result?.optJSONObject("second")
                if (result == null || first == null || second == null) {
                    details.text = intro + (problem ?: "Two attempts from matching sets are needed for a comparison.")
                    return@reviewCall
                }
                details.text = buildString {
                    appendLine(intro)
                    appendLine("First completed attempt per set · ${result.optString("side")}")
                    for (row in Engine.list(result.optJSONArray("measurements"))) {
                        appendLine(metricName(row.optString("metric")))
                        appendLine("  Set ${first.optInt("set_index")}  ${metric(row.optJSONObject("first"))}")
                        appendLine("  Set ${second.optInt("set_index")}  ${metric(row.optJSONObject("second"))}")
                        if (!row.optBoolean("comparable")) appendLine("  Comparison unavailable")
                    }
                }
            }
        }
    }

    private fun sessionCard(entry: JSONObject) = card(
        title(entry.optString("title"), 17f),
        TextView(this).apply {
            text = entry.optString("started_utc").replace('T', ' ').substringBefore('.').removeSuffix("Z")
            typeface = Fonts.mono
            textSize = 12f
            setTextColor(Palette.MUTED)
        },
        padding = 16, gap = 4,
    ).apply {
        background = android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(Palette.alpha(Palette.ACCENT, 60)),
            rounded(Palette.SURFACE, 24),
            null,
        )
        lift()
        isClickable = true
        setOnClickListener { openSession(entry) }
    }

    private fun metricName(id: String): String = when (id) {
        "kick.peak_ankle_height" -> "Peak foot height"
        "kick.retraction_time" -> "Retraction time"
        "kick.support_pivot" -> "Support-foot pivot"
        else -> id
    }

    private fun metric(m: JSONObject?): String {
        if (m == null) return "Unavailable"
        val grade = m.optString("grade")
        if (grade == "X") {
            val why = m.optJSONArray("reasons")?.optJSONObject(0)?.optString("message")
            return why ?: "Not assessed"
        }
        val value = m.optDouble("value")
        val norm = m.optDouble("norm")
        val text = if (value.isFinite()) {
            val unit = m.optString("unit")
            when (unit) {
                "m" -> String.format(Locale.US, "%.1f cm", value * 100)
                "rad" -> String.format(Locale.US, "%.1f°", Math.toDegrees(value))
                else -> String.format(Locale.US, "%.2f %s", value, unit)
            }
        } else if (norm.isFinite()) String.format(Locale.US, "%.2f body-relative", norm)
        else return "Unavailable"
        return "$text · grade $grade"
    }
}
