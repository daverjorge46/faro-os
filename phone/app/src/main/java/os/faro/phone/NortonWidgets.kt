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

    fun refresh(c: Context) {
        try {
            val manager = AppWidgetManager.getInstance(c) ?: return
            val button = manager.getAppWidgetIds(ComponentName(c, NortonButtonWidget::class.java))
            if (button.isNotEmpty()) manager.updateAppWidget(button, buttonViews(c))
            val card = manager.getAppWidgetIds(ComponentName(c, NortonCardWidget::class.java))
            if (card.isNotEmpty()) manager.updateAppWidget(card, cardViews(c))
        } catch (_: Exception) {
        }
    }

    private enum class Look { READY, CALL, OFFLINE }

    private fun look(c: Context): Look = when {
        Prefs.url(c).isNullOrBlank() -> Look.OFFLINE
        Prefs.talking(c) -> Look.CALL
        else -> Look.READY
    }

    private fun ring(look: Look): Int = when (look) {
        Look.READY -> Style.LAMP
        Look.CALL -> 0xFF3FB950.toInt()
        Look.OFFLINE -> Style.MUTED
    }

    private fun agent(c: Context) = Prefs.agent(c) ?: c.getString(R.string.agent_default)

    private fun stateLine(c: Context, look: Look): String = when (look) {
        Look.OFFLINE -> c.getString(R.string.widget_unpaired)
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

    private fun chatIntent(c: Context): PendingIntent {
        val intent = Intent(c, FaroWebActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        return PendingIntent.getActivity(c, 90, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun picture(c: Context, look: Look, size: Float) =
        Avatar.badge(c, Style.dp(c, size), ring(look), dim = look == Look.OFFLINE)

    private fun buttonViews(c: Context): RemoteViews {
        val look = look(c)
        return RemoteViews(c.packageName, R.layout.widget_button).apply {
            setImageViewBitmap(R.id.widget_avatar, picture(c, look, 72f))
            setContentDescription(R.id.widget_avatar, c.getString(if (look == Look.CALL) R.string.conv_end_with else R.string.orb_talk, agent(c)))
            setOnClickPendingIntent(R.id.widget_avatar, callIntent(c, null, 1))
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
            val quick = listOf(
                Triple(R.id.widget_quick1, "📅", R.string.quick_today),
                Triple(R.id.widget_quick2, "🎵", R.string.quick_music),
                Triple(R.id.widget_quick3, "🏠", R.string.quick_home),
            )
            quick.forEachIndexed { i, (id, icon, label) ->
                val text = c.getString(label)
                setTextViewText(id, "$icon  $text")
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
