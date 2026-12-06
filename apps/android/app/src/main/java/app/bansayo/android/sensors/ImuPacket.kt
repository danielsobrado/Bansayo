package app.bansayo.android.sensors

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import kotlin.math.abs
import kotlin.math.sqrt

data class ImuPacket(
    val id: String, val sequence: Long, val deviceUs: Long, val reference: Long?,
    val status: Int, val quaternion: List<Float>, val gyro: List<Float>?, val accel: List<Float>?,
    val battery: Int?, val rssi: Int?, val authenticated: Boolean = false,
)

object ImuWire {
    fun parse(bytes: ByteArray, length: Int = bytes.size): ImuPacket? {
        if (length !in listOf(64, 72) || length > bytes.size) return null
        if (bytes[0] != 66.toByte() || bytes[1] != 73.toByte() || bytes[2] != 77.toByte() || bytes[3] != 85.toByte()) return null
        val version = bytes[4].toInt()
        if ((length == 64 && version != 1) || (length == 72 && version != 2)) return null
        val b = ByteBuffer.wrap(bytes, 0, length).order(ByteOrder.LITTLE_ENDIAN)
        val reference = if (version == 2) b.getLong(64).takeIf { it != 0L } ?: return null else null
        val flags = bytes[5].toInt() and 255
        fun vector(offset: Int, count: Int) = List(count) { b.getFloat(offset + it * 4) }
        val q = vector(24, 4)
        val norm = sqrt(q.sumOf { (it * it).toDouble() })
        if (!norm.isFinite() || abs(norm - 1) > 0.01) return null
        val gyro = if (flags and 1 != 0) vector(40, 3).takeIf { it.all { x -> x.isFinite() && abs(x) <= 70f } } ?: return null else null
        val accel = if (flags and 2 != 0) vector(52, 3).takeIf { it.all { x -> x.isFinite() && abs(x) <= 2000f } } ?: return null else null
        val mac = (8..13).joinToString(":") { String.format(Locale.ROOT, "%02X", bytes[it].toInt() and 255) }
        return ImuPacket("$mac/${bytes[6].toInt() and 255}", b.getInt(16).toLong() and 0xffffffffL,
            b.getInt(20).toLong() and 0xffffffffL, reference, bytes[7].toInt() and 255,
            q.map { (it / norm).toFloat() }, gyro, accel,
            if (flags and 4 != 0) (bytes[14].toInt() and 255).coerceAtMost(100) else null,
            bytes[15].toInt().takeIf { it != 0 })
    }
}
