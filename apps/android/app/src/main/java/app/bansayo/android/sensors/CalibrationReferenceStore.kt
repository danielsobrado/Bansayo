package app.bansayo.android.sensors

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

internal class CalibrationReferenceStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("sensor-reference-v1", Context.MODE_PRIVATE)

    fun get(id: String): CalibrationReference? {
        val raw = prefs.getString(id, null) ?: return null
        return runCatching {
            val json = JSONObject(raw)
            val q = json.getJSONArray("q")
            require(q.length() == 4)
            CalibrationReference(id, json.getLong("reference"), json.getString("location"),
                List(4) { q.getDouble(it).toFloat() })
        }.onFailure { Log.w("SensorReference", "Invalid saved reference", it) }.getOrNull()
    }

    fun save(reference: CalibrationReference) {
        val json = JSONObject().put("reference", reference.referenceId)
            .put("location", reference.location).put("q", JSONArray(reference.orientation))
        prefs.edit().putString(reference.id, json.toString()).apply()
    }

    fun remove(id: String) { prefs.edit().remove(id).apply() }
    fun clear() { prefs.edit().clear().apply() }
}
