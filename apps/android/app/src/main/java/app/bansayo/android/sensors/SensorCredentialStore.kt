package app.bansayo.android.sensors

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal data class SensorCredentials(
    val active: Map<String, ByteArray>,
    val pending: Map<String, ByteArray>,
)

internal class SensorCredentialStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("sensor-credentials-v1", Context.MODE_PRIVATE)

    fun stage(id: String, key: ByteArray) = synchronized(lock) {
        require(SecureImuWire.validId(id) && key.size == 32)
        val enrolled = ids()
        check(id in enrolled || enrolled.size < MAX_CREDENTIALS) { "Remove unused sensor credentials before pairing more." }
        val encoded = seal(pendingName(id), key)
        check(prefs.edit().putString(pendingName(id), encoded).commit()) { "Cannot stage sensor credential." }
    }

    fun confirm(id: String, candidate: ByteArray): Unit = synchronized(lock) {
        require(SecureImuWire.validId(id) && candidate.size == 32)
        val staged = prefs.getString(pendingName(id), null)
        val name = if (staged != null) pendingName(id) else id
        val encoded = staged ?: prefs.getString(id, null) ?: error("Sensor credential is missing.")
        val stored = open(name, encoded, wrappingKey())
        try {
            check(java.security.MessageDigest.isEqual(stored, candidate)) { "Sensor credential has changed." }
            if (staged != null) {
                check(prefs.edit().putString(id, seal(id, candidate)).remove(pendingName(id)).commit()) {
                    "Cannot confirm sensor credential."
                }
            }
        } finally { stored.fill(0) }
        Unit
    }

    fun load(): SensorCredentials = synchronized(lock) {
        if (prefs.all.isEmpty()) return@synchronized SensorCredentials(emptyMap(), emptyMap())
        val key = wrappingKey()
        val active = linkedMapOf<String, ByteArray>()
        val pending = linkedMapOf<String, ByteArray>()
        try {
            prefs.all.forEach { (name, raw) ->
                val id = name.removePrefix(PENDING_PREFIX)
                if (SecureImuWire.validId(id) && raw is String) {
                    val slot = if (name.startsWith(PENDING_PREFIX)) pending else active
                    slot[id] = open(name, raw, key)
                }
            }
            SensorCredentials(active, pending)
        } catch (error: Exception) {
            active.values.forEach { it.fill(0) }
            pending.values.forEach { it.fill(0) }
            throw error
        }
    }

    fun ids(): Set<String> = synchronized(lock) {
        prefs.all.keys.map { it.removePrefix(PENDING_PREFIX) }.filter(SecureImuWire::validId).toSet()
    }

    fun remove(id: String) = synchronized(lock) {
        check(prefs.edit().remove(id).remove(pendingName(id)).commit()) { "Cannot remove sensor credential." }
    }

    private fun pendingName(id: String) = PENDING_PREFIX + id

    private fun seal(name: String, key: ByteArray): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, wrappingKey())
        cipher.updateAAD(name.toByteArray(Charsets.US_ASCII))
        return Base64.encodeToString(cipher.iv + cipher.doFinal(key), Base64.NO_WRAP)
    }

    private fun open(name: String, encoded: String, key: SecretKey): ByteArray {
        val bytes = Base64.decode(encoded, Base64.NO_WRAP)
        require(bytes.size == 60)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, 12))
        cipher.updateAAD(name.toByteArray(Charsets.US_ASCII))
        return cipher.doFinal(bytes, 12, bytes.size - 12)
    }

    private fun wrappingKey(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        check(prefs.all.isEmpty()) { "Sensor credential wrapping key is missing; reset pairing." }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build())
        }.generateKey()
    }

    private companion object {
        const val ALIAS = "bansayo.sensor.credentials.v1"
        const val PENDING_PREFIX = "pending:"
        const val MAX_CREDENTIALS = 64
        val lock = Any()
    }
}
