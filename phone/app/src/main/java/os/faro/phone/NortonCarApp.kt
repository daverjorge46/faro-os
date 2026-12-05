package os.faro.phone

import android.Manifest
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import androidx.car.app.CarAppService
import androidx.car.app.CarContext
import androidx.car.app.CarToast
import androidx.car.app.Screen
import androidx.car.app.Session
import androidx.car.app.model.Action
import androidx.car.app.model.CarColor
import androidx.car.app.model.Pane
import androidx.car.app.model.PaneTemplate
import androidx.car.app.model.Row
import androidx.car.app.model.Template
import androidx.car.app.validation.HostValidator
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner

/**
 * The agent inside Android Auto: on any car screen with Android Auto, the app appears in the
 * car's app list. One big button starts the call, and the screen shows what is going on
 * (listening, thinking, speaking). Everything runs on the phone: the voice and the music the
 * agent puts on come out of the car's speakers, the car's microphone hears the owner.
 */
class NortonCarAppService : CarAppService() {

    override fun createHostValidator(): HostValidator =
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) HostValidator.ALLOW_ALL_HOSTS_VALIDATOR
        // Only Android Auto itself (Google's signed apps) may open it.
        else HostValidator.Builder(applicationContext).addAllowedHosts(androidx.car.app.R.array.hosts_allowlist_sample).build()

    override fun onCreateSession(): Session = object : Session() {
        override fun onCreateScreen(intent: Intent): Screen = NortonCarScreen(carContext)
    }
}

class NortonCarScreen(context: CarContext) : Screen(context) {

    private val prefs = Prefs.of(context)
    private var shown = ""
    private val changed = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == "call-state" || key == "talking") redraw()
    }

    init {
        lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                prefs.registerOnSharedPreferenceChangeListener(changed)
                redraw()
            }

            override fun onStop(owner: LifecycleOwner) {
                prefs.unregisterOnSharedPreferenceChangeListener(changed)
            }
        })
    }

    /** Draws again only when something the driver sees changed. */
    private fun redraw() {
        val now = "${Prefs.talking(carContext)}|${Prefs.callState(carContext)}|${Conversation.muted}"
        if (now == shown) return
        shown = now
        invalidate()
    }

    private val agent get() = Prefs.agent(carContext) ?: carContext.getString(R.string.agent_default)

    override fun onGetTemplate(): Template {
        val c = carContext
        val talking = Prefs.talking(c)
        val line = when {
            !talking -> c.getString(R.string.car_off, agent)
            Conversation.muted -> c.getString(R.string.car_muted)
            else -> when (Prefs.callState(c)) {
                "thinking" -> c.getString(R.string.car_thinking, agent)
                "working" -> c.getString(R.string.car_working, agent)
                "speaking" -> c.getString(R.string.car_speaking, agent)
                else -> c.getString(R.string.car_listening)
            }
        }
        val pane = Pane.Builder().addRow(Row.Builder().setTitle(line).addText(c.getString(R.string.car_hint)).build())
        if (!talking) {
            pane.addAction(
                Action.Builder().setTitle(c.getString(R.string.car_talk, agent)).setBackgroundColor(CarColor.PRIMARY)
                    .setOnClickListener { start() }.build()
            )
        } else {
            pane.addAction(
                Action.Builder().setTitle(c.getString(if (Conversation.muted) R.string.car_unmute else R.string.car_mute))
                    .setOnClickListener {
                        Conversation.muted = !Conversation.muted
                        redraw()
                    }.build()
            )
            pane.addAction(
                Action.Builder().setTitle(c.getString(R.string.car_end)).setBackgroundColor(CarColor.RED)
                    .setOnClickListener {
                        FaroVoiceService.end(c)
                        redraw()
                    }.build()
            )
        }
        return PaneTemplate.Builder(pane.build()).setHeaderAction(Action.APP_ICON).setTitle(agent).build()
    }

    /** Starts the call on the phone, as the bubble or the power button do. */
    private fun start() {
        val c = carContext
        if (Prefs.url(c).isNullOrBlank()) {
            CarToast.makeText(c, c.getString(R.string.call_needs_link), CarToast.LENGTH_LONG).show()
            return
        }
        if (c.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            CarToast.makeText(c, c.getString(R.string.car_need_mic, agent), CarToast.LENGTH_LONG).show()
            return
        }
        Conversation.muted = false
        try {
            c.startForegroundService(Intent(c, FaroVoiceService::class.java))
        } catch (e: Exception) {
            CarToast.makeText(c, c.getString(R.string.car_need_mic, agent), CarToast.LENGTH_LONG).show()
        }
        redraw()
    }
}
