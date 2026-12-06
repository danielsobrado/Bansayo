package app.bansayo.android.solo

import android.graphics.Bitmap
import android.graphics.Matrix
import android.util.Log
import android.os.SystemClock
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.pose.PoseDetection
import com.google.mlkit.vision.pose.defaults.PoseDetectorOptions
import java.util.concurrent.Executor

class LocalPoseSource(
    private val sourceId: String,
    private val callbackExecutor: Executor,
    private val sessionEpoch: () -> Long,
    private val onPose: (PoseObservation, Bitmap, Long) -> Unit,
    private val onError: (Exception) -> Unit,
) : ImageAnalysis.Analyzer, AutoCloseable {
    private val detector = PoseDetection.getClient(
        PoseDetectorOptions.Builder().setDetectorMode(PoseDetectorOptions.STREAM_MODE).build(),
    )
    private val lock = Any()
    private var busy = false
    private var closed = false

    override fun analyze(image: ImageProxy) {
        synchronized(lock) {
            if (closed || busy) { image.close(); return }
            busy = true
        }
        var owned: Bitmap? = null
        try {
            val arrivalUs = SystemClock.elapsedRealtimeNanos() / 1000
            val epoch = sessionEpoch()
            val timestamp = image.imageInfo.timestamp / 1_000_000
            val rotation = image.imageInfo.rotationDegrees
            val raw = image.toBitmap()
            owned = raw
            val bitmap = if (rotation == 0) raw else Bitmap.createBitmap(
                raw, 0, 0, raw.width, raw.height, Matrix().apply { postRotate(rotation.toFloat()) }, true,
            )
            if (bitmap !== raw) raw.recycle()
            owned = bitmap
            detector.process(InputImage.fromBitmap(bitmap, 0)).addOnCompleteListener(callbackExecutor) { task ->
                try {
                    if (synchronized(lock) { closed }) { bitmap.recycle(); return@addOnCompleteListener }
                    if (task.isSuccessful) {
                        val pose = task.result
                        val points = List(Body.LANDMARK_COUNT) { index ->
                            pose.getPoseLandmark(index)?.let { Landmark(it.position.x, it.position.y, it.inFrameLikelihood) }
                        }
                        onPose(PoseObservation(sourceId, timestamp, bitmap.width, bitmap.height, points, arrivalUs), bitmap, epoch)
                    } else {
                        bitmap.recycle()
                        onError(task.exception ?: IllegalStateException("Pose inference failed"))
                    }
                } finally {
                    complete()
                }
            }
            owned = null
        } catch (error: Exception) {
            owned?.recycle()
            Log.e("BansayoSolo", "Could not process camera frame", error)
            callbackExecutor.execute {
                try { if (!synchronized(lock) { closed }) onError(error) } finally { complete() }
            }
        } finally {
            image.close()
        }
    }

    private fun complete() = synchronized(lock) {
        busy = false
        if (closed) detector.close()
    }

    override fun close() {
        synchronized(lock) {
            if (closed) return
            closed = true
            if (!busy) detector.close()
        }
    }
}
