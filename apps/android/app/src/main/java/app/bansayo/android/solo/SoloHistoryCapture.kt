package app.bansayo.android.solo

import java.text.DateFormat
import java.util.Date
import java.util.Locale

data class SoloSessionSummary(
    val id: String,
    val startedAtMs: Long,
    val durationMs: Long,
    val left: Int,
    val right: Int,
    val manualLeft: Int,
    val manualRight: Int,
    val manualMarked: Boolean,
    val kneeLeft: Int? = null,
    val kneeRight: Int? = null,
    val punchLeft: Int? = null,
    val punchRight: Int? = null,
) {
    fun dateLabel(): String = DateFormat.getDateTimeInstance(DateFormat.LONG, DateFormat.SHORT).format(Date(startedAtMs))
    fun durationLabel(): String {
        val seconds = durationMs / 1000
        return String.format(Locale.ROOT, "%02d:%02d", seconds / 60, seconds % 60)
    }
}

data class TimedKick(val elapsedMs: Long, val attempt: KickAttempt)
data class SoloSession(val summary: SoloSessionSummary, val attempts: List<TimedKick>, val truncated: Boolean)

class SoloHistoryCapture(private val id: String, private val startedAtMs: Long, private val startElapsedMs: Long) {
    private val attempts = mutableListOf<TimedKick>()
    private var truncated = false
    var manualMarked = false

    fun add(attempt: KickAttempt, nowElapsedMs: Long) {
        if (attempts.size >= MAX_ATTEMPTS) {
            truncated = true
            return
        }
        attempts.add(TimedKick((nowElapsedMs - startElapsedMs).coerceAtLeast(0), attempt))
    }

    fun finish(nowElapsedMs: Long, counts: KickCounts, manualLeft: Int, manualRight: Int,
               punches: PunchCounts = PunchCounts()) = SoloSession(
        SoloSessionSummary(id, startedAtMs, (nowElapsedMs - startElapsedMs).coerceAtLeast(0),
            counts.left, counts.right, manualLeft, manualRight, manualMarked,
            counts.kneeLeft, counts.kneeRight, punches.left, punches.right),
        attempts.toList(), truncated,
    )

    companion object {
        const val MAX_ATTEMPTS = 500
    }
}
