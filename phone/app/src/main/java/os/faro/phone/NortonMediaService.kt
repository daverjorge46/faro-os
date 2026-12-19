package os.faro.phone

import android.Manifest
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.media.MediaDescription
import android.media.MediaMetadata
import android.media.browse.MediaBrowser
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Bundle
import android.service.media.MediaBrowserService

/**
 * The agent inside Android Auto. Android Auto lets apps that are not from Google Play in only
 * as media apps, so the agent is one: in the car's app list next to the music players, with one
 * item, "Talk with <agent>". Play starts the call on the phone, pause or stop ends it, and the
 * car's screen shows what is going on (listening, thinking, speaking). The voice and the music
 * the agent puts on come out of the car's speakers, the car's microphone hears the owner.
 *
 * Only Android Auto (and this app) may open it: no other app can start a call this way.
 */
class NortonMediaService : MediaBrowserService() {

    private lateinit var session: MediaSession
    private val prefs by lazy { Prefs.of(this) }
    private val changed = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == "call-state" || key == "talking" || key == "call-said") show()
        if (key == "car-menu") { notifyChildrenChanged(ROOT); notifyChildrenChanged(MODES); notifyChildrenChanged(CHATS) }
        if (key == VOICE_LANG_KEY) { notifyChildrenChanged(ROOT); notifyChildrenChanged(QUICK) }
    }

    private val agent get() = Prefs.agent(this) ?: getString(R.string.agent_default)

    override fun onCreate() {
        super.onCreate()
        session = MediaSession(this, "Norton").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() = start()
                override fun onPlayFromMediaId(mediaId: String?, extras: Bundle?) = pick(mediaId)
                // "Hey Google, play Norton" in the car: the call with the agent starts.
                override fun onPlayFromSearch(query: String?, extras: Bundle?) = start()
                override fun onPause() = end()
                override fun onStop() = end()
                override fun onCustomAction(action: String, extras: Bundle?) {
                    if (action == MUTE) {
                        Conversation.muted = !Conversation.muted
                        show()
                    }
                }
                // Headphone or steering-wheel buttons do not start a call: only the car screen does.
                override fun onMediaButtonEvent(mediaButtonIntent: Intent): Boolean = true
            })
        }
        sessionToken = session.sessionToken
        prefs.registerOnSharedPreferenceChangeListener(changed)
        show()
    }

    override fun onDestroy() {
        carConnected = false
        prefs.unregisterOnSharedPreferenceChangeListener(changed)
        session.release()
        super.onDestroy()
    }

    override fun onGetRoot(clientPackageName: String, clientUid: Int, rootHints: Bundle?): BrowserRoot? {
        if (clientPackageName !in ALLOWED && clientPackageName != packageName) return null
        if (clientPackageName in ALLOWED) carConnected = true
        session.isActive = true
        // Android Auto: lists by default; the modes ask for a grid of cards.
        return BrowserRoot(ROOT, Bundle().apply {
            putBoolean("android.media.browse.CONTENT_STYLE_SUPPORTED", true)
            putInt(STYLE_BROWSABLE, 1)
            putInt(STYLE_PLAYABLE, 1)
        })
    }

    /**
     * The car screen's menu: talk with the agent (the main conversation), quick actions (a first
     * question, asked as the call starts), the modes as big cards, and the latest conversations;
     * picking one starts the call in it. Faro sends the modes and conversations to the phone.
     */
    override fun onLoadChildren(parentId: String, result: Result<MutableList<MediaBrowser.MediaItem>>) {
        val menu = try { org.json.JSONObject(Prefs.carMenu(this)) } catch (_: Exception) { org.json.JSONObject() }
        val english = Prefs.voiceLang(this).startsWith("en")
        val items = mutableListOf<MediaBrowser.MediaItem>()
        fun item(id: String, title: String, subtitle: String?, icon: String?, flags: Int, childrenStyle: Int = 0) {
            val d = MediaDescription.Builder().setMediaId(id).setTitle(title).setSubtitle(subtitle)
            if (icon != null) d.setIconBitmap(emojiIcon(icon))
            // How Android Auto lays out what is inside: 1 a list, 2 a grid of cards.
            if (childrenStyle != 0) d.setExtras(Bundle().apply {
                putInt(STYLE_PLAYABLE, childrenStyle)
                putInt(STYLE_BROWSABLE, childrenStyle)
            })
            items.add(MediaBrowser.MediaItem(d.build(), flags))
        }
        val play = MediaBrowser.MediaItem.FLAG_PLAYABLE
        val open = MediaBrowser.MediaItem.FLAG_BROWSABLE
        when (parentId) {
            ROOT -> {
                // The agent's own face (as on the animated screen), not an emoji.
                items.add(MediaBrowser.MediaItem(MediaDescription.Builder().setMediaId(TALK).setTitle(getString(R.string.car_talk, agent)).setSubtitle(getString(R.string.car_hint)).setIconBitmap(faceArt("rest")).build(), play))
                item(QUICK, getString(R.string.car_quick), getString(R.string.car_quick_sub), "⚡", open, 1)
                val modes = menu.optJSONArray("modes")
                if (modes != null && modes.length() > 0) item(MODES, getString(R.string.car_modes), getString(R.string.car_modes_sub), "🎭", open, 2)
                val chats = menu.optJSONArray("conversations")
                if (chats != null && chats.length() > 0) item(CHATS, getString(R.string.car_chats), getString(R.string.car_chats_sub), "💬", open, 1)
            }
            QUICK -> for ((icon, label) in quickActions()) item(ASK + label, label, null, icon, play)
            MODES -> {
                val modes = menu.optJSONArray("modes") ?: org.json.JSONArray()
                for (i in 0 until modes.length()) {
                    val m = modes.optJSONObject(i) ?: continue
                    val name = m.optString(if (english) "en" else "es").ifBlank { m.optString("es") }
                    item(PICK + m.optString("key"), name, null, m.optString("icon").ifBlank { "🎭" }, play)
                }
            }
            CHATS -> {
                val chats = menu.optJSONArray("conversations") ?: org.json.JSONArray()
                for (i in 0 until chats.length()) {
                    val c = chats.optJSONObject(i) ?: continue
                    val at = c.optLong("at")
                    val title = c.optString("title").ifBlank {
                        if (at > 0) getString(R.string.car_chat_started, java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.SHORT, java.text.DateFormat.SHORT).format(java.util.Date(at)))
                        else getString(R.string.car_chats)
                    }
                    item(PICK + c.optString("key"), title, null, "💬", play)
                }
            }
        }
        result.sendResult(items)
    }

    /** One tap for what is asked most in the car: each starts the call with that question. */
    private fun quickActions(): List<Pair<String, String>> = listOf(
        "🏠" to getString(R.string.quick_home),
        "⛽" to getString(R.string.quick_fuel),
        "🎵" to getString(R.string.quick_music),
        "⏱️" to getString(R.string.quick_eta),
        "📅" to getString(R.string.quick_today),
        "💬" to getString(R.string.quick_messages),
        "📰" to getString(R.string.quick_news),
        "🌤️" to getString(R.string.quick_weather),
    )

    private val icons = HashMap<String, android.graphics.Bitmap>()

    /** An emoji as a card's picture, on a round tile in Faro's colours. */
    private fun emojiIcon(emoji: String): android.graphics.Bitmap = icons.getOrPut(emoji) {
        val size = 192
        val bitmap = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bitmap)
        val tile = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF1E2433.toInt() }
        canvas.drawRoundRect(0f, 0f, size.toFloat(), size.toFloat(), 44f, 44f, tile)
        val text = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
            textSize = 112f
            textAlign = android.graphics.Paint.Align.CENTER
        }
        val y = size / 2f - (text.descent() + text.ascent()) / 2f
        canvas.drawText(emoji, size / 2f, y, text)
        bitmap
    }

    /** What the car's screen shows: the call's state, with play (talk), pause (hang up) and mute. */
    private fun show() {
        val talking = Prefs.talking(this)
        // The conversation the call is in (a mode, a conversation), or the agent's name.
        val shownTitle = Prefs.callTitle(this)?.takeIf { talking } ?: agent
        val line = when {
            !talking -> getString(R.string.car_off, agent)
            Conversation.muted -> getString(R.string.car_muted)
            else -> when (Prefs.callState(this)) {
                "thinking" -> getString(R.string.car_thinking, agent)
                "working" -> getString(R.string.car_working, agent)
                "speaking" -> getString(R.string.car_speaking, agent)
                else -> getString(R.string.car_listening)
            }
        }
        // While it listens, the agent's last words stay on screen (the chat, in short).
        val said = Prefs.callSaid(this).takeIf { talking && it.isNotBlank() && Prefs.callState(this) in setOf("listening", "speaking") }
        val subtitle = said?.let { "$line · ${it.takeLast(120)}" } ?: line
        // The big picture on the car screen is the agent's face, as on the phone's animated screen:
        // asleep when off, listening, thinking, busy or talking.
        val faceState = when {
            !talking -> "off"
            Conversation.muted -> "muted"
            else -> when (Prefs.callState(this)) { "thinking" -> "thinking"; "working" -> "working"; "speaking" -> "speaking"; else -> "listening" }
        }
        val art = faceArt(faceState)
        session.setMetadata(
            MediaMetadata.Builder()
                .putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art)
                .putBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON, art)
                .putString(MediaMetadata.METADATA_KEY_MEDIA_ID, TALK)
                .putString(MediaMetadata.METADATA_KEY_TITLE, shownTitle)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, subtitle)
                .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, shownTitle)
                .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, subtitle)
                .build()
        )
        val state = PlaybackState.Builder()
            .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_STOP or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_PLAY_FROM_MEDIA_ID)
            .setState(if (talking) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f)
        if (talking) {
            state.addCustomAction(
                PlaybackState.CustomAction.Builder(MUTE, getString(if (Conversation.muted) R.string.car_unmute else R.string.car_mute), if (Conversation.muted) R.drawable.ic_mic_off else R.drawable.ic_mic).build()
            )
        }
        problem?.let {
            state.setState(PlaybackState.STATE_ERROR, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 0f)
            state.setErrorMessage(it)
        }
        session.setPlaybackState(state.build())
    }

    private val faces = HashMap<String, android.graphics.Bitmap>()

    /**
     * The agent's face for the car screen, drawn like the Companion's: two glowing rounded eyes and
     * a mouth on the night sky, coloured by what it is doing. Big and simple, readable at a glance.
     */
    private fun faceArt(state: String): android.graphics.Bitmap = faces.getOrPut(state) {
        val size = 512
        val bmp = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(bmp)
        val glow = when (state) {
            "listening" -> 0xFF7FD3FF.toInt()
            "thinking" -> 0xFFB9A6FF.toInt()
            "working" -> 0xFFFFD36E.toInt()
            "speaking" -> 0xFF8FE3D0.toInt()
            "muted" -> 0xFFFF8A8A.toInt()
            "off" -> 0xFF8FA6D9.toInt()
            else -> 0xFF7FD3FF.toInt()
        }
        val sky = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        sky.shader = android.graphics.RadialGradient(size / 2f, size * 0.45f, size * 0.75f, intArrayOf((glow and 0x00FFFFFF) or 0x33000000, 0xFF0D1220.toInt(), 0xFF070A12.toInt()), floatArrayOf(0f, 0.55f, 1f), android.graphics.Shader.TileMode.CLAMP)
        c.drawRect(0f, 0f, size.toFloat(), size.toFloat(), sky)
        val ink = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
            color = glow
            setShadowLayer(28f, 0f, 0f, glow)
        }
        val eyeW = 104f
        val cy = size * 0.40f
        for (cx in floatArrayOf(size * 0.33f, size * 0.67f)) {
            when (state) {
                // Asleep: closed eyes, two soft arcs.
                "off" -> {
                    val line = android.graphics.Paint(ink).apply { style = android.graphics.Paint.Style.STROKE; strokeWidth = 18f; strokeCap = android.graphics.Paint.Cap.ROUND }
                    c.drawArc(android.graphics.RectF(cx - eyeW / 2, cy - 30f, cx + eyeW / 2, cy + 30f), 20f, 140f, false, line)
                }
                // Thinking: eyes looking up.
                "thinking" -> c.drawRoundRect(android.graphics.RectF(cx - eyeW / 2, cy - 90f, cx + eyeW / 2, cy + 30f), 34f, 34f, ink)
                // Busy: eyes narrowed, focused.
                "working" -> c.drawRoundRect(android.graphics.RectF(cx - eyeW / 2, cy - 30f, cx + eyeW / 2, cy + 40f), 30f, 30f, ink)
                else -> c.drawRoundRect(android.graphics.RectF(cx - eyeW / 2, cy - 70f, cx + eyeW / 2, cy + 70f), 38f, 38f, ink)
            }
            if (state != "off") {
                val shine = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { color = 0x99FFFFFF.toInt() }
                c.drawCircle(cx - 14f, if (state == "thinking") cy - 56f else cy - 10f, 12f, shine)
            }
        }
        val mouthY = size * 0.70f
        when (state) {
            // Talking: an open mouth.
            "speaking" -> c.drawOval(android.graphics.RectF(size / 2f - 46f, mouthY - 26f, size / 2f + 46f, mouthY + 30f), ink)
            // Muted: a straight line.
            "muted" -> c.drawRoundRect(android.graphics.RectF(size / 2f - 60f, mouthY - 8f, size / 2f + 60f, mouthY + 8f), 8f, 8f, ink)
            else -> {
                val smile = android.graphics.Paint(ink).apply { style = android.graphics.Paint.Style.STROKE; strokeWidth = 20f; strokeCap = android.graphics.Paint.Cap.ROUND }
                val w = if (state == "off") 44f else 70f
                c.drawArc(android.graphics.RectF(size / 2f - w, mouthY - 50f, size / 2f + w, mouthY + 20f), 25f, 130f, false, smile)
            }
        }
        bmp
    }

    /** Why the call could not start, shown on the car's screen until the next try. */
    private var problem: String? = null

    /** Something picked on the car screen: talk in that conversation (the main one for "Talk"), or a quick action. */
    private fun pick(mediaId: String?) {
        val ask = mediaId?.takeIf { it.startsWith(ASK) }?.removePrefix(ASK)?.takeIf { it.isNotBlank() }
        val key = mediaId?.takeIf { it.startsWith(PICK) }?.removePrefix(PICK)?.takeIf { it.isNotBlank() }
        val title = if (key == null) null else titleOf(key)
        Prefs.setCallTarget(this, key ?: "main", title, ask)
        if (Prefs.talking(this)) {
            // Already in a call: it ends, and starts again in the conversation picked.
            FaroVoiceService.end(this)
            android.os.Handler(mainLooper).postDelayed({ start() }, 900)
            return
        }
        start()
    }

    private fun titleOf(key: String): String? {
        val menu = try { org.json.JSONObject(Prefs.carMenu(this)) } catch (_: Exception) { return null }
        val english = Prefs.voiceLang(this).startsWith("en")
        for (list in listOf("modes", "conversations")) {
            val items = menu.optJSONArray(list) ?: continue
            for (i in 0 until items.length()) {
                val item = items.optJSONObject(i) ?: continue
                if (item.optString("key") != key) continue
                return if (list == "modes") "${item.optString("icon")} ${item.optString(if (english) "en" else "es")}".trim() else item.optString("title").ifBlank { null }
            }
        }
        return null
    }

    /** Starts the call on the phone, as the bubble or the power button do. */
    private fun start() {
        problem = null
        if (Prefs.talking(this)) return show()
        problem = when {
            Prefs.url(this).isNullOrBlank() -> getString(R.string.call_needs_link)
            checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED -> getString(R.string.car_need_mic, agent)
            else -> null
        }
        if (problem == null) {
            Conversation.muted = false
            try {
                startForegroundService(Intent(this, FaroVoiceService::class.java))
            } catch (e: Exception) {
                problem = getString(R.string.car_need_mic, agent)
            }
        }
        show()
    }

    private fun end() {
        problem = null
        if (Prefs.talking(this)) FaroVoiceService.end(this)
        show()
    }

    companion object {
        /** Android Auto is showing the agent (the phone is in the car): calls go through the car's speakers. */
        @Volatile var carConnected = false
            private set
        private const val ROOT = "norton-root"
        private const val TALK = "norton-talk"
        private const val MUTE = "norton-mute"
        private const val MODES = "norton-modes"
        private const val CHATS = "norton-chats"
        private const val PICK = "pick:"
        private const val ASK = "ask:"
        private const val QUICK = "norton-quick"
        private const val VOICE_LANG_KEY = "voice-lang"
        private const val STYLE_BROWSABLE = "android.media.browse.CONTENT_STYLE_BROWSABLE_HINT"
        private const val STYLE_PLAYABLE = "android.media.browse.CONTENT_STYLE_PLAYABLE_HINT"

        /** Android Auto on the phone, and Android Automotive's media centre. */
        private val ALLOWED = setOf(
            "com.google.android.projection.gearhead",
            "com.google.android.carassistant",
            "com.android.car.media",
        )
    }
}
