package os.faro.phone

import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/**
 * A small pill in Faro's style that stays put during a spoken conversation: a light that
 * says what is happening (listening, thinking, speaking, working), the last words, and
 * round buttons to talk or end, open Faro, and close. It lets the agent's touches through
 * and can be dragged anywhere.
 */
class Bubble(private val service: FaroAccessibilityService, private val onTalk: () -> Unit, private val onMute: () -> Unit, private val onFaro: () -> Unit, private val onClose: () -> Unit) {

    private val wm = service.getSystemService(WindowManager::class.java)
    private var box: LinearLayout? = null
    private var params: WindowManager.LayoutParams? = null
    private lateinit var light: View
    private lateinit var stateView: TextView
    private lateinit var lineView: TextView
    private lateinit var talkButton: ImageView
    private lateinit var muteButton: ImageView

    val shown: Boolean get() = box != null

    private fun dp(v: Float) = Style.dp(service, v)

    /** `state` may start with an emoji naming the moment (🎤 💭 🔊 ⚙️ ⚠️): it becomes the light's color. */
    fun show(state: String, line: String?, talking: Boolean) {
        if (!Prefs.bubble(service)) return
        if (box == null && !create()) return
        val (color, text) = when {
            state.startsWith("🎤") -> Style.LAMP to state.removePrefix("🎤")
            state.startsWith("💭") -> Style.MUTED to state.removePrefix("💭")
            state.startsWith("🔊") -> Style.EMBER to state.removePrefix("🔊")
            state.startsWith("⚙️") -> Style.LAMP_HOT to state.removePrefix("⚙️")
            state.startsWith("⚠️") -> Style.DANGER to state.removePrefix("⚠️")
            state.startsWith("🔇") -> Style.MUTED to state.removePrefix("🔇")
            else -> Style.MUTED to state
        }
        (light.background as GradientDrawable).setColor(color)
        stateView.text = text.trim()
        lineView.text = line.orEmpty()
        lineView.visibility = if (line.isNullOrBlank()) View.GONE else View.VISIBLE
        talkButton.setImageResource(if (talking) R.drawable.ic_stop else R.drawable.ic_mic)
        // During a call: mute or unmute the microphone without hanging up.
        muteButton.visibility = if (talking) View.VISIBLE else View.GONE
        muteButton.setImageResource(if (Conversation.muted) R.drawable.ic_mic_off else R.drawable.ic_mic)
        muteButton.contentDescription = service.getString(if (Conversation.muted) R.string.conv_unmute else R.string.conv_mute)
    }

    /** While the agent taps or swipes, its touches go through the pill to the app underneath. */
    fun passThrough(on: Boolean) {
        val b = box ?: return
        val p = params ?: return
        val flags = if (on) p.flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE else p.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE.inv()
        if (flags == p.flags) return
        p.flags = flags
        try { wm.updateViewLayout(b, p) } catch (_: Exception) {}
    }

    fun remove() {
        box?.let { try { wm.removeView(it) } catch (_: Exception) {} }
        box = null
        params = null
    }

    private fun create(): Boolean {
        val metrics = service.resources.displayMetrics
        val maxText = minOf(metrics.widthPixels - dp(180f), dp(220f))
        val b = LinearLayout(service).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14f), dp(8f), dp(8f), dp(8f))
            background = Style.rounded(service, 0xF2131929.toInt(), 999f, 0x66FFB547)
            elevation = dp(10f).toFloat()
        }
        light = Style.dot(service, Style.LAMP, 10f)
        b.addView(light)
        val texts = LinearLayout(service).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(10f) }
        }
        stateView = TextView(service).apply {
            setTextColor(Style.TEXT)
            textSize = 13f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            maxLines = 1
            maxWidth = maxText
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        lineView = TextView(service).apply {
            setTextColor(Style.MUTED)
            textSize = 12f
            maxLines = 2
            maxWidth = maxText
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        texts.addView(stateView)
        texts.addView(lineView)
        b.addView(texts)
        muteButton = Style.iconButton(service, R.drawable.ic_mic, 36f, false) { onMute() }.apply {
            (layoutParams as LinearLayout.LayoutParams).marginEnd = dp(6f)
            visibility = View.GONE
        }
        b.addView(muteButton)
        talkButton = Style.iconButton(service, R.drawable.ic_mic, 40f, true) { onTalk() }
        b.addView(talkButton)
        b.addView(Style.iconButton(service, R.drawable.ic_chat, 36f, false) { onFaro() }.apply {
            (layoutParams as LinearLayout.LayoutParams).marginStart = dp(6f)
        })
        b.addView(Style.iconButton(service, R.drawable.ic_close, 36f, false) { onClose() }.apply {
            (layoutParams as LinearLayout.LayoutParams).marginStart = dp(6f)
        })

        val p = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            val saved = Prefs.bubbleAt(service)
            x = saved?.first ?: dp(12f)
            y = saved?.second ?: (metrics.heightPixels * 0.62f).toInt()
        }

        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        var moved = false
        b.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> { downX = event.rawX; downY = event.rawY; startX = p.x; startY = p.y; moved = false }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downX
                    val dy = event.rawY - downY
                    if (!moved && Math.abs(dx) + Math.abs(dy) > dp(8f)) moved = true
                    if (moved) {
                        p.x = (startX + dx).toInt().coerceIn(0, maxOf(0, metrics.widthPixels - b.width))
                        p.y = (startY + dy).toInt().coerceIn(0, maxOf(0, metrics.heightPixels - b.height))
                        try { wm.updateViewLayout(b, p) } catch (_: Exception) {}
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (moved) Prefs.setBubbleAt(service, p.x, p.y)
            }
            true
        }
        return try {
            wm.addView(b, p)
            box = b
            params = p
            true
        } catch (e: Exception) {
            false
        }
    }
}
