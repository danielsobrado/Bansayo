package app.bansayo.android.sensors

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

internal object SecureImuWire {
    const val HEADER = 11
    const val NONCE = 12
    const val CHALLENGE = 16
    const val COUNTER = 8
    const val TAG = 16
    private val random = SecureRandom()
    private val dataMagic = "BSE1".toByteArray(Charsets.US_ASCII)
    private val challengeMagic = "BCH1".toByteArray(Charsets.US_ASCII)
    private val idPattern = Regex("([0-9A-F]{2}:){5}[0-9A-F]{2}/[0-9]{1,3}")

    fun validId(id: String) = idPattern.matches(id) && id.substringAfter('/').toInt() in 0..255
    fun freshChallenge() = ByteArray(CHALLENGE).also(random::nextBytes)
    fun freshKey() = ByteArray(32).also(random::nextBytes)

    fun id(bytes: ByteArray, length: Int): String? {
        if (length < HEADER + NONCE + TAG || length > bytes.size || !dataMagic.indices.all { bytes[it] == dataMagic[it] }) return null
        val mac = (4..9).joinToString(":") { "%02X".format(java.util.Locale.ROOT, bytes[it].toInt() and 255) }
        return "$mac/${bytes[10].toInt() and 255}"
    }

    fun decrypt(key: ByteArray, bytes: ByteArray, length: Int): ByteArray? {
        if (id(bytes, length) == null || length !in (HEADER + NONCE + TAG + CHALLENGE + COUNTER + 64)..(HEADER + NONCE + TAG + CHALLENGE + COUNTER + 72)) return null
        return runCatching {
            cipher(Cipher.DECRYPT_MODE, key, bytes.copyOfRange(HEADER, HEADER + NONCE), bytes.copyOfRange(0, HEADER))
                .doFinal(bytes, HEADER + NONCE, length - HEADER - NONCE)
        }.getOrNull()
    }

    fun challenge(key: ByteArray, id: String, challenge: ByteArray): ByteArray {
        require(validId(id) && challenge.size == CHALLENGE)
        val header = challengeMagic + id.substringBefore('/').split(':').map { it.toInt(16).toByte() }.toByteArray() + byteArrayOf(id.substringAfter('/').toInt().toByte())
        val nonce = ByteArray(NONCE).also(random::nextBytes)
        return header + nonce + cipher(Cipher.ENCRYPT_MODE, key, nonce, header).doFinal(challenge)
    }

    fun counter(plain: ByteArray): Long = ByteBuffer.wrap(plain, CHALLENGE, COUNTER).order(ByteOrder.LITTLE_ENDIAN).long

    private fun cipher(mode: Int, key: ByteArray, nonce: ByteArray, aad: ByteArray): Cipher =
        Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
            updateAAD(aad)
        }
}
