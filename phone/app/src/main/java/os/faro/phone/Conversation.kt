package os.faro.phone

import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Handler
import android.os.Looper
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sqrt

/**
 * A call with the agent, as in a phone call: the microphone stays open the whole time, the
 * phone cancels the echo of the agent's own voice, so the owner can speak at any moment, even
 * over the agent, which then stops and listens. Keeps going in the background, whatever app
 * is on screen.
 *
 * What the owner says goes to Faro phrase by phrase (turned into text there and sent to the
 * agent's conversation); the agent's answers come back as its own voice.
 *
 * Like any call, it puts the phone in call mode: Bluetooth headphones switch to their call
 * profile, so music pauses or sounds lower until the call ends.
 */
class Conversation(private val service: FaroAccessibilityService) {

    var active = false
        private set
    @Volatile private var speaking = false
    private var thread: Thread? = null
    private var player: MediaPlayer? = null
    private var playerDone: (() -> Unit)? = null
    private val main = Handler(Looper.getMainLooper())
    private val audio = service.getSystemService(AudioManager::class.java)
    private var previousMode = AudioManager.MODE_NORMAL

    fun start() {
        if (active) return
        active = true
        enterCall()
        service.conversationChanged(true)
        thread = Thread({ listen() }, "faro-call").also { it.start() }
    }

    fun stop() {
        if (!active) return
        active = false
        thread?.interrupt()
        thread = null
        stopVoice()
        leaveCall()
        service.conversationChanged(false)
    }

    /** The phone's own text-to-speech started (fallback voice): the microphone keeps listening for interruptions. */
    fun speakingStarted() {
        speaking = true
    }

    fun speakingDone() {
        main.postDelayed({ if (player == null) speaking = false }, 250)
    }

    // ---- audio routing: like a phone call ----------------------------------------------------

    private fun enterCall() {
        previousMode = audio.mode
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        // Headphones if there are any (Bluetooth first), otherwise the loudspeaker, hands-free.
        val preferred = listOf(
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER,
        )
        val devices = audio.availableCommunicationDevices
        val device = preferred.firstNotNullOfOrNull { type -> devices.firstOrNull { it.type == type } }
        if (device != null) audio.setCommunicationDevice(device)
    }

    private fun leaveCall() {
        try { audio.clearCommunicationDevice() } catch (_: Exception) {}
        audio.mode = if (previousMode == AudioManager.MODE_IN_COMMUNICATION) AudioManager.MODE_NORMAL else previousMode
    }

    // ---- the agent's voice ------------------------------------------------------------------

    /** Plays the agent's own voice (audio made by Faro's engine). */
    fun play(bytes: ByteArray, mime: String, onDone: () -> Unit) {
        stopVoice()
        val ext = when {
            mime.contains("ogg") -> "ogg"
            mime.contains("wav") -> "wav"
            mime.contains("webm") -> "webm"
            else -> "mp3"
        }
        val file = File(service.cacheDir, "voice.$ext")
        try {
            file.writeBytes(bytes)
            val p = MediaPlayer()
            p.setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
            )
            p.setDataSource(file.path)
            playerDone = onDone
            p.setOnCompletionListener { finishVoice() }
            p.setOnErrorListener { _, _, _ -> finishVoice(); true }
            p.prepare()
            player = p
            speaking = true
            p.start()
        } catch (e: Exception) {
            player = null
            onDone()
        }
    }

    private fun finishVoice() {
        player?.release()
        player = null
        val done = playerDone
        playerDone = null
        main.postDelayed({ if (player == null) speaking = false }, 250)
        done?.invoke()
    }

    /** Stops the agent's voice: the owner is speaking. */
    fun stopVoice() {
        val p = player ?: return
        player = null
        playerDone = null
        try { p.stop() } catch (_: Exception) {}
        p.release()
        speaking = false
    }

    // ---- listening --------------------------------------------------------------------------

    private fun rms(frame: ShortArray, n: Int): Double {
        var sum = 0.0
        for (i in 0 until n) sum += frame[i].toDouble() * frame[i]
        return sqrt(sum / n)
    }

    private fun listen() {
        val rate = 16_000
        val minimum = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val recorder = try {
            AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum, rate))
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
        // The phone removes its own voice and the room's hum from what the microphone hears.
        val echo = if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(recorder.audioSessionId)?.apply { enabled = true } else null
        val noise = if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(recorder.audioSessionId)?.apply { enabled = true } else null

        val frame = ShortArray(320) // 20 ms
        val preroll = ArrayDeque<ShortArray>()
        val phrase = ArrayList<ShortArray>()
        var inPhrase = false
        var loud = 0
        var quietMs = 0
        var phraseMs = 0
        var floor = 120.0 // the room, learned while nobody speaks
        var voice = 0.0 // how loud the owner speaks in this phrase
        try {
            recorder.startRecording()
            service.conversationListening()
            while (active && !Thread.currentThread().isInterrupted) {
                val n = recorder.read(frame, 0, frame.size)
                if (n <= 0) continue
                val slice = frame.copyOf(n)
                val level = rms(slice, n)
                // While the agent speaks, what is left of its echo must not count as the owner:
                // it takes a clearly louder, longer sound to interrupt it.
                val talking = speaking
                val threshold = maxOf(floor * 3.0, 220.0) * (if (talking) 2.4 else 1.0)
                val needed = if (talking) 9 else 4
                if (!inPhrase) {
                    preroll.addLast(slice)
                    if (preroll.size > 18) preroll.removeFirst()
                    if (level > threshold) loud++ else {
                        loud = 0
                        if (!talking) floor = minOf(1500.0, floor * 0.98 + level * 0.02)
                    }
                    if (loud >= needed) {
                        inPhrase = true
                        phrase.clear()
                        phrase.addAll(preroll)
                        preroll.clear()
                        quietMs = 0
                        phraseMs = 0
                        voice = level
                        // The owner spoke over the agent: it stops and listens.
                        if (talking) main.post { service.bargeIn() } else service.conversationHearing()
                    }
                    continue
                }
                phrase.add(slice)
                phraseMs += 20
                voice = if (level > voice) level else maxOf(level, voice * 0.999)
                val quietBelow = maxOf(maxOf(floor * 3.0, 220.0) * 0.8, voice * 0.28)
                quietMs = if (level > quietBelow) 0 else quietMs + 20
                if (quietMs >= Prefs.pauseMs(service) || phraseMs >= 25_000) {
                    inPhrase = false
                    loud = 0
                    if (phraseMs - quietMs >= 350) service.sendSpeech(wav(phrase, rate))
                    else service.conversationListening()
                    phrase.clear()
                }
            }
        } catch (e: Exception) {
            service.conversationProblem(service.getString(R.string.mic_error, -1))
        } finally {
            try { recorder.stop() } catch (_: Exception) {}
            echo?.release()
            noise?.release()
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
