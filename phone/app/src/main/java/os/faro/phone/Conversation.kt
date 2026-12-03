package os.faro.phone

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/**
 * A hands-free conversation with the agent: listens, sends what the owner said, stops
 * listening while the agent's answer is read aloud (so it does not hear itself), then
 * listens again. Runs until the owner ends it.
 */
class Conversation(private val service: FaroAccessibilityService) {

    var active = false
        private set
    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var onDevice = true
    private var listening = false
    private var speaking = false
    private var failures = 0
    private val listenNow = Runnable { listen() }

    fun start() {
        if (active) return
        active = true
        failures = 0
        service.conversationChanged(true)
        listen()
    }

    fun stop() {
        if (!active) return
        active = false
        listening = false
        main.removeCallbacks(listenNow)
        recognizer?.destroy()
        recognizer = null
        service.conversationChanged(false)
    }

    /** The agent starts speaking: stop listening so the microphone does not hear it. */
    fun speakingStarted() {
        speaking = true
        main.removeCallbacks(listenNow)
        if (listening) {
            listening = false
            recognizer?.cancel()
        }
    }

    fun speakingDone() {
        speaking = false
        later(300)
    }

    private fun later(ms: Long) {
        main.removeCallbacks(listenNow)
        if (active) main.postDelayed(listenNow, ms)
    }

    private fun create(): SpeechRecognizer? {
        val r = when {
            onDevice && Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(service) ->
                SpeechRecognizer.createOnDeviceSpeechRecognizer(service)
            SpeechRecognizer.isRecognitionAvailable(service) -> SpeechRecognizer.createSpeechRecognizer(service)
            else -> null
        }
        r?.setRecognitionListener(listener)
        return r
    }

    private fun listen() {
        if (!active || speaking || listening) return
        val r = recognizer ?: create()?.also { recognizer = it }
        if (r == null) {
            service.conversationProblem(service.getString(R.string.mic_unavailable))
            stop()
            return
        }
        listening = true
        service.conversationListening()
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, Prefs.voiceLang(service))
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L)
        try {
            r.startListening(intent)
        } catch (e: Exception) {
            listening = false
            restartRecognizer(1000)
        }
    }

    private fun restartRecognizer(ms: Long) {
        recognizer?.destroy()
        recognizer = null
        later(ms)
    }

    private val listener = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {}
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}
        override fun onEvent(eventType: Int, params: Bundle?) {}

        override fun onPartialResults(partialResults: Bundle?) {
            partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                ?.takeIf { it.isNotBlank() }?.let { service.conversationPartial(it) }
        }

        override fun onResults(results: Bundle?) {
            listening = false
            failures = 0
            val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
            if (text.isNotEmpty()) service.ask(text)
            later(200)
        }

        override fun onError(error: Int) {
            listening = false
            if (!active || speaking) return
            when (error) {
                SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> later(150)
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                    service.conversationProblem(service.getString(R.string.mic_permission))
                    stop()
                }
                // 12, 13: the on-device recognizer lacks this language; use the regular one.
                12, 13 -> { onDevice = false; restartRecognizer(200) }
                else -> {
                    failures++
                    if (failures >= 6) {
                        service.conversationProblem(service.getString(R.string.mic_error, error))
                        stop()
                    } else {
                        restartRecognizer(800L * failures)
                    }
                }
            }
        }
    }
}
