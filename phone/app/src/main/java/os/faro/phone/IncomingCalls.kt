package os.faro.phone

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.ContactsContract
import android.telecom.TelecomManager
import android.telephony.TelephonyManager
import org.json.JSONObject

/**
 * The phone ringing: the agent tells the owner who is calling (in the call with them, or out loud
 * in its own voice), and answers or declines when the owner says so, by voice or with the big
 * buttons of the simple view. Android sends the ringing twice (with and without the number): one
 * announcement for both.
 */
class IncomingCallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
        val state = intent.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return
        @Suppress("DEPRECATION")
        val number = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER)
        IncomingCalls.changed(context.applicationContext, state, number)
    }
}

object IncomingCalls {
    private val main = Handler(Looper.getMainLooper())
    private var announced = false
    private var pending: Runnable? = null

    /** Who is calling now, for the simple view (empty when nothing rings). */
    @Volatile var current: JSONObject? = null
        private set

    fun changed(context: Context, state: String, number: String?) {
        when (state) {
            TelephonyManager.EXTRA_STATE_RINGING -> {
                if (announced) return
                pending?.let { main.removeCallbacks(it) }
                val go = Runnable {
                    pending = null
                    if (announced) return@Runnable
                    announced = true
                    val name = number?.let { nameOf(context, it) }.orEmpty()
                    val info = JSONObject().put("state", "ringing").put("number", number.orEmpty()).put("name", name)
                    current = info
                    FaroAccessibilityService.instance?.ringing(info)
                }
                pending = go
                // Without the number yet: a moment for the broadcast that has it.
                main.postDelayed(go, if (number.isNullOrBlank()) 700L else 0L)
            }
            else -> {
                pending?.let { main.removeCallbacks(it) }
                pending = null
                val was = announced
                announced = false
                current = null
                if (was) FaroAccessibilityService.instance?.ringing(JSONObject().put("state", if (state == TelephonyManager.EXTRA_STATE_OFFHOOK) "offhook" else "idle"))
            }
        }
    }

    /** The contact's name for a number, or null. */
    fun nameOf(context: Context, number: String): String? = try {
        context.contentResolver.query(
            Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(number)),
            arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME), null, null, null,
        )?.use { if (it.moveToFirst()) it.getString(0) else null }
    } catch (_: Exception) {
        null
    }

    /** Picks up the ringing call, on the loudspeaker by default (the phone may be out of reach). */
    fun answer(context: Context, speaker: Boolean): String? {
        if (current == null) return "nothing is ringing"
        val telecom = context.getSystemService(TelecomManager::class.java)
        return try {
            @Suppress("DEPRECATION")
            telecom.acceptRingingCall()
            if (speaker) {
                main.postDelayed({
                    try {
                        val audio = context.getSystemService(AudioManager::class.java)
                        @Suppress("DEPRECATION")
                        audio.isSpeakerphoneOn = true
                    } catch (_: Exception) {}
                }, 1200)
            }
            null
        } catch (e: SecurityException) {
            "Faro Phone has no permission to answer calls: allow it in the app"
        } catch (e: Exception) {
            e.message ?: "could not answer"
        }
    }

    fun decline(context: Context): String? {
        if (current == null) return "nothing is ringing"
        val telecom = context.getSystemService(TelecomManager::class.java)
        return try {
            @Suppress("DEPRECATION")
            if (telecom.endCall()) null else "could not decline"
        } catch (e: SecurityException) {
            "Faro Phone has no permission to decline calls: allow it in the app"
        } catch (e: Exception) {
            e.message ?: "could not decline"
        }
    }
}
