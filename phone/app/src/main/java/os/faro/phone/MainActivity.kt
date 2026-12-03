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
    private lateinit var pauseButton: TextView
    private lateinit var unlinkButton: TextView
    private lateinit var voiceButton: TextView
    private lateinit var langButton: TextView
    private lateinit var pauseLenButton: TextView
    private lateinit var statusDot: View
    private lateinit var talkButton: android.widget.ImageView
    private lateinit var talkLabel: TextView
    private lateinit var talkCard: LinearLayout
    private lateinit var openFaroButton: View
    private lateinit var settingsBlock: View
    private lateinit var testResult: TextView

    private val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> runOnUiThread { refresh() } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Style.BG
        window.navigationBarColor = Style.BG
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
        linkInfo.setTextColor(if (url != null) Style.OK else Style.MUTED)
        settingsBlock.visibility = if (on) View.GONE else View.VISIBLE
        openFaroButton.visibility = if (url != null) View.VISIBLE else View.GONE
        val online = url != null && on && !Prefs.paused(this) && Prefs.status(this) == "online"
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
        (statusDot.background as? android.graphics.drawable.GradientDrawable)?.setColor(
            when {
                online -> Style.OK
                url == null || !on -> Style.MUTED
                Prefs.status(this) == "refused" -> Style.DANGER
                else -> Style.LAMP
            }
        )
        val talking = Prefs.talking(this)
        talkButton.setImageResource(if (talking) R.drawable.ic_stop else R.drawable.ic_mic)
        talkLabel.text = if (talking) getString(R.string.conv_end_with, agent) else getString(R.string.conv_start, agent)
        talkCard.alpha = if (online) 1f else 0.45f
        pauseButton.visibility = if (url != null) View.VISIBLE else View.GONE
        pauseButton.text = getString(if (Prefs.paused(this)) R.string.resume else R.string.pause)
        unlinkButton.visibility = if (url != null) View.VISIBLE else View.GONE
        voiceButton.text = getString(if (Prefs.voice(this)) R.string.voice_on else R.string.voice_off)
        langButton.text = getString(R.string.voice_lang, if (Prefs.voiceLang(this).startsWith("es")) "Español" else "English")
        pauseLenButton.text = getString(R.string.voice_pause, Prefs.pauseMs(this) / 1000.0)
    }

    private fun talk() {
        if (Prefs.talking(this)) FaroAccessibilityService.instance?.endConversation()
        else startActivity(Intent(this, VoiceActivity::class.java))
    }

    private fun buildUi(): View {
        val c = this
        val pad = Style.dp(c, 18f)
        val root = LinearLayout(c).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad * 2)
        }

        // Header: the lamp, the name, how it is now.
        val header = LinearLayout(c).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        header.addView(android.widget.ImageView(c).apply {
            setImageResource(R.drawable.ic_faro)
            background = Style.rounded(c, Style.BG, 14f)
            clipToOutline = true
            layoutParams = LinearLayout.LayoutParams(Style.dp(c, 48f), Style.dp(c, 48f)).apply { marginEnd = Style.dp(c, 12f) }
        })
        val heading = LinearLayout(c).apply { orientation = LinearLayout.VERTICAL }
        heading.addView(TextView(c).apply {
            text = getString(R.string.app_name)
            setTextColor(Style.TEXT)
            textSize = 22f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        })
        val statusRow = LinearLayout(c).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        statusDot = Style.dot(c, Style.MUTED)
        status = Style.body(c).apply { textSize = 13f }
        statusRow.addView(statusDot)
        statusRow.addView(status)
        heading.addView(statusRow)
        header.addView(heading)
        root.addView(header)
        root.addView(Style.body(c, getString(R.string.intro)).apply { setPadding(0, Style.dp(c, 12f), 0, 0) })
        openFaroButton = Style.button(c, getString(R.string.open_faro), "primary") {
            startActivity(Intent(c, FaroWebActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP))
            finish()
        }
        root.addView(openFaroButton)

        // Talk: the one big button.
        talkCard = Style.card(c).apply { gravity = Gravity.CENTER_HORIZONTAL; setPadding(pad, pad + pad / 2, pad, pad + pad / 2) }
        talkButton = Style.iconButton(c, R.drawable.ic_mic, 88f, true) { talk() }
        talkCard.addView(talkButton)
        talkLabel = Style.title(c, "").apply { gravity = Gravity.CENTER; setPadding(0, Style.dp(c, 12f), 0, 0) }
        talkCard.addView(talkLabel)
        talkCard.addView(Style.body(c, getString(R.string.conv_hint)).apply { gravity = Gravity.CENTER; textSize = 13f })
        root.addView(talkCard)

        // 1. Link
        val linkCard = Style.card(c)
        linkCard.addView(Style.title(c, getString(R.string.step_link)))
        linkInfo = Style.body(c)
        linkCard.addView(linkInfo)
        linkInput = EditText(c).apply {
            hint = getString(R.string.link_input_hint)
            isSingleLine = true
            setTextColor(Style.TEXT)
            setHintTextColor(Style.MUTED)
            textSize = 14f
            background = Style.rounded(c, Style.SUNKEN, 12f, Style.LINE)
            val p = Style.dp(c, 12f)
            setPadding(p, p, p, p)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = Style.dp(c, 10f) }
        }
        linkCard.addView(linkInput)
        val row = LinearLayout(c).apply { orientation = LinearLayout.HORIZONTAL }
        row.addView(Style.button(c, getString(R.string.link_paste), "primary") {
            val clip = getSystemService(ClipboardManager::class.java).primaryClip
            val text = clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(c)?.toString().orEmpty()
            saveLink(text)
        })
        row.addView(Style.button(c, getString(R.string.link_save)) { saveLink(linkInput.text.toString()) })
        row.addView(Style.button(c, getString(R.string.test_link)) { testLink() })
        linkCard.addView(row)
        testResult = Style.body(c, muted = false).apply { visibility = View.GONE; setPadding(0, Style.dp(c, 10f), 0, 0) }
        linkCard.addView(testResult)
        root.addView(linkCard)

        // 2. Switch it on (only while it is off)
        val accessCard = Style.card(c)
        accessCard.addView(Style.title(c, getString(R.string.step_access)))
        accessCard.addView(Style.button(c, getString(R.string.open_settings), "primary") { openServiceSettings() })
        accessCard.addView(Style.body(c, getString(R.string.restricted_help)).apply { setPadding(0, Style.dp(c, 10f), 0, 0) })
        accessCard.addView(Style.button(c, getString(R.string.open_app_info)) {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
        })
        settingsBlock = accessCard
        root.addView(accessCard)

        // Voice
        val voiceCard = Style.card(c)
        voiceCard.addView(Style.title(c, getString(R.string.voice_title)))
        voiceButton = Style.button(c, "") { Prefs.setVoice(c, !Prefs.voice(c)) }
        langButton = Style.button(c, "") { Prefs.setVoiceLang(c, if (Prefs.voiceLang(c).startsWith("es")) "en-US" else "es-ES") }
        pauseLenButton = Style.button(c, "") {
            val steps = listOf(1000, 1500, 2200, 3000)
            Prefs.setPauseMs(c, steps[(steps.indexOf(Prefs.pauseMs(c)) + 1) % steps.size])
        }
        voiceCard.addView(voiceButton)
        voiceCard.addView(langButton)
        voiceCard.addView(pauseLenButton)
        voiceCard.addView(Style.button(c, getString(R.string.voice_test)) { testVoice() })
        root.addView(voiceCard)

        // Control
        val controlCard = Style.card(c)
        controlCard.addView(Style.title(c, getString(R.string.step_control)))
        pauseButton = Style.button(c, "") { Prefs.setPaused(c, !Prefs.paused(c)) }
        unlinkButton = Style.button(c, getString(R.string.unlink), "danger") {
            Prefs.setUrl(c, null)
            Prefs.setPaused(c, false)
        }
        controlCard.addView(pauseButton)
        controlCard.addView(unlinkButton)
        root.addView(controlCard)

        root.addView(Style.body(c, getString(R.string.private_note)).apply { textSize = 12f; setPadding(Style.dp(c, 4f), Style.dp(c, 18f), Style.dp(c, 4f), 0) })

        return ScrollView(c).apply {
            setBackgroundColor(Style.BG)
            isFillViewport = true
            addView(root)
            // Android 15 draws apps under the status and navigation bars: keep clear of them.
            setOnApplyWindowInsetsListener { v, insets ->
                val bars = insets.getInsets(android.view.WindowInsets.Type.systemBars())
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                insets
            }
        }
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
