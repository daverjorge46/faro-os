package os.faro.phone

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * A touch on the home-screen widget. Invisible: in a call it hangs up; otherwise it starts one
 * in the main conversation (asking the quick question, if it was one) through the same starter
 * as the power button, which Android lets use the microphone. Not exported: only the widget
 * (its own app) can open it.
 */
class WidgetActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val ask = intent?.getStringExtra(EXTRA_ASK)?.takeIf { it.isNotBlank() }
        if (Prefs.talking(this) && ask == null) {
            FaroVoiceService.end(this)
        } else if (Prefs.talking(this)) {
            // A quick question during a call: the call starts again, asking it.
            Prefs.setCallTarget(this, "main", null, ask)
            FaroVoiceService.end(this)
            window.decorView.postDelayed({ begin() }, 900)
            return
        } else {
            Prefs.setCallTarget(this, "main", null, ask)
            begin()
            return
        }
        finish()
        overridePendingTransition(0, 0)
    }

    private fun begin() {
        startActivity(Intent(this, VoiceActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION))
        finish()
        overridePendingTransition(0, 0)
    }

    companion object {
        const val EXTRA_ASK = "ask"
    }
}
