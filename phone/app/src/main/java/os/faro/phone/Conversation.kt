package os.faro.phone

import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sqrt

/**
 * A hands-free conversation with the agent, with the phone's own microphone.
 *
 * The microphone stays open (no chimes, no on and off) in plain recording mode, not call
 * mode, so music keeps playing where it was, Bluetooth included. The app hears where each
 * phrase starts and ends; the phrase goes to the owner's Faro server, which turns it into
 * text and sends it to the agent. While the agent's answer is read aloud, nothing is taken
 * down, so it does not hear itself.
 */
class Conversation(private val service: FaroAccessibilityService) {

    var active = false
        private set
    @Volatile private var speaking = false
    private var thread: Thread? = null
    private val main = Handler(Looper.getMainLooper())

    fun start() {
        if (active) return
        active = true
        service.conversationChanged(true)
        thread = Thread({ listen() }, "faro-listen").also { it.start() }
    }

    fun stop() {
        if (!active) return
        active = false
        thread?.interrupt()
        thread = null
        service.conversationChanged(false)
    }

    fun speakingStarted() {
        speaking = true
    }

    /** A short tail after the voice stops: the room's echo dies down first. */
    fun speakingDone() {
        main.postDelayed({ speaking = false }, 400)
    }

    private fun rms(frame: ShortArray, n: Int): Double {
        var sum = 0.0
        for (i in 0 until n) sum += frame[i].toDouble() * frame[i]
        return sqrt(sum / n)
    }

    private fun listen() {
        val rate = 16_000
        val minimum = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val recorder = try {
            AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum, rate))
        } catch (e: SecurityException) {
            service.conversationProblem(service.getString(R.string.mic_permission))
            main.post { stop() }
            return
        }
        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            recorder.release()
            service.conversationProblem(service.getString(R.string.mic_unavailable))
            main.post { stop() }
            return
        }
        val frame = ShortArray(320) // 20 ms
        val preroll = ArrayDeque<ShortArray>()
        val phrase = ArrayList<ShortArray>()
        var inPhrase = false
        var loud = 0
        var quietMs = 0
        var phraseMs = 0
        var floor = 120.0 // the room's own noise, learned while nobody speaks
        var voice = 0.0 // how loud the person speaks in this phrase
        try {
            recorder.startRecording()
            service.conversationListening()
            while (active && !Thread.currentThread().isInterrupted) {
                val n = recorder.read(frame, 0, frame.size)
                if (n <= 0) continue
                if (speaking) {
                    if (inPhrase || preroll.isNotEmpty()) { inPhrase = false; phrase.clear(); preroll.clear(); loud = 0 }
                    continue
                }
                val slice = frame.copyOf(n)
                val level = rms(slice, n)
                val threshold = maxOf(floor * 3.0, 220.0)
                if (!inPhrase) {
                    preroll.addLast(slice)
                    if (preroll.size > 18) preroll.removeFirst()
                    if (level > threshold) loud++ else {
                        loud = 0
                        floor = minOf(1500.0, floor * 0.98 + level * 0.02)
                    }
                    if (loud >= 4) {
                        inPhrase = true
                        phrase.clear()
                        phrase.addAll(preroll)
                        preroll.clear()
                        quietMs = 0
                        phraseMs = 0
                        voice = level
                        service.conversationHearing()
                    }
                    continue
                }
                phrase.add(slice)
                phraseMs += 20
                // A phrase ends when the sound falls well below the person's own voice, even with
                // music or noise around, not only when the room goes silent.
                voice = if (level > voice) level else maxOf(level, voice * 0.999)
                val quietBelow = maxOf(threshold * 0.8, voice * 0.28)
                quietMs = if (level > quietBelow) 0 else quietMs + 20
                if (quietMs >= Prefs.pauseMs(service) || phraseMs >= 25_000) {
                    inPhrase = false
                    loud = 0
                    // Very short sounds (a cough, a click) are not phrases.
                    if (phraseMs - quietMs >= 350) service.sendSpeech(wav(phrase, rate))
                    else service.conversationListening()
                    phrase.clear()
                }
            }
        } catch (e: Exception) {
            service.conversationProblem(service.getString(R.string.mic_error, -1))
        } finally {
            try { recorder.stop() } catch (_: Exception) {}
            recorder.release()
        }
    }

    private fun wav(frames: List<ShortArray>, rate: Int): ByteArray {
        val samples = frames.sumOf { it.size }
        val pcm = ByteBuffer.allocate(samples * 2).order(ByteOrder.LITTLE_ENDIAN)
        for (f in frames) for (s in f) pcm.putShort(s)
        val out = ByteArrayOutputStream(44 + samples * 2)
        val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        header.put("RIFF".toByteArray()).putInt(36 + samples * 2).put("WAVE".toByteArray())
        header.put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(1).putInt(rate).putInt(rate * 2).putShort(2).putShort(16)
        header.put("data".toByteArray()).putInt(samples * 2)
        out.write(header.array())
        out.write(pcm.array())
        return out.toByteArray()
    }
}
