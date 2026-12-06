package app.bansayo.android.solo

import android.content.Context
import com.google.mlkit.vision.pose.PoseDetection
import com.google.mlkit.vision.pose.PoseDetector
import com.google.mlkit.vision.pose.accurate.AccuratePoseDetectorOptions
import com.google.mlkit.vision.pose.defaults.PoseDetectorOptions

/** On-device pose models bundled in the APK; [id] is written to traces to compare recordings. */
enum class PoseModel(val id: String, val label: String) {
    FAST("mlkit.base", "ML Kit fast"),
    ACCURATE("mlkit.accurate", "ML Kit accurate (slower, better legs)");

    fun detector(): PoseDetector = PoseDetection.getClient(
        if (this == ACCURATE) AccuratePoseDetectorOptions.Builder().setDetectorMode(AccuratePoseDetectorOptions.STREAM_MODE).build()
        else PoseDetectorOptions.Builder().setDetectorMode(PoseDetectorOptions.STREAM_MODE).build(),
    )

    companion object {
        private const val KEY = "pose_model"
        private fun prefs(context: Context) = context.getSharedPreferences("solo", Context.MODE_PRIVATE)
        fun load(context: Context) = prefs(context).getString(KEY, null).let { id -> values().firstOrNull { it.id == id } ?: ACCURATE }
        fun save(context: Context, model: PoseModel) = prefs(context).edit().putString(KEY, model.id).apply()
    }
}
