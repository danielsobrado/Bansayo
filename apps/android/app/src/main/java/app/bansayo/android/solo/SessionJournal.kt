package app.bansayo.android.solo

import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

/** Bounded diagnostic journal; no images or audio are persisted. */
class SessionJournal(val file: File) : AutoCloseable {
    private val queue = ArrayBlockingQueue<String>(128)
    @Volatile private var closed = false
    @Volatile var failed = false
        private set
    @Volatile var limitReached = false
        private set
    var dropped = 0
        private set

    init {
        Thread({
            try {
                check(file.parentFile?.let { it.isDirectory || it.mkdirs() } == true)
                file.bufferedWriter().use { writer ->
                    var pending = 0
                    var bytes = 0L
                    while (!closed || queue.isNotEmpty()) {
                        val line = queue.poll(200, TimeUnit.MILLISECONDS) ?: continue
                        bytes += line.toByteArray(Charsets.UTF_8).size + 1
                        if (bytes > MAX_BYTES) { limitReached = true; break }
                        writer.appendLine(line)
                        if (++pending >= 30) { writer.flush(); pending = 0 }
                    }
                }
            } catch (error: Exception) {
                failed = true
                Log.e("BansayoSolo", "Diagnostic journal failed", error)
            }
        }, "solo-journal").start()
    }

    fun append(frame: PoseObservation, update: KickUpdate) {
        if (closed || failed || limitReached) return
        val points = JSONArray()
        frame.landmarks.forEach { p ->
            points.put(if (p == null || !p.reliable(0.0)) JSONObject.NULL
                else JSONArray().put(p.x.toDouble()).put(p.y.toDouble()).put(p.confidence.toDouble()))
        }
        val line = JSONObject()
            .put("schema", "bansayo.solo.pose.v1")
            .put("source", frame.sourceId).put("timestamp_ms", frame.timestampMs)
            .put("width", frame.width).put("height", frame.height).put("landmarks", points)
            .put("left", update.counts.left).put("right", update.counts.right)
            .put("left_phase", update.leftPhase.name).put("right_phase", update.rightPhase.name)
            .put("tracking", update.tracking).put("completed", update.completed?.name ?: JSONObject.NULL)
            .toString()
        if (!queue.offer(line)) dropped++
    }

    override fun close() { closed = true }

    companion object {
        private const val MAX_BYTES = 64L * 1024 * 1024
    }
}
