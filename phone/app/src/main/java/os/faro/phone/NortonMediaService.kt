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
        if (key == "call-state" || key == "talking") show()
    }

    private val agent get() = Prefs.agent(this) ?: getString(R.string.agent_default)

    override fun onCreate() {
        super.onCreate()
        session = MediaSession(this, "Norton").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() = start()
                override fun onPlayFromMediaId(mediaId: String?, extras: Bundle?) = start()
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
        prefs.unregisterOnSharedPreferenceChangeListener(changed)
        session.release()
        super.onDestroy()
    }

    override fun onGetRoot(clientPackageName: String, clientUid: Int, rootHints: Bundle?): BrowserRoot? {
        if (clientPackageName !in ALLOWED && clientPackageName != packageName) return null
        session.isActive = true
        return BrowserRoot(ROOT, null)
    }

    override fun onLoadChildren(parentId: String, result: Result<MutableList<MediaBrowser.MediaItem>>) {
        if (parentId != ROOT) {
            result.sendResult(mutableListOf())
            return
        }
        val talk = MediaDescription.Builder()
            .setMediaId(TALK)
            .setTitle(getString(R.string.car_talk, agent))
            .setSubtitle(getString(R.string.car_hint))
            .build()
        result.sendResult(mutableListOf(MediaBrowser.MediaItem(talk, MediaBrowser.MediaItem.FLAG_PLAYABLE)))
    }

    /** What the car's screen shows: the call's state, with play (talk), pause (hang up) and mute. */
    private fun show() {
        val talking = Prefs.talking(this)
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
        session.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_MEDIA_ID, TALK)
                .putString(MediaMetadata.METADATA_KEY_TITLE, agent)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, line)
                .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, agent)
                .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, line)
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

    /** Why the call could not start, shown on the car's screen until the next try. */
    private var problem: String? = null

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
        private const val ROOT = "norton-root"
        private const val TALK = "norton-talk"
        private const val MUTE = "norton-mute"

        /** Android Auto on the phone, and Android Automotive's media centre. */
        private val ALLOWED = setOf(
            "com.google.android.projection.gearhead",
            "com.google.android.carassistant",
            "com.android.car.media",
        )
    }
}
