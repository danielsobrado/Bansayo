package app.bansayo.android.sensors

data class ClockEstimate(val deviceUs: Long, val receiveUs: Long, val mappedUs: Long,
                         val spreadUs: Long, val settled: Boolean)

/** One-way lower-envelope mapping; minimum transport delay is an unknown bias. */
class ImuClock {
    private var reference: Long? = null
    private var previous: Long? = null
    private var extended = 0L
    private var lastReceive: Long? = null
    private val offsets = ArrayDeque<Long>()

    fun observe(packet: ImuPacket, receiveUs: Long): ClockEstimate {
        val old = previous
        val delta = if (old == null) 0 else (packet.deviceUs - old) and 0xffffffffL
        val gap = lastReceive?.let { receiveUs - it } ?: 0L
        if (old == null || packet.reference != reference || delta >= 0x80000000L || gap > RESET_GAP_US || gap < 0) {
            offsets.clear()
            extended = packet.deviceUs
        } else extended += delta
        reference = packet.reference
        previous = packet.deviceUs
        lastReceive = receiveUs
        offsets.addLast(receiveUs - extended)
        if (offsets.size > WINDOW) offsets.removeFirst()
        val min = offsets.minOrNull() ?: 0
        val max = offsets.maxOrNull() ?: min
        return ClockEstimate(extended, receiveUs, (extended + min).coerceAtMost(receiveUs),
            max - min, offsets.size >= MIN_SAMPLES)
    }

    companion object {
        private const val WINDOW = 256
        private const val MIN_SAMPLES = 10
        private const val RESET_GAP_US = 1_000_000L
    }
}
