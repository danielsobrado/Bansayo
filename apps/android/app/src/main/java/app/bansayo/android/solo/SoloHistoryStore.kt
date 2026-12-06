package app.bansayo.android.solo

import android.content.Context
import android.content.SharedPreferences.OnSharedPreferenceChangeListener
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

class SoloHistoryStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("solo_history", Context.MODE_PRIVATE)
    private val legacyPrefs = context.applicationContext.getSharedPreferences("solo-history", Context.MODE_PRIVATE)

    fun list(): List<SoloSessionSummary> = synchronized(lock) {
        val legacy = legacyPrefs.all.mapNotNull { (id, raw) -> readLegacySummary(id, raw as? String) }
        (readIndex() + legacy).distinctBy { it.id }.sortedByDescending { it.startedAtMs }
    }

    fun addListener(listener: OnSharedPreferenceChangeListener) {
        prefs.registerOnSharedPreferenceChangeListener(listener)
        legacyPrefs.registerOnSharedPreferenceChangeListener(listener)
    }

    fun removeListener(listener: OnSharedPreferenceChangeListener) {
        prefs.unregisterOnSharedPreferenceChangeListener(listener)
        legacyPrefs.unregisterOnSharedPreferenceChangeListener(listener)
    }

    fun save(session: SoloSession) = synchronized(lock) {
        val previous = readIndex()
        val index = (listOf(session.summary) + previous.filter { it.id != session.summary.id })
            .sortedByDescending { it.startedAtMs }.take(MAX_SESSIONS)
        if (index.none { it.id == session.summary.id }) return@synchronized
        val attempts = JSONArray()
        session.attempts.forEach { timed ->
            val a = timed.attempt
            attempts.put(JSONObject().put("elapsed_ms", timed.elapsedMs).put("leg", a.leg.name)
                .put("duration_ms", a.durationMs).put("peak_lift", finite(a.peakLift))
                .put("peak_ankle_speed", finite(a.peakAnkleSpeed))
                .put("peak_knee_extension_dps", finite(a.peakKneeExtensionDps))
                .put("straightness", finite(a.straightness)))
        }
        val entries = JSONArray()
        index.forEach { entries.put(encode(it)) }
        val editor = prefs.edit().putString(INDEX, entries.toString())
            .putString(key(session.summary.id), JSONObject().put("attempts", attempts)
                .put("truncated", session.truncated).toString())
        val retained = index.map { it.id }.toSet()
        previous.filter { it.id !in retained }.forEach { editor.remove(key(it.id)) }
        check(editor.commit()) { "Cannot persist solo session history" }
    }

    fun load(id: String): SoloSession? = synchronized(lock) {
        val summary = readIndex().firstOrNull { it.id == id }
        if (summary == null) {
            return@synchronized readLegacySummary(id, legacyPrefs.all[id] as? String)?.let { SoloSession(it, emptyList(), false) }
        }
        val raw = prefs.getString(key(id), null) ?: return@synchronized SoloSession(summary, emptyList(), true)
        try {
            val detail = JSONObject(raw)
            val rows = detail.getJSONArray("attempts")
            val attempts = (0 until minOf(rows.length(), SoloHistoryCapture.MAX_ATTEMPTS)).mapNotNull { i ->
                runCatching {
                    val row = rows.getJSONObject(i)
                    TimedKick(row.getLong("elapsed_ms"), KickAttempt(
                        Leg.valueOf(row.getString("leg")), row.getLong("duration_ms"),
                        row.optDouble("peak_lift"), row.optDouble("peak_ankle_speed"),
                        row.optDouble("peak_knee_extension_dps"), row.optDouble("straightness").takeIf { it.isFinite() },
                    ))
                }.onFailure { Log.w(TAG, "Invalid saved attempt", it) }.getOrNull()
            }
            SoloSession(summary, attempts.sortedBy { it.elapsedMs }, detail.optBoolean("truncated") || attempts.size != rows.length())
        } catch (error: Exception) {
            Log.w(TAG, "Cannot read solo session detail", error)
            SoloSession(summary, emptyList(), true)
        }
    }

    private fun readLegacySummary(id: String, raw: String?): SoloSessionSummary? {
        if (raw == null) return null
        return runCatching {
            val row = JSONObject(raw)
            val manualLeft = row.getInt("manual_left")
            val manualRight = row.getInt("manual_right")
            SoloSessionSummary(id, row.getLong("started_at_ms"), row.getLong("duration_ms"),
                row.getInt("left"), row.getInt("right"), manualLeft, manualRight, manualLeft > 0 || manualRight > 0)
        }.onFailure { Log.w(TAG, "Invalid saved solo set", it) }.getOrNull()
    }

    private fun readIndex(): List<SoloSessionSummary> = try {
        val index = JSONArray(prefs.getString(INDEX, "[]") ?: "[]")
        (0 until minOf(index.length(), MAX_SESSIONS)).mapNotNull { i ->
            runCatching {
                val row = index.getJSONObject(i)
                SoloSessionSummary(row.getString("id"), row.getLong("started_ms"), row.getLong("duration_ms"),
                    row.getInt("left"), row.getInt("right"), row.getInt("manual_left"), row.getInt("manual_right"),
                    row.optBoolean("manual_marked"), optionalCount(row, "knee_left"), optionalCount(row, "knee_right"),
                    optionalCount(row, "punch_left"), optionalCount(row, "punch_right"))
            }.onFailure { Log.w(TAG, "Invalid saved session", it) }.getOrNull()
        }
    } catch (error: Exception) {
        Log.e(TAG, "Cannot read solo history index", error)
        emptyList()
    }

    private fun encode(s: SoloSessionSummary) = JSONObject().put("id", s.id)
        .put("started_ms", s.startedAtMs).put("duration_ms", s.durationMs)
        .put("left", s.left).put("right", s.right).put("manual_left", s.manualLeft)
        .put("manual_right", s.manualRight).put("manual_marked", s.manualMarked)
        .put("knee_left", s.kneeLeft ?: JSONObject.NULL).put("knee_right", s.kneeRight ?: JSONObject.NULL)
        .put("punch_left", s.punchLeft ?: JSONObject.NULL).put("punch_right", s.punchRight ?: JSONObject.NULL)

    private fun optionalCount(row: JSONObject, name: String): Int? =
        row.optInt(name, -1).takeIf { it >= 0 }

    private fun finite(value: Double?): Any = value?.takeIf { it.isFinite() } ?: JSONObject.NULL
    private fun key(id: String) = "session_$id"

    companion object {
        private const val TAG = "SoloHistoryStore"
        private const val INDEX = "index_v1"
        private const val MAX_SESSIONS = 100
        private val lock = Any()
    }
}
