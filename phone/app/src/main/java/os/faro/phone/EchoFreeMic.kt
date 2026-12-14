package os.faro.phone

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.os.Handler
import android.os.Looper
import org.vosk.Recognizer
import org.vosk.android.RecognitionListener

/**
 * The wake phrase's microphone. Like Vosk's own SpeechService, but with the phone's echo canceller
 * and noise suppressor switched on where the phone has them: the music, the video or the voice the
 * phone itself is playing is taken out of what the microphone hears, so "hey Norton" is caught
 * over the music (as far as each phone's canceller can; the music still goes down the moment the
 * phrase is heard).
 */
class EchoFreeMic(private val recognizer: Recognizer, private val listener: RecognitionListener) {
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var running = false
    private var thread: Thread? = null

    @SuppressLint("MissingPermission")
    fun start(): Boolean {
        val rate = 16000
        val minimum = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (minimum <= 0) return false
        val record = try {
            AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum, rate))
        } catch (_: Exception) { return false }
        if (record.state != AudioRecord.STATE_INITIALIZED) { record.release(); return false }
        val session = record.audioSessionId
        val effects = listOfNotNull(
            if (AcousticEchoCanceler.isAvailable()) runCatching { AcousticEchoCanceler.create(session)?.apply { enabled = true } }.getOrNull() else null,
            if (NoiseSuppressor.isAvailable()) runCatching { NoiseSuppressor.create(session)?.apply { enabled = true } }.getOrNull() else null,
            if (AutomaticGainControl.isAvailable()) runCatching { AutomaticGainControl.create(session)?.apply { enabled = true } }.getOrNull() else null,
        )
        running = true
        thread = Thread({
            val buffer = ShortArray(rate / 5)
            try {
                record.startRecording()
                while (running && !Thread.currentThread().isInterrupted) {
                    val read = record.read(buffer, 0, buffer.size)
                    if (read < 0) throw IllegalStateException("microphone read $read")
                    if (read == 0) continue
                    if (recognizer.acceptWaveForm(buffer, read)) {
                        val result = recognizer.result
                        main.post { if (running) listener.onResult(result) }
                    }
                }
            } catch (e: Exception) {
                if (running) main.post { listener.onError(e) }
            } finally {
                try { record.stop() } catch (_: Exception) {}
                record.release()
                effects.forEach { runCatching { it.release() } }
            }
        }, "faro-wake").also { it.start() }
        return true
    }

    fun stop() {
        running = false
        thread?.interrupt()
        thread = null
    }
}
