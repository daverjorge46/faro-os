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

    private fun begin() {
        if (FaroAccessibilityService.instance == null) {
            Toast.makeText(this, getString(R.string.status_off), Toast.LENGTH_LONG).show()
        } else {
            startForegroundService(Intent(this, FaroVoiceService::class.java))
        }
        // Stay on screen a moment: Android checks that the app is in front when the microphone service starts.
        window.decorView.postDelayed({ finish() }, 700)
    }
}
