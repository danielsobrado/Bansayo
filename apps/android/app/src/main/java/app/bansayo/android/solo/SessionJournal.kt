package app.bansayo.android.solo

import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import app.bansayo.android.sensors.ImuPacket
import app.bansayo.android.sensors.ClockEstimate

/** Bounded diagnostic journal; no images or audio are persisted. */
class SessionJournal(val file: File) : AutoCloseable {
    private val queue = ArrayBlockingQueue<String>(1024)
    @Volatile private var closed = false
    private val completionLock = Any()
    private var done = false
    private var completion: (() -> Unit)? = null
    @Volatile var failed = false
        private set
    @Volatile var limitReached = false
        private set
    private val droppedCount = AtomicInteger()
    val dropped get() = droppedCount.get()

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
            .put("analyzer_arrival_us", frame.analyzerArrivalUs ?: JSONObject.NULL)
            .put("width", frame.width).put("height", frame.height).put("landmarks", points)
            .put("left", update.counts.left).put("right", update.counts.right)
            .put("left_phase", update.leftPhase.name).put("right_phase", update.rightPhase.name)
            .put("tracking", update.tracking).put("completed", update.completed?.name ?: JSONObject.NULL)
            .toString()
        offer(line)
    }

    fun appendImu(p: ImuPacket, clock: ClockEstimate, placement: String) {
        if (closed || failed || limitReached) return
        fun vector(v: List<Float>?) = v?.let { JSONArray(it) } ?: JSONObject.NULL
        offer(JSONObject().put("schema", "bansayo.solo.imu.v1")
            .put("source", p.id).put("placement", placement).put("sequence", p.sequence)
            .put("reference", p.reference?.toULong()?.toString() ?: JSONObject.NULL)
            .put("device_us", clock.deviceUs).put("receive_us", clock.receiveUs)
            .put("estimated_capture_us", clock.mappedUs).put("offset_spread_us", clock.spreadUs)
            .put("clock_settled", clock.settled).put("status", p.status)
            .put("quaternion_xyzw", vector(p.quaternion)).put("gyro_rad_s", vector(p.gyro))
            .put("accel_m_s2", vector(p.accel)).put("battery_pct", p.battery ?: JSONObject.NULL)
            .put("rssi_dbm", p.rssi ?: JSONObject.NULL).toString())
    }

    fun appendTruth(left: Int, right: Int, timeUs: Long) = offer(JSONObject()
        .put("schema", "bansayo.solo.truth.v1").put("receive_us", timeUs)
        .put("left", left).put("right", right).toString())

    private fun offer(line: String) {
        synchronized(completionLock) {
            if (!closed && !failed && !limitReached && !queue.offer(line)) droppedCount.incrementAndGet()
        }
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
