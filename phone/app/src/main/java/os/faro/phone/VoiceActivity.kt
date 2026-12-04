package os.faro.phone

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.widget.Toast

/**
 * Starts a hands-free conversation. Invisible: it exists only because Android lets an app
 * start listening in the background only from a moment when it is on screen.
 * It is also the phone's assistant: holding the power button lands here, and the agent
 * is listening at once, over whatever app is open.
 */
class VoiceActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 7)
        } else {
            begin()
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) begin()
        else {
            Toast.makeText(this, getString(R.string.mic_permission), Toast.LENGTH_LONG).show()
            finish()
        }
    }

    private val asAssistant: Boolean
        get() = intent?.action == Intent.ACTION_ASSIST || intent?.action == Intent.ACTION_VOICE_COMMAND

    private fun begin() {
        if (Prefs.url(this).isNullOrBlank()) {
            Toast.makeText(this, getString(R.string.call_needs_link), Toast.LENGTH_LONG).show()
            if (asAssistant) startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            finish()
            return
        }
        startForegroundService(Intent(this, FaroVoiceService::class.java))
        if (asAssistant) {
            // A short tone: "I am listening", for whoever cannot look at the screen.
            try {
                val tone = android.media.ToneGenerator(android.media.AudioManager.STREAM_MUSIC, 70)
                tone.startTone(android.media.ToneGenerator.TONE_PROP_ACK, 180)
                window.decorView.postDelayed({ tone.release() }, 400)
            } catch (_: Exception) {}
            // Without phone control there is no bubble over other apps: the call shows in Faro.
            if (FaroAccessibilityService.instance == null) {
                startActivity(Intent(this, FaroWebActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
            }
        }
        // Stay on screen a moment: Android checks that the app is in front when the microphone service starts.
        window.decorView.postDelayed({ finish() }, 700)
    }
}
