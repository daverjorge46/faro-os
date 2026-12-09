package os.faro.phone

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView

/**
 * What the agent shows the owner on top of any app:
 * - a big yes/no question, before it does something that matters (send, pay, delete...);
 * - a ring around a button, with a caption, to teach the owner where to tap.
 * Large text and large buttons: made for people who are not at ease with phones.
 */
class Guide(private val context: Context) {

    private val wm = context.getSystemService(WindowManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private fun dp(v: Float) = Style.dp(context, v)

    private var askView: View? = null
    private var askAnswer: ((String) -> Unit)? = null
    private var pointView: View? = null
    private var pointAnim: ValueAnimator? = null
    private val hidePoint = Runnable { clearPoint() }

    val asking: Boolean get() = askAnswer != null

    // ---- yes / no ----------------------------------------------------------------------------

    /** Shows the question; `answer` gets "yes", "no" or "timeout", once. */
    fun ask(question: String, yes: String, no: String, timeoutMs: Long, answer: (String) -> Unit) {
        endAsk("no")
        askAnswer = answer
        val card = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            val pad = dp(22f)
            setPadding(pad, pad, pad, pad)
            background = Style.rounded(context, Style.RAISED, 26f, Style.LAMP)
            elevation = dp(12f).toFloat()
        }
        card.addView(TextView(context).apply {
            text = question
            setTextColor(Style.TEXT)
            textSize = 22f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            setLineSpacing(0f, 1.15f)
        })
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(18f) }
        }
        fun big(label: String, primary: Boolean, value: String) = TextView(context).apply {
            text = label
            textSize = 22f
            gravity = Gravity.CENTER
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            setTextColor(if (primary) Style.ON_LAMP else Style.TEXT)
            background = if (primary) Style.lampGradient(context, 999f) else Style.rounded(context, Style.SUNKEN, 999f, Style.LINE)
            minHeight = dp(64f)
            isClickable = true
            setOnClickListener { endAsk(value) }
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                if (primary) marginStart = dp(12f)
            }
        }
        row.addView(big(no, false, "no"))
        row.addView(big(yes, true, "yes"))
        card.addView(row)

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            val margin = dp(14f)
            y = dp(96f)
            width = context.resources.displayMetrics.widthPixels - margin * 2
        }
        try {
            wm.addView(card, params)
            askView = card
        } catch (e: Exception) {
            endAsk("no")
            return
        }
        main.postDelayed({ if (askAnswer === answer) endAsk("timeout") }, timeoutMs)
    }

    /** A spoken answer during a call: "sí", "vale", "yes"... or "no", "cancela". */
    fun answerFromSpeech(heard: String): Boolean {
        if (!asking) return false
        val words = heard.lowercase().replace(Regex("[^\\p{L}\\p{N} ]"), " ").trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.isEmpty() || words.size > 6) return false
        val no = setOf("no", "nope", "cancela", "cancelar", "para", "espera", "stop", "cancel", "wait", "nunca")
        val yes = setOf("sí", "si", "vale", "claro", "dale", "adelante", "hazlo", "ok", "okay", "yes", "yeah", "yep", "sure", "correcto", "confirmo", "envíalo", "enviar")
        return when {
            words.any { it in no } -> { endAsk("no"); true }
            words.any { it in yes } -> { endAsk("yes"); true }
            else -> false
        }
    }

    fun endAsk(value: String) {
        val answer = askAnswer
        askAnswer = null
        askView?.let { try { wm.removeView(it) } catch (_: Exception) {} }
        askView = null
        answer?.invoke(value)
    }

    // ---- "tap here" --------------------------------------------------------------------------

    /** A pulsing ring around `bounds` (screen pixels) and the caption next to it, for a while. */
    fun point(bounds: Rect, caption: String, forMs: Long) {
        clearPoint()
        val metrics = context.resources.displayMetrics
        val view = object : View(context) {
            val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = Style.LAMP; strokeWidth = dp(5f).toFloat() }
            val glow = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = Style.LAMP; strokeWidth = dp(14f).toFloat() }.also { it.setAlpha(90) }
            val bubble = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Style.RAISED }
            val border = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = Style.LAMP; strokeWidth = dp(2f).toFloat() }
            val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Style.TEXT; textSize = dp(20f).toFloat(); typeface = Typeface.DEFAULT_BOLD }
            var pulse = 0f

            override fun onDraw(canvas: Canvas) {
                val loc = IntArray(2).also { getLocationOnScreen(it) }
                val pad = dp(8f) + pulse * dp(8f)
                val r = RectF(bounds.left - pad - loc[0], bounds.top - pad - loc[1], bounds.right + pad - loc[0], bounds.bottom + pad - loc[1])
                val corner = dp(18f).toFloat()
                canvas.drawRoundRect(r, corner, corner, glow)
                canvas.drawRoundRect(r, corner, corner, ring)
                if (caption.isBlank()) return
                // The caption: below the button, or above it when the button is low on the screen.
                val lines = wrap(caption, width - dp(48f).toFloat())
                val lineH = text.textSize * 1.25f
                val boxH = lines.size * lineH + dp(24f)
                val below = r.bottom + dp(16f) + boxH < height
                val top = if (below) r.bottom + dp(16f) else r.top - dp(16f) - boxH
                val box = RectF(dp(16f).toFloat(), top, width - dp(16f).toFloat(), top + boxH)
                canvas.drawRoundRect(box, corner, corner, bubble)
                canvas.drawRoundRect(box, corner, corner, border)
                lines.forEachIndexed { i, line -> canvas.drawText(line, box.left + dp(16f), box.top + dp(12f) + text.textSize + i * lineH, text) }
            }

            fun wrap(s: String, max: Float): List<String> {
                val out = mutableListOf<String>()
                var line = ""
                for (word in s.split(" ")) {
                    val next = if (line.isEmpty()) word else "$line $word"
                    if (text.measureText(next) > max && line.isNotEmpty()) { out += line; line = word } else line = next
                }
                if (line.isNotEmpty()) out += line
                return out.take(4)
            }
        }
        val params = WindowManager.LayoutParams(
            metrics.widthPixels,
            metrics.heightPixels + dp(200f),
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            // The owner taps through it, on the real button.
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply { gravity = Gravity.TOP or Gravity.START }
        try {
            wm.addView(view, params)
            pointView = view
        } catch (e: Exception) {
            return
        }
        pointAnim = ValueAnimator.ofFloat(0f, 1f, 0f).apply {
            duration = 1200
            repeatCount = ValueAnimator.INFINITE
            addUpdateListener { view.pulse = it.animatedValue as Float; view.invalidate() }
            start()
        }
        main.postDelayed(hidePoint, forMs)
    }

    fun clearPoint() {
        main.removeCallbacks(hidePoint)
        pointAnim?.cancel()
        pointAnim = null
        pointView?.let { try { wm.removeView(it) } catch (_: Exception) {} }
        pointView = null
    }

    fun clear() {
        clearPoint()
        endAsk("no")
    }
}
