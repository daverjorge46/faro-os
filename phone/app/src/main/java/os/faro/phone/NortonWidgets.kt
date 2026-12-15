package os.faro.phone

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.text.format.DateUtils
import android.view.View
import android.widget.RemoteViews

/**
 * The agent on the home screen.
 *
 * - The button (1×1): its picture in the round bubble. A touch starts a call; in a call it hangs up.
 *   The ring shows the moment: orange ready, green in a call, grey when the phone has no link.
 * - The card (4×2): the picture and its state, its last answer (a touch opens the chat in Faro),
 *   and three quick questions that start a call already asking them.
 *
 * Widgets cannot animate: the state is the ring's colour and a line of text. They update when
 * the state changes or an answer arrives, while the app is connected; otherwise they show the
 * last they knew, with its time. Nothing private is shown: only what the agent answered.
 */
object NortonWidgets {

    /** Whether the owner put any Faro widget on a home screen. */
    fun installed(c: Context): Boolean = try {
        val manager = AppWidgetManager.getInstance(c)
        listOf(NortonButtonWidget::class.java, NortonCardWidget::class.java, NortonOrbWidget::class.java)
            .any { manager.getAppWidgetIds(ComponentName(c, it)).isNotEmpty() }
    } catch (_: Exception) {
        false
    }

    fun refresh(c: Context) {
        try {
            val manager = AppWidgetManager.getInstance(c) ?: return
            val button = manager.getAppWidgetIds(ComponentName(c, NortonButtonWidget::class.java))
            if (button.isNotEmpty()) manager.updateAppWidget(button, buttonViews(c))
            val card = manager.getAppWidgetIds(ComponentName(c, NortonCardWidget::class.java))
            if (card.isNotEmpty()) manager.updateAppWidget(card, cardViews(c))
            val orb = manager.getAppWidgetIds(ComponentName(c, NortonOrbWidget::class.java))
            if (orb.isNotEmpty()) manager.updateAppWidget(orb, orbViews(c))
            val face = manager.getAppWidgetIds(ComponentName(c, NortonFaceWidget::class.java))
            if (face.isNotEmpty()) manager.updateAppWidget(face, faceViews(c))
        } catch (_: Exception) {
        }
    }

    private enum class Look { READY, CALL, OFFLINE, OFF }

    private fun look(c: Context): Look = when {
        Prefs.url(c).isNullOrBlank() -> Look.OFFLINE
        Power.isOff(c) -> Look.OFF
        Prefs.talking(c) -> Look.CALL
        else -> Look.READY
    }

    private fun ring(look: Look): Int = when (look) {
        Look.READY -> Style.LAMP
        Look.CALL -> Style.Dark.OK
        Look.OFFLINE, Look.OFF -> Style.MUTED
    }

    private fun agent(c: Context) = Prefs.agent(c) ?: c.getString(R.string.agent_default)

    private fun stateLine(c: Context, look: Look): String = when (look) {
        Look.OFFLINE -> c.getString(R.string.widget_unpaired)
        Look.OFF -> c.getString(R.string.widget_off_short, agent(c))
        Look.CALL -> when (Prefs.callState(c)) {
            "thinking" -> c.getString(R.string.widget_thinking, agent(c))
            "working" -> c.getString(R.string.widget_working, agent(c))
            "speaking" -> c.getString(R.string.widget_speaking, agent(c))
            else -> c.getString(R.string.widget_listening, agent(c))
        }
        Look.READY -> if (FaroAccessibilityService.instance == null) c.getString(R.string.widget_no_control, agent(c)) else c.getString(R.string.widget_ready, agent(c))
    }

