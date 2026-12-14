package os.faro.phone

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.widget.Toast

/**
 * Faro Phone switched off: one switch for everything on this phone. While it is off nothing
 * listens (no call, no wake phrase), the agent cannot use the phone, and nothing turns it back
 * on by itself: only the owner's own "Turn on" (widget, notification, the app or Faro's page).
 */
object Power {
    const val ACTION = "os.faro.phone.POWER"
    const val EXTRA_OFF = "off"

    fun isOff(c: Context): Boolean = Prefs.paused(c)

    fun set(c: Context, off: Boolean, announce: Boolean = true) {
        Prefs.setPaused(c, off)
        if (off) {
            FaroAccessibilityService.instance?.endConversation()
            try { FaroVoiceService.end(c) } catch (_: Exception) {}
        }
        WakeService.sync(c)
        NortonWidgets.refresh(c)
        if (announce) {
            val agent = Prefs.agent(c) ?: c.getString(R.string.agent_default)
            Toast.makeText(c, c.getString(if (off) R.string.power_now_off else R.string.power_now_on, agent), Toast.LENGTH_LONG).show()
        }
    }

    /** A touch that switches it the other way (widgets, notification): works with the app closed. */
    fun toggleIntent(c: Context, code: Int): PendingIntent {
        val intent = Intent(c, PowerReceiver::class.java).setAction(ACTION).putExtra(EXTRA_OFF, !isOff(c))
        return PendingIntent.getBroadcast(c, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    /** Asked to talk while off: say so, and how to turn it on. True when it is off. */
    fun refuse(c: Context): Boolean {
        if (!isOff(c)) return false
        val agent = Prefs.agent(c) ?: c.getString(R.string.agent_default)
        Toast.makeText(c, c.getString(R.string.power_is_off, agent), Toast.LENGTH_LONG).show()
        return true
    }
}

/** Only this app can send it (not exported). */
class PowerReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Power.ACTION) return
        Power.set(context, intent.getBooleanExtra(Power.EXTRA_OFF, true))
    }
}
