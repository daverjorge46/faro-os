package os.faro.phone

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.DisplayMetrics
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.speech.tts.TextToSpeech
import android.util.TypedValue
import android.view.Display
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import java.util.Locale
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Lets the Faro agent see and use this phone.
 *
 * Keeps one outbound WebSocket to the owner's own Faro server and answers its commands:
 * {"type":"cmd","id":"…","cmd":"tap","args":{…}} → {"type":"res","id":"…","ok":true,"result":{…}}
 */
class FaroAccessibilityService : AccessibilityService(), CallHost {

    override val ctx: Context get() = this

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val http = OkHttpClient.Builder()
        .pingInterval(25, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()
    private var socket: WebSocket? = null
    private var generation = 0
    private var attempt = 0
    private var lastAction = ""
    private lateinit var prefs: SharedPreferences

    private val prefListener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        when (key) {
            Prefs.URL, Prefs.PAUSED -> main.post {
                if (Prefs.paused(this)) endConversation()
                restart()
                // Switched from the app's own row too: the wake phrase and the widgets follow.
                if (key == Prefs.PAUSED) { WakeService.sync(this); NortonWidgets.refresh(this); notifyState() }
            }
            Prefs.AGENT -> main.post { notifyState() }
        }
    }

    private val pauseReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            Power.set(context, intent.getBooleanExtra(EXTRA_PAUSED, true))
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        prefs = Prefs.of(this)
        instance = this
        // Starting up, no call is on yet: one left marked from before (stopped or restarted mid-call) is over.
        if (!FaroVoiceService.running && Prefs.callState(this) != "off") {
            Prefs.setCallState(this, "off")
            Prefs.setTalking(this, false)
        }
        NortonWidgets.refresh(this)
        prefs.registerOnSharedPreferenceChangeListener(prefListener)
        val filter = IntentFilter(ACTION_PAUSE)
        // Only this app may pause it (on older Android too: the compat call protects it with a permission).
        androidx.core.content.ContextCompat.registerReceiver(this, pauseReceiver, filter, androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED)
        val nm = getSystemService(NotificationManager::class.java)
        setUpVoice()
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.notif_channel), NotificationManager.IMPORTANCE_LOW)
        )
        restart()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            windowChanged(event.packageName?.toString())
            return
        }
        if (event?.eventType != AccessibilityEvent.TYPE_NOTIFICATION_STATE_CHANGED) return
        val pkg = event.packageName?.toString() ?: return
        // Never this app's own, never a private app's (banking, passwords...), never kept on disk.
        if (pkg == packageName || isPrivate(pkg) || pkg == "android" || pkg == "com.android.systemui") return
        val text = event.text.joinToString(" ") { it.toString() }.replace(Regex("\\s+"), " ").trim().take(300)
        if (text.isEmpty()) return
        synchronized(recentNotifications) {
            recentNotifications.removeAll { it.pkg == pkg && it.text == text }
            recentNotifications.addFirst(Notice(pkg, text, System.currentTimeMillis()))
            while (recentNotifications.size > 30) recentNotifications.removeLast()
        }
    }

    private data class Notice(val pkg: String, val text: String, val at: Long)
    /** The latest notifications, in memory only: gone when the phone or the app restarts. */
    private val recentNotifications = ArrayDeque<Notice>()

    override fun onInterrupt() {}

    override fun onUnbind(intent: Intent?): Boolean {
        shutdown()
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        shutdown()
        worker.shutdown()
        super.onDestroy()
    }

    private var shut = false
    private fun shutdown() {
        if (shut) return
        shut = true
        main.post { try { guide.clear() } catch (_: Exception) {} }
        main.post { try { appFrame.hide() } catch (_: Exception) {} }
        generation++
        socket?.close(1000, "service off")
        socket = null
        try { prefs.unregisterOnSharedPreferenceChangeListener(prefListener) } catch (_: Exception) {}
        try { unregisterReceiver(pauseReceiver) } catch (_: Exception) {}
        if (instance === this) instance = null
        NortonWidgets.refresh(this)
        tearDownVoice()
        Prefs.setStatus(this, "off")
        getSystemService(NotificationManager::class.java).cancel(NOTIF_ID)
    }

    // ---- connection -------------------------------------------------------------------------

    private fun restart() {
        if (shut) return
        generation++
        socket?.close(1000, "restart")
        socket = null
        attempt = 0
        connect()
    }

    private fun connect() {
        val url = Prefs.url(this)
        when {
            url.isNullOrBlank() -> { setStatus("unpaired"); return }
            Prefs.paused(this) -> { setStatus("paused"); return }
        }
        val gen = generation
        setStatus("connecting")
        val request = Request.Builder().url(url!!).build()
        socket = http.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                main.post {
                    if (gen != generation) return@post
                    attempt = 0
                    setStatus("online")
                    webSocket.send(hello().toString())
                    if (::conversation.isInitialized && conversation.active) webSocket.send(JSONObject().put("type", "call").put("on", true).put("lang", Prefs.voiceLang(this@FaroAccessibilityService)).toString())
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                main.post { if (gen == generation) handle(webSocket, text) }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                main.post { if (gen == generation) retry(code) }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                main.post { if (gen == generation) retry(response?.code ?: 0) }
            }
        })
    }

    private fun retry(code: Int) {
        socket = null
        generation++
        val gen = generation
        val refused = code == 401 || code == 403 || code == 404 || code == 4401 || code == 4403
        setStatus(if (refused) "refused" else "offline")
        attempt++
        val delay = if (refused) 5 * 60_000L else minOf(60_000L, 1000L shl minOf(attempt, 6))
        main.postDelayed({ if (gen == generation && !shut) connect() }, delay)
    }

    private fun hello(): JSONObject {
        val size = screenSize()
        return JSONObject()
            .put("type", "hello")
            .put("app", "faro-phone")
            .put("version", appVersion())
            .put("model", Build.MANUFACTURER + " " + Build.MODEL)
            .put("android", Build.VERSION.RELEASE)
            .put("sdk", Build.VERSION.SDK_INT)
            .put("screen", JSONObject().put("w", size.first).put("h", size.second))
    }

    private fun setStatus(status: String) {
        Prefs.setStatus(this, status)
        notifyState()
    }

    private fun notifyState() {
        if (shut) return
        val agent = Prefs.agent(this) ?: getString(R.string.agent_default)
        val paused = Prefs.paused(this)
        val status = Prefs.status(this)
        val nm = getSystemService(NotificationManager::class.java)
        if (status == "unpaired") { nm.cancel(NOTIF_ID); return }
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE
        )
        val toggle = Power.toggleIntent(this, 1)
        val title = when {
            paused -> getString(R.string.notif_paused, agent)
            status == "online" -> getString(R.string.notif_on, agent)
            status == "refused" -> getString(R.string.status_refused)
            else -> getString(R.string.status_offline)
        }
        val builder = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notif)
            .setContentTitle(title)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(
                Notification.Action.Builder(
                    null,
                    getString(if (paused) R.string.resume else R.string.pause),
                    toggle
                ).build()
            )
        if (lastAction.isNotEmpty() && !paused) builder.setContentText(lastAction)
        try { nm.notify(NOTIF_ID, builder.build()) } catch (_: SecurityException) {}
    }

    // ---- commands ---------------------------------------------------------------------------

    private fun handle(ws: WebSocket, text: String) {
        val msg = try { JSONObject(text) } catch (e: Exception) { return }
        if (::conversation.isInitialized && conversation.realtimeMessage(msg.optString("type"), msg)) return
        when (msg.optString("type")) {
            "welcome" -> {
                val agent = msg.optString("agent")
                if (agent.isNotBlank()) Prefs.setAgent(this, agent.take(40))
                return
            }
            "reply" -> {
                Prefs.setLastReply(this, msg.optString("text"), msg.optLong("at"))
                return
            }
            "hands" -> {
                // The phone's hands are doing a task: the bubble offers Stop meanwhile.
                val on = msg.optBoolean("on")
                handsOn = on
                main.post { if (::bubble.isInitialized) bubble.setHandsBusy(on) }
                // The phone stays on what the task left on screen (the home screen, an app, a map):
                // the Companion's face comes back when the owner asks for it or opens Faro.
                return
            }
            "car-menu" -> {
                msg.optJSONObject("reply")?.let { Prefs.setLastReply(this, it.optString("text"), it.optLong("at")) }
                Prefs.setCarMenu(this, msg.toString().take(20_000))
                return
            }
            "asked" -> {
                if (!msg.optBoolean("ok")) strip("⚠️ " + getString(R.string.ask_failed, msg.optString("error")), null)
                return
            }
            "notify" -> {
                notifyOwner(msg.optString("kind"), msg.optString("body"))
                return
            }
            "show" -> {
                // Something asked to be seen (a cat, a red star, the letter A): the Companion shows it.
                FaroWebActivity.show(msg)
                return
            }
            "card" -> {
                // A card from the agent's work (the weather, the mail, a list): the Companion shows it.
                val card = msg.optJSONObject("card") ?: return
                if (card.optString("kind") == "call" && !FaroWebActivity.onScreen && !inCall()) {
                    // The agent calls the owner by itself (Care): Faro comes up with the call on its
                    // face (the page asks for the ringing call as it opens); with the screen off, a
                    // notification says so and opens it.
                    val awake = getSystemService(android.os.PowerManager::class.java)?.isInteractive == true
                    if (awake) openFaro()
                    else notifyOwner("done", getString(R.string.care_calling, agentName) + ": " + card.optString("line").take(160))
                }
                FaroWebActivity.card(card)
                return
            }
            "face" -> {
                // The call's voice changed its face: the Companion screen shows it.
                FaroWebActivity.face(msg.optString("expression"))
                return
            }
            "voice" -> {
                // The agent's own voice, made by Faro's engine, during a call.
                if (!conversation.active) return
                val text = msg.optString("text")
                val bytes = try { android.util.Base64.decode(msg.optString("data"), android.util.Base64.DEFAULT) } catch (e: Exception) { null }
                strip("🔊 $agentName", text.take(300))
                // Without the agent's voice the words only show: the phone's own voice (another,
                // often a woman's) never speaks in a call.
                if (bytes == null || bytes.isEmpty()) return
                speakingNow = true
                conversation.play(bytes, msg.optString("mime", "audio/mpeg"), msg.optBoolean("append")) {
                    speakingNow = false
                    conversationListening()
                }
                return
            }
            "heard" -> {
                val heard = msg.optString("text")
                if (guide.answerFromSpeech(heard)) { strip("💭 " + getString(R.string.waiting_agent, agentName), getString(R.string.you_said, heard)); return }
                if (heard.isBlank()) conversationListening()
                else strip("💭 " + getString(R.string.waiting_agent, agentName), getString(R.string.you_said, heard))
                return
            }
            "cmd" -> {}
            else -> return
        }
        val id = msg.optString("id")
        val cmd = msg.optString("cmd")
        val args = msg.optJSONObject("args") ?: JSONObject()
        val done: (JSONObject?, String?) -> Unit = { result, error ->
            val out = JSONObject().put("type", "res").put("id", id).put("ok", error == null)
            if (error != null) out.put("error", error) else out.put("result", result ?: JSONObject())
            ws.send(out.toString())
        }
        if (Prefs.paused(this)) { done(null, "paused on the phone"); return }
        lastAction = cmd
        notifyState()
        try {
            run(cmd, args, done)
        } catch (e: Exception) {
            done(null, e.message ?: e.javaClass.simpleName)
        }
    }

    // ---- the strip, the voice and the conversation ------------------------------------------

    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var pendingSpeech: Pair<String, String>? = null
    private val agentName: String get() = Prefs.agent(this) ?: getString(R.string.agent_default)
    lateinit var conversation: Conversation
        private set

    /** Whether a call with the agent is on now. */
    fun inCall(): Boolean = ::conversation.isInitialized && conversation.active
    private lateinit var bubble: Bubble
    private val guide by lazy { Guide(this) }
    private var lastLine: String? = null
    /** Without a conversation, the strip goes away a while after the agent stops using the phone. */
    private val idle = Runnable { if (!conversation.active) bubble.remove() }

    /** The app in front (the launcher when the home screen shows). */
    private var foreground = ""

    /** The glowing frame around an app opened from the Companion. */
    private val appFrame by lazy { AppFrame(this) }

    private fun windowChanged(pkg: String?) {
        // Faro or the home screen is back: the app's frame goes.
        if (appFrame.around != null && (pkg == packageName || (pkg != null && pkg == launcher()))) main.post { appFrame.hide() }
        if (pkg.isNullOrEmpty() || pkg == packageName || pkg == "com.android.systemui") return
        if (pkg == foreground) return
        val before = onHomeWithWidget()
        foreground = pkg
        // On the home screen with a Faro widget the widget shows the call: no bubble on top of it.
        if (::bubble.isInitialized && onHomeWithWidget() != before && lastState.isNotEmpty() && (conversation.active || bubble.shown)) {
            main.post { strip(lastState, lastLine) }
        }
    }

    private fun onHomeWithWidget(): Boolean = foreground.isNotEmpty() && foreground == launcher() && NortonWidgets.installed(this)

    private var launcherPackage: String? = null
    private fun launcher(): String? = launcherPackage ?: try {
        packageManager.resolveActivity(
            android.content.Intent(android.content.Intent.ACTION_MAIN).addCategory(android.content.Intent.CATEGORY_HOME),
            android.content.pm.PackageManager.MATCH_DEFAULT_ONLY,
        )?.activityInfo?.packageName.also { launcherPackage = it }
    } catch (_: Exception) {
        null
    }

    private fun setUpVoice() {
        if (::bubble.isInitialized) bubble.remove()
        conversation = Conversation(this)
        bubble = Bubble(
            this,
            onTalk = { if (conversation.active) endConversation() else startConversation() },
            onMute = { setMuted(!Conversation.muted) },
            onFaro = { openFaro() },
            // ✕ takes everything away: the call, a task on the phone, and the bubble.
            onClose = {
                endConversation()
                socket?.send(JSONObject().put("type", "stop-hands").toString())
                bubble.setHandsBusy(false)
                bubble.remove()
            },
            onStopHands = {
                socket?.send(JSONObject().put("type", "stop-hands").toString())
                bubble.setHandsBusy(false)
                strip("✋ " + getString(R.string.hands_stopped), null)
            },
        )
        tts = TextToSpeech(this) { status ->
            ttsReady = status == TextToSpeech.SUCCESS
            if (ttsReady) {
                tts?.setAudioAttributes(
                    android.media.AudioAttributes.Builder()
                        .setUsage(android.media.AudioAttributes.USAGE_ASSISTANT)
                        .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                tts?.setOnUtteranceProgressListener(object : android.speech.tts.UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) { main.post { spoken() } }
                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) { main.post { spoken() } }
                    override fun onStop(utteranceId: String?, interrupted: Boolean) { main.post { spoken() } }
                })
                pendingSpeech?.let { (text, lang) -> main.post { speak(text, lang) } }
            }
            pendingSpeech = null
        }
    }

    private fun tearDownVoice() {
        Prefs.setTalking(this, false)
        if (!::bubble.isInitialized) return
        conversation.stop()
        FaroVoiceService.stop(this)
        bubble.remove()
        tts?.shutdown()
        tts = null
    }

    private var lastState = ""

    private fun strip(state: String, given: String? = lastLine) {
        // The bubble is only ever touched on the main thread: two updates at once from the
        // connection's thread each created a bubble, and one was left frozen on screen.
        if (android.os.Looper.myLooper() != android.os.Looper.getMainLooper()) {
            main.post { strip(state, given) }
            return
        }
        // In a call the pill only says what is going on (listening, thinking, speaking): the words,
        // the owner's and the agent's, are heard and are in Faro's chat, not squeezed in here.
        val line = if (conversation.active && !state.startsWith("⚠️")) null else given
        lastLine = line
        lastState = state
        if (conversation.active) Prefs.setCallState(this, when {
            state.startsWith("🔊") -> "speaking"
            state.startsWith("💭") -> "thinking"
            state.startsWith("⚙️") -> "working"
            else -> "listening"
        })
        // Woken by the wake phrase: the microphone opens once the agent's greeting is over.
        if (greeting && conversation.active) {
            if (state.startsWith("🔊")) greetingSpoken = true
            else if (greetingSpoken && !state.startsWith("💭") && !state.startsWith("⚙️")) openAfterGreeting()
        }
        // The Companion is the chosen way: a call shows its big face (Faro comes to the front),
        // never the small pill; only while the phone's hands work in another app does it wait.
        if (Prefs.companionOn(this)) {
            bubble.remove()
            // Once, when the call starts: after that the owner may go to another app freely.
            if (!conversation.active) companionCallOpened = false
            else if (!companionCallOpened && !handsOn) {
                companionCallOpened = true
                if (!FaroWebActivity.onScreen) openFaro()
            }
        }
        // Faro itself shows the call on screen: no pill on top of it.
        else if (FaroWebActivity.onScreen || onHomeWithWidget()) bubble.remove() else bubble.show(state, line, conversation.active)
        main.removeCallbacks(idle)
        // Outside a call the bubble goes by itself soon (it also has its ✕).
        if (!conversation.active) main.postDelayed(idle, 15_000L)
    }

    private var greeting = false
    /** The phone's hands are doing a task in another app (the Companion waits to come forward). */
    private var handsOn = false
    private var companionCallOpened = false
    private var greetingSpoken = false
    private val greetingTimeout = Runnable { openAfterGreeting() }

    /**
     * The wake phrase woke the agent: the call starts with the microphone off, so what was being
     * said around the phone does not go to it; the agent greets, and then the microphone opens
     * (or after 15 seconds, if no greeting came).
     */
    /** The wake phrase was heard: the music goes down at once, so the owner is heard and hears the agent. */
    fun duckNow() {
        main.post { if (!conversation.active) conversation.duckNow() }
        main.postDelayed({ conversation.undoDuck() }, 20_000)
    }

    fun greetThenListen() {
        main.post {
            greeting = true
            greetingSpoken = false
            Conversation.startMuted = true
            main.removeCallbacks(greetingTimeout)
            main.postDelayed(greetingTimeout, 15_000L)
        }
    }

    private fun openAfterGreeting() {
        if (!greeting) return
        greeting = false
        greetingSpoken = false
        main.removeCallbacks(greetingTimeout)
        if (conversation.active && Conversation.muted) setMuted(false)
    }

    /** Faro came to the front or left it: the pill goes or comes back. */
    fun faroOnScreen(shown: Boolean) {
        main.post {
            if (shown) bubble.remove()
            else if (conversation.active && lastState.isNotEmpty()) strip(lastState, lastLine)
        }
    }

    /** Runs a command and says what the agent is doing; the strip lets the agent's touches through. */
    private fun run(cmd: String, args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        if (cmd == "say") { say(args, done); return }
        describe(cmd, args)?.let { action ->
            if (conversation.active && !speakingNow) strip("⚙️ " + getString(R.string.agent_doing, agentName, action))
        }
        // Remember where the owner was before the agent took them elsewhere: 'done' goes back there.
        if (cmd in setOf("open", "whatsapp", "sms", "run") && returnTo == null) returnTo = foreground() ?: ""
        // If the agent goes quiet without saying it is done, go back anyway after a while.
        main.removeCallbacks(idleReturn)
        if (returnTo != null && cmd != "done") main.postDelayed(idleReturn, 60_000L)
        val touches = cmd in TOUCH_COMMANDS
        if (touches) bubble.passThrough(true)
        execute(cmd, args) { result, error ->
            if (touches) main.post { bubble.passThrough(false) }
            done(result, error)
        }
    }

    private fun describe(cmd: String, args: JSONObject): String? = when (cmd) {
        "open" -> getString(R.string.act_open, args.optString("name").ifBlank { args.optString("package") })
        "play" -> getString(R.string.act_play, args.optString("query"))
        "navigate" -> getString(R.string.act_navigate, args.optString("to"))
        "tap", "longpress" -> args.optString("text").takeIf { it.isNotBlank() }?.let { getString(R.string.act_tap, it) } ?: getString(R.string.act_tap_point)
        "type" -> getString(R.string.act_type)
        "swipe", "scroll" -> getString(R.string.act_scroll)
        "screenshot", "tree" -> getString(R.string.act_look)
        "key" -> getString(R.string.act_key)
        "wait" -> getString(R.string.act_wait)
        "notifications" -> getString(R.string.act_notifications)
        else -> null
    }

    private var speakingNow = false

    /** The agent talks to the owner: shown in the strip and, if wanted, read aloud. */
    private fun say(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val text = args.optString("text").trim().take(700)
        if (text.isEmpty()) { done(null, "nothing to say"); return }
        // One voice: outside a call the agent does not talk on the phone or put up the bubble (its
        // words are in the chat). Only announcements Faro itself makes (who is calling) speak.
        if (!conversation.active && !args.optBoolean("announce")) {
            done(JSONObject().put("voice", "quiet: only the call talks; the words are in the chat"), null)
            return
        }
        if (args.optBoolean("relay") && !conversation.active && faroVisible()) {
            done(JSONObject().put("voice", "Faro is on screen"), null)
            return
        }
        if (conversation.active || !faroVisible()) strip("🔊 $agentName", text)
        // The agent's own voice (the one chosen in Faro) comes with the words when the server could make it.
        val audio = args.optString("audio").takeIf { it.isNotEmpty() }?.let { try { android.util.Base64.decode(it, android.util.Base64.DEFAULT) } catch (_: Exception) { null } }
        val voice = when {
            !args.optBoolean("speak", true) -> "quiet"
            // In a call only the call's own voice speaks: nothing else talks over it, the words just show.
            conversation.active -> "shown only (in a call)"
            !Prefs.voice(this) -> "voice off in the app"
            audio != null && audio.isNotEmpty() -> playVoice(audio, args.optString("mime", "audio/mpeg"))
            else -> speak(text, args.optString("lang"))
        }
        done(JSONObject().put("shown", bubble.shown).put("voice", voice), null)
    }

    private var sayPlayer: android.media.MediaPlayer? = null

    /** Plays the agent's voice made by the server: in a call through the call, otherwise as an assistant. */
    private fun playVoice(bytes: ByteArray, mime: String): String {
        tts?.stop()
        conversation.speakingStarted()
        speakingNow = true
        if (conversation.active) {
            conversation.play(bytes, mime) { main.post { spoken() } }
            return "spoken in the agent's voice"
        }
        return try {
            sayPlayer?.release()
            val file = java.io.File(cacheDir, "say." + (if (mime.contains("wav")) "wav" else if (mime.contains("ogg")) "ogg" else "mp3"))
            file.writeBytes(bytes)
            sayPlayer = android.media.MediaPlayer().apply {
                setAudioAttributes(
                    android.media.AudioAttributes.Builder()
                        .setUsage(android.media.AudioAttributes.USAGE_ASSISTANT)
                        .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                setDataSource(file.absolutePath)
                setOnCompletionListener { it.release(); if (sayPlayer === it) sayPlayer = null; spoken() }
                setOnErrorListener { mp, _, _ -> mp.release(); if (sayPlayer === mp) sayPlayer = null; spoken(); true }
                prepare()
                start()
            }
            "spoken in the agent's voice"
        } catch (e: Exception) {
            spoken()
            "could not play the agent's voice"
        }
    }

    /** Speaks, or says why it could not. */
    private fun speak(text: String, lang: String): String {
        val engine = tts ?: return "no text-to-speech on this phone"
        if (!ttsReady) {
            pendingSpeech = text to lang
            return "voice starting, will speak shortly"
        }
        var note = "spoken"
        val tag = lang.ifBlank { Prefs.voiceLang(this) }
        val result = engine.setLanguage(Locale.forLanguageTag(tag))
        if (result == TextToSpeech.LANG_MISSING_DATA || result == TextToSpeech.LANG_NOT_SUPPORTED) {
            engine.setLanguage(Locale.getDefault())
            note = "spoken in the phone's language: no voice installed for $tag"
        }
        conversation.speakingStarted()
        speakingNow = true
        engine.setAudioAttributes(
            android.media.AudioAttributes.Builder()
                .setUsage(if (conversation.active) android.media.AudioAttributes.USAGE_VOICE_COMMUNICATION else android.media.AudioAttributes.USAGE_ASSISTANT)
                .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH)
                .build()
        )
        val queued = engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, "faro-say")
        if (queued != TextToSpeech.SUCCESS) {
            spoken()
            return "the phone's voice engine refused to speak"
        }
        return note
    }

    private fun spoken() {
        if (!speakingNow) return
        speakingNow = false
        conversation.speakingDone()
    }

    /** From the strip: open the invisible starter, which may start listening in the background. */
    fun startConversation() {
        if (Power.refuse(this)) return
        // One conversation at a time: a second ask while one is on is ignored, not a second agent.
        if (::conversation.isInitialized && conversation.active) return
        if (socket == null) { strip(getString(R.string.status_offline), null); return }
        val intent = Intent(this, VoiceActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
        try { startActivity(intent) } catch (_: Exception) { strip(getString(R.string.mic_unavailable), null) }
    }

    /** Called by FaroVoiceService once the microphone may be used. */
    fun beginConversation() {
        main.post {
            if (Power.isOff(this) || conversation.active) return@post
            conversation.start()
        }
    }

    fun endConversation() {
        main.post {
            conversation.stop()
            tts?.stop()
            sayPlayer?.let { try { it.stop(); it.release() } catch (_: Exception) {} }
            sayPlayer = null
            speakingNow = false
            FaroVoiceService.stop(this)
        }
    }

    /** A call is on in this service right now. */
    fun conversationActive(): Boolean = ::conversation.isInitialized && conversation.active

    override fun conversationChanged(on: Boolean) {
        Prefs.setTalking(this, on)
        if (!on) Prefs.setCallState(this, "off")
        // Faro sends the agent's answers as its own voice while a call is on.
        socket?.send(JSONObject().put("type", "call").put("on", on).put("lang", Prefs.voiceLang(this)).apply { if (on) Prefs.takeCallTarget(this@FaroAccessibilityService).let { (key, ask) -> key?.let { put("session", it) }; ask?.let { put("ask", it) } } }.toString())
        if (on) {
            homeAfterCall = null
            strip(listeningLine(), getString(R.string.conv_hint))
            return
        }
        // The call is over: no bubble stays behind (the microphone is off with the call).
        main.post { if (::bubble.isInitialized && !conversation.active) bubble.remove() }
        val home = homeAfterCall
        homeAfterCall = null
        // Faro ended it because the task is done: back to Faro's simple view, unless an app was
        // opened for the owner. Ended by the owner: back to the simple view if they were in it.
        // Ended by the owner: they stay where they are.
        val goHome = home ?: false
        if (goHome) main.postDelayed({ if (!Prefs.talking(this)) openFaro(simple = true) }, 1500)
    }

    override fun conversationListening() {
        main.post { if (!speakingNow) strip(listeningLine()) }
    }

    /** What the strip says while the agent waits for the owner: listening, or muted. */
    private fun listeningLine(): String =
        if (Conversation.muted) "🔇 " + getString(R.string.conv_muted, agentName) else "🎤 " + getString(R.string.conv_listening, agentName)

    /** The phone rings or stopped ringing: Faro hears who it is (the call's voice, or the agent out loud). */
    fun ringing(info: JSONObject) {
        socket?.send(JSONObject(info.toString()).put("type", "ringing").toString())
        FaroWebActivity.ringingChanged()
    }

    /**
     * What the call ends to: after Faro ends it because what was asked is done, true = back to Faro's
     * simple view, false = stay in the app opened for the owner (Maps, an app). Null: the owner ended it.
     */
    @Volatile private var homeAfterCall: Boolean? = null

    /** Ends the call when asked by voice or when the task is done, after the agent's last words (at most 8 s). */
    private fun hangUp(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        if (!conversation.active) { done(null, "no call"); return }
        homeAfterCall = args.optBoolean("home", false)
        // "Oye Norton" stays on after the call (long after music or background voices, a while otherwise),
        // started now while the call still holds the microphone, so Android lets it.
        Prefs.setWakeUntil(this, System.currentTimeMillis() + if (args.optBoolean("standby")) 3 * 3_600_000L else 15 * 60_000L)
        WakeService.sync(this)
        done(JSONObject().put("ending", true), null)
        val until = System.currentTimeMillis() + 8_000
        fun check() {
            if (!conversation.active) return
            if (conversation.isSpeaking && System.currentTimeMillis() < until) { main.postDelayed({ check() }, 300); return }
            FaroVoiceService.end(this)
        }
        main.postDelayed({ check() }, 600)
    }

    /** Mutes or unmutes the microphone during a call; the call goes on. */
    fun setMuted(on: Boolean, work: Boolean = false) {
        main.post {
            if (!conversation.active) return@post
            Conversation.muted = on
            Conversation.restingForWork = on && work
            if (!speakingNow) strip(listeningLine()) else strip(lastState)
            NortonWidgets.refresh(this)
        }
    }

    /** The agent finished or needs the owner: a notification, unless Faro is already on screen. */
    private fun notifyOwner(kind: String, body: String) {
        if (FaroWebActivity.onScreen) return
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(AGENT_CHANNEL, getString(R.string.notif_agent_channel), NotificationManager.IMPORTANCE_HIGH)
        )
        val open = PendingIntent.getActivity(
            this, 4,
            Intent(this, FaroWebActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT),
            PendingIntent.FLAG_IMMUTABLE
        )
        val approval = kind == "approval"
        val text = when {
            approval && body == "question" -> getString(R.string.notif_question, agentName)
            approval -> getString(R.string.notif_approval, agentName)
            else -> body
        }
        val notification = Notification.Builder(this, AGENT_CHANNEL)
            .setSmallIcon(R.drawable.ic_notif)
            .setContentTitle(agentName)
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setContentIntent(open)
            .setAutoCancel(true)
            .setCategory(if (approval) Notification.CATEGORY_REMINDER else Notification.CATEGORY_MESSAGE)
            .build()
        try { nm.notify(if (approval) 11 else 10, notification) } catch (_: SecurityException) {}
    }

    /** The owner spoke over the agent: its voice stops, and the phrase being said is taken down. */
    override fun bargeIn() {
        conversation.stopVoice()
        tts?.stop()
        speakingNow = false
        strip("🎤 " + getString(R.string.conv_hearing))
    }

    override fun conversationHearing() {
        main.post { strip("🎤 " + getString(R.string.conv_hearing)) }
    }

    /** Sound of a realtime call: straight to Faro, ten small pieces a second (from the microphone's thread). */
    override fun sendAudio(pcm: ByteArray) {
        socket?.send(JSONObject().put("type", "pcm").put("data", android.util.Base64.encodeToString(pcm, android.util.Base64.NO_WRAP)).toString())
    }

    override fun hearingNote(note: String) {
        socket?.send(JSONObject().put("type", "note").put("text", note.take(120)).toString())
    }

    override fun sendAside(text: String) {
        socket?.send(JSONObject().put("type", "aside").put("text", text.take(300)).toString())
    }

    override fun interruptRealtime() {
        socket?.send(JSONObject().put("type", "pcm-cancel").toString())
        speakingNow = false
        strip(listeningLine())
    }

    override fun conversationState(state: String) {
        Prefs.setCallState(this, state)
        when (state) {
            "thinking", "working" -> {
                speakingNow = false
                strip("💭 " + getString(R.string.waiting_agent, agentName))
            }
            "speaking" -> {
                speakingNow = true
                strip("🔊 $agentName")
            }
            "listening" -> speakingNow = false
        }
    }

    /** A phrase the phone turned into text: an answer to the agent's question on screen, or a message to it. */
    override fun sendHeard(text: String, ms: Long) {
        main.post {
            if (guide.answerFromSpeech(text)) {
                strip("💭 " + getString(R.string.waiting_agent, agentName), getString(R.string.you_said, text))
                return@post
            }
            val ws = socket
            if (ws == null) { strip(getString(R.string.status_offline), null); return@post }
            ws.send(JSONObject().put("type", "ask").put("text", text.take(2000)).put("heard", ms).toString())
            strip("💭 " + getString(R.string.waiting_agent, agentName))
        }
    }

    /** A phrase the owner said, sent to Faro to be turned into text and passed to the agent. */
    override fun sendSpeech(wav: ByteArray) {
        main.post {
            val ws = socket
            if (ws == null) { strip(getString(R.string.status_offline), null); return@post }
            ws.send(
                JSONObject().put("type", "ask-audio")
                    .put("lang", Prefs.voiceLang(this))
                    .put("data", android.util.Base64.encodeToString(wav, android.util.Base64.NO_WRAP))
                    .toString()
            )
            strip("💭 " + getString(R.string.conv_transcribing))
        }
    }

    override fun conversationProblem(message: String) {
        main.post { strip("⚠️ $message", null) }
    }

    /** What the owner said, sent to the agent's chat through Faro. */
    fun ask(text: String) {
        main.post {
            val ws = socket
            if (ws == null) { strip(getString(R.string.status_offline), null); return@post }
            ws.send(JSONObject().put("type", "ask").put("text", text.take(2000)).toString())
            strip("💭 " + getString(R.string.waiting_agent, agentName), getString(R.string.you_said, text))
        }
    }

    private fun openFaro(simple: Boolean = false) {
        val intent = Intent(this, FaroWebActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
            .putExtra(FaroWebActivity.EXTRA_SIMPLE, simple)
        try { startActivity(intent) } catch (_: Exception) {}
    }

    private fun execute(cmd: String, args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        // Navigation away from a private app is always allowed; everything else is not.
        val free = cmd == "info" || cmd == "apps" || cmd == "key" || cmd == "open" || cmd == "done" || cmd == "confirm" || cmd == "notifications" ||
            cmd == "contacts" || cmd == "location" || cmd == "calendar" || cmd == "photo" || cmd == "whatsapp" || cmd == "sms" || cmd == "call" || cmd == "alarm" || cmd == "timer" || cmd == "run" || cmd == "hangup" || cmd == "mute" || cmd == "answer" || cmd == "decline"
        // Anything the agent does next takes the "tap here" ring away.
        if (cmd != "point" && cmd != "confirm") guide.clearPoint()
        if (!free) {
            val fg = foreground()
            if (fg != null && isPrivate(fg)) { done(null, "private app on screen ($fg): Faro Phone does not look at or use it"); return }
        }
        when (cmd) {
            "info" -> done(info(), null)
            "apps" -> done(JSONObject().put("apps", apps()), null)
            "open" -> open(args, done)
            "close" -> closeApp(args, done)
            "screenshot" -> screenshot(args, done)
            "tree" -> done(tree(args.optInt("limit", 300)), null)
            "tap" -> tap(args, 60L, done)
            "longpress" -> tap(args, 700L, done)
            "swipe" -> swipe(args, done)
            "scroll" -> scroll(args, done)
            "type" -> type(args, done)
            "key" -> key(args, done)
            "done" -> { guide.clear(); backToFaro(done) }
            "hangup" -> hangUp(args, done)
            "answer" -> {
                val error = IncomingCalls.answer(this, args.optBoolean("speaker", true))
                if (error != null) done(null, error)
                else {
                    done(JSONObject().put("answered", true), null)
                    // The phone call takes the microphone and the speaker: the call with the agent ends.
                    if (conversation.active) main.postDelayed({ FaroVoiceService.end(this) }, 400)
                }
            }
            "decline" -> IncomingCalls.decline(this).let { error -> if (error != null) done(null, error) else done(JSONObject().put("declined", true), null) }
            "mute" -> {
                val on = args.optBoolean("on", true)
                if (!conversation.active) done(null, "no call") else { setMuted(on, args.optBoolean("work")); done(JSONObject().put("muted", on), null) }
            }
            "confirm" -> confirm(args, done)
            "wait" -> waitFor(args, done)
            "notifications" -> done(notifications(args.optInt("limit", 15)), null)
            "point" -> point(args, done)
            "play" -> play(args, done)
            "navigate" -> navigate(args, done)
            "media" -> media(args, done)
            "contacts" -> contacts(args, done)
            "location" -> PhoneSenses.location(this, done)
            "calendar" -> PhoneSenses.calendar(this, args, done)
            "photo" -> PhoneSenses.photo(this, args, done)
            "whatsapp" -> whatsapp(args, done)
            "sms" -> sms(args, done)
            "call" -> call(args, done)
            "alarm" -> alarm(args, done)
            "timer" -> timer(args, done)
            "run" -> runSteps(args, done)
            else -> done(null, "unknown command: $cmd")
        }
    }

    /**
     * Asks the owner yes or no, in big, on top of whatever is on screen (and aloud), and waits.
     * During a call they can also just say "sí" or "no".
     */
    private fun confirm(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val question = args.optString("text").trim().take(300)
        if (question.isEmpty()) { done(null, "nothing to ask"); return }
        val seconds = args.optInt("seconds", 60).coerceIn(10, 120)
        say(JSONObject().put("text", question).put("speak", args.optBoolean("speak", true)).put("lang", args.optString("lang")).put("audio", args.optString("audio")).put("mime", args.optString("mime"))) { _, _ -> }
        guide.ask(
            question,
            args.optString("yes").ifBlank { getString(R.string.guide_yes) }.take(24),
            args.optString("no").ifBlank { getString(R.string.guide_no) }.take(24),
            seconds * 1000L,
        ) { answer ->
            if (conversation.active) conversationListening()
            done(JSONObject().put("answer", answer).put("yes", answer == "yes"), null)
        }
    }

    /** Waits until something with this text is on screen (an app loading, a page changing). */
    private fun waitFor(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val text = args.optString("text").trim()
        if (text.isEmpty()) { done(null, "what to wait for?"); return }
        val until = System.currentTimeMillis() + args.optInt("seconds", 10).coerceIn(1, 25) * 1000L
        val gone = args.optBoolean("gone")
        fun check() {
            val found = findByText(text, 0)
            if ((found != null) != gone) {
                done(JSONObject().put(if (gone) "gone" else "found", found?.label ?: text).put("package", foreground() ?: JSONObject.NULL), null)
            } else if (System.currentTimeMillis() > until) {
                done(null, if (gone) "\"$text\" is still on screen" else "\"$text\" did not appear on screen")
            } else main.postDelayed({ check() }, 400L)
        }
        check()
    }

    private fun notifications(limit: Int): JSONObject {
        val pm = packageManager
        val list = synchronized(recentNotifications) { recentNotifications.take(limit.coerceIn(1, 30)) }
        val out = JSONArray()
        for (n in list) {
            val app = try { pm.getApplicationLabel(pm.getApplicationInfo(n.pkg, 0)).toString() } catch (_: Exception) { n.pkg }
            out.put(JSONObject().put("app", app).put("package", n.pkg).put("text", n.text).put("at", n.at))
        }
        return JSONObject().put("notifications", out).put("note", "Only those that arrived since Faro Phone last started; private apps are never included.")
    }

    /** Shows the owner where to tap (a pulsing ring and a caption) without tapping: to teach. */
    private fun point(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val bounds = if (args.has("x") && args.has("y")) {
            val x = args.getDouble("x").toInt()
            val y = args.getDouble("y").toInt()
            val r = Style.dp(this, 28f)
            Rect(x - r, y - r, x + r, y + r)
        } else {
            val text = args.optString("text")
            findByText(text, args.optInt("index", 0))?.bounds ?: run { done(null, "nothing on screen matches \"$text\""); return }
        }
        val caption = args.optString("caption").trim().take(160)
        guide.point(bounds, caption, args.optInt("seconds", 12).coerceIn(3, 60) * 1000L)
        if (caption.isNotEmpty() && args.optBoolean("speak", true)) say(JSONObject().put("text", caption).put("lang", args.optString("lang")).put("audio", args.optString("audio")).put("mime", args.optString("mime"))) { _, _ -> }
        done(JSONObject().put("pointed", JSONArray().put(bounds.left).put(bounds.top).put(bounds.right).put(bounds.bottom)), null)
    }

    private fun info(): JSONObject {
        val size = screenSize()
        return hello().put("type", "info")
            .put("package", foreground() ?: JSONObject.NULL)
            .put("screen", JSONObject().put("w", size.first).put("h", size.second))
    }

    private fun apps(): JSONArray {
        val pm = packageManager
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        @Suppress("DEPRECATION")
        val found = pm.queryIntentActivities(launcher, 0)
        val out = JSONArray()
        found.map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
            .distinctBy { it.first }
            .sortedBy { it.second.lowercase() }
            .forEach { (pkg, label) ->
                out.put(JSONObject().put("package", pkg).put("name", label).put("private", isPrivate(pkg)))
            }
        return out
    }

    /** The package of an app named as people say it ("YouTube Music", "mapas"), or null. */
    private fun findPackage(spoken: String): String? {
        val name = spoken.trim().lowercase()
        if (name.isBlank()) return null
        var pkg = ""
        val list = apps()
        for (i in 0 until list.length()) {
            val app = list.getJSONObject(i)
            if (app.getString("name").lowercase() == name) { pkg = app.getString("package"); break }
        }
        if (pkg.isBlank()) for (i in 0 until list.length()) {
            val app = list.getJSONObject(i)
            if (app.getString("name").lowercase().contains(name)) { pkg = app.getString("package"); break }
        }
        // Spoken names often differ from the icon's ("YouTube Music" is "YT Music"): known
        // packages first, then every word of the name in the label, then no spaces.
        if (pkg.isBlank()) {
            val known = mapOf(
                "youtube music" to "com.google.android.apps.youtube.music", "yt music" to "com.google.android.apps.youtube.music",
                "youtube studio" to "com.google.android.apps.youtube.creator", "yt studio" to "com.google.android.apps.youtube.creator",
                "youtube create" to "com.google.android.apps.youtube.editor", "google maps" to "com.google.android.apps.maps",
                "maps" to "com.google.android.apps.maps", "mapas" to "com.google.android.apps.maps",
                "gmail" to "com.google.android.gm", "correo" to "com.google.android.gm", "calendario" to "com.google.android.calendar",
                "calendar" to "com.google.android.calendar", "cámara" to "com.google.android.GoogleCamera", "camara" to "com.google.android.GoogleCamera",
                "whatsapp business" to "com.whatsapp.w4b", "ajustes" to "com.android.settings", "configuración" to "com.android.settings",
            )
            known[name]?.takeIf { packageManager.getLaunchIntentForPackage(it) != null }?.let { pkg = it }
        }
        if (pkg.isBlank()) {
            val words = name.replace("youtube", "yt").split(Regex("\\s+")).filter { it.isNotBlank() }
            val squash = { t: String -> t.lowercase().replace(Regex("[^\\p{L}\\p{N}]"), "") }
            for (i in 0 until list.length()) {
                val app = list.getJSONObject(i)
                val label = app.getString("name").lowercase().replace("youtube", "yt")
                if (words.isNotEmpty() && words.all { label.contains(it) } || squash(label) == squash(name)) { pkg = app.getString("package"); break }
            }
        }
        return pkg.ifBlank { null }
    }

    /**
     * Closes an app the way a person does: the recent apps open, its card is found (scrolling the
     * row if needed) and swiped up off the screen; "all" presses Clear all. Then Faro comes back.
     * A player is paused first, since closing its card does not always stop the sound. The answer
     * says whether the card really went away.
     */
    private fun closeApp(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val spoken = args.optString("name").trim().lowercase()
        val all = args.optBoolean("all") || spoken in setOf("all", "all apps", "todas", "todo", "todas las apps", "todas las aplicaciones")
        var pkg = args.optString("package")
        if (!all && pkg.isBlank()) pkg = findPackage(spoken) ?: run { done(null, "no app called \"$spoken\" (ask for the list of apps to see their names)"); return }
        if (pkg == packageName) { done(null, "Faro itself is not closed this way"); return }
        if (!all && isPrivate(pkg)) { done(null, "$pkg is on the private list"); return }
        val label = if (all) "" else try { packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString() } catch (_: Exception) { spoken }
        if (!all && pkg in PLAYERS && audio.isMusicActive) mediaKey(android.view.KeyEvent.KEYCODE_MEDIA_PAUSE)
        if (all && audio.isMusicActive) mediaKey(android.view.KeyEvent.KEYCODE_MEDIA_PAUSE)
        val (w, h) = screenSize()
        val finish = { result: JSONObject ->
            // Back to Faro (or the home screen when Faro is not linked); the answer is what happened.
            if (Prefs.url(this).isNullOrBlank()) { performGlobalAction(GLOBAL_ACTION_HOME); done(result, null) }
            else backToFaro { _, _ -> done(result, null) }
        }
        val clearWords = listOf("clear all", "close all", "borrar todo", "cerrar todo", "cerrar todas", "eliminar todo", "quitar todo", "limpiar todo")
        val find: () -> Found? = {
            val nodes = visibleNodes(600)
            if (all) nodes.firstOrNull { f -> clearWords.any { f.label.lowercase().trim() == it || f.label.lowercase().startsWith(it) } }
            else {
                val want = label.lowercase().trim()
                nodes.firstOrNull { it.label.lowercase().trim() == want } ?: nodes.firstOrNull { it.label.lowercase().split(" · ", ",").any { part -> part.trim() == want } }
            }
        }
        val slide = { toRight: Boolean ->
            val y = h * 0.5f
            val path = Path().apply { if (toRight) { moveTo(w * 0.2f, y); lineTo(w * 0.85f, y) } else { moveTo(w * 0.8f, y); lineTo(w * 0.15f, y) } }
            dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, 260)).build(), null, null)
        }
        performGlobalAction(GLOBAL_ACTION_RECENTS)
        var tries = 0
        lateinit var look: Runnable
        look = Runnable {
            val found = find()
            if (found == null) {
                // Older apps lie one way, the newest the other: six slides each way at most.
                tries++
                if (tries <= 12) { slide(tries <= 6); main.postDelayed(look, 650); return@Runnable }
                finish(JSONObject().put("closed", !all).put("open", false).put("note", if (all) "no Clear all button found in the recent apps" else "\"$label\" was not among the open apps: it was already closed"))
                return@Runnable
            }
            if (all) {
                var target: AccessibilityNodeInfo? = found.node
                while (target != null && !target.isClickable) target = target.parent
                if (target == null || !target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                    val p = Path().apply { moveTo(found.bounds.exactCenterX(), found.bounds.exactCenterY()) }
                    dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, 60)).build(), null, null)
                }
                main.postDelayed({ finish(JSONObject().put("closed", "all")) }, 900)
                return@Runnable
            }
            // The card hangs under its name: a quick swipe up from its middle throws it away.
            val x = found.bounds.exactCenterX().coerceIn(w * 0.1f, w * 0.9f)
            val from = (found.bounds.bottom + h * 0.28f).coerceAtMost(h * 0.78f)
            val path = Path().apply { moveTo(x, from); lineTo(x, h * 0.03f) }
            dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, 200)).build(), null, null)
            main.postDelayed({
                val still = find()
                if (still == null) finish(JSONObject().put("closed", true).put("app", label))
                else {
                    // Once more, a little higher on the card.
                    val again = Path().apply { moveTo(x, (still.bounds.bottom + h * 0.15f).coerceAtMost(h * 0.7f)); lineTo(x, h * 0.02f) }
                    dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(again, 0, 180)).build(), null, null)
                    main.postDelayed({ finish(JSONObject().put("closed", find() == null).put("app", label)) }, 800)
                }
            }, 800)
        }
        main.postDelayed(look, 900)
    }

    private fun open(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        var pkg = args.optString("package")
        if (pkg.isBlank()) {
            val name = args.optString("name").trim().lowercase()
            if (name.isBlank()) { done(null, "give package or name"); return }
            pkg = findPackage(name) ?: run { done(null, "no app called \"$name\" (ask for the list of apps to see their names)"); return }
        }
        if (isPrivate(pkg)) { done(null, "$pkg is on the private list"); return }
        val intent = packageManager.getLaunchIntentForPackage(pkg)
        if (intent == null) { done(null, "$pkg cannot be opened"); return }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
        // Opened from the Companion: the app shows inside its glowing frame.
        val fromCompanion = Prefs.companionOn(this) && (FaroWebActivity.onScreen || (::conversation.isInitialized && conversation.active))
        startActivity(intent)
        if (fromCompanion) main.postDelayed({ appFrame.show(pkg) }, 350)
        done(JSONObject().put("opened", pkg), null)
    }

    /** Apps that play sound: paused before their card is closed. */
    private val PLAYERS = setOf("com.google.android.apps.youtube.music", "com.google.android.youtube", "com.spotify.music", "com.amazon.mp3", "com.apple.android.music", "com.pandora.android", "com.soundcloud.android", "com.netflix.mediaclient")

    /** Whether the music app keeps playing with Faro in front (false once it was seen to stop there). */
    @Volatile private var musicPlaysBehind = true

    /** Music the owner asked for, played in YouTube Music (their music app) without tapping. */
    private fun play(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        // No name ("reproduce lo que está", "dale play"): what was there plays again.
        val query = args.optString("query").trim().take(200)
        conversation.ownerChoseMusic()
        val afterCall = args.optBoolean("afterCall")
        // Once sound comes out after a call, Faro's screen comes back in front: the animation,
        // what is playing and the player's buttons (the music app keeps playing behind it).
        val finish: (JSONObject?, String?) -> Unit = { result, error ->
            if (result?.optBoolean("sound") == true) {
                NowPlaying.label = query
                if (afterCall && musicPlaysBehind && !NortonMediaService.carConnected && !faroVisible() && !Prefs.url(this).isNullOrBlank()) {
                    try {
                        startActivity(Intent(this, FaroWebActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
                    } catch (_: Exception) {}
                    // A music app that stops when it leaves the screen (no background play): it comes
                    // back in front, plays again, and from then on it is left in front.
                    main.postDelayed({
                        if (!audio.isMusicActive) {
                            musicPlaysBehind = false
                            packageManager.getLaunchIntentForPackage("com.google.android.apps.youtube.music")?.let {
                                try { startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) {}
                            }
                            main.postDelayed({ if (!audio.isMusicActive) mediaKey(android.view.KeyEvent.KEYCODE_MEDIA_PLAY) }, 1500)
                        }
                    }, 3000)
                }
            }
            done(result, error)
        }
        val start = { if (query.isEmpty()) resumeNow(finish) else playNow(query, finish) }
        // Asked in a call: the call holds the sound, so the music starts once it has ended (the
        // call says one line and hangs up), never by hunting for a play button on the screen.
        if (afterCall && conversation.active) {
            val since = android.os.SystemClock.uptimeMillis()
            lateinit var wait: Runnable
            wait = Runnable {
                if (conversation.active && android.os.SystemClock.uptimeMillis() - since < 20_000) main.postDelayed(wait, 250)
                else main.postDelayed({ start() }, 900)
            }
            main.postDelayed(wait, 250)
            return
        }
        start()
    }

    /**
     * Plays what was there, with no name given: the app that was playing takes the play key; if
     * nothing sounds, the play button on screen (YouTube Music or YouTube); if still nothing,
     * YouTube Music is opened and asked again; and if it has nothing to pick up, it plays music
     * of its own choice. The answer says whether sound really comes out.
     */
    private fun resumeNow(done: (JSONObject?, String?) -> Unit) {
        audibleMusic()
        val music = "com.google.android.apps.youtube.music"
        val ok = { note: String -> done(JSONObject().put("playing", true).put("sound", true).put("note", note), null) }
        if (audio.isMusicActive) { ok("already playing"); return }
        mediaKey(android.view.KeyEvent.KEYCODE_MEDIA_PLAY)
        checkPlaying(1500) { resumed ->
            if (resumed) { ok("resumed"); return@checkPlaying }
            val tapped = pressPlayOnScreen("")
            checkPlaying(if (tapped != null) 2500 else 0) { byTap ->
                if (byTap) { ok("tapped $tapped"); return@checkPlaying }
                val launch = packageManager.getLaunchIntentForPackage(music)
                if (launch == null || isPrivate(music)) {
                    done(JSONObject().put("playing", false).put("sound", false).put("note", "nothing to resume, and YouTube Music is not available"), null)
                    return@checkPlaying
                }
                try { startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) {}
                main.postDelayed({
                    mediaKey(android.view.KeyEvent.KEYCODE_MEDIA_PLAY)
                    checkPlaying(2000) { inApp ->
                        if (inApp) { ok("resumed in YouTube Music"); return@checkPlaying }
                        val again = pressPlayOnScreen("")
                        checkPlaying(if (again != null) 2500 else 0) { byTapInApp ->
                            if (byTapInApp) ok("tapped $again")
                            // Nothing to pick up: YouTube Music plays music of its own choice.
                            else playNow("", done)
                        }
                    }
                }, 2500)
            }
        }
    }

    /** Starts the music now, loud enough to be heard, and checks that sound really comes out. */
    private fun playNow(query: String, done: (JSONObject?, String?) -> Unit) {
        audibleMusic()
        val music = "com.google.android.apps.youtube.music"
        val installed = packageManager.getLaunchIntentForPackage(music) != null
        if (installed && isPrivate(music)) { done(null, "$music is on the private list"); return }
        val intent = Intent(android.provider.MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH)
            .putExtra(android.app.SearchManager.QUERY, query)
            .putExtra(android.provider.MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (installed) intent.setPackage(music)
        try {
            startActivity(intent)
            // Opening the app is not playing: after a moment the phone checks that sound comes out,
            // and presses play if it does not; the answer says what really happened.
            val app = if (installed) music else "the phone's music app"
            checkPlaying(3500) { playing ->
                if (playing) { done(JSONObject().put("playing", query).put("app", app).put("sound", true), null); return@checkPlaying }
                // YouTube Music often opens the results instead of playing them: the phone's hands
                // press its Play button (or the first result), as a person would.
                val tapped = pressPlayOnScreen(query)
                checkPlaying(if (tapped != null) 3000 else 0) { now ->
                    if (now) { done(JSONObject().put("playing", query).put("app", app).put("sound", true).put("note", "tapped $tapped"), null); return@checkPlaying }
                    // A cold app may not have drawn its results yet: once more, a little later.
                    android.os.Handler(mainLooper).postDelayed({
                        val again = pressPlayOnScreen(query)
                        if (again == null) mediaKey(android.view.KeyEvent.KEYCODE_MEDIA_PLAY)
                        checkPlaying(3000) { last ->
                            if (last) done(JSONObject().put("playing", query).put("app", app).put("sound", true).put("note", if (again != null) "tapped $again" else "pressed play"), null)
                            else done(JSONObject().put("opened", app).put("query", query).put("sound", false).put("note", "the app opened but nothing is playing"), null)
                        }
                    }, 2000)
                }
            }
        } catch (_: Exception) {
            // No app takes the request: YouTube Music's search, on the web if need be.
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://music.youtube.com/search?q=" + Uri.encode(query))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                done(JSONObject().put("searching", query).put("note", "opened the search: tap the first result to play it"), null)
            } catch (e: Exception) {
                done(null, "could not play: ${e.javaClass.simpleName}")
            }
        }
    }

    /**
     * In YouTube Music (or YouTube) on screen: presses Play (Reproducir, Play all, Shuffle) or, if
     * there is none, the first result that carries the words asked for, below the search box.
     * Returns what it pressed, or null.
     */
    private fun pressPlayOnScreen(query: String): String? {
        val pkg = foreground() ?: return null
        if (pkg != "com.google.android.apps.youtube.music" && pkg != "com.google.android.youtube") return null
        val nodes = visibleNodes(800)
        val top = screenSize().second * 0.16
        val playWords = listOf(
            "play", "reproducir", "play all", "reproducir todo", "shuffle", "aleatorio", "reproducir aleatoriamente",
            "play video", "reproducir video", "reproducir vídeo", "play music", "reproducir música", "resume", "reanudar", "play song", "reproducir canción",
        )
        val words = query.lowercase().split(Regex("[^\\p{L}\\p{N}]+")).filter { it.length > 2 }
        val button = nodes.firstOrNull { f -> f.bounds.top > top && f.label.lowercase().split(" · ").any { it.trim() in playWords } }
        val result = button ?: nodes.firstOrNull { f ->
            val label = f.label.lowercase()
            !f.node.isEditable && f.bounds.top > top && words.isNotEmpty() && words.count { label.contains(it) } * 2 >= words.size
        } ?: return null
        var target: AccessibilityNodeInfo? = result.node
        while (target != null && !target.isClickable) target = target.parent
        if (target == null || !target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
            val x = result.bounds.exactCenterX()
            val y = result.bounds.exactCenterY()
            dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(Path().apply { moveTo(x, y) }, 0, 60)).build(), null, null)
        }
        return result.label.take(60)
    }

    private val audio by lazy { getSystemService(android.media.AudioManager::class.java) }

    /** Music asked for by name must be heard: a music volume under a third goes up to half. */
    private fun audibleMusic() {
        try {
            val stream = android.media.AudioManager.STREAM_MUSIC
            val max = audio.getStreamMaxVolume(stream)
            if (audio.isStreamMute(stream)) audio.adjustStreamVolume(stream, android.media.AudioManager.ADJUST_UNMUTE, 0)
            if (audio.getStreamVolume(stream) < max / 3) audio.setStreamVolume(stream, max / 2, 0)
        } catch (_: Exception) {}
    }

    /** Whether sound is playing after [delayMs] (any app's music, video or podcast). */
    private fun checkPlaying(delayMs: Long, then: (Boolean) -> Unit) {
        android.os.Handler(mainLooper).postDelayed({ then(audio.isMusicActive) }, delayMs)
    }

    /** A media button, as headphones press it: the app playing (or the last one) gets it. */
    private fun mediaKey(code: Int) {
        val now = android.os.SystemClock.uptimeMillis()
        audio.dispatchMediaKeyEvent(android.view.KeyEvent(now, now, android.view.KeyEvent.ACTION_DOWN, code, 0))
        audio.dispatchMediaKeyEvent(android.view.KeyEvent(now, now, android.view.KeyEvent.ACTION_UP, code, 0))
    }

    /**
     * The music and the volume without touching the screen: play, pause, toggle, next, previous,
     * volume up / down / a level (0-100) / mute / unmute. The answer says what is playing and the
     * volume afterwards, so the agent never claims what did not happen.
     */
    private fun media(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val stream = android.media.AudioManager.STREAM_MUSIC
        val max = audio.getStreamMaxVolume(stream).coerceAtLeast(1)
        val ui = android.media.AudioManager.FLAG_SHOW_UI
        val steps = args.optInt("steps", 2).coerceIn(1, 10)
        if (args.optString("action") in setOf("play", "pause", "toggle", "next", "previous")) conversation.ownerChoseMusic()
        when (val action = args.optString("action")) {
            "play" -> {
                resumeNow { result, error ->
                    if (result?.optBoolean("sound") == true) NowPlaying.label = ""
                    done(result?.put("volume", audio.getStreamVolume(stream) * 100 / max), error)
                }
                return
            }
            "pause" -> mediaKey(android.view.KeyEvent.KEYCODE_MEDIA_PAUSE)
            "toggle" -> mediaKey(android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)
            "next" -> mediaKey(android.view.KeyEvent.KEYCODE_MEDIA_NEXT)
            "previous" -> mediaKey(android.view.KeyEvent.KEYCODE_MEDIA_PREVIOUS)
            // The MUSIC's volume (videos, web, podcasts): during a call, while the call keeps it down,
            // it is the level it comes back to when the call ends; never the call's own volume.
            "volume-up", "volume-down" -> {
                val delta = (if (action == "volume-up") 1 else -1) * steps * maxOf(1, max / 15)
                val after = conversation.musicAfterCall { it + delta }
                if (after != null) { done(JSONObject().put("music_volume_after_call", after * 100 / max).put("note", "the music stays low while you talk and comes back at this level"), null); return }
                repeat(steps) { audio.adjustStreamVolume(stream, if (action == "volume-up") android.media.AudioManager.ADJUST_RAISE else android.media.AudioManager.ADJUST_LOWER, if (it == 0) ui else 0) }
            }
            // The agent's own voice (the call's volume), not the music.
            "voice-up", "voice-down" -> {
                val voice = if (conversation.inCar) stream else android.media.AudioManager.STREAM_VOICE_CALL
                repeat(steps) { audio.adjustStreamVolume(voice, if (action == "voice-up") android.media.AudioManager.ADJUST_RAISE else android.media.AudioManager.ADJUST_LOWER, if (it == 0) ui else 0) }
            }
            "mute" -> audio.adjustStreamVolume(stream, android.media.AudioManager.ADJUST_MUTE, ui)
            "unmute" -> audio.adjustStreamVolume(stream, android.media.AudioManager.ADJUST_UNMUTE, ui)
            "volume" -> {
                val level = args.optInt("level", -1)
                if (level !in 0..100) { done(null, "level is 0 to 100"); return }
                val after = conversation.musicAfterCall { (level * max + 50) / 100 }
                if (after != null) { done(JSONObject().put("music_volume_after_call", level).put("note", "the music stays low while you talk and comes back at this level"), null); return }
                audio.setStreamVolume(stream, (level * max + 50) / 100, ui)
            }
            else -> { done(null, "action is play, pause, toggle, next, previous, volume-up, volume-down, volume, mute, unmute, voice-up or voice-down (got \"$action\")"); return }
        }
        checkPlaying(if (args.optString("action").startsWith("volume") || args.optString("action").endsWith("mute")) 200 else 1500) { playing ->
            done(
                JSONObject()
                    .put("playing", playing)
                    .put("volume", audio.getStreamVolume(stream) * 100 / max)
                    .put("muted", audio.isStreamMute(stream)),
                null,
            )
        }
    }


    // ---- shortcuts: what people do every day, in one step instead of ten ------------------------

    private fun granted(permission: String) = checkSelfPermission(permission) == android.content.pm.PackageManager.PERMISSION_GRANTED

    /** Contacts whose name contains the words asked for, with their numbers. */
    private fun findContacts(query: String, limit: Int = 8): List<Pair<String, List<String>>> {
        if (!granted(android.Manifest.permission.READ_CONTACTS)) throw IllegalStateException("Faro Phone cannot read contacts: open Faro Phone and allow Contacts")
        val found = LinkedHashMap<String, MutableList<String>>()
        val uri = android.provider.ContactsContract.CommonDataKinds.Phone.CONTENT_URI
        val columns = arrayOf(android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER)
        val words = query.trim().split(Regex("\\s+")).filter { it.isNotBlank() }
        if (words.isEmpty()) return emptyList()
        val where = words.joinToString(" AND ") { "${android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} LIKE ?" }
        contentResolver.query(uri, columns, where, words.map { "%$it%" }.toTypedArray(), "${android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} ASC")?.use { cursor ->
            while (cursor.moveToNext() && found.size <= limit) {
                val name = cursor.getString(0) ?: continue
                val number = cursor.getString(1) ?: continue
                val list = found.getOrPut(name) { mutableListOf() }
                val digits = number.filter { it.isDigit() || it == '+' }
                if (list.none { it.filter(Char::isDigit) == digits.filter(Char::isDigit) }) list += number
            }
        }
        return found.entries.take(limit).map { it.key to it.value }
    }

    private fun contacts(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        try {
            val out = JSONArray()
            for ((name, numbers) in findContacts(args.optString("query"))) out.put(JSONObject().put("name", name).put("numbers", JSONArray(numbers)))
            done(JSONObject().put("contacts", out), null)
        } catch (e: Exception) {
            done(null, e.message)
        }
    }

    /**
     * Who to write to or call: a number as given, or the one contact whose name matches. Several
     * matches come back as an error listing them, so the agent asks which one.
     */
    private fun resolveNumber(to: String): Pair<String, String> {
        val digits = to.filter { it.isDigit() }
        if (digits.length >= 7 && to.none { it.isLetter() }) return to to to
        val matches = findContacts(to, 6)
        if (matches.isEmpty()) throw IllegalStateException("no contact called \"$to\"")
        val exact = matches.filter { it.first.equals(to, ignoreCase = true) }
        val pick = when {
            exact.size == 1 -> exact[0]
            matches.size == 1 -> matches[0]
            else -> throw IllegalStateException("several contacts match \"$to\": " + matches.joinToString("; ") { "${it.first} (${it.second.joinToString(", ")})" } + ". Say which one.")
        }
        if (pick.second.size > 1 && pick.second.map { it.filter(Char::isDigit) }.distinct().size > 1) {
            throw IllegalStateException("${pick.first} has several numbers: ${pick.second.joinToString(", ")}. Say which one (give the number).")
        }
        val number = pick.second.firstOrNull() ?: throw IllegalStateException("${pick.first} has no phone number")
        return pick.first to number
    }

    /** A number as WhatsApp wants it: country code and digits (numbers without one are taken as US). */
    private fun international(number: String): String {
        val digits = number.filter { it.isDigit() }
        return when {
            number.trim().startsWith("+") -> digits
            number.trim().startsWith("00") -> digits.removePrefix("00")
            digits.length == 10 -> "1$digits"
            else -> digits
        }
    }

    /** The send button of the app on screen (WhatsApp, Messages…), found by its id or its name. */
    private fun sendButton(): android.view.accessibility.AccessibilityNodeInfo? {
        val root = rootInActiveWindow ?: return null
        val queue = ArrayDeque<android.view.accessibility.AccessibilityNodeInfo>()
        queue.add(root)
        var seen = 0
        while (queue.isNotEmpty() && seen < 1500) {
            val node = queue.removeFirst()
            seen++
            val id = node.viewIdResourceName.orEmpty()
            val label = node.contentDescription?.toString().orEmpty().lowercase()
            val sendLike = id.endsWith(":id/send") || id.contains("send_message_button") || label == "send" || label == "enviar" || label.startsWith("send sms") || label.startsWith("enviar sms") || label == "send message" || label == "enviar mensaje"
            if (sendLike && node.isVisibleToUser && node.isEnabled) return node
            for (i in 0 until node.childCount) node.getChild(i)?.let { queue.add(it) }
        }
        return null
    }

    /** Waits for the send button and presses it; the answer says whether it was really sent. */
    private fun pressSend(seconds: Int, done: (Boolean) -> Unit) {
        val until = System.currentTimeMillis() + seconds * 1000L
        fun check() {
            val button = sendButton()
            var target = button
            while (target != null && !target.isClickable) target = target.parent
            if (target != null && target.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK)) {
                done(true)
            } else if (System.currentTimeMillis() > until) done(false)
            else main.postDelayed({ check() }, 350L)
        }
        main.postDelayed({ check() }, 600L)
    }

    /**
     * A WhatsApp message in one step: the chat opens with the text written (no searching or typing
     * on screen) and, only with send: true (after the owner said yes), it is sent.
     */
    private fun whatsapp(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val text = args.optString("text").take(4000)
        val (name, number) = try { resolveNumber(args.optString("to").trim()) } catch (e: Exception) { done(null, e.message); return }
        val pkg = listOf("com.whatsapp", "com.whatsapp.w4b").firstOrNull { packageManager.getLaunchIntentForPackage(it) != null }
            ?: run { done(null, "WhatsApp is not installed"); return }
        if (isPrivate(pkg)) { done(null, "$pkg is on the private list"); return }
        val uri = android.net.Uri.parse("https://api.whatsapp.com/send?phone=${international(number)}&text=${android.net.Uri.encode(text)}")
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).setPackage(pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: Exception) {
            done(null, "WhatsApp did not open: ${e.message}"); return
        }
        val base = JSONObject().put("to", name).put("number", number).put("app", "WhatsApp")
        if (!args.optBoolean("send") || text.isBlank()) { done(base.put("written", text.isNotBlank()).put("sent", false), null); return }
        askOwner(getString(R.string.confirm_send, "WhatsApp", name, text.take(160)), base, done) {
            pressSend(10) { sent -> done(base.put("sent", sent).apply { if (!sent) put("note", "the chat is open with the text written, but the send button was not found: look at the screen") }, null) }
        }
    }

    /** A text message (SMS) in one step, like WhatsApp: written, and sent only with send: true. */
    private fun sms(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val text = args.optString("text").take(2000)
        val (name, number) = try { resolveNumber(args.optString("to").trim()) } catch (e: Exception) { done(null, e.message); return }
        try {
            startActivity(Intent(Intent.ACTION_SENDTO, android.net.Uri.parse("smsto:${android.net.Uri.encode(number)}")).putExtra("sms_body", text).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: Exception) {
            done(null, "no messages app: ${e.message}"); return
        }
        val base = JSONObject().put("to", name).put("number", number).put("app", "Messages")
        if (!args.optBoolean("send") || text.isBlank()) { done(base.put("written", text.isNotBlank()).put("sent", false), null); return }
        askOwner(getString(R.string.confirm_send, "SMS", name, text.take(160)), base, done) {
            pressSend(10) { sent -> done(base.put("sent", sent).apply { if (!sent) put("note", "written but the send button was not found: look at the screen") }, null) }
        }
    }

    /** A phone call to a contact or number (dialled straight away when the app may; else the dialer opens). */
    private fun call(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val (name, number) = try { resolveNumber(args.optString("to").trim()) } catch (e: Exception) { done(null, e.message); return }
        val direct = granted(android.Manifest.permission.CALL_PHONE)
        val base = JSONObject().put("to", name).put("number", number)
        askOwner(getString(R.string.confirm_call, name), base, done) { dial(name, number, direct, done) }
    }

    private fun dial(name: String, number: String, direct: Boolean, done: (JSONObject?, String?) -> Unit) {
        try {
            startActivity(Intent(if (direct) Intent.ACTION_CALL else Intent.ACTION_DIAL, android.net.Uri.parse("tel:${android.net.Uri.encode(number)}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            done(JSONObject().put("to", name).put("number", number).put("calling", direct).apply { if (!direct) put("note", "the dialer is open with the number: tap call (Faro Phone may not call by itself)") }, null)
        } catch (e: Exception) {
            done(null, "could not call: ${e.message}")
        }
    }

    /**
     * Sending a message or calling always asks the owner on the phone first, with who and what, in
     * big Yes/No buttons, whoever asked for it (a call with the agent, the agent, the phone's hands):
     * nothing goes out in the owner's name that they did not see. No answer in 30 s is a no.
     */
    private fun askOwner(question: String, base: JSONObject, done: (JSONObject?, String?) -> Unit, go: () -> Unit) {
        main.post {
            guide.ask(question, getString(R.string.guide_yes), getString(R.string.guide_no), 30_000L) { answer ->
                if (conversation.active) conversationListening()
                if (answer == "yes") go()
                else done(base.put("sent", false).put("declined", true).put("note", if (answer == "no") "the owner said no on the phone" else "the owner did not answer on the phone in 30 s"), null)
            }
        }
        // Out of a call the question is also said aloud (in a call, the call's voice says it).
        if (!conversation.active) say(JSONObject().put("text", question)) { _, _ -> }
    }

    /** An alarm in the clock app, without opening it. */
    private fun alarm(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val hour = args.optInt("hour", -1)
        val minute = args.optInt("minute", 0)
        if (hour !in 0..23 || minute !in 0..59) { done(null, "hour 0-23 and minute 0-59"); return }
        val intent = Intent(android.provider.AlarmClock.ACTION_SET_ALARM)
            .putExtra(android.provider.AlarmClock.EXTRA_HOUR, hour)
            .putExtra(android.provider.AlarmClock.EXTRA_MINUTES, minute)
            .putExtra(android.provider.AlarmClock.EXTRA_SKIP_UI, true)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        args.optString("label").takeIf { it.isNotBlank() }?.let { intent.putExtra(android.provider.AlarmClock.EXTRA_MESSAGE, it.take(80)) }
        try { startActivity(intent); done(JSONObject().put("alarm", "%02d:%02d".format(hour, minute)), null) } catch (e: Exception) { done(null, "no clock app: ${e.message}") }
    }

    /** A timer in the clock app, without opening it. */
    private fun timer(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val seconds = args.optInt("seconds", 0)
        if (seconds !in 1..86_400) { done(null, "seconds 1-86400"); return }
        val intent = Intent(android.provider.AlarmClock.ACTION_SET_TIMER)
            .putExtra(android.provider.AlarmClock.EXTRA_LENGTH, seconds)
            .putExtra(android.provider.AlarmClock.EXTRA_SKIP_UI, true)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        args.optString("label").takeIf { it.isNotBlank() }?.let { intent.putExtra(android.provider.AlarmClock.EXTRA_MESSAGE, it.take(80)) }
        try { startActivity(intent); done(JSONObject().put("timer", seconds), null) } catch (e: Exception) { done(null, "no clock app: ${e.message}") }
    }

    /**
     * Several steps in one command, run by the phone one after another (a short settle between
     * them; "until" waits for a text to show before the next). It stops at the first step that
     * fails and says which, with what is on screen then, so the agent thinks once, not per step.
     */
    private fun runSteps(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val steps = args.optJSONArray("steps") ?: run { done(null, "steps: a list of {cmd, ...}"); return }
        if (steps.length() == 0 || steps.length() > 20) { done(null, "1 to 20 steps"); return }
        val allowed = setOf("open", "tap", "longpress", "type", "key", "swipe", "scroll", "wait", "play", "navigate", "media", "whatsapp", "sms", "alarm", "timer")
        val results = JSONArray()
        fun finish(error: String?, at: Int) {
            val out = JSONObject().put("completed", at).put("of", steps.length()).put("results", results)
            if (error != null) {
                out.put("failed", JSONObject().put("step", at + 1).put("error", error))
                out.put("screen", tree(150))
            } else if (args.optBoolean("look")) out.put("screen", tree(150))
            done(out, null)
        }
        fun step(i: Int) {
            if (i >= steps.length()) { finish(null, i); return }
            val s = steps.optJSONObject(i) ?: run { finish("step is not an object", i); return }
            val cmd = s.optString("cmd")
            if (cmd !in allowed) { finish("\"$cmd\" cannot be a step", i); return }
            run(cmd, s) { result, error ->
                if (error != null) { finish(error, i); return@run }
                results.put(JSONObject().put("cmd", cmd).put("ok", true).apply { result?.let { put("result", it) } })
                val until = s.optString("until").trim()
                val settle = s.optLong("pause", 350L).coerceIn(0L, 5000L)
                main.postDelayed({
                    if (until.isEmpty()) step(i + 1)
                    else waitFor(JSONObject().put("text", until).put("seconds", s.optInt("seconds", 8))) { _, waitError ->
                        if (waitError != null) finish(waitError, i + 1) else step(i + 1)
                    }
                }, settle)
            }
        }
        step(0)
    }

    /** Directions in Google Maps, started at once (Android Auto shows them on the car screen). */
    private fun navigate(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val to = args.optString("to").trim().take(200)
        if (to.isEmpty()) { done(null, "say where to"); return }
        val mode = args.optString("mode", "d").take(1).takeIf { it in setOf("d", "w", "b", "l") } ?: "d"
        val maps = "com.google.android.apps.maps"
        if (isPrivate(maps)) { done(null, "$maps is on the private list"); return }
        val guide = Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=" + Uri.encode(to) + "&mode=" + mode))
            .setPackage(maps).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            startActivity(guide)
            done(JSONObject().put("navigating", to).put("app", maps), null)
        } catch (_: Exception) {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=" + Uri.encode(to))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                done(JSONObject().put("showing", to).put("note", "Google Maps is not there: opened the map app"), null)
            } catch (e: Exception) {
                done(null, "could not open the map: ${e.javaClass.simpleName}")
            }
        }
    }

    private var returnTo: String? = null
    private val idleReturn = Runnable { if (returnTo != null) backToFaro { _, _ -> } }

    /** Back to Faro when the agent is done: this app, never the browser. */
    private fun backToFaro(done: (JSONObject?, String?) -> Unit) {
        if (Prefs.url(this).isNullOrBlank()) { done(null, "not linked"); return }
        val origin = returnTo
        returnTo = null
        main.removeCallbacks(idleReturn)
        if (origin == null && faroVisible()) { done(JSONObject().put("faro", true), null); return }
        // Always this app's own Faro (it comes back as it was, call included). Only someone who
        // still uses Faro installed from Chrome, and was in it, goes back there. Never the browser.
        val webApk = origin?.takeIf { it.startsWith("org.chromium.webapk") }?.let { packageManager.getLaunchIntentForPackage(it) }
        val intent = webApk ?: Intent(this, FaroWebActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try { startActivity(intent) } catch (e: Exception) { done(null, "could not open Faro"); return }
        main.postDelayed({ done(JSONObject().put("faro", faroVisible()), null) }, 900)
    }

    /** Faro (this app, or a Faro installed from Chrome) is visible somewhere on screen. Chrome itself is not Faro. */
    private fun faroVisible(): Boolean = try {
        windows.any { w ->
            w.type == android.view.accessibility.AccessibilityWindowInfo.TYPE_APPLICATION &&
                (w.root?.packageName?.toString()?.let { it == packageName || it.startsWith("org.chromium.webapk") } ?: false)
        }
    } catch (e: Exception) { false }

    private fun screenshot(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val maxSide = args.optInt("maxSide", 1280).coerceIn(320, 2400)
        val quality = args.optInt("quality", 70).coerceIn(30, 95)
        if (Build.VERSION.SDK_INT < 30) { done(null, "screenshots need Android 11 or newer on this phone: use tree to read the screen"); return }
        takeScreenshot(Display.DEFAULT_DISPLAY, worker, object : AccessibilityService.TakeScreenshotCallback {
            override fun onSuccess(shot: AccessibilityService.ScreenshotResult) {
                try {
                    val hardware = Bitmap.wrapHardwareBuffer(shot.hardwareBuffer, shot.colorSpace)
                    val soft = hardware?.copy(Bitmap.Config.ARGB_8888, false)
                    shot.hardwareBuffer.close()
                    if (soft == null) { done(null, "screenshot could not be read"); return }
                    val w = soft.width
                    val h = soft.height
                    val scale = minOf(1f, maxSide.toFloat() / maxOf(w, h))
                    val img = if (scale < 1f) Bitmap.createScaledBitmap(soft, (w * scale).toInt(), (h * scale).toInt(), true) else soft
                    val bytes = ByteArrayOutputStream()
                    img.compress(Bitmap.CompressFormat.JPEG, quality, bytes)
                    done(
                        JSONObject()
                            .put("mime", "image/jpeg")
                            .put("data", Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP))
                            .put("width", img.width)
                            .put("height", img.height)
                            .put("screen", JSONObject().put("w", w).put("h", h))
                            .put("package", foreground() ?: JSONObject.NULL),
                        null
                    )
                } catch (e: Exception) {
                    done(null, "screenshot failed: ${e.message}")
                }
            }

            override fun onFailure(errorCode: Int) {
                val why = when (errorCode) {
                    AccessibilityService.ERROR_TAKE_SCREENSHOT_SECURE_WINDOW -> "the app on screen blocks screenshots"
                    AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT -> "too soon after the last screenshot, wait a second"
                    else -> "error $errorCode"
                }
                done(null, "screenshot failed: $why")
            }
        })
    }

    private data class Found(val node: AccessibilityNodeInfo, val label: String, val bounds: Rect)

    /** Every visible, meaningful node on screen, top windows first. */
    private fun visibleNodes(limit: Int): List<Found> {
        val out = ArrayList<Found>()
        val roots = try {
            windows.sortedByDescending { it.layer }.mapNotNull { it.root }
        } catch (e: Exception) { emptyList() }
        val list = roots.ifEmpty { listOfNotNull(rootInActiveWindow) }
        val stack = ArrayDeque<AccessibilityNodeInfo>()
        for (root in list) {
            if (root.packageName?.toString() == packageName) continue
            if (isPrivate(root.packageName?.toString())) continue
            stack.addLast(root)
            while (stack.isNotEmpty() && out.size < limit) {
                val node = stack.removeLast()
                for (i in node.childCount - 1 downTo 0) node.getChild(i)?.let { stack.addLast(it) }
                if (!node.isVisibleToUser) continue
                val b = Rect()
                node.getBoundsInScreen(b)
                if (b.isEmpty) continue
                val label = labelOf(node)
                if (label.isEmpty() && !node.isClickable && !node.isEditable && !node.isScrollable) continue
                out.add(Found(node, label, b))
            }
            stack.clear()
        }
        return out
    }

    private fun labelOf(node: AccessibilityNodeInfo): String {
        if (node.isPassword) return "•••"
        val text = node.text?.toString()?.trim().orEmpty()
        val desc = node.contentDescription?.toString()?.trim().orEmpty()
        val hint = if (Build.VERSION.SDK_INT >= 26) node.hintText?.toString()?.trim().orEmpty() else ""
        return listOf(text, desc, hint).filter { it.isNotEmpty() }.distinct().joinToString(" · ").take(200)
    }

    private fun tree(limit: Int): JSONObject {
        val nodes = visibleNodes(limit.coerceIn(20, 800))
        val arr = JSONArray()
        nodes.forEachIndexed { i, f ->
            val o = JSONObject().put("i", i)
            if (f.label.isNotEmpty()) o.put("label", f.label)
            f.node.viewIdResourceName?.substringAfter(":id/")?.let { o.put("id", it) }
            f.node.className?.toString()?.substringAfterLast('.')?.let { o.put("type", it) }
            o.put("b", JSONArray().put(f.bounds.left).put(f.bounds.top).put(f.bounds.right).put(f.bounds.bottom))
            if (f.node.isClickable) o.put("click", true)
            if (f.node.isEditable) o.put("edit", true)
            if (f.node.isScrollable) o.put("scroll", true)
            if (f.node.isCheckable) o.put("checked", f.node.isChecked)
            if (f.node.isFocused) o.put("focused", true)
            arr.put(o)
        }
        val size = screenSize()
        return JSONObject()
            .put("package", foreground() ?: JSONObject.NULL)
            .put("screen", JSONObject().put("w", size.first).put("h", size.second))
            .put("nodes", arr)
    }

    private fun findByText(text: String, index: Int): Found? {
        val want = text.trim().lowercase()
        if (want.isEmpty()) return null
        val nodes = visibleNodes(800)
        val exact = nodes.filter { f -> f.label.lowercase().split(" · ").any { it == want } }
        val loose = nodes.filter { it.label.lowercase().contains(want) }
        val pool = exact.ifEmpty { loose }
        return pool.getOrNull(index)
    }

    private fun tap(args: JSONObject, ms: Long, done: (JSONObject?, String?) -> Unit) {
        if (args.has("x") && args.has("y")) {
            val x = args.getDouble("x").toFloat()
            val y = args.getDouble("y").toFloat()
            gesture(Path().apply { moveTo(x, y) }, ms, JSONObject().put("x", x).put("y", y), done)
            return
        }
        val text = args.optString("text")
        val found = findByText(text, args.optInt("index", 0))
        if (found == null) { done(null, "nothing on screen matches \"$text\""); return }
        val result = JSONObject().put("tapped", found.label)
            .put("b", JSONArray().put(found.bounds.left).put(found.bounds.top).put(found.bounds.right).put(found.bounds.bottom))
        if (ms < 300) {
            var target: AccessibilityNodeInfo? = found.node
            while (target != null && !target.isClickable) target = target.parent
            if (target != null && target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) { done(result, null); return }
        }
        val x = found.bounds.exactCenterX()
        val y = found.bounds.exactCenterY()
        gesture(Path().apply { moveTo(x, y) }, ms, result, done)
    }

    private fun swipe(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val path = Path().apply {
            moveTo(args.getDouble("x1").toFloat(), args.getDouble("y1").toFloat())
            lineTo(args.getDouble("x2").toFloat(), args.getDouble("y2").toFloat())
        }
        gesture(path, args.optLong("ms", 300L).coerceIn(50L, 3000L), JSONObject(), done)
    }

    private fun scroll(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val (w, h) = screenSize()
        val cx = w / 2f
        val cy = h / 2f
        val dy = h * 0.3f
        val dx = w * 0.35f
        val path = Path()
        when (args.optString("direction", "down")) {
            "down" -> { path.moveTo(cx, cy + dy); path.lineTo(cx, cy - dy) }
            "up" -> { path.moveTo(cx, cy - dy); path.lineTo(cx, cy + dy) }
            "left" -> { path.moveTo(cx - dx, cy); path.lineTo(cx + dx, cy) }
            "right" -> { path.moveTo(cx + dx, cy); path.lineTo(cx - dx, cy) }
            else -> { done(null, "direction is up, down, left or right"); return }
        }
        gesture(path, 350L, JSONObject(), done)
    }

    private fun gesture(path: Path, ms: Long, result: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val stroke = GestureDescription.StrokeDescription(path, 0, ms)
        val gesture = GestureDescription.Builder().addStroke(stroke).build()
        val accepted = dispatchGesture(gesture, object : AccessibilityService.GestureResultCallback() {
            override fun onCompleted(gestureDescription: GestureDescription?) { done(result, null) }
            override fun onCancelled(gestureDescription: GestureDescription?) { done(null, "gesture was interrupted") }
        }, main)
        if (!accepted) done(null, "Android refused the gesture")
    }

    private fun type(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val text = args.optString("text")
        val target = findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.isEditable }
            ?: visibleNodes(800).firstOrNull { it.node.isEditable && it.node.isFocused }?.node
            ?: visibleNodes(800).firstOrNull { it.node.isEditable }?.node
        if (target == null) { done(null, "no text field on screen; tap one first"); return }
        if (target.isPassword) { done(null, "password fields are for the owner to fill in, not the agent"); return }
        val current = if (args.optBoolean("append", false)) target.text?.toString().orEmpty() else ""
        val bundle = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, current + text)
        }
        if (!target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, bundle)) {
            done(null, "this field does not accept text from accessibility"); return
        }
        // The keyboard's Enter (Android 11 and later; on 10 the agent taps the send button instead).
        if (args.optBoolean("submit", false) && android.os.Build.VERSION.SDK_INT >= 30) {
            target.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
        }
        done(JSONObject().put("typed", text.length), null)
    }

    private fun key(args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val action = when (args.optString("name")) {
            "back" -> GLOBAL_ACTION_BACK
            "home" -> GLOBAL_ACTION_HOME
            "recents" -> GLOBAL_ACTION_RECENTS
            "notifications" -> GLOBAL_ACTION_NOTIFICATIONS
            "quicksettings" -> GLOBAL_ACTION_QUICK_SETTINGS
            "lock" -> GLOBAL_ACTION_LOCK_SCREEN
            else -> { done(null, "key is back, home, recents, notifications, quicksettings or lock"); return }
        }
        if (performGlobalAction(action)) done(JSONObject(), null) else done(null, "Android refused the key")
    }

    // ---- helpers ----------------------------------------------------------------------------

    private fun foreground(): String? = try {
        rootInActiveWindow?.packageName?.toString()
    } catch (e: Exception) { null }

    private fun isPrivate(pkg: String?): Boolean {
        if (pkg == null) return false
        if (pkg == packageName) return false
        return PRIVATE_APPS.any { pkg == it || pkg.startsWith("$it.") } ||
            PRIVATE_WORDS.any { pkg.contains(it) }
    }

    @Suppress("DEPRECATION")
    private fun screenSize(): Pair<Int, Int> {
        val display = getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)
        val m = DisplayMetrics()
        display.getRealMetrics(m)
        return m.widthPixels to m.heightPixels
    }

    private fun appVersion(): String = try {
        packageManager.getPackageInfo(packageName, 0).versionName ?: "?"
    } catch (e: Exception) { "?" }

    companion object {
        /** The running service, for the voice panel to hand over what the owner said. */
        @Volatile
        var instance: FaroAccessibilityService? = null

        const val ACTION_PAUSE = "os.faro.phone.PAUSE"
        const val EXTRA_PAUSED = "paused"
        private const val CHANNEL = "faro-phone"
        private const val AGENT_CHANNEL = "faro-agent"
        private const val NOTIF_ID = 1

        /** Apps the agent never looks at or uses: codes, passwords, money. */
        val PRIVATE_APPS = listOf(
            "com.google.android.apps.authenticator2",
            "com.azure.authenticator",
            "com.authy.authy",
            "com.duosecurity.duomobile",
            "org.fedorahosted.freeotp",
            "com.beemdevelopment.aegis",
            "com.x8bit.bitwarden",
            "com.agilebits.onepassword",
            "com.lastpass.lpandroid",
            "com.dashlane",
            "keepass2android",
            "com.kunzisoft.keepass",
            "proton.android.pass",
            "com.google.android.apps.walletnfcrel",
            "com.paypal.android.p2pmobile",
            "com.venmo",
            "com.squareup.cash",
            "com.coinbase.android",
            "com.binance.dev",
            "io.metamask",
        )
        val PRIVATE_WORDS = listOf("bank", "banco", "wallet", "authenticator", "password")
        /** Commands that touch the screen: the strip lets them through. */
        val TOUCH_COMMANDS = setOf("tap", "longpress", "swipe", "scroll")
    }
}
