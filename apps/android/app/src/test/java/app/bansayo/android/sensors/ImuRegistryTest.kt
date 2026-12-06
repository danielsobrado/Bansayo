package app.bansayo.android.sensors

import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.*
import org.junit.Test

class ImuRegistryTest {
    private val config = LabConfig(7710, 16, 1000, 250, 1500, 0.15, 8.0, 11.5)
    private fun packet(seq: Int, ref: Long = 1, clock: Int = seq * 5000): ByteArray {
        val bytes = ByteArray(72)
        "BIMU".toByteArray().copyInto(bytes)
        bytes[4] = 2; bytes[5] = 7; bytes[8] = 0xAA.toByte(); bytes[14] = 80; bytes[15] = -45
        ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).apply {
            putInt(16, seq); putInt(20, clock); putFloat(36, 1f); putFloat(56, 9.81f); putLong(64, ref)
        }
        return bytes
    }

    @Test fun validatesWireFormat() {
        val p = requireNotNull(ImuWire.parse(packet(3)))
        assertEquals("AA:00:00:00:00:00/0", p.id)
        assertEquals(15000L, p.deviceUs)
        assertEquals(80, p.battery)
        assertEquals(-45, p.rssi)
        assertNull(ImuWire.parse(packet(3, 0)))
        assertNull(ImuWire.parse(packet(3), 65))
        val v1 = packet(3).copyOf(64).apply { this[4] = 1 }
        assertNull(requireNotNull(ImuWire.parse(v1)).reference)
        assertNull(ImuWire.parse(packet(3).apply { ByteBuffer.wrap(this).order(ByteOrder.LITTLE_ENDIAN).putFloat(36, Float.NaN) }))
    }

    @Test fun rejectsFalseStationarityAndInvalidatesAfterDisconnect() {
        val registry = ImuRegistry(config)
        val id = requireNotNull(ImuWire.parse(packet(0))).id
        for (i in 0..20) registry.accept(requireNotNull(ImuWire.parse(packet(i, clock = i))), i * 100L)
        assertFalse(registry.captureReference(id, 2000))
        for (i in 21..340) registry.accept(requireNotNull(ImuWire.parse(packet(i))), 2000 + (i - 20) * 5L)
        assertTrue(registry.captureReference(id, 3600))
        assertNull(registry.snapshots(5000).single().referencePose)
        registry.accept(requireNotNull(ImuWire.parse(packet(341))), 5000)
        assertNull(registry.snapshots(5000).single().referencePose)
    }

    @Test fun sparsePacketsCannotQualifyAsStationary() {
        val registry = ImuRegistry(config)
        for (i in 0..9) registry.accept(requireNotNull(ImuWire.parse(packet(i, clock = i * 200_000))), i * 200L)
        val s = registry.snapshots(1800).single()
        assertFalse(s.stationary)
        assertEquals(5.0, s.receiveHz, 0.01)
    }

    @Test fun capacityRecoversWhenOldDevicesAreStale() {
        val registry = ImuRegistry(config.copy(maxDevices = 1))
        val first = requireNotNull(ImuWire.parse(packet(1)))
        val second = first.copy(id = "second")
        registry.accept(first, 0)
        registry.accept(second, 100)
        assertEquals(first.id, registry.snapshots(100).single().packet.id)
        registry.accept(second, 1100)
        assertEquals(second.id, registry.snapshots(1100).single().packet.id)
    }

    @Test fun handlesSequenceAndDeviceClockWrap() {
        val registry = ImuRegistry(config)
        registry.accept(requireNotNull(ImuWire.parse(packet(-1, clock = -5000))), 0)
        registry.accept(requireNotNull(ImuWire.parse(packet(0, clock = 0))), 5)
        val s = registry.snapshots(5).single()
        assertEquals(2L, s.accepted)
        assertEquals(0L, s.missing)
        assertEquals(200.0, s.hz, 0.01)
        assertEquals(200.0, s.receiveHz, 0.01)
    }

    @Test fun reusesOnlyAuthenticatedMatchingStationaryReference() {
        val registry = ImuRegistry(config)
        val id = requireNotNull(ImuWire.parse(packet(0))).id
        for (i in 0..310) registry.accept(requireNotNull(ImuWire.parse(packet(i))).copy(authenticated = true), i * 5L)
        val profile = requireNotNull(registry.captureProfile(id, "Left shin", 1550))
        registry.clearReference(id)
        assertFalse(registry.restoreProfile(profile, "Right shin", 1550))
        assertTrue(registry.restoreProfile(profile, "Left shin", 1550))
        val p = requireNotNull(ImuWire.parse(packet(311))).copy(authenticated = true)
        assertTrue(profile.matches(p.copy(quaternion = p.quaternion.map { -it }), "Left shin", 5.0))
        assertFalse(profile.matches(p.copy(quaternion = listOf(1f, 0f, 0f, 0f)), "Left shin", 5.0))
        assertFalse(profile.matches(p.copy(authenticated = false), "Left shin", 5.0))
        assertFalse(registry.restoreProfile(profile, "Left shin", 3000))
        registry.accept(requireNotNull(ImuWire.parse(packet(0, 2))).copy(authenticated = true), 3001)
        assertFalse(registry.restoreProfile(profile, "Left shin", 3001))
    }

    @Test fun detectsGapsDuplicatesAndReferenceChanges() {
        val registry = ImuRegistry(config)
        fun add(seq: Int, now: Long, ref: Long = 1) = registry.accept(requireNotNull(ImuWire.parse(packet(seq, ref))), now)
        add(0, 0); add(2, 10); add(2, 11)
        assertEquals(1L, registry.snapshots(11).single().missing)
        assertEquals(1L, registry.snapshots(11).single().rejected)
        for (i in 3..310) add(i, i * 5L)
        val id = registry.snapshots(1550).single().packet.id
        assertTrue(registry.captureReference(id, 1550))
        add(0, 1555, 2)
        assertNull(registry.snapshots(1555).single().referencePose)
        add(311, 1560, 1)
        assertEquals(2L, registry.snapshots(1560).single().packet.reference)
        assertFalse(registry.captureReference(id, 3000))
    }
}
