package app.bansayo.android.sensors

import android.content.Context
import android.os.SystemClock
import android.util.Log
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetSocketAddress
import java.net.Inet4Address

class UdpImuReceiver(
    context: Context, config: LabConfig, private val registry: ImuRegistry,
    private val onAccepted: (ImuPacket, Long) -> Unit = { _, _ -> },
    private val onError: (Exception) -> Unit,
) : AutoCloseable {
    private val socket = DatagramSocket(null).apply {
        try { bind(InetSocketAddress("0.0.0.0", config.port)) }
        catch (error: Exception) { close(); throw error }
    }
    private val secure = try {
        val store = SensorCredentialStore(context)
        val credentials = store.load()
        SecureImuSession(credentials.active, config.allowLegacyUdp, config.staleMs, credentials.pending) { id, key ->
            runCatching {
                store.confirm(id, key)
                CalibrationReferenceStore(context).remove(id)
            }.onFailure { Log.e("BansayoSensorLab", "Could not confirm staged sensor credential", it) }.isSuccess
        }
    } catch (error: Exception) {
        socket.close()
        throw error
    }
    private val worker = Thread({
        val buffer = ByteArray(2048)
        val datagram = DatagramPacket(buffer, buffer.size)
        try {
            while (!socket.isClosed) {
                datagram.length = buffer.size
                socket.receive(datagram)
                val receiveUs = SystemClock.elapsedRealtimeNanos() / 1000
                secure.accept(buffer, datagram.length, receiveUs / 1000, routeAddress = {
                    // Resolve the actual outgoing IPv4 route without sending a datagram.
                    runCatching {
                        DatagramSocket().use { probe ->
                            probe.connect(datagram.socketAddress)
                            (probe.localAddress as? Inet4Address)?.takeUnless { it.isAnyLocalAddress || it.isLoopbackAddress }?.address
                        }
                    }.getOrNull()
                }) { challenge ->
                    try { socket.send(DatagramPacket(challenge, challenge.size, datagram.socketAddress)) }
                    catch (error: java.io.IOException) {
                        if (!socket.isClosed) Log.w("BansayoSensorLab", "Could not send sensor challenge")
                    }
                }?.let {
                    if (registry.accept(it, receiveUs / 1000)) onAccepted(it, receiveUs)
                }
            }
        } catch (error: Exception) {
            if (!socket.isClosed) {
                Log.e("BansayoSensorLab", "UDP receive failed", error)
                onError(error)
            }
        } finally { socket.close(); secure.close() }
    }, "bansayo-imu-udp").apply { start() }

    override fun close() { socket.close() }
}
