package os.faro.phone

import android.Manifest
import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.app.Activity
import android.app.AlertDialog
import android.app.AppOpsManager
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Faro Phone's first-run guide: one step at a time, each with one big button and a picture of
 * exactly what to tap, a green tick when it is done (checked again each time the owner comes back
 * from Android's settings), and the next step opening by itself. Made for people who have never
 * opened Accessibility settings.
 */
class SetupGuideActivity : Activity() {
    companion object {
        private const val ASK_BASICS = 21
        private const val ASK_PLACES = 22

        /** The essentials: linked to a Faro and the screen switch on. */
        fun complete(c: Context): Boolean = Prefs.url(c) != null && accessibilityOn(c)

        fun accessibilityOn(c: Context): Boolean {
            val enabled = Settings.Secure.getString(c.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
            return enabled.split(':').any { it.startsWith("${c.packageName}/") }
        }

        /**
         * Android 13+ keeps Accessibility closed to apps installed from a browser until the owner
         * allows "restricted settings" in the app's info page. Unknown answers count as allowed.
         */
        fun restricted(c: Context): Boolean {
            if (Build.VERSION.SDK_INT < 33 || accessibilityOn(c)) return false
            return try {
                val ops = c.getSystemService(AppOpsManager::class.java)
                @Suppress("DEPRECATION")
                val mode = ops.unsafeCheckOpNoThrow("android:access_restricted_settings", c.applicationInfo.uid, c.packageName)
                mode == AppOpsManager.MODE_ERRORED || mode == AppOpsManager.MODE_IGNORED
            } catch (_: Exception) {
                false
            }
        }

        fun open(c: Context) = c.startActivity(Intent(c, SetupGuideActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
    }

    private val basics: List<String>
        get() = buildList {
            add(Manifest.permission.RECORD_AUDIO)
            add(Manifest.permission.READ_CONTACTS)
            add(Manifest.permission.CALL_PHONE)
            add(Manifest.permission.READ_PHONE_STATE)
            add(Manifest.permission.READ_CALL_LOG)
            add(Manifest.permission.ANSWER_PHONE_CALLS)
            if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
        }
    private val places = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.READ_CALENDAR)

    private lateinit var list: LinearLayout
    private val pulses = mutableListOf<ValueAnimator>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Style.follow(this)
        window.statusBarColor = Style.BG
        window.navigationBarColor = Style.BG
        val pad = Style.dp(this, 18f)
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad * 2) }
        setContentView(ScrollView(this).apply { setBackgroundColor(Style.BG); addView(list) })
    }

    override fun onResume() {
        super.onResume()
        render()
    }

    override fun onPause() {
        pulses.forEach { it.cancel() }
        pulses.clear()
        super.onPause()
    }

    private fun granted(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    private enum class State { DONE, NOW, LATER }

    /** The steps in order; the first one not done is open, the others are one line. */
    private fun render() {
        pulses.forEach { it.cancel() }
        pulses.clear()
        list.removeAllViews()
        val agent = Prefs.agent(this) ?: getString(R.string.agent_default)
        list.addView(TextView(this).apply {
            text = "(◕‿◕)"
            textSize = 40f
            gravity = Gravity.CENTER
            setTextColor(Style.LAMP)
        })
        list.addView(Style.title(this, getString(R.string.guide_title, agent)).apply { gravity = Gravity.CENTER })
        list.addView(Style.body(this, getString(R.string.guide_lead)).apply { gravity = Gravity.CENTER; setPadding(0, Style.dp(this@SetupGuideActivity, 6f), 0, Style.dp(this@SetupGuideActivity, 14f)) })

        val linked = Prefs.url(this) != null
        val talk = granted(Manifest.permission.RECORD_AUDIO) && granted(Manifest.permission.READ_CONTACTS)
        val placesDone = granted(Manifest.permission.ACCESS_COARSE_LOCATION) || Prefs.of(this).getBoolean("guide-skip-places", false)
        val restricted = restricted(this)
        val access = accessibilityOn(this)
        val steps = mutableListOf<Triple<Boolean, String, (LinearLayout) -> Unit>>()
        steps += Triple(linked, getString(R.string.guide_link_title)) { box -> linkStep(box) }
        steps += Triple(talk, getString(R.string.guide_talk_title)) { box -> permissionStep(box, R.string.guide_talk_body, basics, ASK_BASICS) }
        steps += Triple(placesDone, getString(R.string.guide_places_title)) { box -> placesStep(box) }
        if (restricted) steps += Triple(false, getString(R.string.guide_restricted_title)) { box -> restrictedStep(box) }
        steps += Triple(access, getString(R.string.guide_access_title, agent)) { box -> accessStep(box) }

        var opened = false
        steps.forEachIndexed { i, (done, title, body) ->
            val state = when {
                done -> State.DONE
                !opened -> State.NOW.also { opened = true }
                else -> State.LATER
            }
            list.addView(card(i + 1, title, state, if (state == State.NOW) body else null))
        }
        if (!opened) {
            list.addView(Style.title(this, getString(R.string.guide_ready, agent)).apply {
                gravity = Gravity.CENTER
                setPadding(0, Style.dp(this@SetupGuideActivity, 18f), 0, Style.dp(this@SetupGuideActivity, 8f))
            })
            list.addView(bigButton(getString(R.string.guide_open_faro)) {
                startActivity(Intent(this, FaroWebActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP))
                finish()
            })
        } else {
            list.addView(Style.button(this, getString(R.string.guide_later)) { finish() }.apply {
                gravity = Gravity.CENTER
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = Style.dp(this@SetupGuideActivity, 12f) }
            })
        }
    }

    private fun card(n: Int, title: String, state: State, body: ((LinearLayout) -> Unit)?): View {
        val c = this
        val box = LinearLayout(c).apply {
            orientation = LinearLayout.VERTICAL
            val p = Style.dp(c, 16f)
            setPadding(p, p, p, p)
            background = Style.rounded(c, if (state == State.NOW) Style.RAISED else Style.BG, 18f, if (state == State.NOW) Style.LAMP else Style.LINE)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = Style.dp(c, 10f) }
            alpha = if (state == State.LATER) 0.55f else 1f
        }
        val head = LinearLayout(c).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        head.addView(TextView(c).apply {
            text = if (state == State.DONE) "✓" else "$n"
            gravity = Gravity.CENTER
            textSize = 16f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            setTextColor(if (state == State.DONE) 0xFF0B1A12.toInt() else Style.ON_BRAND)
            background = Style.rounded(c, if (state == State.DONE) Style.OK else if (state == State.NOW) Style.BRAND else Style.LINE_STRONG, 99f)
            layoutParams = LinearLayout.LayoutParams(Style.dp(c, 32f), Style.dp(c, 32f)).apply { marginEnd = Style.dp(c, 12f) }
        })
        head.addView(TextView(c).apply {
            text = title
            textSize = 17f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            setTextColor(if (state == State.DONE) Style.OK else Style.TEXT)
        })
        box.addView(head)
        body?.invoke(box)
        return box
    }

    private fun bigButton(label: String, onClick: () -> Unit): View = Style.button(this, label, "primary", onClick).apply {
        textSize = 18f
        gravity = Gravity.CENTER
        val v = Style.dp(this@SetupGuideActivity, 14f)
        setPadding(v, v, v, v)
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = Style.dp(this@SetupGuideActivity, 12f) }
        // The one thing to tap now breathes gently.
        pulses += ObjectAnimator.ofFloat(this, "scaleX", 1f, 1.03f).apply { duration = 900; repeatMode = ValueAnimator.REVERSE; repeatCount = ValueAnimator.INFINITE; start() }
        pulses += ObjectAnimator.ofFloat(this, "scaleY", 1f, 1.03f).apply { duration = 900; repeatMode = ValueAnimator.REVERSE; repeatCount = ValueAnimator.INFINITE; start() }
    }

    private fun text(box: LinearLayout, res: Int, vararg args: Any) =
        box.addView(Style.body(this, getString(res, *args)).apply { textSize = 15f; setPadding(0, Style.dp(this@SetupGuideActivity, 10f), 0, 0) })

    // ---- 1. linked to a Faro ----------------------------------------------------------------
    private fun linkStep(box: LinearLayout) {
        text(box, R.string.guide_link_body)
        box.addView(bigButton(getString(R.string.guide_paste)) { pasteLink() })
    }

    private fun pasteLink() {
        val clip = getSystemService(ClipboardManager::class.java)?.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
        val url = Prefs.parseLink(clip)
        if (url == null) {
            AlertDialog.Builder(this).setMessage(getString(R.string.guide_paste_none)).setPositiveButton(android.R.string.ok, null).show()
            return
        }
        val host = Uri.parse(url).host ?: "?"
        AlertDialog.Builder(this)
            .setTitle(getString(R.string.link_confirm_title))
            .setMessage(getString(R.string.link_confirm, host, ""))
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(getString(R.string.link_save)) { _, _ ->
                Prefs.setUrl(this, url)
                Prefs.setPaused(this, false)
                render()
            }
            .show()
    }

    // ---- 2./3. permissions ------------------------------------------------------------------
    private fun permissionStep(box: LinearLayout, body: Int, permissions: List<String>, code: Int) {
        text(box, body)
        // Once Android stops asking (the owner said "don't ask again"), the button opens the app's page.
        val blocked = Prefs.of(this).getBoolean("guide-asked-$code", false) && permissions.none { granted(it) || shouldShowRequestPermissionRationale(it) }
        box.addView(bigButton(getString(if (blocked) R.string.guide_open_settings else R.string.guide_allow)) {
            if (blocked) openAppInfo()
            else {
                Prefs.of(this).edit().putBoolean("guide-asked-$code", true).apply()
                requestPermissions(permissions.toTypedArray(), code)
            }
        })
        if (blocked) text(box, R.string.guide_blocked_hint)
    }

    private fun placesStep(box: LinearLayout) {
        permissionStep(box, R.string.guide_places_body, places, ASK_PLACES)
        box.addView(Style.button(this, getString(R.string.guide_skip)) {
            Prefs.of(this).edit().putBoolean("guide-skip-places", true).apply()
            render()
        }.apply { gravity = Gravity.CENTER })
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        render()
    }

    private fun openAppInfo() = startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))

    // ---- 4. restricted settings (Android 13+, apps from a browser) ---------------------------
    private fun restrictedStep(box: LinearLayout) {
        text(box, R.string.guide_restricted_body)
        box.addView(picture(listOf(getString(R.string.guide_pic_app_info) to false, "⋮" to true), getString(R.string.guide_pic_restricted)))
        box.addView(bigButton(getString(R.string.guide_open_app_info)) { openAppInfo() })
    }

    // ---- 5. the switch that lets the agent use the screen ------------------------------------
    private fun accessStep(box: LinearLayout) {
        text(box, R.string.guide_access_body)
        box.addView(picture(listOf(getString(R.string.guide_pic_downloaded) to false, getString(R.string.app_name) to true), getString(R.string.guide_pic_switch)))
        box.addView(bigButton(getString(R.string.guide_open_access)) { openAccessibility() })
        text(box, R.string.guide_access_safe)
    }

    private fun openAccessibility() {
        val component = android.content.ComponentName(this, FaroAccessibilityService::class.java).flattenToString()
        try {
            startActivity(Intent("android.settings.ACCESSIBILITY_DETAILS_SETTINGS").putExtra(Intent.EXTRA_COMPONENT_NAME, component).putExtra(":settings:fragment_args_key", component))
        } catch (_: Exception) {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).putExtra(":settings:fragment_args_key", component))
        }
    }

    /**
     * A small drawing of Android's screen: the rows to look for, the one to tap highlighted, and
     * a finger tapping it, then the last thing (a switch, a menu item) lighting up.
     */
    private fun picture(rows: List<Pair<String, Boolean>>, then: String): View {
        val c = this
        val frame = FrameLayout(c).apply {
            background = Style.rounded(c, Style.SUNKEN, 14f, Style.LINE)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = Style.dp(c, 12f) }
        }
        val col = LinearLayout(c).apply { orientation = LinearLayout.VERTICAL; val p = Style.dp(c, 10f); setPadding(p, p, p, p) }
        var target: View? = null
        for ((label, tap) in rows) {
            val row = TextView(c).apply {
                text = if (tap) "👆  $label" else label
                textSize = 15f
                setTextColor(if (tap) Style.TEXT else Style.MUTED)
                val p = Style.dp(c, 10f)
                setPadding(p, p, p, p)
                if (tap) {
                    setTypeface(Typeface.DEFAULT, Typeface.BOLD)
                    background = Style.rounded(c, Style.RAISED, 10f, Style.LAMP)
                }
            }
            col.addView(row)
            if (tap) target = row
        }
        val last = TextView(c).apply {
            text = "→  $then"
            textSize = 15f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            setTextColor(Style.OK)
            val p = Style.dp(c, 10f)
            setPadding(p, p, p, p)
        }
        col.addView(last)
        frame.addView(col)
        target?.let { pulses += ObjectAnimator.ofFloat(it, "alpha", 1f, 0.45f).apply { duration = 700; repeatMode = ValueAnimator.REVERSE; repeatCount = ValueAnimator.INFINITE; start() } }
        pulses += ObjectAnimator.ofFloat(last, "translationX", 0f, Style.dp(c, 8f).toFloat()).apply { duration = 600; repeatMode = ValueAnimator.REVERSE; repeatCount = ValueAnimator.INFINITE; start() }
        return frame
    }
}
