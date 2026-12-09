package app.bansayo.android.solo

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log

enum class Voice { START, STOP, NEXT }

/** The spoken command in a recognised phrase, matched as a whole word in any case; the last one said wins. */
fun heardCommand(phrase: String): Voice? =
    Regex("""\b(start|stop|next|done)\b""", RegexOption.IGNORE_CASE).findAll(phrase).lastOrNull()
        ?.let { when (it.value.lowercase()) { "stop" -> Voice.STOP; "start" -> Voice.START; else -> Voice.NEXT } }

/**
 * Listens for "start" and "stop" until [stop]. SpeechRecognizer is one-shot, so it restarts after every result
 * or error. Prefers the on-device recognizer, so nothing leaves the phone where Android supports it.
 */
class VoiceCommand(private val context: Context, private val onCommand: (Voice) -> Unit, private val onState: (String) -> Unit) {
    private val handler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var listening = false
    private var onDevice = false

    val available: Boolean
        get() = (Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) ||
            SpeechRecognizer.isRecognitionAvailable(context)

    fun start() {
        if (listening) return
        if (!available) { onState("Voice start unavailable: no speech recognizer on this phone"); return }
        listening = true
        create(Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context))
        listen()
    }

    private fun create(local: Boolean) {
        recognizer?.destroy()
        onDevice = local
        Log.d(TAG, "listening, on-device=$local")
        recognizer = (if (local && Build.VERSION.SDK_INT >= 31) SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        else SpeechRecognizer.createSpeechRecognizer(context)).apply { setRecognitionListener(listener) }
    }

    fun stop() {
        listening = false
        handler.removeCallbacksAndMessages(null)
        recognizer?.destroy()
        recognizer = null
    }

    private fun listen() {
        if (!listening) return
        onState("Listening · say “start”, “next” or “stop”")
        recognizer?.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            // Use the phone's own English variant (en-GB, en-IN…): only its model is usually installed.
            val locale = java.util.Locale.getDefault()
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, if (locale.language == "en") locale.toLanguageTag() else "en-US")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        })
    }

    /** Acts on the command in [results], then starts a fresh utterance so one spoken word acts once. */
    private fun heard(results: Bundle?): Boolean {
        val phrases = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION).orEmpty()
        if (phrases.isNotEmpty()) Log.d(TAG, "heard $phrases")
        val command = phrases.firstNotNullOfOrNull(::heardCommand)
        if (!listening || command == null) return false
        // cancel() leaves this recognizer failing with ERROR_CLIENT on every restart: use a fresh one.
        create(onDevice)
        handler.removeCallbacksAndMessages(null)
        handler.postDelayed(::listen, RESTART_MS)
        onCommand(command)
        return true
    }

    private val listener = object : RecognitionListener {
        override fun onPartialResults(partialResults: Bundle?) { heard(partialResults) }
        override fun onResults(results: Bundle?) { if (!heard(results)) handler.postDelayed(::listen, RESTART_MS) }
        override fun onError(error: Int) {
            Log.d(TAG, "recognizer error $error")
            when (error) {
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> { stop(); onState("Microphone permission needed for voice start") }
                // The on-device recognizer may lack the English model: fall back to the system recognizer (still prefers offline).
                SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ->
                    if (onDevice && listening) { create(false); handler.postDelayed(::listen, RESTART_MS) }
                    else { stop(); onState("Voice start unavailable: English speech recognition not installed") }
                SpeechRecognizer.ERROR_CLIENT -> if (listening) { create(onDevice); handler.postDelayed(::listen, RESTART_MS) }
                // No speech, timeouts and busy recognizers are routine while idle: listen again.
                else -> if (listening) handler.postDelayed(::listen, RESTART_MS)
            }
        }
        override fun onReadyForSpeech(params: Bundle?) = Unit
        override fun onBeginningOfSpeech() = Unit
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit
    }

    private companion object {
        const val RESTART_MS = 300L
        const val TAG = "BansayoVoice"
    }
}
