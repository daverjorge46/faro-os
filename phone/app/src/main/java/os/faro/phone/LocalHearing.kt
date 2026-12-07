package os.faro.phone

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.audio.AudioSource
import com.google.mlkit.genai.speechrecognition.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import java.util.concurrent.LinkedBlockingQueue

/**
 * A phrase of a call turned into text on the phone itself (Google's ML Kit speech recognition,
 * its advanced model on phones that have it, like the Pixel 10), while the owner says it: when
 * the pause comes, the text is ready, instead of the phrase going to the server to be
 * transcribed there (about two seconds). Nothing leaves the phone but the text. If the phone
 * cannot (older Android, the language still downloading, an error), the phrase goes to the
 * server as before.
 *
 * The call's own microphone feeds it, as it hears (16 kHz, real time), so the echo cancelling
 * and the noise handling of the call stay the same.
 */
class LocalHearing private constructor(private val inRate: Int) {

    companion object {
        private const val RATE = 16_000
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        private val main = Handler(Looper.getMainLooper())
        private var client: SpeechRecognizer? = null
        private var clientLang = ""
        @Volatile private var ready = false
        @Volatile private var preparing = false
        /** One phrase at a time: the next waits for this one's text (else it goes to the server). */
        @Volatile private var busy = false
        /** Ready to turn phrases into text here (for the app's settings). */
        val isReady: Boolean get() = ready

        /** Why the last phrase was not heard here (for the call's diagnostics on the server). */
        @Volatile var problem = ""
            private set

        private fun localeFor(lang: String): Locale = if (lang.startsWith("en")) Locale.US else Locale("es", "ES")

        /** Gets the phone ready for the call's language (the model may need downloading once). */
        fun prepare(ctx: Context) {
            if (Build.VERSION.SDK_INT < 31 || !Prefs.localHearing(ctx)) return
            val lang = Prefs.voiceLang(ctx)
            if ((ready || preparing) && clientLang == lang) return
            preparing = true
            ready = false
            scope.launch {
                try {
                    try { client?.close() } catch (_: Exception) {}
                    client = null
                    // The advanced model where the phone has it (Pixel 10), else the basic one
                    // (most phones with Android 12 or later).
                    var last = "not available on this phone"
                    for (mode in listOf(SpeechRecognizerOptions.Mode.MODE_ADVANCED, SpeechRecognizerOptions.Mode.MODE_BASIC)) {
                        val options = speechRecognizerOptions {
                            locale = localeFor(lang)
                            preferredMode = mode
                        }
                        val c = SpeechRecognition.getClient(options)
                        val status = try { c.checkStatus() } catch (e: Exception) {
                            last = "could not check: ${e.javaClass.simpleName} ${e.message ?: ""}".take(110)
                            try { c.close() } catch (_: Exception) {}
                            continue
                        }
                        if (status == FeatureStatus.UNAVAILABLE) {
                            try { c.close() } catch (_: Exception) {}
                            continue
                        }
                        client = c
                        clientLang = lang
                        when (status) {
                            FeatureStatus.AVAILABLE -> ready = true
                            FeatureStatus.DOWNLOADABLE -> {
                                problem = "downloading the language"
                                c.download().collect { download ->
                                    if (download is DownloadStatus.DownloadCompleted) ready = true
                                    if (download is DownloadStatus.DownloadFailed) problem = "language download failed"
                                }
                            }
                            FeatureStatus.DOWNLOADING -> problem = "the language is downloading"
                            else -> problem = "status $status"
                        }
                        if (ready) problem = ""
                        return@launch
                    }
                    problem = last
                } catch (e: Exception) {
                    problem = "could not start: ${e.javaClass.simpleName} ${e.message ?: ""}".take(110)
                } finally {
                    preparing = false
                }
            }
        }

        /** Starts hearing a phrase, or null when the phone cannot (then it goes to the server). */
        fun begin(ctx: Context, inRate: Int): LocalHearing? {
            if (Build.VERSION.SDK_INT < 31) { problem = "Android older than 12"; return null }
            if (!Prefs.localHearing(ctx)) { problem = "turned off"; return null }
            prepare(ctx)
            val c = client
            if (!ready || c == null) { if (problem.isBlank()) problem = "getting ready"; return null }
            if (busy) { problem = "still hearing the phrase before"; return null }
            return try { LocalHearing(inRate).also { it.start(c) } } catch (e: Exception) {
                problem = "could not start: ${e.javaClass.simpleName}"
                null
            }
        }
    }

    private val pipe = ParcelFileDescriptor.createPipe()
    private val out: OutputStream = ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])
    private val queue = LinkedBlockingQueue<ByteArray>()
    private val end = ByteArray(0)
    private val finals = StringBuilder()
    @Volatile private var partial = ""
    @Volatile private var failed = false
    @Volatile private var finished = false
    private var job: Job? = null
    private var source: AudioSource? = null
    private var done: ((String?) -> Unit)? = null
    /** Where the resampling is between frames (24 kHz in, 16 kHz out). */
    private var carry = 0.0

    // Written apart from the microphone's thread, as the sound comes (real time, as it wants).
    private val writer = Thread({
        try {
            while (true) {
                val bytes = queue.take()
                if (bytes === end) break
                out.write(bytes)
            }
        } catch (_: Exception) {}
        try { out.close() } catch (_: Exception) {}
    }, "faro-hearing")

    private fun start(c: SpeechRecognizer) {
        busy = true
        val audio = AudioSource.fromPfd(pipe[0], AudioSource.Mode.STREAMING)
        source = audio
        writer.start()
        job = scope.launch {
            try {
                c.startRecognition(speechRecognizerRequest { audioSource = audio }).collect { response ->
                    when (response) {
                        is SpeechRecognizerResponse.PartialTextResponse -> partial = response.text
                        is SpeechRecognizerResponse.FinalTextResponse -> {
                            if (finals.isNotEmpty()) finals.append(' ')
                            finals.append(response.text)
                            partial = ""
                        }
                        is SpeechRecognizerResponse.ErrorResponse -> {
                            problem = "error: $response".take(110)
                            failed = true
                            // The recognizer closes itself after a while unused: a new one for
                            // the next phrase (this one goes to the server).
                            if ("closed" in response.toString()) ready = false
                        }
                        else -> {}
                    }
                }
            } catch (e: Exception) {
                if (!finished) {
                    problem = "error: ${e.javaClass.simpleName} ${e.message ?: ""}".take(110)
                    failed = true
                    if ("closed" in (e.message ?: "")) ready = false
                }
            } finally {
                main.post { deliver() }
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
        main.post { done = then }
        queue.offer(end)
        // The last words come right after the end of the sound; what is there after 2 s is the phrase.
        main.postDelayed({ deliver(force = true) }, 2000)
    }

    /** The phrase was dropped (too short, muted). */
    fun cancel() {
        finished = true
        main.post { done = null }
        queue.offer(end)
        stop()
    }

    private fun deliver(force: Boolean = false) {
        val then = done ?: return
        if (!force && job?.isActive == true) return
        done = null
        val text = (finals.toString() + " " + partial).trim()
        stop()
        if (failed && text.isEmpty()) return then(null)
        if (text.isEmpty()) {
            if (!failed) problem = "heard nothing"
            return then(null)
        }
        then(text)
    }

    private fun stop() {
        val c = client
        val running = job
        scope.launch {
            try { if (running?.isActive == true) c?.stopRecognition() } catch (_: Exception) {}
            running?.cancel()
            try { pipe[0].close() } catch (_: Exception) {}
            busy = false
        }
    }
}