    /** A touch on the picture: a call (or hanging up), through the invisible starter. */
    private fun callIntent(c: Context, ask: String?, code: Int): PendingIntent {
        val intent = Intent(c, WidgetActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
            .putExtra(WidgetActivity.EXTRA_ASK, ask)
        return PendingIntent.getActivity(c, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun openAndCallIntent(c: Context): PendingIntent {
        val intent = Intent(c, FaroWebActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
            .putExtra(FaroWebActivity.EXTRA_SIMPLE, true)
            .putExtra(FaroWebActivity.EXTRA_CALL, true)
        return PendingIntent.getActivity(c, 91, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun chatIntent(c: Context): PendingIntent {
        val intent = Intent(c, FaroWebActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        return PendingIntent.getActivity(c, 90, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun picture(c: Context, look: Look, size: Float) =
        Avatar.badge(c, Style.dp(c, size), ring(look), dim = look == Look.OFFLINE || look == Look.OFF)

    /**
     * The round widget: the state at the top, the agent in the middle (a touch opens the chat),
     * talk or hang up below it, and either side music and "my day", or, in a call, mute.
     */
    fun orbViews(c: Context): RemoteViews {
        val look = look(c)
        val inCall = look == Look.CALL
        val muted = inCall && Conversation.muted
        return RemoteViews(c.packageName, R.layout.widget_orb).apply {
            setTextViewText(R.id.widget_state, if (muted) c.getString(R.string.conv_muted_short) else shortState(c, look))
            setImageViewBitmap(R.id.widget_avatar, picture(c, look, 64f))
            setContentDescription(R.id.widget_avatar, c.getString(R.string.widget_open_chat))
            setOnClickPendingIntent(R.id.widget_avatar, chatIntent(c))
            setImageViewResource(R.id.widget_talk, if (inCall) R.drawable.ic_call_end else R.drawable.ic_mic)
            setContentDescription(R.id.widget_talk, c.getString(if (inCall) R.string.conv_end_with else R.string.orb_talk, agent(c)))
            setOnClickPendingIntent(R.id.widget_talk, callIntent(c, null, 1))
            if (inCall) {
                setImageViewResource(R.id.widget_left, if (muted) R.drawable.ic_mic_off else R.drawable.ic_mic)
                setContentDescription(R.id.widget_left, c.getString(if (muted) R.string.conv_unmute else R.string.conv_mute))
                setOnClickPendingIntent(R.id.widget_left, muteIntent(c))
            } else {
                setImageViewResource(R.id.widget_left, R.drawable.ic_music)
                setContentDescription(R.id.widget_left, c.getString(R.string.quick_music))
                setOnClickPendingIntent(R.id.widget_left, callIntent(c, c.getString(R.string.quick_music), 11))
            }
            setImageViewResource(R.id.widget_right, R.drawable.ic_today)
            setContentDescription(R.id.widget_right, c.getString(R.string.quick_today))
            setOnClickPendingIntent(R.id.widget_right, callIntent(c, c.getString(R.string.quick_today), 10))
            power(c, look, 80)
            val off = look == Look.OFF
            setViewVisibility(R.id.widget_left, if (off) View.GONE else View.VISIBLE)
            setViewVisibility(R.id.widget_right, if (off) View.GONE else View.VISIBLE)
            if (off) {
                setImageViewResource(R.id.widget_talk, R.drawable.ic_power)
                setContentDescription(R.id.widget_talk, c.getString(R.string.power_turn_on, agent(c)))
                setOnClickPendingIntent(R.id.widget_talk, Power.toggleIntent(c, 81))
            }
        }
    }

    // ---- The Companion widget: the kaomoji face on the sky's colours --------------------------
    private const val R_FACE = "(◔‿◔)"

    /** The face's four frames (shown in turn by the widget itself) and how long each stays. */
    private fun faceFrames(c: Context, look: Look): Pair<List<String>, Int> = when {
        look == Look.OFFLINE || look == Look.OFF -> listOf("(–‿–) z", "(–‿–) zZ", "(–‿–) zZz", "(–‿–) zZ") to 1400
        look == Look.CALL && Conversation.muted -> listOf("(θ‿θ)", "(θ‿θ)", "(θ‿θ)", "(–‿–)") to 1200
        look == Look.CALL -> when (Prefs.callState(c)) {
            "thinking" -> listOf("(◔_◔)", "(◑_◑)", "(◒_◒)", "(◐_◐)") to 380
            "working" -> listOf("ᕙ(◔‿◔)ᕗ", "ᕦ(◔‿◔)ᕤ", "ᕙ(◔‿◔)ᕗ", "ᕦ(◔‿◔)ᕤ") to 450
            "speaking" -> listOf(R_FACE, "(◔◡◔)", R_FACE, "(◔▿◔)") to 260
            else -> listOf("ʘ‿ʘ", "ʘ‿ʘ", "ʘ‿ʘ", "(–‿–)") to 900
        }
        Sky.part() == Sky.Part.NIGHT -> listOf(R_FACE, "(–‿–)", R_FACE, "(–‿–) z") to 1800
        else -> listOf(R_FACE, "( ◔‿◔)", R_FACE, "(–‿–)") to 1500
    }

    fun faceViews(c: Context): RemoteViews {
        val look = look(c)
        val inCall = look == Look.CALL
        val (frames, every) = faceFrames(c, look)
        val ids = intArrayOf(R.id.face_1, R.id.face_2, R.id.face_3, R.id.face_4)
        // Wider faces get smaller letters, so every frame fits in the circle.
        val longest = frames.maxOf { it.length }
        val size = when {
            longest <= 5 -> 34f
            longest <= 7 -> 28f
            else -> 23f
        }
        return RemoteViews(c.packageName, R.layout.widget_face).apply {
            setImageViewBitmap(R.id.face_sky, Sky.circle(c, Style.dp(c, 192f)))
            frames.forEachIndexed { i, frame ->
                setTextViewText(ids[i], frame)
                setTextViewTextSize(ids[i], android.util.TypedValue.COMPLEX_UNIT_SP, size)
            }
            setInt(R.id.face_flipper, "setFlipInterval", every)
            val sky = Sky.symbol(Sky.weather(c))
            val temp = Sky.temperature(c)
            setTextViewText(R.id.face_weather, listOfNotNull(sky.ifBlank { null }, temp?.let { "$it°" }).joinToString(" "))
            setTextViewText(R.id.face_state, if (inCall && Conversation.muted) c.getString(R.string.conv_muted_short) else shortState(c, look))
            // The face opens Faro in its chosen view (the Companion, as set) and calls the agent there.
            setOnClickPendingIntent(R.id.face_flipper, openAndCallIntent(c))
            setImageViewResource(R.id.face_talk, if (inCall) R.drawable.ic_call_end else if (look == Look.OFF) R.drawable.ic_power else R.drawable.ic_mic)
            setContentDescription(R.id.face_talk, c.getString(if (inCall) R.string.conv_end_with else R.string.orb_talk, agent(c)))
            setOnClickPendingIntent(R.id.face_talk, if (look == Look.OFF) Power.toggleIntent(c, 82) else callIntent(c, null, 32))
        }
    }

    /** A short state for the round widget's top line. */
    private fun shortState(c: Context, look: Look): String = when (look) {
        Look.OFFLINE -> c.getString(R.string.widget_unpaired)
        Look.OFF -> c.getString(R.string.widget_off_short, agent(c))
        Look.READY -> c.getString(R.string.widget_ready_short, agent(c))
        Look.CALL -> stateLine(c, look)
    }

    /** The ⏻ button on every widget: off stops everything on the phone, on brings it back. */
    private fun RemoteViews.power(c: Context, look: Look, code: Int) {
        setViewVisibility(R.id.widget_power, if (look == Look.OFFLINE) View.GONE else View.VISIBLE)
        setInt(R.id.widget_power, "setColorFilter", if (look == Look.OFF) Style.Dark.OK else Style.Dark.DANGER)
        setContentDescription(R.id.widget_power, c.getString(if (look == Look.OFF) R.string.power_turn_on else R.string.power_turn_off, agent(c)))
        setOnClickPendingIntent(R.id.widget_power, Power.toggleIntent(c, code))
    }

    private fun muteIntent(c: Context): PendingIntent {
        val intent = Intent(c, NortonOrbWidget::class.java).setAction(NortonOrbWidget.ACTION_MUTE)
        return PendingIntent.getBroadcast(c, 70, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun buttonViews(c: Context): RemoteViews {
        val look = look(c)
        return RemoteViews(c.packageName, R.layout.widget_button).apply {
            setImageViewBitmap(R.id.widget_avatar, picture(c, look, 72f))
            setContentDescription(R.id.widget_avatar, c.getString(if (look == Look.CALL) R.string.conv_end_with else R.string.orb_talk, agent(c)))
            setOnClickPendingIntent(R.id.widget_avatar, callIntent(c, null, 1))
            power(c, look, 82)
        }
    }

    private fun cardViews(c: Context): RemoteViews {
        val look = look(c)
        val (reply, at) = Prefs.lastReply(c)
        return RemoteViews(c.packageName, R.layout.widget_card).apply {
            setImageViewBitmap(R.id.widget_avatar, picture(c, look, 64f))
            setContentDescription(R.id.widget_avatar, c.getString(if (look == Look.CALL) R.string.conv_end_with else R.string.orb_talk, agent(c)))
            setOnClickPendingIntent(R.id.widget_avatar, callIntent(c, null, 1))
            setTextViewText(R.id.widget_state, stateLine(c, look))
            if (reply.isBlank()) {
                setTextViewText(R.id.widget_reply, c.getString(R.string.widget_no_reply))
                setViewVisibility(R.id.widget_when, View.GONE)
            } else {
                setTextViewText(R.id.widget_reply, reply)
                setTextViewText(R.id.widget_when, DateUtils.getRelativeTimeSpanString(at, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS))
                setViewVisibility(R.id.widget_when, View.VISIBLE)
            }
            setOnClickPendingIntent(R.id.widget_text, chatIntent(c))
            power(c, look, 83)
            // A short label on each button (it has to fit), the whole question asked.
            val quick = listOf(
                Triple(R.id.widget_quick1, R.string.widget_quick_today, R.string.quick_today),
                Triple(R.id.widget_quick2, R.string.widget_quick_music, R.string.quick_music),
                Triple(R.id.widget_quick3, R.string.widget_quick_home, R.string.quick_home),
            )
            quick.forEachIndexed { i, (id, label, question) ->
                val text = c.getString(question)
                setTextViewText(id, c.getString(label))
                setContentDescription(id, text)
                setOnClickPendingIntent(id, callIntent(c, text, 10 + i))
            }
        }
    }
}

/** The round button on the home screen. */
class NortonButtonWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = NortonWidgets.refresh(context)
}

/** The card on the home screen: state, last answer, quick questions. */
class NortonCardWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = NortonWidgets.refresh(context)
}

/** The round widget (2×2), like the floating bubble: its state, the agent, and its buttons round it. */
class NortonOrbWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = NortonWidgets.refresh(context)

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION_MUTE) {
            // Mute or unmute the call, as the bubble's button does.
            FaroAccessibilityService.instance?.setMuted(!Conversation.muted) ?: run { Conversation.muted = !Conversation.muted }
            android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ NortonWidgets.refresh(context) }, 150)
            return
        }
        super.onReceive(context, intent)
    }

    companion object {
        const val ACTION_MUTE = "os.faro.phone.WIDGET_MUTE"
    }
}

/** The Companion widget: refreshed on every state change, and every half hour for the sky. */
class NortonFaceWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        NortonWidgets.refresh(context)
        Sky.refresh(context) { NortonWidgets.refresh(context) }
    }
}
