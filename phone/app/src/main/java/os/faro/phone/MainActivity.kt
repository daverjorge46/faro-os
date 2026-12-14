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
    private lateinit var statusDot: View
    private lateinit var linkInfo: TextView
    private lateinit var linkInput: EditText
    private lateinit var linkForm: View
    private lateinit var linkedRow: View
    private lateinit var testResult: TextView
    private lateinit var openFaroButton: View
    private lateinit var powerButton: TextView
    private lateinit var callValue: TextView
    private lateinit var speakSwitch: android.widget.Switch
    private lateinit var toneSwitch: android.widget.Switch
    private lateinit var hearSwitch: android.widget.Switch
    private lateinit var hearSub: TextView
    private lateinit var homeValue: TextView
    private lateinit var splitSwitch: android.widget.Switch
    private lateinit var langValue: TextView
    private lateinit var pauseLenValue: TextView
    private lateinit var accessValue: TextView
    private lateinit var assistantValue: TextView
    private lateinit var accessHelp: View
    private lateinit var pausedSwitch: android.widget.Switch
    private lateinit var wakeSwitch: android.widget.Switch
    private lateinit var wakeValue: TextView
    private lateinit var pausedRow: View
    private lateinit var unlinkRow: View
    private lateinit var testRow: View
    private var refreshing = false

    private val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> runOnUiThread { refresh() } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Style.follow(this)
        window.statusBarColor = Style.BG
        window.navigationBarColor = Style.BG
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            val light = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(if (Style.dark) 0 else light, light)
        }
        setContentView(buildUi())
        val wanted = mutableListOf("android.permission.RECORD_AUDIO", "android.permission.READ_CONTACTS", "android.permission.CALL_PHONE", "android.permission.READ_PHONE_STATE", "android.permission.READ_CALL_LOG", "android.permission.ANSWER_PHONE_CALLS")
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
        // The phone gets its speech recognition ready now, not at the first call; the line
        // under "Transcribe on the phone" says how it goes.
        LocalHearing.prepare(this)
        refresh()
        window.decorView.postDelayed({ if (!isFinishing) refresh() }, 4000)
    }

    override fun onPause() {
        Prefs.of(this).unregisterOnSharedPreferenceChangeListener(listener)
        super.onPause()
    }

    private fun handleLink(intent: Intent?) {
        val data = intent?.data ?: return
        // A link can come from any page or app: it never links the phone without the owner's yes.
        if (data.scheme == "farophone") saveLink(data.toString(), fromOutside = true)
    }

    /**
     * Links this phone to a Faro. Whoever runs that server can use the phone (through Accessibility),
     * so a link from outside, or one to a different server than the current one, is confirmed first,
     * naming the server.
     */
    private fun saveLink(raw: String, fromOutside: Boolean = false) {
        val url = Prefs.parseLink(raw)
        if (url == null) {
            Toast.makeText(this, getString(R.string.link_bad), Toast.LENGTH_LONG).show()
            return
        }
        val host = Uri.parse(url).host ?: "?"
        val current = Prefs.url(this)?.let { Uri.parse(it).host }
        if (current == host && url == Prefs.url(this)) return
        if (fromOutside || (current != null && current != host)) {
            android.app.AlertDialog.Builder(this)
                .setTitle(getString(R.string.link_confirm_title))
                .setMessage(getString(if (current != null && current != host) R.string.link_confirm_other else R.string.link_confirm, host, current ?: ""))
                .setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton(getString(R.string.link_save)) { _, _ -> applyLink(url) }
                .show()
            return
        }
        applyLink(url)
    }

    private fun applyLink(url: String) {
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

    /** This app is the phone's digital assistant (holding the power button opens it). */
    private fun isAssistant(): Boolean = try {
        getSystemService(android.app.role.RoleManager::class.java).isRoleHeld(android.app.role.RoleManager.ROLE_ASSISTANT)
    } catch (_: Exception) { false }

    private fun serviceEnabled(): Boolean {
        val enabled = Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        return enabled.split(':').any { it.startsWith("$packageName/") }
    }

    private fun refresh() {
        refreshing = true
        val url = Prefs.url(this)
        val on = serviceEnabled()
        val agent = Prefs.agent(this) ?: getString(R.string.agent_default)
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
        openFaroButton.visibility = if (url != null) View.VISIBLE else View.GONE
        powerButton.visibility = if (url != null) View.VISIBLE else View.GONE
        powerButton.text = "⏻  " + getString(if (Prefs.paused(this)) R.string.power_turn_on else R.string.power_turn_off, agent)
        powerButton.setTextColor(if (Prefs.paused(this)) Style.OK else Style.DANGER)
        // Linked: one line saying where, and a test. Not linked: how to link.
        linkedRow.visibility = if (url != null) View.VISIBLE else View.GONE
        linkForm.visibility = if (url != null) View.GONE else View.VISIBLE
        linkInfo.text = if (url != null) Uri.parse(url).host ?: "?" else getString(R.string.link_hint)
        callValue.text = if (Prefs.talking(this)) getString(R.string.conv_end_with) else getString(R.string.conv_start, agent)
        callValue.setTextColor(if (Prefs.talking(this)) Style.DANGER else Style.LAMP)
        speakSwitch.isChecked = Prefs.voice(this)
        toneSwitch.isChecked = Prefs.heardTone(this)
        hearSwitch.isChecked = Prefs.localHearing(this)
        hearSub.text = when {
            !Prefs.localHearing(this) -> getString(R.string.row_hear_here_sub)
            LocalHearing.isReady -> getString(R.string.hear_ready)
            LocalHearing.problem.isNotBlank() -> getString(R.string.hear_problem, LocalHearing.problem)
            else -> getString(R.string.hear_preparing)
        }
        splitSwitch.isChecked = Prefs.splitApps(this)
        val home = CarHomeActivity.isHome(this)
        homeValue.text = getString(if (home) R.string.val_on else R.string.val_off)
        homeValue.setTextColor(if (home) Style.OK else Style.MUTED)
        langValue.text = if (Prefs.voiceLang(this).startsWith("es")) "Español" else "English"
        pauseLenValue.text = String.format(java.util.Locale.getDefault(), "%.1f s", Prefs.pauseMs(this) / 1000.0)
        val assistant = isAssistant()
        assistantValue.text = getString(if (assistant) R.string.val_on else R.string.val_off)
        assistantValue.setTextColor(if (assistant) Style.OK else Style.MUTED)
        accessValue.text = getString(if (on) R.string.val_on else R.string.val_off)
        accessValue.setTextColor(if (on) Style.OK else Style.LAMP)
        accessHelp.visibility = if (on) View.GONE else View.VISIBLE
        pausedRow.visibility = if (url != null && on) View.VISIBLE else View.GONE
        pausedSwitch.isChecked = Prefs.paused(this)
        wakeSwitch.isChecked = Prefs.wakeOn(this)
        wakeValue.text = Prefs.wakePhrase(this)
        (unlinkRow.parent as? View)?.visibility = if (url != null) View.VISIBLE else View.GONE
        testRow.visibility = if (url != null) View.VISIBLE else View.GONE
        refreshing = false
    }

    /**
     * Faro as the home screen (for a tablet in the car), or back to the usual one. Android lets
     * only the owner choose the home app: this offers Faro and opens that choice.
     */
    private fun chooseHome() {
        val home = CarHomeActivity.isHome(this)
        android.app.AlertDialog.Builder(this)
            .setTitle(getString(R.string.row_car_home))
            .setMessage(getString(if (home) R.string.car_home_off else R.string.car_home_on))
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(getString(R.string.car_home_go)) { _, _ ->
                if (!home) CarHomeActivity.offer(this, true)
                try {
                    startActivity(Intent(Settings.ACTION_HOME_SETTINGS))
                } catch (_: Exception) {
                    startActivity(Intent(Settings.ACTION_SETTINGS))
                }
            }
            .show()
    }

    private fun talk() {
        if (Prefs.talking(this)) FaroVoiceService.end(this)
        else startActivity(Intent(this, VoiceActivity::class.java))
    }

    // ---- a plain settings list: sections of rows, normal sizes ---------------------------------

    private fun section(root: LinearLayout, title: String): LinearLayout {
        root.addView(TextView(this).apply {
            text = title
            setTextColor(Style.MUTED)
            textSize = 13f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            setPadding(Style.dp(this@MainActivity, 6f), Style.dp(this@MainActivity, 22f), 0, Style.dp(this@MainActivity, 8f))
        })
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = Style.rounded(this@MainActivity, Style.RAISED, 16f, Style.LINE)
            clipToOutline = true
        }
        root.addView(box)
        return box
    }

    /** A row: label (and a line under it), and on the right a value, a switch or nothing. */
    private fun row(box: LinearLayout, label: String, sub: String? = null, end: View? = null, labelColor: Int = Style.TEXT, onClick: (() -> Unit)? = null): LinearLayout {
        val c = this
        if (box.childCount > 0) box.addView(View(c).apply {
            setBackgroundColor(Style.LINE)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 1).apply { marginStart = Style.dp(c, 16f) }
        })
        val line = LinearLayout(c).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = Style.dp(c, 56f)
            val p = Style.dp(c, 16f)
            setPadding(p, Style.dp(c, 10f), p, Style.dp(c, 10f))
            if (onClick != null) {
                isClickable = true
                val ripple = android.util.TypedValue().also { theme.resolveAttribute(android.R.attr.selectableItemBackground, it, true) }
                foreground = getDrawable(ripple.resourceId)
                setOnClickListener { onClick() }
            }
        }
        val texts = LinearLayout(c).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        texts.addView(TextView(c).apply { text = label; setTextColor(labelColor); textSize = 16f })
        if (sub != null) texts.addView(TextView(c).apply { text = sub; setTextColor(Style.MUTED); textSize = 13f; setPadding(0, Style.dp(c, 2f), 0, 0) })
        line.addView(texts)
        if (end != null) line.addView(end)
        box.addView(line)
        return line
    }

    private fun value(): TextView = TextView(this).apply {
        setTextColor(Style.MUTED)
        textSize = 15f
        setPadding(Style.dp(this@MainActivity, 12f), 0, 0, 0)
    }

    private fun switch(onChange: (Boolean) -> Unit): android.widget.Switch = android.widget.Switch(this).apply {
        val states = arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf())
        thumbTintList = android.content.res.ColorStateList(states, intArrayOf(Style.LAMP, Style.MUTED))
        trackTintList = android.content.res.ColorStateList(states, intArrayOf(Style.LAMP and 0x66FFFFFF, Style.LINE))
        setOnCheckedChangeListener { _, checked -> if (!refreshing) onChange(checked) }
    }

    private fun editWakePhrase() {
        val input = android.widget.EditText(this).apply {
            setText(Prefs.wakePhrase(this@MainActivity))
            hint = getString(R.string.wake_phrase_hint, (Prefs.agent(this@MainActivity) ?: "faro").lowercase())
            setSingleLine()
            setSelection(text.length)
        }
        android.app.AlertDialog.Builder(this)
            .setTitle(R.string.wake_phrase_title)
            .setView(input)
            .setPositiveButton(android.R.string.ok) { _, _ ->
                if (input.text.isNotBlank()) Prefs.setWakePhrase(this, input.text.toString())
                refresh()
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun buildUi(): View {
        val c = this
        val pad = Style.dp(c, 18f)
        val root = LinearLayout(c).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad * 2)
        }

        // Header: the icon, the name, how it is now.
        val header = LinearLayout(c).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        header.addView(android.widget.ImageView(c).apply {
            setImageResource(R.mipmap.ic_launcher)
            layoutParams = LinearLayout.LayoutParams(Style.dp(c, 48f), Style.dp(c, 48f)).apply { marginEnd = Style.dp(c, 12f) }
        })
        val heading = LinearLayout(c).apply { orientation = LinearLayout.VERTICAL }
        heading.addView(TextView(c).apply {
            text = getString(R.string.settings_title)
            setTextColor(Style.TEXT)
            textSize = 20f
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
        openFaroButton = Style.button(c, getString(R.string.open_faro), "primary") {
            startActivity(Intent(c, FaroWebActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP))
            finish()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = Style.dp(c, 16f) }
        }
        root.addView(openFaroButton)
        // The one switch for everything on this phone, where it is found at once.
        powerButton = Style.button(c, "", "danger") {
            Power.set(c, !Power.isOff(c))
            refresh()
        }.apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = Style.dp(c, 10f) }
        }
        root.addView(powerButton)

        // Link
        val link = section(root, getString(R.string.sec_link).uppercase())
        linkInfo = value()
        linkedRow = row(link, getString(R.string.row_linked), end = linkInfo)
        testResult = Style.body(c, muted = false).apply { visibility = View.GONE; setPadding(Style.dp(c, 16f), 0, Style.dp(c, 16f), Style.dp(c, 12f)) }
        testRow = row(link, getString(R.string.test_link), end = null, labelColor = Style.LAMP) { testLink() }
        link.addView(testResult)
        linkForm = LinearLayout(c).apply {
            orientation = LinearLayout.VERTICAL
            val p = Style.dp(c, 16f)
            setPadding(p, p, p, p)
            addView(Style.body(c, getString(R.string.link_hint)))
            linkInput = EditText(c).apply {
                hint = getString(R.string.link_input_hint)
                isSingleLine = true
                setTextColor(Style.TEXT)
                setHintTextColor(Style.MUTED)
                textSize = 14f
                background = Style.rounded(c, Style.SUNKEN, 12f, Style.LINE)
                val ip = Style.dp(c, 12f)
                setPadding(ip, ip, ip, ip)
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = Style.dp(c, 10f) }
            }
            addView(linkInput)
            val buttons = LinearLayout(c).apply { orientation = LinearLayout.HORIZONTAL }
            buttons.addView(Style.button(c, getString(R.string.link_paste), "primary") {
                val clip = getSystemService(ClipboardManager::class.java).primaryClip
                saveLink(clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(c)?.toString().orEmpty())
            })
            buttons.addView(Style.button(c, getString(R.string.link_save)) { saveLink(linkInput.text.toString()) })
            addView(buttons)
        }
        link.addView(linkForm)

        // Call
        val call = section(root, getString(R.string.sec_call).uppercase())
        callValue = value()
        row(call, getString(R.string.row_call), getString(R.string.row_call_sub), callValue) { talk() }

        assistantValue = value()
        row(call, getString(R.string.row_assistant), getString(R.string.row_assistant_sub, Prefs.agent(c) ?: getString(R.string.agent_default)), assistantValue) {
            Toast.makeText(c, getString(R.string.assistant_how), Toast.LENGTH_LONG).show()
            try {
                startActivity(Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS))
            } catch (_: Exception) {
                startActivity(Intent(Settings.ACTION_SETTINGS))
            }
        }

        // Everything else waits behind "More settings": the screen shows status, Open Faro, Turn off,
        // the call and phone control; the voice details, the wake phrase, the car and unlinking are a tap away.
        val advanced = LinearLayout(c).apply { orientation = LinearLayout.VERTICAL; visibility = View.GONE }

        // Voice
        val voice = section(advanced, getString(R.string.voice_title).uppercase())
        speakSwitch = switch { Prefs.setVoice(c, it) }
        row(voice, getString(R.string.row_speak), end = speakSwitch) { Prefs.setVoice(c, !Prefs.voice(c)) }
        langValue = value()
        row(voice, getString(R.string.row_lang), end = langValue) { Prefs.setVoiceLang(c, if (Prefs.voiceLang(c).startsWith("es")) "en-US" else "es-ES") }
        pauseLenValue = value()
        row(voice, getString(R.string.row_pause), getString(R.string.row_pause_sub), pauseLenValue) {
            val steps = listOf(800, 1000, 1200, 1500, 2200)
            Prefs.setPauseMs(c, steps[(steps.indexOf(Prefs.pauseMs(c)) + 1) % steps.size])
        }
        hearSwitch = switch { Prefs.setLocalHearing(c, it) }
        val hearRow = row(voice, getString(R.string.row_hear_here), getString(R.string.row_hear_here_sub), hearSwitch) { Prefs.setLocalHearing(c, !Prefs.localHearing(c)) }
        hearSub = (hearRow.getChildAt(0) as LinearLayout).getChildAt(1) as TextView
        toneSwitch = switch { Prefs.setHeardTone(c, it) }
        row(voice, getString(R.string.row_tone), getString(R.string.row_tone_sub), toneSwitch) { Prefs.setHeardTone(c, !Prefs.heardTone(c)) }
        row(voice, getString(R.string.voice_test), labelColor = Style.LAMP) { testVoice() }

        // Phone control
        val control = section(root, getString(R.string.sec_phone).uppercase())
        accessValue = value()
        row(control, getString(R.string.row_access), getString(R.string.row_access_sub, Prefs.agent(c) ?: getString(R.string.agent_default)), accessValue) { openServiceSettings() }
        accessHelp = LinearLayout(c).apply {
            orientation = LinearLayout.VERTICAL
            val p = Style.dp(c, 16f)
            setPadding(p, 0, p, p)
            addView(Style.body(c, getString(R.string.restricted_help)).apply { textSize = 13f })
            addView(Style.button(c, getString(R.string.open_app_info)) {
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
            })
        }
        control.addView(accessHelp)
        pausedSwitch = switch { if (it != Power.isOff(c)) Power.set(c, it, announce = false) }
        pausedRow = row(control, getString(R.string.row_paused), getString(R.string.row_paused_sub), pausedSwitch) { Power.set(c, !Power.isOff(c), announce = false); refresh() }

        val moreButton = Style.button(c, getString(R.string.more_settings) + "  ▾") {}.apply {
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = Style.dp(c, 22f) }
        }
        moreButton.setOnClickListener {
            val open = advanced.visibility != View.VISIBLE
            advanced.visibility = if (open) View.VISIBLE else View.GONE
            moreButton.text = getString(if (open) R.string.fewer_settings else R.string.more_settings) + if (open) "  ▴" else "  ▾"
        }
        root.addView(moreButton)
        root.addView(advanced)

        // The wake phrase: in the simple view, saying it starts a call.
        val wake = section(advanced, getString(R.string.sec_wake).uppercase())
        wakeSwitch = switch { Prefs.setWakeOn(c, it); WakeService.sync(c) }
        row(wake, getString(R.string.row_wake), getString(R.string.row_wake_sub), wakeSwitch) { Prefs.setWakeOn(c, !Prefs.wakeOn(c)); WakeService.sync(c); refresh() }
        wakeValue = value()
        row(wake, getString(R.string.row_wake_phrase), null, wakeValue) { editWakePhrase() }

        // Car tablet: Faro as its home screen, apps beside Faro.
        val car = section(advanced, getString(R.string.sec_car).uppercase())
        homeValue = value()
        row(car, getString(R.string.row_car_home), getString(R.string.row_car_home_sub), homeValue) { chooseHome() }
        splitSwitch = switch { Prefs.setSplitApps(c, it) }
        row(car, getString(R.string.row_split), getString(R.string.row_split_sub), splitSwitch) { Prefs.setSplitApps(c, !Prefs.splitApps(c)) }

        // Unlink, apart, in red.
        val danger = section(advanced, "")
        unlinkRow = row(danger, getString(R.string.unlink), labelColor = Style.DANGER) {
            android.app.AlertDialog.Builder(c)
                .setMessage(getString(R.string.unlink_confirm))
                .setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton(getString(R.string.unlink)) { _, _ ->
                    Prefs.setUrl(c, null)
                    Prefs.setPaused(c, false)
                }
                .show()
        }

        root.addView(Style.body(c, getString(R.string.private_note)).apply { textSize = 12f; setPadding(Style.dp(c, 6f), Style.dp(c, 18f), Style.dp(c, 6f), 0) })
        root.addView(Style.body(c, getString(R.string.version_line, try { packageManager.getPackageInfo(packageName, 0).versionName } catch (_: Exception) { "?" })).apply {
            textSize = 12f
            setPadding(Style.dp(c, 6f), Style.dp(c, 8f), 0, 0)
        })

        return ScrollView(c).apply {
            setBackgroundColor(Style.BG)
            isFillViewport = true
            addView(root)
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
