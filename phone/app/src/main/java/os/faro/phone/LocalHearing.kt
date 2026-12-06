package os.faro.phone

import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.LinkedBlockingQueue

/**
 * A phrase of a call turned into text on the phone itself (Google's on-device recognition),
 * while the owner says it: when the pause comes, the text is ready, instead of the phrase
 * going to the server to be transcribed there (about two seconds). Nothing leaves the phone
 * but the text. If the phone cannot (Android older than 13, no recognition for the language,
 * an error), the phrase goes to the server as before.
 *
 * The call's own microphone feeds it (the recognizer does not open one), so the echo
 * cancelling and the noise handling of the call stay the same.
 */
@android.annotation.TargetApi(33)
class LocalHearing private constructor(private val ctx: Context, private val inRate: Int, private val lang: String) {

    companion object {
        private const val RATE = 16_000
        /** Languages the phone said it cannot recognise, until the app restarts. */
        private val missing = mutableSetOf<String>()
        /** Why the last phrase was not heard here (for the call's diagnostics on the server). */
        @Volatile var problem = ""
            private set

        /** Starts hearing a phrase, or null when the phone cannot. */
        fun begin(ctx: Context, inRate: Int): LocalHearing? {
            if (Build.VERSION.SDK_INT < 33) { problem = "Android older than 13"; return null }
            if (!Prefs.localHearing(ctx)) { problem = "turned off"; return null }
            if (Prefs.voiceLang(ctx) in missing) { problem = "no ${Prefs.voiceLang(ctx)} on the phone (download asked)"; return null }
            if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx)) { problem = "no on-device recognition"; return null }
            return try { LocalHearing(ctx, inRate, Prefs.voiceLang(ctx)).also { it.start() } } catch (e: Exception) { problem = "could not start: ${e.javaClass.simpleName}"; null }
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private val pipe = ParcelFileDescriptor.createPipe()
    private val out: OutputStream = ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])
    private val queue = LinkedBlockingQueue<ByteArray>()
    private val end = ByteArray(0)
    private var recognizer: SpeechRecognizer? = null
    @Volatile private var text: String? = null
    @Volatile private var over = false
    @Volatile private var finished = false
    private var done: ((String?) -> Unit)? = null
    /** Where the resampling is between frames (24 kHz in, 16 kHz out). */
    private var carry = 0.0

    // Written apart from the microphone's thread: the pipe can fill while the recognizer starts.
    private val writer = Thread({
        try {
            while (true) {
                val bytes = queue.take()
                if (bytes === end) break
                out.write(bytes)
            }
        } catch (_: Exception) {}
        try { out.close() } catch (_: Exception) {}
    }, "faro-hearing").also { it.start() }

    private fun start() {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
            .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
            .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, pipe[0])
            .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
            .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
            .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, RATE)
            // Faro decides when the phrase is over (its pause): the recognizer must not stop first.
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 15_000L)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 15_000L)
        main.post {
            try {
                val r = SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx)
                recognizer = r
                r.setRecognitionListener(listener)
                r.startListening(intent)
            } catch (e: Exception) {
                problem = "recognizer failed: ${e.javaClass.simpleName}"
                over = true
                deliver()
            }
        }
    }

    /** Sound of the phrase, as the microphone hears it. */
    fun write(frame: ShortArray) {
        if (finished) return
        val step = inRate.toDouble() / RATE
        val buffer = ByteBuffer.allocate((frame.size / step + 2).toInt() * 2).order(ByteOrder.LITTLE_ENDIAN)
        var at = carry
        while (at < frame.size) {
            buffer.putShort(frame[at.toInt()])
            at += step
        }
        carry = at - frame.size
        queue.offer(buffer.array().copyOf(buffer.position()))
    }

    /** The phrase is over: its text (null if the phone could not hear it) comes to `then`, on the main thread. */
    fun finish(then: (String?) -> Unit) {
        if (finished) return
        finished = true
        done = then
        // Heard before the end of the phrase: it may have stopped early, so the text is not trusted.
        if (over) text = null
        queue.offer(end)
        main.postDelayed({
            if (!over) problem = "no answer in 3 s"
            over = true
            deliver()
        }, 3000)
        deliver()
    }

    /** The phrase was dropped (too short, muted). */
    fun cancel() {
        finished = true
        done = null
        queue.offer(end)
        main.post { close() }
    }

    private fun deliver() {
        if (!over || !finished) return
        val then = done ?: return
        done = null
        close()
        then(text?.trim()?.takeIf { it.isNotEmpty() })
    }

    private fun close() {
        try { recognizer?.cancel() } catch (_: Exception) {}
        try { recognizer?.destroy() } catch (_: Exception) {}
        recognizer = null
        try { pipe[0].close() } catch (_: Exception) {}
    }

    private val listener = object : RecognitionListener {
        override fun onResults(results: Bundle?) {
            val heard = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
            // Results before Faro's end of the phrase are not the whole phrase.
            text = if (finished) heard else null
            if (!finished) problem = "stopped before the end of the phrase"
            else if (heard.isNullOrBlank()) problem = "heard nothing"
            over = true
            deliver()
        }

        override fun onError(error: Int) {
            problem = "error $error"
            if (error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED || error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE) {
                missing += lang
                // The phone can fetch the language for next time (Android asks the owner if needed).
                if (Build.VERSION.SDK_INT >= 33) try { recognizer?.triggerModelDownload(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)) } catch (_: Exception) {}
            }
            text = null
            over = true
            deliver()
        }

        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {}
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}
        override fun onPartialResults(partialResults: Bundle?) {}
        override fun onEvent(eventType: Int, params: Bundle?) {}
    }
}
