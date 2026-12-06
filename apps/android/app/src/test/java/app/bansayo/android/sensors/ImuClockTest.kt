package app.bansayo.android.sensors

import org.junit.Assert.*
import org.junit.Test

class ImuClockTest {
    private fun packet(time: Long, reference: Long = 1L) = ImuPacket(
        "test", 1, time, reference, 0, listOf(0f, 0f, 0f, 1f), null, null, null, null,
    )

    @Test fun mapsWrapAndResetsReference() {
        val clock = ImuClock()
        val a = clock.observe(packet(0xffffff00L), 10_000)
        val b = clock.observe(packet(0x100L), 10_600)
        assertEquals(512L, b.deviceUs - a.deviceUs)
        assertEquals(10_512L, b.mappedUs)
        assertEquals(88L, b.spreadUs)
        val c = clock.observe(packet(100, 2), 20_000)
        assertEquals(100L, c.deviceUs)
        assertFalse(c.settled)
        assertEquals(20_000L, c.mappedUs)
    }
}
