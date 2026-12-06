package app.bansayo.android.sensors

import java.nio.ByteBuffer
import java.nio.ByteOrder
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.junit.Assert.*
import org.junit.Test

class SecureImuSessionTest {
    private val key = ByteArray(32) { it.toByte() }
    private val id = "AA:00:00:00:00:00/0"
    private val identity = byteArrayOf(0xAA.toByte(), 0, 0, 0, 0, 0, 0)
    private fun raw(): ByteArray = ByteArray(72).apply {
        "BIMU".toByteArray().copyInto(this)
        this[4] = 2
        this[8] = 0xAA.toByte()
        ByteBuffer.wrap(this).order(ByteOrder.LITTLE_ENDIAN).apply {
            putInt(16, 1); putInt(20, 5000); putFloat(36, 1f); putLong(64, 1L)
        }
    }
    private var nonceSequence = 0
    private fun packet(challenge: ByteArray, seq: Long, raw: ByteArray = raw(), credential: ByteArray = key): ByteArray {
        val header = "BSE1".toByteArray() + identity
        val nonce = ByteBuffer.allocate(12).putInt(++nonceSequence).array()
        val plain = challenge + ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putLong(seq).array() + raw
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.ENCRYPT_MODE, SecretKeySpec(credential, "AES"), GCMParameterSpec(128, nonce))
            updateAAD(header)
        }
        return header + nonce + cipher.doFinal(plain)
    }
    private fun decodeChallenge(packet: ByteArray, credential: ByteArray = key): ByteArray {
        assertEquals("BCH1", String(packet, 0, 4, Charsets.US_ASCII))
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, SecretKeySpec(credential, "AES"), GCMParameterSpec(128, packet, 11, 12))
            updateAAD(packet.copyOfRange(0, 11))
        }
        return cipher.doFinal(packet, 23, packet.size - 23)
    }

    @Test fun validatesExactWireSizesAndUnsignedIdentity() {
        assertEquals("00:01:0F:10:80:FF/255", ImuIdentity.format(
            byteArrayOf(0, 1, 15, 16, 128.toByte(), 255.toByte(), 255.toByte()), 0, 6))
        val data = packet(ByteArray(16), 1)
        assertNotNull(SecureImuWire.decrypt(key, data, data.size))
        assertNull(SecureImuWire.decrypt(key, data, data.size - 1))
        assertNull(SecureImuWire.decrypt(key, data, data.size + 1))
        assertNull(SecureImuWire.decrypt(key, data.copyOf(0), 0))
    }

    @Test fun requiresFreshChallengeAndRejectsReplayAndTampering() {
        val session = SecureImuSession(mapOf(id to key.copyOf()), false)
        var challenge = ByteArray(0)
        fun receive(bytes: ByteArray, now: Long) = session.accept(bytes, bytes.size, now) { challenge = decodeChallenge(it) }
        assertNull(receive(raw(), 0))
        assertNull(receive(packet(ByteArray(16), 1), 0))
        assertEquals(16, challenge.size)
        val valid = packet(challenge, 2)
        assertTrue(requireNotNull(receive(valid, 1)).authenticated)
        assertNull(receive(valid, 2))
        assertNull(receive(packet(challenge, 3).apply { this[lastIndex] = (last().toInt() xor 1).toByte() }, 3))
        val previous = challenge.copyOf()
        assertNull(receive(packet(previous, 4), 2000))
        assertFalse(previous.contentEquals(challenge))
        assertNull(receive(packet(previous, 5), 2001))
        assertNotNull(receive(packet(challenge, 1), 2002))
        session.close()
    }

    @Test fun discoveryRespondsOnlyToAuthenticatedProbeAndBindsAddress() {
        val session = SecureImuSession(mapOf(id to key.copyOf()), false)
        val header = "BSD1".toByteArray() + identity
        val nonce = ByteBuffer.allocate(12).putInt(++nonceSequence).array()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
            updateAAD(header)
        }
        val probe = header + nonce + cipher.doFinal("find".toByteArray())
        val ip = byteArrayOf(192.toByte(), 168.toByte(), 1, 42)
        var reply: ByteArray? = null
        fun receive(bytes: ByteArray, now: Long) = session.accept(bytes, bytes.size, now, routeAddress = { ip }) { reply = it }
        assertNull(receive(probe.copyOf().apply { this[lastIndex] = (last().toInt() xor 1).toByte() }, 0))
        assertNull(reply)
        assertNull(receive(probe, 1))
        val response = requireNotNull(reply)
        assertEquals("BCH2", String(response, 0, 4, Charsets.US_ASCII))
        val decrypt = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, response, 11, 12))
            updateAAD(response.copyOfRange(0, 11))
        }
        val plain = decrypt.doFinal(response, 23, response.size - 23)
        assertArrayEquals(nonce, plain.copyOfRange(16, 28))
        assertArrayEquals(ip, plain.copyOfRange(28, 32))
        assertNotNull(receive(packet(plain.copyOfRange(0, 16), 1), 2))
        reply = null
        assertNull(receive(probe, 3))
        assertNull(reply)
        session.close()
    }

    @Test fun stagedRekeyKeepsOldSensorUntilNewKeyProvesLiveness() {
        val candidate = ByteArray(32) { (it + 40).toByte() }
        var confirmations = 0
        val session = SecureImuSession(mapOf(id to key.copyOf()), false,
            pendingKeys = mapOf(id to candidate.copyOf())) { confirmedId, confirmedKey ->
            assertEquals(id, confirmedId)
            assertArrayEquals(candidate, confirmedKey)
            confirmations++
            true
        }
        var oldChallenge = ByteArray(0)
        var newChallenge = ByteArray(0)
        fun old(bytes: ByteArray, now: Long) =
            session.accept(bytes, bytes.size, now) { oldChallenge = decodeChallenge(it) }
        fun fresh(bytes: ByteArray, now: Long) =
            session.accept(bytes, bytes.size, now) { newChallenge = decodeChallenge(it, candidate) }
        assertNull(old(packet(ByteArray(16), 1), 0))
        assertNotNull(old(packet(oldChallenge, 2), 1))
        assertNull(fresh(packet(ByteArray(16), 1, credential = candidate), 2))
        assertEquals(0, confirmations)
        assertNotNull(old(packet(oldChallenge, 3), 3))
        assertNotNull(fresh(packet(newChallenge, 2, credential = candidate), 4))
        assertEquals(1, confirmations)
        assertNull(old(packet(oldChallenge, 4), 5))
        assertNotNull(fresh(packet(newChallenge, 3, credential = candidate), 6))
        assertEquals(1, confirmations)
        session.close()
    }

    @Test fun legacyCannotImpersonateEnrolledSensor() {
        val session = SecureImuSession(mapOf(id to key.copyOf()), true)
        assertNull(session.accept(raw(), 72, 0) {})
        val other = raw().apply { this[8] = 0xBB.toByte() }
        assertFalse(requireNotNull(session.accept(other, 72, 1) {}).authenticated)
        session.close()
    }
}
