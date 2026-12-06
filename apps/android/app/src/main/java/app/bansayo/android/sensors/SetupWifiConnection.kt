package app.bansayo.android.sensors

import android.annotation.SuppressLint
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiNetworkSpecifier
import android.os.Build
import androidx.annotation.RequiresApi

internal class SetupWifiConnection(private val manager: ConnectivityManager) : AutoCloseable {
    private var callback: ConnectivityManager.NetworkCallback? = null

    @RequiresApi(Build.VERSION_CODES.Q)
    @SuppressLint("MissingPermission")
    fun connect(ssid: String, passphrase: String, available: (Network) -> Unit, unavailable: () -> Unit) {
        close()
        val request = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .setNetworkSpecifier(WifiNetworkSpecifier.Builder().setSsid(ssid).setWpa2Passphrase(passphrase).build())
            .build()
        val listener = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = available(network)
            override fun onUnavailable() = unavailable()
        }
        callback = listener
        try {
            manager.requestNetwork(request, listener, TIMEOUT_MS)
        } catch (error: Exception) {
            close()
            throw error
        }
    }

    override fun close() {
        val listener = callback ?: return
        callback = null
        try { manager.unregisterNetworkCallback(listener) } catch (_: IllegalArgumentException) { }
    }

    private companion object { const val TIMEOUT_MS = 30_000 }
}
