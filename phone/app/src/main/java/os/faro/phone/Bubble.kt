package os.faro.phone

import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView

/**
 * A small strip that stays put while the agent uses the phone or the owner talks with it.
 * It never hides to get out of the way: while the agent touches the screen it lets the
 * touch through instead, and it can be dragged anywhere.
 */
class Bubble(private val service: FaroAccessibilityService, private val onTalk: () -> Unit, private val onFaro: () -> Unit, private val onClose: () -> Unit) {

    private val wm = service.getSystemService(WindowManager::class.java)
    private var box: LinearLayout? = null
    private var params: WindowManager.LayoutParams? = null
    private lateinit var stateView: TextView
    private lateinit var lineView: TextView
    private lateinit var talkChip: TextView

    val shown: Boolean get() = box != null

    private fun dp(v: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, service.resources.displayMetrics)

    fun show(state: String, line: String?, talking: Boolean) {
        if (!Prefs.bubble(service)) return
        if (box == null && !create()) return
        stateView.text = state
        lineView.text = line.orEmpty()
        lineView.visibility = if (line.isNullOrBlank()) View.GONE else View.VISIBLE
        talkChip.text = service.getString(if (talking) R.string.bubble_end else R.string.bubble_talk)
    }

    /** While the agent taps or swipes, its touches go through the strip to the app underneath. */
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
        val pad = dp(12f).toInt()
        val b = LinearLayout(service).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad + pad / 3, pad * 2 / 3, pad + pad / 3, pad * 2 / 3)
            background = GradientDrawable().apply {
                cornerRadius = dp(22f)
                setColor(0xF20B0F1A.toInt())
                setStroke(dp(1f).toInt(), 0x88FFB547.toInt())
            }
            elevation = dp(10f)
        }
        stateView = TextView(service).apply {
            setTextColor(0xFFFFB547.toInt())
            textSize = 14f
            setTypeface(typeface, Typeface.BOLD)
            maxLines = 1
        }
        lineView = TextView(service).apply {
            setTextColor(0xFFF3F4F6.toInt())
            textSize = 14f
            maxLines = 2
            setPadding(0, dp(2f).toInt(), 0, 0)
        }
        fun chip(label: String, onClick: () -> Unit) = TextView(service).apply {
            this.text = label
            setTextColor(0xFFFFB547.toInt())
            textSize = 14f
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(8f).toInt(), dp(20f).toInt(), dp(2f).toInt())
            setOnClickListener { onClick() }
        }
        talkChip = chip(service.getString(R.string.bubble_talk)) { onTalk() }
        val row = LinearLayout(service).apply { orientation = LinearLayout.HORIZONTAL }
        row.addView(talkChip)
        row.addView(chip(service.getString(R.string.bubble_faro)) { onFaro() })
        row.addView(chip(service.getString(R.string.bubble_hide)) { onClose() })
        b.addView(stateView)
        b.addView(lineView)
        b.addView(row)

        val metrics = service.resources.displayMetrics
        val width = minOf(metrics.widthPixels - dp(24f).toInt(), dp(280f).toInt())
        stateView.maxWidth = width
        lineView.maxWidth = width
        val p = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            val saved = Prefs.bubbleAt(service)
            x = saved?.first ?: (metrics.widthPixels - width - dp(12f).toInt())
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
