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
        /** Muted by Faro while it works (not by the owner): the phone still listens, by itself, for the agent's name or "para". */
        @Volatile var restingForWork = false
        /** The next call starts with the microphone off (the wake phrase: the agent greets first). */
        @Volatile var startMuted = false
        /** How loud the agent's voice is right now (0..1), for the Companion's mouth. */
        @Volatile var voiceLevel = 0f
        /** How loud the owner is right now, above the room (0..1), for the Companion listening. */
        @Volatile var micLevel = 0f
        const val REALTIME_RATE = 24_000
    }

    @Volatile private var speaking = false
    /** The agent's voice is still playing (a goodbye before hanging up waits for it). */
    val isSpeaking: Boolean get() = speaking || player != null
    private var thread: Thread? = null
    private var player: MediaPlayer? = null
    private var playerDone: (() -> Unit)? = null
    private val main = Handler(Looper.getMainLooper())
    private val audio = host.ctx.getSystemService(AudioManager::class.java)
    private var previousMode = AudioManager.MODE_NORMAL

    fun start() {
        if (active) return
        muted = startMuted
        startMuted = false
        streaming = false
        active = true
        // The phone gets ready to turn phrases into text itself (once per language); each call
        // tells Faro again how that goes.
        LocalHearing.prepare(host.ctx)
        lastNote = ""
        enterCall()
        host.conversationChanged(true)
        thread = Thread({ listen() }, "faro-call").also { it.start() }
    }

    fun stop() {
        micLevel = 0f
        if (!active) return
        active = false
        streaming = false
        restingForWork = false
        asideReset()
        Prefs.setCallSaid(host.ctx, "")
        hearing?.cancel()
        hearing = null
        pcm?.release()
        pcm = null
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

    /**
     * In the car with Android Auto (and no Bluetooth hands-free, as with a USB cable), the call
     * is not a phone call: the agent's voice goes out as media, which Android Auto plays through
     * the car's speakers, and the music stops while the call lasts (it comes back after).
     */
    @Volatile var inCar = false
        private set
    private var focus: android.media.AudioFocusRequest? = null

    private fun carAttributes(): AudioAttributes =
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()

    /** How the agent's voice is played: as a call, or in the car as media. */
    fun voiceAttributes(): AudioAttributes =
        if (inCar) carAttributes()
        else AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()

    private fun enterCall() {
        previousMode = audio.mode
        val handsFree = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || it.type == AudioDeviceInfo.TYPE_BLE_HEADSET }
        // Android Auto showing the agent, or the phone in car mode (Android Auto running).
        val carMode = host.ctx.getSystemService(android.app.UiModeManager::class.java)?.currentModeType == android.content.res.Configuration.UI_MODE_TYPE_CAR
        inCar = (NortonMediaService.carConnected || carMode) && !handsFree
        if (inCar) {
            pauseMusic()
            val request = android.media.AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(carAttributes())
                .setOnAudioFocusChangeListener { }
                .build()
            focus = request
            try { audio.requestAudioFocus(request) } catch (_: Exception) {}
            return
        }
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        quietMusic()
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

    /**
     * While the owner talks with the agent the music, videos and podcasts go down to the minimum
     * (the agent speaks on the call's own volume, so it is not affected), and come back to where
     * they were when the call ends, unless the owner, or the agent asked by them, set them since.
     */
    private var musicBefore = -1
    private var musicSet = -1

    /**
     * Music, videos and podcasts PAUSE while the owner talks with the agent (turning them down is not
     * enough: the voice model hears the music as speech), and play again when the call ends, unless
     * the owner asked for something about the music meanwhile.
     */
    private var pausedMusic = false

    private fun pauseMusic() {
        if (pausedMusic || !audio.isMusicActive) return
        pausedMusic = true
        mediaKey(android.view.KeyEvent.KEYCODE_MEDIA_PAUSE)
    }

    private fun resumeMusic() {
        if (!pausedMusic) return
        pausedMusic = false
        if (!audio.isMusicActive) main.postDelayed({ if (!active && !audio.isMusicActive) mediaKey(android.view.KeyEvent.KEYCODE_MEDIA_PLAY) }, 600)
    }

    /** The owner asked to play, pause or skip during the call: the music is theirs, it is not resumed after. */
    fun ownerChoseMusic() {
        pausedMusic = false
    }

    private fun mediaKey(code: Int) {
        val now = android.os.SystemClock.uptimeMillis()
        audio.dispatchMediaKeyEvent(android.view.KeyEvent(now, now, android.view.KeyEvent.ACTION_DOWN, code, 0))
        audio.dispatchMediaKeyEvent(android.view.KeyEvent(now, now, android.view.KeyEvent.ACTION_UP, code, 0))
    }

    private fun quietMusic() {
        pauseMusic()
        if (musicBefore >= 0) return
        try {
            val stream = AudioManager.STREAM_MUSIC
            val now = audio.getStreamVolume(stream)
            val min = audio.getStreamMinVolume(stream)
            if (now <= min) return
            musicBefore = now
            audio.setStreamVolume(stream, min, 0)
            musicSet = audio.getStreamVolume(stream)
        } catch (_: Exception) {
            musicBefore = -1
        }
    }

    /**
     * A music volume asked for during the call ("sube la música"): while the call keeps the music
     * down, it becomes the level the music comes back to when the call ends (in a moment, since the
     * call ends once that is done). Null when the music is not being kept down (the car, or none).
     */
    fun musicAfterCall(change: (Int) -> Int): Int? {
        if (!active || musicBefore < 0) return null
        val stream = AudioManager.STREAM_MUSIC
        val max = audio.getStreamMaxVolume(stream)
        musicBefore = change(musicBefore).coerceIn(0, max)
        return musicBefore
    }

    /** The music goes down at once (the wake phrase was heard), before the call is even set up. */
    fun duckNow() {
        if (musicBefore < 0) quietMusic()
    }

    /** The call never started after the music went down: it comes back. */
    fun undoDuck() {
        if (!active) restoreMusic()
    }

    private fun restoreMusic() {
        resumeMusic()
        val before = musicBefore
        musicBefore = -1
        if (before < 0) return
        try {
            val stream = AudioManager.STREAM_MUSIC
            if (audio.getStreamVolume(stream) == musicSet) audio.setStreamVolume(stream, before, 0)
        } catch (_: Exception) {}
    }

    private fun leaveCall() {
        if (inCar) {
            focus?.let { try { audio.abandonAudioFocusRequest(it) } catch (_: Exception) {} }
            focus = null
            inCar = false
            // The wake phrase may have turned the music down before the call began.
            restoreMusic()
            return
        }
        restoreMusic()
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
            p.setAudioAttributes(voiceAttributes())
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
        // 24 kHz: what the realtime voice takes; phrases for the usual way are read at any rate.
        val rate = REALTIME_RATE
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

        val frame = ShortArray(rate / 50) // 20 ms
        val live = ArrayList<ShortArray>() // realtime: 100 ms of sound, then off it goes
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
                    // A realtime call keeps getting sound (silence), or Google ends it as idle.
                    if (streaming) {
                        live.add(ShortArray(n))
                        if (live.sumOf { it.size } >= rate / 10) {
                            host.sendAudio(pcmBytes(live))
                            live.clear()
                        }
                    }
                    // Resting while Faro works: the phone listens by itself for the agent's name or "para".
                    if (restingForWork) asideFrame(frame.copyOf(n), n, rate) else asideReset()
                    overTalk = false
                    held.clear()
                    inPhrase = false
                    loud = 0
                    hearing?.cancel()
                    hearing = null
                    phrase.clear()
                    preroll.clear()
                    continue
                }
                val slice = frame.copyOf(n)
                val level = rms(slice, n)
                micLevel = ((level - floor) / 2500.0).coerceIn(0.0, 1.0).toFloat()
                // A realtime call: everything heard goes to the provider as it comes, which decides
                // when the owner has finished. Here only the owner talking over the agent is caught,
                // to stop its voice on the spot.
                if (streaming) {
                    inPhrase = false
                    hearing?.cancel()
                    hearing = null
                    phrase.clear()
                    preroll.clear()
                    // In the car the voice comes from the speakers all around: while it plays the
                    // provider hears silence, not itself (no talking over it there).
                    val playing = pcm?.playing == true
                    if (playing && inCar) {
                        loud = 0
                        java.util.Arrays.fill(slice, 0.toShort())
                    } else if (playing && !overTalk) {
                        // While the agent speaks, only a voice clearly louder than the room (someone
                        // talking to the phone, not a TV or people around) reaches the voice and stops
                        // it; until then it hears silence. The moments before go along, so no word is lost.
                        held.addLast(slice.copyOf())
                        if (held.size > 12) held.removeFirst()
                        if (level > maxOf(floor * 3.0, 220.0) * 2.4) loud++ else loud = 0
                        if (loud >= 9) {
                            loud = 0
                            overTalk = true
                            main.post {
                                clearPcm()
                                host.interruptRealtime()
                            }
                            held.removeLast()
                            live.addAll(held)
                            held.clear()
                        } else {
                            java.util.Arrays.fill(slice, 0.toShort())
                        }
                    } else if (playing) {
                        loud = 0
                    } else {
                        overTalk = false
                        held.clear()
                        loud = 0
                        if (level < maxOf(floor * 3.0, 220.0)) floor = minOf(1500.0, floor * 0.98 + level * 0.02)
                    }
                    live.add(slice)
                    if (live.sumOf { it.size } >= rate / 10) {
                        host.sendAudio(pcmBytes(live))
                        live.clear()
                    }
                    continue
                }
                live.clear()
                // While the agent speaks, what is left of its echo must not count as the owner:
                // it takes a clearly louder, longer sound to interrupt it.
                val talking = speaking
                // In the car the agent's voice comes from the car's speakers, all around the
                // phone: it would hear itself. While it speaks, nothing is heard (no talking over it).
                if (talking && inCar) {
                    inPhrase = false
                    loud = 0
                    hearing?.cancel()
                    hearing = null
                    phrase.clear()
                    preroll.clear()
                    continue
                }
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
                        // The phone starts turning the phrase into text while it is said.
                        hearing?.cancel()
                        hearing = LocalHearing.begin(host.ctx, rate)
                        for (f in phrase) hearing?.write(f)
                        quietMs = 0
                        // Count the consecutive onset frames, but not the earlier room noise.
                        phraseMs = needed * 20
                        voice = level
                        // The owner spoke over the agent: it stops and listens.
                        if (talking) main.post { host.bargeIn() } else host.conversationHearing()
                    }
                    continue
                }
                phrase.add(slice)
                hearing?.write(slice)
                phraseMs += 20
                voice = if (level > voice) level else maxOf(level, voice * 0.999)
                val quietBelow = maxOf(maxOf(floor * 3.0, 220.0) * 0.8, voice * 0.28)
                quietMs = if (level > quietBelow) 0 else quietMs + 20
                val pauseMs = Prefs.pauseMs(host.ctx)
                if (quietMs >= pauseMs || phraseMs >= 25_000) {
                    inPhrase = false
                    loud = 0
                    val local = hearing
                    hearing = null
                    // Fast mode accepts short replies. A 180 ms interruption alone is insufficient.
                    val minPhraseMs = if (pauseMs == 600) 240 else 350
                    if (phraseMs - quietMs >= minPhraseMs) {
                        heardIt()
                        if (local == null) {
                            note(LocalHearing.problem)
                            host.sendSpeech(wav(phrase, rate))
                        } else {
                            // The text from the phone, or the phrase to the server if it could not.
                            val sound = wav(phrase, rate)
                            val started = System.currentTimeMillis()
                            local.finish { text ->
                                if (!active) return@finish
                                if (text != null) {
                                    note("on the phone in ${System.currentTimeMillis() - started} ms")
                                    host.sendHeard(text, System.currentTimeMillis() - started)
                                } else {
                                    note(LocalHearing.problem)
                                    host.sendSpeech(sound)
                                }
                            }
                        }
                    } else {
                        local?.cancel()
                        host.conversationListening()
                    }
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

    /** Tells Faro how the last phrase was turned into text (each change once, not every phrase). */
    private var lastNote = ""
    private fun note(text: String) {
        if (text.isBlank() || text == lastNote) return
        lastNote = text
        host.hearingNote(text)
    }

    private fun pcmBytes(frames: List<ShortArray>): ByteArray {
        val out = ByteBuffer.allocate(frames.sumOf { it.size } * 2).order(ByteOrder.LITTLE_ENDIAN)
        for (f in frames) for (s in f) out.putShort(s)
        return out.array()
    }

    // ---- realtime voice -----------------------------------------------------------------------
    //
    // When Faro can, the call goes through the engine's realtime voice: the microphone streams
    // to it, and the agent's voice comes back as it is spoken, a few hundredths of a second at a
    // time, played as it arrives. Faro turns it off (an error, no credential) and the call goes
    // on the usual way, phrase by phrase.

    @Volatile private var streaming = false
    /** The owner is talking over the agent (its voice is going through to the provider now). */
    private var overTalk = false
    /** The last moments heard while the agent spoke, held back until someone talks over it. */
    private val held = ArrayDeque<ShortArray>()

    // ---- listening by itself while the microphone rests for work -----------------------
    private var asideFloor = 150.0
    private var asideLoud = 0
    private var asideIn = false
    private var asideQuiet = 0
    private var asideMs = 0
    private var asideHearing: LocalHearing? = null
    private val asidePre = ArrayDeque<ShortArray>()

    /** One frame while resting: a phrase is found, turned into text on the phone, and sent as text. */
    private fun asideFrame(slice: ShortArray, n: Int, rate: Int) {
        val level = rms(slice, n)
        val threshold = maxOf(asideFloor * 3.0, 220.0)
        if (!asideIn) {
            asidePre.addLast(slice)
            if (asidePre.size > 15) asidePre.removeFirst()
            if (level > threshold) asideLoud++ else {
                asideLoud = 0
                asideFloor = minOf(1500.0, asideFloor * 0.98 + level * 0.02)
            }
            if (asideLoud >= 5) {
                val h = LocalHearing.begin(host.ctx, rate)
                if (h == null) { asideLoud = 0; asidePre.clear(); return }
                asideIn = true
                asideHearing = h
                for (f in asidePre) h.write(f)
                asidePre.clear()
                asideQuiet = 0
                asideMs = 0
            }
            return
        }
        asideHearing?.write(slice)
        asideMs += 20
        asideQuiet = if (level > threshold * 0.8) 0 else asideQuiet + 20
        if (asideQuiet >= 700 || asideMs >= 6000) {
            val h = asideHearing
            asideHearing = null
            asideIn = false
            asideLoud = 0
            h?.finish { text -> if (active && restingForWork && !text.isNullOrBlank()) host.sendAside(text) }
        }
    }

    private fun asideReset() {
        asideHearing?.cancel()
        asideHearing = null
        asideIn = false
        asideLoud = 0
        asidePre.clear()
    }

    /** The phone hearing the phrase being said (null: it goes to the server). */
    private var hearing: LocalHearing? = null
    private var pcm: PcmStream? = null

    /** Messages of the realtime voice; false when the message is not one of them. */
    fun realtimeMessage(type: String, msg: org.json.JSONObject): Boolean {
        when (type) {
            "rt" -> {
                if (!active) return true
                val on = msg.optBoolean("on")
                if (!on) clearPcm()
                pcm?.release()
                pcm = null
                outRate = msg.optInt("outRate", REALTIME_RATE)
                streaming = on
                if (on) host.conversationListening()
            }
            "pcm" -> {
                if (!active || !streaming) return true
                val bytes = try { android.util.Base64.decode(msg.optString("data"), android.util.Base64.DEFAULT) } catch (_: Exception) { return true }
                // The phone's own voice for the agent stops: the provider's comes now.
                if (player != null) stopVoice()
                val out = pcm ?: PcmStream(outRate, voiceAttributes(), {
                    main.post {
                        speaking = true
                        host.conversationState("speaking")
                    }
                }, {
                    main.post {
                        speaking = false
                        host.conversationState("listening")
                        host.conversationListening()
                    }
                }).also { pcm = it }
                out.push(bytes)
            }
            "pcm-clear" -> clearPcm()
            "said" -> if (active) Prefs.setCallSaid(host.ctx, msg.optString("text"))
            "state" -> if (active && streaming) host.conversationState(msg.optString("state"))
            else -> return false
        }
        return true
    }

    private var outRate = REALTIME_RATE

    private fun clearPcm() {
        pcm?.clear()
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

/**
 * The agent's voice as it arrives in a realtime call, played straight away (as a phone call
 * plays the other side). `clear` drops what has not been played: the owner spoke over it.
 */
class PcmStream(private val rate: Int, private val attributes: AudioAttributes, private val onStart: () -> Unit, private val onDrained: () -> Unit) {

    @Volatile var playing = false
        private set
    @Volatile private var alive = true
    @Volatile private var generation = 0
    /** When what was written so far will have been heard. */
    @Volatile private var endsAt = 0L
    private val queue = java.util.concurrent.LinkedBlockingQueue<ByteArray>()
    private val track: android.media.AudioTrack = run {
        val format = AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()
        val minimum = android.media.AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
        android.media.AudioTrack.Builder()
            .setAudioAttributes(attributes)
            .setAudioFormat(format)
            .setTransferMode(android.media.AudioTrack.MODE_STREAM)
            .setBufferSizeInBytes(maxOf(minimum, rate / 5 * 2)) // about 200 ms
            .build()
    }
    private val thread = Thread({ run() }, "faro-voice-out").also { it.start() }

    fun push(bytes: ByteArray) {
        if (alive && bytes.isNotEmpty()) queue.offer(bytes)
    }

    fun clear() {
        generation++
        queue.clear()
        try {
            track.pause()
            track.flush()
            track.play()
        } catch (_: Exception) {}
        endsAt = 0
        Conversation.voiceLevel = 0f
        if (playing) {
            playing = false
            onDrained()
        }
    }

    /** Loudness of 16-bit samples, 0..1 (speech peaks near 1). */
    private fun loudness(bytes: ByteArray, from: Int, to: Int): Float {
        var sum = 0.0
        var n = 0
        var i = from
        while (i + 1 < to) {
            val v = ((bytes[i + 1].toInt() shl 8) or (bytes[i].toInt() and 0xff)).toShort().toDouble()
            sum += v * v
            n++
            i += 4 // every other sample is plenty
        }
        if (n == 0) return 0f
        val rms = kotlin.math.sqrt(sum / n) / 32768.0
        return (rms * 5.0).coerceIn(0.0, 1.0).toFloat()
    }

    fun release() {
        Conversation.voiceLevel = 0f
        alive = false
        queue.clear()
        thread.interrupt()
        try { track.pause(); track.flush(); track.stop() } catch (_: Exception) {}
        track.release()
    }

    private fun run() {
        try { track.play() } catch (_: Exception) { return }
        while (alive) {
            val chunk = try { queue.poll(120, java.util.concurrent.TimeUnit.MILLISECONDS) } catch (_: InterruptedException) { break }
            if (chunk == null) {
                if (System.currentTimeMillis() > endsAt) Conversation.voiceLevel = 0f
                if (playing && System.currentTimeMillis() > endsAt + 150) {
                    playing = false
                    onDrained()
                }
                continue
            }
            val gen = generation
            if (!playing) {
                playing = true
                onStart()
            }
            var offset = 0
            // Written in slices of about 40 ms, each with its loudness, so the Companion's mouth
            // moves with the words as they are heard.
            val slice = maxOf(2, rate * 2 / 25) and 1.inv()
            while (offset < chunk.size && alive && gen == generation) {
                val end = minOf(chunk.size, offset + slice)
                Conversation.voiceLevel = loudness(chunk, offset, end)
                val n = try { track.write(chunk, offset, end - offset) } catch (_: Exception) { -1 }
                if (n <= 0) break
                offset += n
            }
            val ms = offset * 1000L / (rate * 2)
            endsAt = maxOf(System.currentTimeMillis(), endsAt) + ms
        }
    }
}
