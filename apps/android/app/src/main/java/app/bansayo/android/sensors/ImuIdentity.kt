package app.bansayo.android.sensors

internal object ImuIdentity {
    private const val HEX = "0123456789ABCDEF"

    fun format(bytes: ByteArray, macOffset: Int, sensorOffset: Int): String = buildString(21) {
        for (i in 0..5) {
            if (i > 0) append(':')
            val value = bytes[macOffset + i].toInt() and 255
            append(HEX[value ushr 4])
            append(HEX[value and 15])
        }
        append('/')
        append(bytes[sensorOffset].toInt() and 255)
    }
}
