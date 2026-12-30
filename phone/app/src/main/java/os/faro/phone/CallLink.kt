package os.faro.phone

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** What a call needs from whoever holds the line to Faro. */
interface CallHost {
    val ctx: Context
    fun conversationChanged(on: Boolean)
    fun conversationProblem(message: String)
    fun conversationListening()
    fun bargeIn()
    fun conversationHearing()
    fun sendSpeech(wav: ByteArray)
    /** A phrase the phone turned into text itself (how long that took after the pause, in ms). */
    fun sendHeard(text: String, ms: Long)
    /** How phrases are being turned into text (for the diagnostics on the server). */
    fun hearingNote(note: String) {}
    /** Sound of a realtime call, as it is heard (PCM16 mono). */
    fun sendAudio(pcm: ByteArray)
    /** The owner spoke over the agent in a realtime call. */
    fun interruptRealtime()
    /** Words the phone heard by itself while the call's microphone rested for work (the agent's name, "para"). */
    fun sendAside(text: String) {}
    /** The realtime call's state: thinking, working, speaking. */
    fun conversationState(state: String) {
        Prefs.setCallState(ctx, state)
    }
}

/**
 * A call with the agent when phone control (the accessibility service) is off: its own line
 * to Faro, used only to talk. The agent cannot see or use the phone through it.
 * Lives as long as the call, inside FaroVoiceService.
 */
class CallLink(private val context: Context, private val onEnded: () -> Unit) : CallHost {

    override val ctx: Context get() = context
    private val main = Handler(Looper.getMainLooper())
    private val http = OkHttpClient.Builder().pingInterval(25, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build()
    private var socket: WebSocket? = null
    private var generation = 0
    private var attempt = 0
    private var closed = false
    private val conversation = Conversation(this)
    private val agentName: String get() = Prefs.agent(context) ?: context.getString(R.string.agent_default)

    fun start() {
        if (Prefs.url(context).isNullOrBlank()) { conversationProblem(context.getString(R.string.status_unpaired)); onEnded(); return }
        connect()
        conversation.start()
    }

    fun end() {
        if (closed) return
        closed = true
        conversation.stop()
        generation++
        socket?.close(1000, "call ended")
        socket = null
        http.dispatcher.executorService.shutdown()
    }

    private fun connect() {
        val url = Prefs.url(context) ?: return
        val gen = ++generation
        socket = http.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                main.post {
                    if (gen != generation) return@post
                    attempt = 0
                    webSocket.send(
                        JSONObject().put("type", "hello").put("app", "faro-phone").put("control", false)
                            .put("model", Build.MANUFACTURER + " " + Build.MODEL).put("android", Build.VERSION.RELEASE).toString()
                    )
                    if (conversation.active) webSocket.send(JSONObject().put("type", "call").put("on", true).put("lang", Prefs.voiceLang(context)).toString())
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
        if (closed) return
        // Phone control came on and took the line over: the call moves there.
        if (code == 4000 || code == 401 || code == 403 || code == 404 || code == 4401 || code == 4403) {
            conversationProblem(context.getString(if (code == 4000) R.string.conv_ended else R.string.status_refused))
            onEnded()
            return
        }
        Prefs.setCallState(context, "thinking")
        attempt++
        val gen = generation
        main.postDelayed({ if (gen == generation && !closed) connect() }, minOf(10_000L, 500L shl minOf(attempt, 5)))
    }

    private fun handle(ws: WebSocket, text: String) {
        val msg = try { JSONObject(text) } catch (e: Exception) { return }
        if (conversation.realtimeMessage(msg.optString("type"), msg)) return
        when (msg.optString("type")) {
            "welcome" -> msg.optString("agent").takeIf { it.isNotBlank() }?.let { Prefs.setAgent(context, it.take(40)) }
            "car-menu" -> {
                msg.optJSONObject("reply")?.let { Prefs.setLastReply(context, it.optString("text"), it.optLong("at")) }
                Prefs.setCarMenu(context, msg.toString().take(20_000))
            }
            "reply" -> Prefs.setLastReply(context, msg.optString("text"), msg.optLong("at"))
            // The animated screen during a call (drawings, games, cards, the face): before, only the
            // phone-control link passed these on, so with phone control off the voice talked and the
            // screen stayed empty.
            "show" -> FaroWebActivity.show(msg)
            "card" -> msg.optJSONObject("card")?.let { FaroWebActivity.card(it) }
            "face" -> FaroWebActivity.face(msg.optString("expression"))
            "heard" -> if (msg.optString("text").isBlank()) conversationListening() else Prefs.setCallState(context, "thinking")
            "asked" -> if (!msg.optBoolean("ok")) conversationListening()
            "voice" -> {
                if (!conversation.active) return
                val bytes = try { Base64.decode(msg.optString("data"), Base64.DEFAULT) } catch (e: Exception) { null }
                if (bytes == null || bytes.isEmpty()) { conversationListening(); return }
                Prefs.setCallState(context, "speaking")
                conversation.play(bytes, msg.optString("mime", "audio/mpeg"), msg.optBoolean("append")) { conversationListening() }
            }
            "cmd" -> ws.send(
                JSONObject().put("type", "res").put("id", msg.optString("id")).put("ok", false)
                    .put("error", "phone control is off on the phone: $agentName can talk, but cannot see or use the phone until the owner turns Faro Phone on in Accessibility")
                    .toString()
            )
        }
    }

    // ---- CallHost: the call reports here ----------------------------------------------------

    override fun conversationChanged(on: Boolean) {
        Prefs.setTalking(context, on)
        Prefs.setCallState(context, if (on) "listening" else "off")
        socket?.send(JSONObject().put("type", "call").put("on", on).put("lang", Prefs.voiceLang(context)).apply { if (on) Prefs.takeCallTarget(context).let { (key, ask) -> key?.let { put("session", it) }; ask?.let { put("ask", it) } } }.toString())
        // The call stopped by itself (the microphone failed): the service ends with it.
        if (!on && !closed) main.post { onEnded() }
    }

    override fun conversationProblem(message: String) {
        main.post { android.widget.Toast.makeText(context, message, android.widget.Toast.LENGTH_LONG).show() }
    }

    override fun conversationListening() {
        if (conversation.active) Prefs.setCallState(context, "listening")
    }

    override fun bargeIn() {
        conversation.stopVoice()
        Prefs.setCallState(context, "listening")
    }

    override fun conversationHearing() {
        main.post { conversationListening() }
    }

    override fun sendSpeech(wav: ByteArray) {
        main.post {
            val ws = socket ?: return@post
            ws.send(
                JSONObject().put("type", "ask-audio").put("lang", Prefs.voiceLang(context))
                    .put("data", Base64.encodeToString(wav, Base64.NO_WRAP)).toString()
            )
            Prefs.setCallState(context, "thinking")
        }
    }

    override fun sendAudio(pcm: ByteArray) {
        val ws = socket ?: return
        ws.send(JSONObject().put("type", "pcm").put("data", Base64.encodeToString(pcm, Base64.NO_WRAP)).toString())
    }

    override fun interruptRealtime() {
        socket?.send(JSONObject().put("type", "pcm-cancel").toString())
        Prefs.setCallState(context, "listening")
    }

    override fun sendHeard(text: String, ms: Long) {
        main.post {
            val ws = socket ?: return@post
            ws.send(JSONObject().put("type", "ask").put("text", text.take(2000)).put("heard", ms).toString())
            Prefs.setCallState(context, "thinking")
        }
    }

    override fun hearingNote(note: String) {
        socket?.send(JSONObject().put("type", "note").put("text", note.take(120)).toString())
    }
}
