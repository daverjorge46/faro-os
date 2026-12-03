package os.faro.phone

import android.app.Activity
import android.content.ClipboardManager
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.TimeUnit

/** Setup screen: link to Faro, turn on the accessibility service, pause or unlink. */
class MainActivity : Activity() {

    private lateinit var status: TextView
    private lateinit var linkInfo: TextView
    private lateinit var linkInput: EditText
    private lateinit var pauseButton: Button
    private lateinit var unlinkButton: Button
    private lateinit var voiceButton: Button
    private lateinit var langButton: Button
    private lateinit var pauseLenButton: Button
    private lateinit var settingsBlock: View
    private lateinit var testResult: TextView

    private val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> runOnUiThread { refresh() } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(buildUi())
        val wanted = mutableListOf("android.permission.RECORD_AUDIO")
        if (Build.VERSION.SDK_INT >= 33) wanted += "android.permission.POST_NOTIFICATIONS"
        requestPermissions(wanted.toTypedArray(), 1)
        handleLink(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleLink(intent)
    }

    override fun onResume() {
        super.onResume()
        Prefs.of(this).registerOnSharedPreferenceChangeListener(listener)
        refresh()
    }

    override fun onPause() {
        Prefs.of(this).unregisterOnSharedPreferenceChangeListener(listener)
        super.onPause()
    }

