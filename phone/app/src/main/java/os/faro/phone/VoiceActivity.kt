package os.faro.phone

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView

/**
 * A small panel over whatever app is open that listens to the owner once and sends
 * what they said to the agent. It is an activity because Android lets only the app
 * in front use the microphone; it closes itself and the app underneath comes back.
 */
class VoiceActivity : Activity() {

    private var recognizer: SpeechRecognizer? = null
    private lateinit var heard: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setGravity(Gravity.BOTTOM)
        val pad = dp(18f).toInt()
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad)
            background = GradientDrawable().apply {
                cornerRadius = dp(22f)
                setColor(0xF20B0F1A.toInt())
                setStroke(dp(1f).toInt(), 0x88FFB547.toInt())
            }
        }
        panel.addView(TextView(this).apply {
            text = getString(R.string.mic_listening, Prefs.agent(this@VoiceActivity) ?: getString(R.string.agent_default))
            setTextColor(0xFFFFB547.toInt())
            textSize = 15f
        })
        heard = TextView(this).apply {
            setTextColor(0xFFF3F4F6.toInt())
            textSize = 18f
            setPadding(0, dp(8f).toInt(), 0, dp(4f).toInt())
            text = "🎤"
        }
        panel.addView(heard)
        panel.addView(TextView(this).apply {
            text = getString(R.string.mic_cancel)
            setTextColor(0xFF9CA3AF.toInt())
            textSize = 13f
            setPadding(0, dp(8f).toInt(), 0, 0)
            setOnClickListener { finish() }
        })
        setContentView(panel)
        window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)

        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 7)
        } else {
            listen()
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) listen() else fail(getString(R.string.mic_permission))
    }

    private fun listen() {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) { fail(getString(R.string.mic_unavailable)); return }
        FaroAccessibilityService.instance?.quiet()
        val r = SpeechRecognizer.createSpeechRecognizer(this)
        recognizer = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
            override fun onPartialResults(partialResults: Bundle?) {
                partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let { heard.text = it }
            }
            override fun onResults(results: Bundle?) {
                val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
                if (text.isEmpty()) { fail(getString(R.string.mic_nothing)); return }
                heard.text = text
                FaroAccessibilityService.instance?.ask(text)
                finish()
            }
            override fun onError(error: Int) {
                fail(if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) getString(R.string.mic_nothing) else getString(R.string.mic_error, error))
            }
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, Prefs.voiceLang(this))
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        r.startListening(intent)
    }

    private fun fail(message: String) {
        heard.text = message
        heard.postDelayed({ finish() }, 1800)
    }

    override fun onDestroy() {
        recognizer?.destroy()
        recognizer = null
        super.onDestroy()
    }

    private fun dp(v: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics)
}
