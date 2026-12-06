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
    private val discoveryMagic = "BSD1".toByteArray(Charsets.US_ASCII)
    private val migrationMagic = "BCH2".toByteArray(Charsets.US_ASCII)
    private val discoveryPayload = "find".toByteArray(Charsets.US_ASCII)
    private val idPattern = Regex("([0-9A-F]{2}:){5}[0-9A-F]{2}/[0-9]{1,3}")

    fun validId(id: String) = idPattern.matches(id) && id.substringAfter('/').toInt() in 0..255
    fun freshChallenge() = ByteArray(CHALLENGE).also(random::nextBytes)
    fun freshKey() = ByteArray(32).also(random::nextBytes)

    fun id(bytes: ByteArray, length: Int): String? = identity(bytes, length, dataMagic)

    fun discoveryId(bytes: ByteArray, length: Int): String? =
        if (length == HEADER + NONCE + TAG + discoveryPayload.size) identity(bytes, length, discoveryMagic) else null

    private fun identity(bytes: ByteArray, length: Int, magic: ByteArray): String? {
        if (length < HEADER + NONCE + TAG || length > bytes.size || !magic.indices.all { bytes[it] == magic[it] }) return null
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

    fun discoveryNonce(key: ByteArray, bytes: ByteArray, length: Int): ByteArray? {
        if (discoveryId(bytes, length) == null) return null
        val nonce = bytes.copyOfRange(HEADER, HEADER + NONCE)
        val plain = runCatching {
            cipher(Cipher.DECRYPT_MODE, key, nonce, bytes.copyOfRange(0, HEADER))
                .doFinal(bytes, HEADER + NONCE, length - HEADER - NONCE)
        }.getOrNull() ?: return null
        return try { nonce.takeIf { plain.contentEquals(discoveryPayload) } } finally { plain.fill(0) }
    }

    fun challenge(key: ByteArray, id: String, challenge: ByteArray): ByteArray {
        require(challenge.size == CHALLENGE)
        return encrypt(key, id, challengeMagic, challenge)
    }

    fun migration(key: ByteArray, id: String, challenge: ByteArray, probe: ByteArray, address: ByteArray): ByteArray {
        require(challenge.size == CHALLENGE && probe.size == NONCE && address.size == 4)
        return encrypt(key, id, migrationMagic, challenge + probe + address)
    }

    private fun encrypt(key: ByteArray, id: String, magic: ByteArray, plain: ByteArray): ByteArray {
        require(validId(id))
        val header = magic + id.substringBefore('/').split(':').map { it.toInt(16).toByte() }.toByteArray() + byteArrayOf(id.substringAfter('/').toInt().toByte())
        val nonce = ByteArray(NONCE).also(random::nextBytes)
        return header + nonce + cipher(Cipher.ENCRYPT_MODE, key, nonce, header).doFinal(plain)
    }

    fun counter(plain: ByteArray): Long = ByteBuffer.wrap(plain, CHALLENGE, COUNTER).order(ByteOrder.LITTLE_ENDIAN).long

    private fun cipher(mode: Int, key: ByteArray, nonce: ByteArray, aad: ByteArray): Cipher =
        Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
            updateAAD(aad)
        }
}
