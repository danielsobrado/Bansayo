package app.bansayo.android.sensors

internal class SecureImuSession(
    private val keys: Map<String, ByteArray>,
    private val allowLegacy: Boolean,
    private val staleMs: Long = 1000L,
) {
    private class State {
        var challenge = SecureImuWire.freshChallenge()
        var counter = 0L
        var lastAccepted: Long? = null
        var lastChallenge: Long? = null
        var lastDiscovery: Long? = null

        fun renew() {
            challenge.fill(0)
            challenge = SecureImuWire.freshChallenge()
            counter = 0L
            lastAccepted = null
            lastChallenge = null
            lastDiscovery = null
        }
    }

    private val states = mutableMapOf<String, State>()

    fun accept(bytes: ByteArray, length: Int, nowMs: Long,
               routeAddress: () -> ByteArray? = { null }, sendChallenge: (ByteArray) -> Unit): ImuPacket? {
        val discovery = SecureImuWire.discoveryId(bytes, length)
        if (discovery != null) {
            val key = keys[discovery] ?: return null
            val probe = SecureImuWire.discoveryNonce(key, bytes, length) ?: return null
            val state = states.getOrPut(discovery) { State() }
            if (state.lastAccepted?.let { nowMs - it > staleMs } == true) state.renew()
            if (state.lastDiscovery?.let { nowMs - it < CHALLENGE_INTERVAL_MS } != true) {
                val address = routeAddress()?.takeIf { it.size == 4 } ?: return null
                state.lastDiscovery = nowMs
                sendChallenge(SecureImuWire.migration(key, discovery, state.challenge, probe, address))
            }
            return null
        }
        val id = SecureImuWire.id(bytes, length)
        if (id == null) {
            if (!allowLegacy) return null
            return ImuWire.parse(bytes, length)?.takeIf { it.id !in keys }
        }
        val key = keys[id] ?: return null
        val plain = SecureImuWire.decrypt(key, bytes, length) ?: return null
        try {
            val state = states.getOrPut(id) { State() }
            if (state.lastAccepted?.let { nowMs - it > staleMs } == true) state.renew()
            val sameSession = state.challenge.indices.all { plain[it] == state.challenge[it] }
            if (!sameSession) {
                if (state.lastChallenge?.let { nowMs - it < CHALLENGE_INTERVAL_MS } != true) {
                    state.lastChallenge = nowMs
                    sendChallenge(SecureImuWire.challenge(key, id, state.challenge))
                }
                return null
            }
            val counter = SecureImuWire.counter(plain)
            if (counter <= state.counter) return null
            val packet = ImuWire.parse(plain.copyOfRange(SecureImuWire.CHALLENGE + SecureImuWire.COUNTER, plain.size))
                ?.takeIf { it.id == id } ?: return null
            state.counter = counter
            state.lastAccepted = nowMs
            return packet.copy(authenticated = true)
        } finally { plain.fill(0) }
    }

    fun close() {
        keys.values.forEach { it.fill(0) }
        states.values.forEach { it.challenge.fill(0) }
        states.clear()
    }

    private companion object { const val CHALLENGE_INTERVAL_MS = 500L }
}
