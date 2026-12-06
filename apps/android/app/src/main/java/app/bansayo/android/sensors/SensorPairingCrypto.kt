package app.bansayo.android.sensors

import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

internal object SensorPairingCrypto {
    const val PREFIX = "bansayo://sensor-pair#"
    private const val NONCE_BYTES = 12
    private const val TAG_BITS = 128
    private val random = SecureRandom()
    private val requestAad = "bansayo.sensor.setup.v1.request".toByteArray(Charsets.US_ASCII)
    private val replyAad = "bansayo.sensor.setup.v1.reply".toByteArray(Charsets.US_ASCII)

    fun key(text: String): ByteArray {
        val hex = text.trim().removePrefix(PREFIX)
        require(hex.matches(Regex("[0-9a-fA-F]{64}"))) { "Invalid pairing code." }
        return ByteArray(32) { index -> hex.substring(index * 2, index * 2 + 2).toInt(16).toByte() }
    }

    fun encrypt(key: ByteArray, plain: ByteArray): ByteArray {
        val nonce = ByteArray(NONCE_BYTES).also(random::nextBytes)
        return nonce + cipher(Cipher.ENCRYPT_MODE, key, nonce, requestAad).doFinal(plain)
    }

    fun verifyReply(key: ByteArray, request: ByteArray, reply: ByteArray): Boolean {
        if (request.size <= NONCE_BYTES || reply.size != NONCE_BYTES + TAG_BITS / 8 + 2) return false
        val nonce = reply.copyOfRange(0, NONCE_BYTES)
        val requestNonce = request.copyOfRange(0, NONCE_BYTES)
        if (nonce.contentEquals(requestNonce)) return false
        return runCatching {
            cipher(Cipher.DECRYPT_MODE, key, nonce, replyAad + requestNonce)
                .doFinal(reply, NONCE_BYTES, reply.size - NONCE_BYTES)
                .contentEquals("ok".toByteArray(Charsets.US_ASCII))
        }.getOrDefault(false)
    }

    private fun cipher(mode: Int, key: ByteArray, nonce: ByteArray, aad: ByteArray): Cipher {
        require(key.size == 32)
        return Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, nonce))
            updateAAD(aad)
        }
    }
}
