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
    private val completionLock = Any()
    private var done = false
    private var completion: (() -> Unit)? = null
    @Volatile var failed = false
        private set
    @Volatile var limitReached = false
        private set
    var dropped = 0
        private set

    init {
        Thread({
            var reserved = false
            try {
                check(file.parentFile?.let { it.isDirectory || it.mkdirs() } == true)
                synchronized(storageLock) {
                    val existing = file.parentFile?.listFiles()?.filter { it.isFile && it.extension == "jsonl" }.orEmpty()
                    val reservedBytes = activeFiles.sumOf { (MAX_BYTES - it.length()).coerceAtLeast(0L) }
                    check(existing.size < MAX_FILES && existing.sumOf { it.length() } + reservedBytes <= MAX_TOTAL_BYTES - MAX_BYTES) { "Diagnostic storage limit reached" }
                    check(file.createNewFile()) { "Diagnostic file already exists" }
                    activeFiles.add(file)
                    reserved = true
                }
                file.bufferedWriter().use { writer ->
                    var pending = 0
                    var bytes = 0L
                    while (!closed || queue.isNotEmpty()) {
                        val line = queue.poll(200, TimeUnit.MILLISECONDS)
                        if (line == null) {
                            if (pending > 0) { writer.flush(); pending = 0 }
                            continue
                        }
                        bytes += line.toByteArray(Charsets.UTF_8).size + 1
                        if (bytes > MAX_BYTES) { limitReached = true; break }
                        writer.appendLine(line)
                        if (++pending >= 30) { writer.flush(); pending = 0 }
                    }
                }
            } catch (error: Exception) {
                failed = true
                Log.e("BansayoSolo", "Diagnostic journal failed", error)
            } finally {
                if (reserved) synchronized(storageLock) { activeFiles.remove(file) }
                val callback = synchronized(completionLock) {
                    done = true
                    completion.also { completion = null }
                }
                callback?.invoke()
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

    override fun close() = close {}

    fun close(onComplete: () -> Unit) {
        val callNow = synchronized(completionLock) {
            closed = true
            if (done) true else { completion = onComplete; false }
        }
        if (callNow) onComplete()
    }

    companion object {
        private val storageLock = Any()
        private val activeFiles = mutableSetOf<File>()
        private const val MAX_BYTES = 64L * 1024 * 1024
        private const val MAX_TOTAL_BYTES = 256L * 1024 * 1024
        private const val MAX_FILES = 100
    }
}
