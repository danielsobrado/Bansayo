package app.bansayo.android.sensors

import org.junit.Assert.*
import org.junit.Test
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class SensorPairingCryptoTest {
    private val key = ByteArray(32) { it.toByte() }
    @Test fun validatesCodes() {
        val hex = key.joinToString("") { "%02x".format(it) }
        assertArrayEquals(key, SensorPairingCrypto.key(SensorPairingCrypto.PREFIX + hex))
        assertThrows(IllegalArgumentException::class.java) { SensorPairingCrypto.key("bansayo://pair?token=abc") }
    }

    @Test fun validatesAutomaticSetupCodeAndPasswordVector() {
        val hex = key.joinToString("") { "%02x".format(it) }
        val code = "bansayo://sensor-pair?ap=Bansayo-A1B2C3#" + hex
        assertEquals("Bansayo-A1B2C3", SensorPairingCrypto.setupSsid(code))
        assertArrayEquals(key, SensorPairingCrypto.key(code))
        assertEquals("700416f8feb740db403de12b", SensorPairingCrypto.apPassword(key))
        assertNull(SensorPairingCrypto.setupSsid(SensorPairingCrypto.PREFIX + hex))
        val secure = code.replace("#", "&id=AA0000000000#")
        assertEquals("AA:00:00:00:00:00/0", SensorPairingCrypto.sensorId(secure))
        assertArrayEquals(key, SensorPairingCrypto.key(secure))
        assertThrows(IllegalArgumentException::class.java) {
            SensorPairingCrypto.key(code.replace("Bansayo-A1B2C3", "OtherNetwork"))
        }
    }

    @Test fun encryptsAndAuthenticatesConfirmation() {
        val plain = "ssid=private&password=secret".toByteArray()
        val packet = SensorPairingCrypto.encrypt(key, plain)
        val nonce = packet.copyOfRange(0, 12)
        val decrypt = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
            updateAAD("bansayo.sensor.setup.v1.request".toByteArray())
        }
        assertArrayEquals(plain, decrypt.doFinal(packet, 12, packet.size - 12))
        val replyNonce = nonce.copyOf().apply { this[0] = (this[0].toInt() xor 1).toByte() }
        val encrypt = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, replyNonce))
            updateAAD("bansayo.sensor.setup.v1.reply".toByteArray() + nonce)
        }
        val reply = replyNonce + encrypt.doFinal("ok".toByteArray())
        assertTrue(SensorPairingCrypto.verifyReply(key, packet, reply))
        assertFalse(SensorPairingCrypto.verifyReply(key, SensorPairingCrypto.encrypt(key, plain), reply))
        reply[reply.lastIndex] = (reply.last().toInt() xor 1).toByte()
        assertFalse(SensorPairingCrypto.verifyReply(key, packet, reply))
    }
}
