package os.faro.phone

import android.content.Context
import android.content.SharedPreferences
import android.net.Uri

/** Small shared state between the screen and the accessibility service. */
object Prefs {
    const val URL = "url"
    const val PAUSED = "paused"
    const val STATUS = "status"
    const val AGENT = "agent"
    const val VOICE = "voice"
    const val BUBBLE = "bubble"
    const val VOICE_LANG = "voice-lang"
    const val WAKE_PHRASE = "wake-phrase"

    fun of(c: Context): SharedPreferences = c.getSharedPreferences("faro-phone", Context.MODE_PRIVATE)

    fun url(c: Context): String? = of(c).getString(URL, null)
    fun paused(c: Context): Boolean = of(c).getBoolean(PAUSED, false)
    fun status(c: Context): String = of(c).getString(STATUS, "off") ?: "off"
    fun voice(c: Context): Boolean = of(c).getBoolean(VOICE, true)
    fun bubble(c: Context): Boolean = of(c).getBoolean(BUBBLE, true)
    fun setVoice(c: Context, on: Boolean) = of(c).edit().putBoolean(VOICE, on).apply()
    /** The language the owner speaks to the agent in, and the default for its voice. */
    fun voiceLang(c: Context): String = of(c).getString(VOICE_LANG, null)
        ?: if (java.util.Locale.getDefault().language == "es") "es-ES" else "en-US"
    fun setVoiceLang(c: Context, tag: String) = of(c).edit().putString(VOICE_LANG, tag).apply()
    fun bubbleAt(c: Context): Pair<Int, Int>? = of(c).let { if (it.contains("bubble-x")) it.getInt("bubble-x", 0) to it.getInt("bubble-y", 0) else null }
    fun setBubbleAt(c: Context, x: Int, y: Int) = of(c).edit().putInt("bubble-x", x).putInt("bubble-y", y).apply()
    /** Silence that ends a phrase in a spoken conversation. */
    fun pauseMs(c: Context): Int = of(c).getInt("pause-ms", 1200)
    fun setPauseMs(c: Context, ms: Int) = of(c).edit().putInt("pause-ms", ms).apply()
    /** On a tablet, apps opened from the car view go beside Faro (split screen). */
    fun splitApps(c: Context): Boolean = of(c).getBoolean("split-apps", true)
    fun setSplitApps(c: Context, on: Boolean) = of(c).edit().putBoolean("split-apps", on).apply()
    /** What the car screen lists (modes, latest conversations), as Faro last sent it. */
    fun carMenu(c: Context): String = of(c).getString("car-menu", "") ?: ""
    fun setCarMenu(c: Context, json: String) = of(c).edit().putString("car-menu", json).apply()
    /** The conversation chosen on the car screen for the next call, and its name (shown there). */
    fun setCallTarget(c: Context, key: String?, title: String?, ask: String? = null) =
        of(c).edit().putString("call-target", key).putString("call-title", title).putString("call-ask", ask).apply()
    fun callTitle(c: Context): String? = of(c).getString("call-title", null)
    /** The chosen conversation and first question (a quick action), once: the call that starts takes them. */
    fun takeCallTarget(c: Context): Pair<String?, String?> {
        val key = of(c).getString("call-target", null)
        val ask = of(c).getString("call-ask", null)
        if (key != null || ask != null) of(c).edit().remove("call-target").remove("call-ask").apply()
        // With the Companion open, a call with no chosen conversation (the wake phrase, a tap) goes to it.
        if (key == null && companionOn(c)) return "faro-mode-companion" to ask
        return key to ask
    }
    /** In a call, the phone turns what the owner says into text itself (else the server does). */
    fun localHearing(c: Context): Boolean = of(c).getBoolean("local-hearing", true)
    fun setLocalHearing(c: Context, on: Boolean) = of(c).edit().putBoolean("local-hearing", on).apply()
    /** A soft tone in a call when a phrase has gone to the agent. */
    fun heardTone(c: Context): Boolean = of(c).getBoolean("heard-tone", true)
    fun setHeardTone(c: Context, on: Boolean) = of(c).edit().putBoolean("heard-tone", on).apply()
    /** Faro's simple view is on (it says so from the screen): the wake phrase listens meanwhile. */
    fun simpleOn(c: Context): Boolean = of(c).getBoolean("simple-on", false)
    fun setSimpleOn(c: Context, on: Boolean) = of(c).edit().putBoolean("simple-on", on).apply()
    /** The Companion (the agent's face, full screen) is open: calls go to it, with no bubble. */
    fun companionOn(c: Context): Boolean = of(c).getBoolean("companion-on", false)
    fun setCompanionOn(c: Context, on: Boolean) = of(c).edit().putBoolean("companion-on", on).apply()
    /** The wake phrase ("hey Norton") listens in the simple view, unless the owner turned it off. */
    fun wakeOn(c: Context): Boolean = of(c).getBoolean("wake-on", true)
    /** After a call the wake phrase stays on until then (also outside the simple view and the Companion). */
    fun wakeUntil(c: Context): Long = of(c).getLong("wake-until", 0L)
    fun setWakeUntil(c: Context, at: Long) = of(c).edit().putLong("wake-until", at).apply()
    /** Whether the wake phrase should listen now: the simple view or the Companion, or a call that just stepped aside. */
    fun wakeWanted(c: Context): Boolean = simpleOn(c) || System.currentTimeMillis() < wakeUntil(c)
    fun setWakeOn(c: Context, on: Boolean) = of(c).edit().putBoolean("wake-on", on).apply()
    /** The phrase that starts a call; by default "hey" and the agent's name. */
    fun wakePhrase(c: Context): String = of(c).getString(WAKE_PHRASE, null)?.takeIf { it.isNotBlank() }
        ?: "hey ${(agent(c) ?: "faro").lowercase()}"
    /** What the wake phrase is doing, as the simple view shows it ("" when it is not running). */
    fun wakeState(c: Context): String = of(c).getString("wake-state", "") ?: ""
    fun setWakeState(c: Context, state: String) = of(c).edit().putString("wake-state", state).apply()
    fun setWakePhrase(c: Context, phrase: String) = of(c).edit().putString(WAKE_PHRASE, phrase.trim().take(40)).apply()
    /** A spoken conversation is going on (shown on the app's screen). */
    fun talking(c: Context): Boolean = of(c).getBoolean("talking", false)
    fun setTalking(c: Context, on: Boolean) { of(c).edit().putBoolean("talking", on).apply(); NortonWidgets.refresh(c) }
    /** The call as Faro shows it: off, listening, thinking, working, speaking. */
    fun callState(c: Context): String = of(c).getString("call-state", "off") ?: "off"
    fun setCallState(c: Context, state: String) {
        val changed = callState(c) != state
        of(c).edit().putString("call-state", state).apply()
        if (changed) NortonWidgets.refresh(c)
    }
    /** The agent's last answer and when (for the home-screen widget). */
    fun lastReply(c: Context): Pair<String, Long> = (of(c).getString("last-reply", "") ?: "") to of(c).getLong("last-reply-at", 0L)
    fun setLastReply(c: Context, text: String, at: Long) {
        if (text.isBlank() || at <= lastReply(c).second) return
        of(c).edit().putString("last-reply", text.take(300)).putLong("last-reply-at", at).apply()
        NortonWidgets.refresh(c)
    }
    /** The agent's last words in a call, shown on the car's screen. */
    fun callSaid(c: Context): String = of(c).getString("call-said", "") ?: ""
    fun setCallSaid(c: Context, text: String) = of(c).edit().putString("call-said", text).apply()
    fun agent(c: Context): String? = of(c).getString(AGENT, null)?.takeIf { it.isNotBlank() }

    fun setUrl(c: Context, url: String?) = of(c).edit().putString(URL, url).apply()
    fun setPaused(c: Context, paused: Boolean) = of(c).edit().putBoolean(PAUSED, paused).apply()
    fun setStatus(c: Context, status: String) = of(c).edit().putString(STATUS, status).apply()
    fun setAgent(c: Context, name: String) = of(c).edit().putString(AGENT, name).apply()

    /**
     * Accepts the link Faro shows (farophone://pair?url=wss://host/faro-phone-app/<key>)
     * or the bare wss address. Returns the wss address, or null when it is not a Faro Phone link.
     */
    fun parseLink(raw: String): String? {
        val text = raw.trim()
        val candidate = if (text.startsWith("farophone://")) {
            try { Uri.parse(text).getQueryParameter("url") } catch (e: Exception) { null }
        } else text
        if (candidate == null) return null
        val uri = try { Uri.parse(candidate) } catch (e: Exception) { return null }
        if (uri.scheme != "wss" || uri.host.isNullOrBlank()) return null
        val path = uri.path ?: return null
        if (!Regex("^/faro-phone-app/[A-Za-z0-9_-]{20,}$").matches(path)) return null
        return candidate
    }
}
