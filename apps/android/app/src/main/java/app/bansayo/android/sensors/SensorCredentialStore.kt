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

internal class SensorCredentialStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("sensor-credentials-v1", Context.MODE_PRIVATE)

    fun save(id: String, key: ByteArray) = synchronized(lock) {
        require(SecureImuWire.validId(id) && key.size == 32)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, wrappingKey())
        cipher.updateAAD(id.toByteArray(Charsets.US_ASCII))
        val encoded = Base64.encodeToString(cipher.iv + cipher.doFinal(key), Base64.NO_WRAP)
        check(prefs.contains(id) || prefs.all.size < MAX_CREDENTIALS) { "Remove unused sensor credentials before pairing more." }
        check(prefs.edit().putString(id, encoded).commit()) { "Cannot save sensor credential." }
    }

    fun load(): Map<String, ByteArray> = synchronized(lock) {
        if (prefs.all.isEmpty()) return@synchronized emptyMap()
        val key = wrappingKey()
        prefs.all.mapNotNull { (id, raw) ->
            if (!SecureImuWire.validId(id) || raw !is String) return@mapNotNull null
            val bytes = Base64.decode(raw, Base64.NO_WRAP)
            require(bytes.size == 60)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, 12))
            cipher.updateAAD(id.toByteArray(Charsets.US_ASCII))
            id to cipher.doFinal(bytes, 12, bytes.size - 12)
        }.toMap()
    }

    fun ids(): Set<String> = synchronized(lock) { prefs.all.keys.filter(SecureImuWire::validId).toSet() }

    fun remove(id: String) = synchronized(lock) {
        check(prefs.edit().remove(id).commit()) { "Cannot remove sensor credential." }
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
        const val MAX_CREDENTIALS = 64
        val lock = Any()
    }
}
