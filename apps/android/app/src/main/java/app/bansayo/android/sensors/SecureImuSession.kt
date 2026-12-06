package app.bansayo.android.sensors

internal class SecureImuSession(
    keys: Map<String, ByteArray>,
    private val allowLegacy: Boolean,
    private val staleMs: Long = 1000L,
    pendingKeys: Map<String, ByteArray> = emptyMap(),
    private val onConfirm: (String, ByteArray) -> Boolean = { _, _ -> true },
) {
    private val keys = keys.toMutableMap()
    private val pending = pendingKeys.toMutableMap()
    private class State {
        var challenge = SecureImuWire.freshChallenge()
        var counter = 0L
        var lastAccepted: Long? = null
        var lastChallenge: Long? = null
        var lastDiscovery: Long? = null
        var lastConfirmationAttempt: Long? = null

        fun renew() {
            challenge.fill(0)
            challenge = SecureImuWire.freshChallenge()
            counter = 0L
            lastAccepted = null
            lastChallenge = null
            lastDiscovery = null
            lastConfirmationAttempt = null
        }
    }

    private val states = mutableMapOf<String, State>()
    private val pendingStates = mutableMapOf<String, State>()

    private fun state(id: String, staged: Boolean): State =
        (if (staged) pendingStates else states).getOrPut(id) { State() }

    fun accept(bytes: ByteArray, length: Int, nowMs: Long,
               routeAddress: () -> ByteArray? = { null }, sendChallenge: (ByteArray) -> Unit): ImuPacket? {
        val discovery = SecureImuWire.discoveryId(bytes, length)
        if (discovery != null) {
            val staged = pending[discovery]
            val stagedProbe = staged?.let { SecureImuWire.discoveryNonce(it, bytes, length) }
            val key = if (stagedProbe != null) requireNotNull(staged) else keys[discovery] ?: return null
            val probe = stagedProbe ?: SecureImuWire.discoveryNonce(key, bytes, length) ?: return null
            val state = state(discovery, stagedProbe != null)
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
            return ImuWire.parse(bytes, length)?.takeIf { it.id !in keys && it.id !in pending }
        }
        val staged = pending[id]
        val stagedPlain = staged?.let { SecureImuWire.decrypt(it, bytes, length) }
        val key = if (stagedPlain != null) requireNotNull(staged) else keys[id] ?: return null
        val plain = stagedPlain ?: SecureImuWire.decrypt(key, bytes, length) ?: return null
        try {
            val state = state(id, stagedPlain != null)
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
            if (stagedPlain != null) {
                if (state.lastConfirmationAttempt?.let { nowMs - it < CHALLENGE_INTERVAL_MS } == true) return null
                state.lastConfirmationAttempt = nowMs
                if (!onConfirm(id, key)) return null
                keys.put(id, requireNotNull(pending.remove(id)))?.fill(0)
                states.put(id, state)?.challenge?.fill(0)
                pendingStates.remove(id)
            }
            state.counter = counter
            state.lastAccepted = nowMs
            return packet.copy(authenticated = true)
        } finally { plain.fill(0) }
    }

    fun close() {
        keys.values.forEach { it.fill(0) }
        pending.values.forEach { it.fill(0) }
        states.values.forEach { it.challenge.fill(0) }
        pendingStates.values.forEach { it.challenge.fill(0) }
        states.clear()
        pendingStates.clear()
        keys.clear()
        pending.clear()
    }

    private companion object { const val CHALLENGE_INTERVAL_MS = 500L }
}