    private fun handleLink(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme == "farophone") saveLink(data.toString())
    }

    private fun saveLink(raw: String) {
        val url = Prefs.parseLink(raw)
        if (url == null) {
            linkInfo.text = getString(R.string.link_bad)
            return
        }
        Prefs.setUrl(this, url)
        Prefs.setPaused(this, false)
        linkInput.setText("")
        Toast.makeText(this, getString(R.string.link_saved, Uri.parse(url).host ?: "?"), Toast.LENGTH_SHORT).show()
        refresh()
        // While the accessibility service is off, check the link right away so the owner knows it works.
        if (!serviceEnabled()) testLink()
    }

    /** Opens the link once and reports whether Faro accepts this phone. */
    private fun testLink() {
        val url = Prefs.url(this) ?: return
        testResult.text = getString(R.string.test_running)
        testResult.visibility = View.VISIBLE
        val client = OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).build()
        client.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.close(1000, "test")
                show(getString(R.string.test_ok))
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                val code = response?.code ?: 0
                show(
                    when (code) {
                        401, 403, 404 -> getString(R.string.test_refused, code)
                        0 -> getString(R.string.test_unreachable, t.message ?: t.javaClass.simpleName)
                        else -> getString(R.string.test_unreachable, "HTTP $code")
                    }
                )
            }

            private fun show(text: String) = runOnUiThread { testResult.text = text }
        })
    }

    private fun serviceEnabled(): Boolean {
        val enabled = Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        return enabled.split(':').any { it.startsWith("$packageName/") }
    }

    private fun refresh() {
        val url = Prefs.url(this)
        val on = serviceEnabled()
        val agent = Prefs.agent(this) ?: getString(R.string.agent_default)
        linkInfo.text = if (url != null) "✓ " + getString(R.string.link_saved, Uri.parse(url).host ?: "?") else getString(R.string.link_hint)
        settingsBlock.visibility = if (on) View.GONE else View.VISIBLE
        status.text = when {
            url == null -> getString(R.string.status_unpaired)
            !on -> getString(R.string.status_off)
            Prefs.paused(this) -> getString(R.string.status_paused)
            else -> when (Prefs.status(this)) {
                "online" -> getString(R.string.status_online, agent)
                "connecting" -> getString(R.string.status_connecting)
                "refused" -> getString(R.string.status_refused)
                else -> getString(R.string.status_offline)
            }
        }
        pauseButton.visibility = if (url != null) View.VISIBLE else View.GONE
        pauseButton.text = getString(if (Prefs.paused(this)) R.string.resume else R.string.pause)
        unlinkButton.visibility = if (url != null) View.VISIBLE else View.GONE
        voiceButton.text = getString(if (Prefs.voice(this)) R.string.voice_on else R.string.voice_off)
        langButton.text = getString(R.string.voice_lang, if (Prefs.voiceLang(this).startsWith("es")) "Español" else "English")
        pauseLenButton.text = getString(R.string.voice_pause, Prefs.pauseMs(this) / 1000.0)
    }

    private fun buildUi(): View {
        val pad = dp(20)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad + dp(16), pad, pad)
        }
        fun heading(text: String) = TextView(this).apply {
            this.text = text
            textSize = 17f
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(22), 0, dp(6))
        }
        fun body(text: String = "") = TextView(this).apply {
            this.text = text
            textSize = 15f
            setLineSpacing(0f, 1.15f)
        }
        fun button(text: String, onClick: () -> Unit) = Button(this).apply {
            this.text = text
            isAllCaps = false
            setOnClickListener { onClick() }
        }

        root.addView(TextView(this).apply {
            text = getString(R.string.app_name)
            textSize = 26f
            setTypeface(typeface, Typeface.BOLD)
        })
        root.addView(body(getString(R.string.intro)))

        status = body().apply {
            textSize = 16f
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(16), 0, 0)
        }
        root.addView(status)

        root.addView(heading(getString(R.string.step_link)))
        linkInfo = body()
        root.addView(linkInfo)
        linkInput = EditText(this).apply {
            hint = getString(R.string.link_input_hint)
            isSingleLine = true
        }
        root.addView(linkInput)
        testResult = body().apply { visibility = View.GONE; setTypeface(typeface, Typeface.BOLD) }
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.START }
        row.addView(button(getString(R.string.link_paste)) {
            val clip = getSystemService(ClipboardManager::class.java).primaryClip
            val text = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
            saveLink(text)
        })
        row.addView(button(getString(R.string.link_save)) { saveLink(linkInput.text.toString()) })
        row.addView(button(getString(R.string.test_link)) { testLink() })
        root.addView(row)
        root.addView(testResult)

        settingsBlock = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(heading(getString(R.string.step_access)))
            addView(button(getString(R.string.open_settings)) { openServiceSettings() })
            addView(body(getString(R.string.restricted_help)))
            addView(button(getString(R.string.open_app_info)) {
                startActivity(
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
                )
            })
        }
        root.addView(settingsBlock)

        root.addView(heading(getString(R.string.step_control)))
        root.addView(button(getString(R.string.conv_start, Prefs.agent(this) ?: getString(R.string.agent_default))) {
            startActivity(Intent(this, VoiceActivity::class.java))
        })
        pauseButton = button("") { Prefs.setPaused(this, !Prefs.paused(this)) }
        unlinkButton = button(getString(R.string.unlink)) {
            Prefs.setUrl(this, null)
            Prefs.setPaused(this, false)
        }
        voiceButton = button("") { Prefs.setVoice(this, !Prefs.voice(this)) }
        root.addView(pauseButton)
        langButton = button("") { Prefs.setVoiceLang(this, if (Prefs.voiceLang(this).startsWith("es")) "en-US" else "es-ES") }
        root.addView(voiceButton)
        root.addView(langButton)
        pauseLenButton = button("") {
            val steps = listOf(1000, 1500, 2200, 3000)
            Prefs.setPauseMs(this, steps[(steps.indexOf(Prefs.pauseMs(this)) + 1) % steps.size])
        }
        root.addView(pauseLenButton)
        root.addView(button(getString(R.string.voice_test)) { testVoice() })
        root.addView(unlinkButton)
        root.addView(body(getString(R.string.private_note)).apply { setPadding(0, dp(18), 0, 0); alpha = 0.75f })

        return ScrollView(this).apply { addView(root) }
    }

    private var testTts: android.speech.tts.TextToSpeech? = null

    /** Speaks one sentence, so the owner hears whether the phone's voice works at all. */
    private fun testVoice() {
        testTts?.shutdown()
        val line = getString(R.string.voice_test_line, Prefs.agent(this) ?: getString(R.string.agent_default))
        testTts = android.speech.tts.TextToSpeech(this) { status ->
            if (status == android.speech.tts.TextToSpeech.SUCCESS) {
                testTts?.speak(line, android.speech.tts.TextToSpeech.QUEUE_FLUSH, null, "faro-test")
            } else {
                runOnUiThread { android.widget.Toast.makeText(this, getString(R.string.voice_test_failed), android.widget.Toast.LENGTH_LONG).show() }
            }
        }
    }

    override fun onDestroy() {
        testTts?.shutdown()
        super.onDestroy()
    }

    /** Straight to Faro Phone's own switch when Android allows it, else the Accessibility list. */
    private fun openServiceSettings() {
        val component = android.content.ComponentName(this, FaroAccessibilityService::class.java).flattenToString()
        val direct = Intent("android.settings.ACCESSIBILITY_DETAILS_SETTINGS")
            .putExtra(Intent.EXTRA_COMPONENT_NAME, component)
            .putExtra(":settings:fragment_args_key", component)
        try {
            startActivity(direct)
        } catch (e: Exception) {
            val list = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                .putExtra(":settings:fragment_args_key", component)
            startActivity(list)
        }
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
}
