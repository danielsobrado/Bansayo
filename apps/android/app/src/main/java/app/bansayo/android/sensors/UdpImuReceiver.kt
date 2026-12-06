package app.bansayo.android.sensors

import android.os.SystemClock
import android.util.Log
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetSocketAddress

class UdpImuReceiver(
    port: Int, private val registry: ImuRegistry,
    private val onAccepted: (ImuPacket, Long) -> Unit = { _, _ -> },
    private val onError: (Exception) -> Unit,
) : AutoCloseable {
    private val socket = DatagramSocket(null).apply {
        try { bind(InetSocketAddress("0.0.0.0", port)) }
        catch (error: Exception) { close(); throw error }
    }
    private val worker = Thread({
        val buffer = ByteArray(2048)
        val datagram = DatagramPacket(buffer, buffer.size)
        try {
            while (!socket.isClosed) {
                datagram.length = buffer.size
                socket.receive(datagram)
                val receiveUs = SystemClock.elapsedRealtimeNanos() / 1000
                ImuWire.parse(buffer, datagram.length)?.let {
                    if (registry.accept(it, receiveUs / 1000)) onAccepted(it, receiveUs)
                }
            }
        } catch (error: Exception) {
            if (!socket.isClosed) {
                Log.e("BansayoSensorLab", "UDP receive failed", error)
                onError(error)
            }
        } finally { socket.close() }
    }, "bansayo-imu-udp").apply { start() }

    override fun close() { socket.close() }
}
