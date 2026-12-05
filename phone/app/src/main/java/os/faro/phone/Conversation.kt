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
class Conversation(private val host: CallHost) {

    var active = false
        private set

    companion object {
        /** The owner muted the microphone: the call goes on (the agent keeps working and talking), nothing is heard. */
        @Volatile var muted = false
    }

    @Volatile private var speaking = false
    private var thread: Thread? = null
    private var player: MediaPlayer? = null
    private var playerDone: (() -> Unit)? = null
    private val main = Handler(Looper.getMainLooper())
    private val audio = host.ctx.getSystemService(AudioManager::class.java)
    private var previousMode = AudioManager.MODE_NORMAL

    fun start() {
        if (active) return
        muted = false
        active = true
        enterCall()
        host.conversationChanged(true)
        thread = Thread({ listen() }, "faro-call").also { it.start() }
    }

    fun stop() {
        if (!active) return
        active = false
        thread?.interrupt()
        thread = null
        stopVoice()
        try { tone?.release() } catch (_: Exception) {}
        tone = null
        leaveCall()
        host.conversationChanged(false)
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
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            val devices = audio.availableCommunicationDevices
            val device = preferred.firstNotNullOfOrNull { type -> devices.firstOrNull { it.type == type } }
            if (device != null) audio.setCommunicationDevice(device)
        } else {
            // Android 10 and 11 (car tablets): Bluetooth headset or car audio if there is one, else the loudspeaker.
            @Suppress("DEPRECATION")
            val bt = audio.getDevices(AudioManager.GET_DEVICES_INPUTS).any { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }
            val wired = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET || it.type == AudioDeviceInfo.TYPE_USB_HEADSET }
            @Suppress("DEPRECATION")
            if (bt) { audio.startBluetoothSco(); audio.isBluetoothScoOn = true } else audio.isSpeakerphoneOn = !wired
        }
    }

    private fun leaveCall() {
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            try { audio.clearCommunicationDevice() } catch (_: Exception) {}
        } else {
            @Suppress("DEPRECATION")
            try { audio.stopBluetoothSco(); audio.isBluetoothScoOn = false; audio.isSpeakerphoneOn = false } catch (_: Exception) {}
        }
        audio.mode = if (previousMode == AudioManager.MODE_IN_COMMUNICATION) AudioManager.MODE_NORMAL else previousMode
    }

    // ---- the agent's voice ------------------------------------------------------------------

    /** Plays the agent's own voice (audio made by Faro's engine). */
    /** Parts of the same answer still to be played, in order (the agent speaks while it writes). */
    private val queue = ArrayDeque<Triple<ByteArray, String, () -> Unit>>()

    /**
     * Plays the agent's voice. `append`: a further part of the answer being played, which waits
     * its turn instead of cutting it off.
     */
    fun play(bytes: ByteArray, mime: String, append: Boolean = false, onDone: () -> Unit) {
        // The owner talked over the answer: the rest of that answer is not played.
        if (append && dropAppends) { onDone(); return }
        if (append && player != null) {
            queue.addLast(Triple(bytes, mime, onDone))
            return
        }
        stopVoice()
        dropAppends = false
        start(bytes, mime, onDone)
    }

    private var dropAppends = false

    private fun start(bytes: ByteArray, mime: String, onDone: () -> Unit) {
        val ext = when {
            mime.contains("ogg") -> "ogg"
            mime.contains("wav") -> "wav"
            mime.contains("webm") -> "webm"
            else -> "mp3"
        }
        val file = File(host.ctx.cacheDir, "voice.$ext")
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
        // More of the same answer: straight on, without going back to "listening" in between.
        queue.removeFirstOrNull()?.let { (bytes, mime, next) -> start(bytes, mime, next); return }
        main.postDelayed({ if (player == null) speaking = false }, 250)
        done?.invoke()
    }

    /** Stops the agent's voice: the owner is speaking. */
    fun stopVoice() {
        queue.clear()
        dropAppends = true
        val p = player ?: return
        player = null
        playerDone = null
        try { p.stop() } catch (_: Exception) {}
        p.release()
        speaking = false
    }

    // ---- listening --------------------------------------------------------------------------

    private var tone: android.media.ToneGenerator? = null

    /**
     * A short soft tone when a phrase goes to the agent: the owner knows it was heard and that
     * the agent is answering, so the two do not talk over each other. While it sounds it does
     * not count as the owner speaking.
     */
    private fun heardIt() {
        if (!Prefs.heardTone(host.ctx)) return
        speaking = true
        main.post {
            if (tone == null) tone = try { android.media.ToneGenerator(AudioManager.STREAM_VOICE_CALL, 35) } catch (_: Exception) { null }
            try { tone?.startTone(android.media.ToneGenerator.TONE_PROP_ACK, 120) } catch (_: Exception) {}
            main.postDelayed({ if (player == null) speaking = false }, 450)
        }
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
            AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum, rate))
        } catch (e: SecurityException) {
            host.conversationProblem(host.ctx.getString(R.string.mic_permission))
            main.post { stop() }
            return
        }
        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            recorder.release()
            host.conversationProblem(host.ctx.getString(R.string.mic_unavailable))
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
            host.conversationListening()
            while (active && !Thread.currentThread().isInterrupted) {
                val n = recorder.read(frame, 0, frame.size)
                if (n <= 0) continue
                // Muted: the microphone stays open (so headphones and music keep their route),
                // but nothing is kept, sent or taken as the owner speaking over the agent.
                if (muted) {
                    inPhrase = false
                    loud = 0
                    phrase.clear()
                    preroll.clear()
                    continue
                }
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
                        if (talking) main.post { host.bargeIn() } else host.conversationHearing()
                    }
                    continue
                }
                phrase.add(slice)
                phraseMs += 20
                voice = if (level > voice) level else maxOf(level, voice * 0.999)
                val quietBelow = maxOf(maxOf(floor * 3.0, 220.0) * 0.8, voice * 0.28)
                quietMs = if (level > quietBelow) 0 else quietMs + 20
                if (quietMs >= Prefs.pauseMs(host.ctx) || phraseMs >= 25_000) {
                    inPhrase = false
                    loud = 0
                    if (phraseMs - quietMs >= 350) {
                        host.sendSpeech(wav(phrase, rate))
                        heardIt()
                    } else host.conversationListening()
                    phrase.clear()
                }
            }
        } catch (e: Exception) {
            host.conversationProblem(host.ctx.getString(R.string.mic_error, -1))
        } finally {
            try { recorder.stop() } catch (_: Exception) {}
            echo?.release()
            noise?.release()
            recorder.release()
        }
    }

    private fun wav(frames: List<ShortArray>, rate: Int): ByteArray {
        val samples = frames.sumOf { it.size }
        // A soft voice is raised (up to 4x, never clipping) so the words come through clearly.
        var peak = 1
        for (f in frames) for (s in f) peak = maxOf(peak, kotlin.math.abs(s.toInt()))
        val gain = minOf(4.0, 26_000.0 / peak).coerceAtLeast(1.0)
        val pcm = ByteBuffer.allocate(samples * 2).order(ByteOrder.LITTLE_ENDIAN)
        for (f in frames) for (s in f) pcm.putShort((s * gain).toInt().coerceIn(-32768, 32767).toShort())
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
