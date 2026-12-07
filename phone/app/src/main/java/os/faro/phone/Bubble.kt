package os.faro.phone

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.os.SystemClock
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/**
 * The agent on top of the phone's screens: its picture in a circle, with its state shown around
 * it as in Faro (a soft breathing ring while it listens, ripples while it speaks, a turning arc
 * while it works, red when something went wrong). Round buttons sit in an arc beside it (talk or
 * hang up, mute, close) and its words show in a caption under or over it. Touching the picture
 * opens the chat in Faro; holding it starts or ends a call; it can be dragged anywhere.
 *
 * Each piece is a window of its own, so the empty space between them lets touches through to the
 * app underneath. Everything is big enough to hit easily (48 dp and up), named for TalkBack, and
 * still when the phone's animations are off.
 */
class Bubble(private val service: FaroAccessibilityService, private val onTalk: () -> Unit, private val onMute: () -> Unit, private val onFaro: () -> Unit, private val onClose: () -> Unit) {

    private val wm = service.getSystemService(WindowManager::class.java)
    private var orb: OrbView? = null
    private var orbParams: WindowManager.LayoutParams? = null
    private val buttons = mutableListOf<Pair<View, WindowManager.LayoutParams>>()
    private var caption: LinearLayout? = null
    private var captionParams: WindowManager.LayoutParams? = null
    private lateinit var stateView: TextView
    private lateinit var lineView: TextView
    private lateinit var talkButton: ImageView
    private lateinit var muteButton: ImageView
    private lateinit var closeButton: ImageView
    private var talking = false
    private var hasCaption = false
    private var touchable = true

    val shown: Boolean get() = orb != null

    private fun dp(v: Float) = Style.dp(service, v)
    private val agent: String get() = Prefs.agent(service) ?: service.getString(R.string.agent_default)

    /** `state` may start with an emoji naming the moment (🎤 💭 🔊 ⚙️ ⚠️ 🔇): it becomes the orb's effect. */
    fun show(state: String, line: String?, talking: Boolean) {
        // The bubble must never take the phone's control down with it.
        try {
            showNow(state, line, talking)
        } catch (e: Exception) {
            android.util.Log.e("FaroBubble", "show failed", e)
            remove()
        }
    }

    private fun showNow(state: String, line: String?, talking: Boolean) {
        if (!Prefs.bubble(service)) return
        if (orb == null && !create()) return
        val (mood, text) = when {
            state.startsWith("🎤") -> Mood.LISTEN to state.removePrefix("🎤")
            state.startsWith("💭") -> Mood.THINK to state.removePrefix("💭")
            state.startsWith("🔊") -> Mood.SPEAK to state.removePrefix("🔊")
            state.startsWith("⚙️") -> Mood.WORK to state.removePrefix("⚙️")
            state.startsWith("⚠️") -> Mood.ALERT to state.removePrefix("⚠️")
            state.startsWith("🔇") -> Mood.MUTED to state.removePrefix("🔇")
            talking -> Mood.LISTEN to state
            else -> Mood.IDLE to state
        }
        this.talking = talking
        orb?.mood = if (talking && Conversation.muted && mood == Mood.LISTEN) Mood.MUTED else mood
        orb?.contentDescription = service.getString(R.string.orb_describe, agent, text.trim())
        stateView.text = text.trim()
        lineView.text = line.orEmpty()
        lineView.visibility = if (line.isNullOrBlank()) View.GONE else View.VISIBLE
        hasCaption = text.isNotBlank() || !line.isNullOrBlank()
        talkButton.setImageResource(if (talking) R.drawable.ic_stop else R.drawable.ic_mic)
        talkButton.contentDescription = service.getString(if (talking) R.string.conv_end_with else R.string.orb_talk, agent)
        muteButton.setImageResource(if (Conversation.muted) R.drawable.ic_mic_off else R.drawable.ic_mic)
        muteButton.contentDescription = service.getString(if (Conversation.muted) R.string.conv_unmute else R.string.conv_mute)
        layout()
    }

    /** While the agent taps or swipes, its touches go through the orb and its buttons to the app underneath. */
    fun passThrough(on: Boolean) {
        if (touchable == !on) return
        touchable = !on
        forEachWindow { view, p ->
            // The caption never takes touches.
            if (view === caption) return@forEachWindow
            p.flags = if (on) p.flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE else p.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE.inv()
            update(view, p)
        }
    }

    fun remove() {
        forEachWindow { view, _ -> try { wm.removeView(view) } catch (_: Exception) {} }
        orb?.stop()
        orb = null
        orbParams = null
        caption = null
        captionParams = null
        buttons.clear()
    }

    private fun forEachWindow(action: (View, WindowManager.LayoutParams) -> Unit) {
        orb?.let { o -> orbParams?.let { action(o, it) } }
        for ((v, p) in buttons) action(v, p)
        caption?.let { c -> captionParams?.let { action(c, it) } }
    }

    private fun overlay(): WindowManager.LayoutParams = WindowManager.LayoutParams(
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
        PixelFormat.TRANSLUCENT
    ).apply { gravity = Gravity.TOP or Gravity.START }

    private fun update(view: View, p: WindowManager.LayoutParams) {
        try { wm.updateViewLayout(view, p) } catch (_: Exception) {}
    }

    private fun create(): Boolean = try {
        createNow()
    } catch (e: Exception) {
        android.util.Log.e("FaroBubble", "create failed", e)
        remove()
        false
    }

    private fun createNow(): Boolean {
        val metrics = service.resources.displayMetrics
        val o = OrbView(service, avatar())
        val p = overlay().apply {
            val saved = Prefs.bubbleAt(service)
            x = (saved?.first ?: dp(12f)).coerceIn(0, maxOf(0, metrics.widthPixels - o.sizePx))
            y = (saved?.second ?: (metrics.heightPixels * 0.62f).toInt()).coerceIn(0, maxOf(0, metrics.heightPixels - o.sizePx))
        }
        // Touch: open the chat. Hold: start or end a call. Drag: move it (the buttons and caption follow).
        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        var moved = false
        var held = false
        val hold = Runnable {
            held = true
            o.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            onTalk()
        }
        o.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.rawX; downY = event.rawY; startX = p.x; startY = p.y; moved = false; held = false
                    o.held = true
                    o.postDelayed(hold, 600)
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downX
                    val dy = event.rawY - downY
                    if (!moved && abs(dx) + abs(dy) > dp(10f)) {
                        moved = true
                        o.removeCallbacks(hold)
                    }
                    if (moved) {
                        p.x = (startX + dx).toInt().coerceIn(0, maxOf(0, metrics.widthPixels - o.sizePx))
                        p.y = (startY + dy).toInt().coerceIn(0, maxOf(0, metrics.heightPixels - o.sizePx))
                        update(o, p)
                        layout()
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    o.removeCallbacks(hold)
                    o.held = false
                    if (moved) Prefs.setBubbleAt(service, p.x, p.y)
                    else if (!held && event.actionMasked == MotionEvent.ACTION_UP) {
                        o.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        onFaro()
                    }
                }
            }
            true
        }
        // TalkBack: a double tap opens the chat; the "hold" action calls or hangs up.
        o.accessibilityDelegate = object : View.AccessibilityDelegate() {
            override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
                super.onInitializeAccessibilityNodeInfo(host, info)
                info.addAction(AccessibilityNodeInfo.AccessibilityAction(AccessibilityNodeInfo.ACTION_CLICK, service.getString(R.string.orb_open_chat, agent)))
                info.addAction(AccessibilityNodeInfo.AccessibilityAction(AccessibilityNodeInfo.ACTION_LONG_CLICK, service.getString(if (talking) R.string.conv_end_with else R.string.orb_talk, agent)))
            }

            override fun performAccessibilityAction(host: View, action: Int, args: android.os.Bundle?): Boolean = when (action) {
                AccessibilityNodeInfo.ACTION_CLICK -> { onFaro(); true }
                AccessibilityNodeInfo.ACTION_LONG_CLICK -> { onTalk(); true }
                else -> super.performAccessibilityAction(host, action, args)
            }
        }

        talkButton = Style.iconButton(service, R.drawable.ic_mic, 54f, true) { onTalk() }
        muteButton = Style.iconButton(service, R.drawable.ic_mic, 48f, false) { onMute() }
        closeButton = Style.iconButton(service, R.drawable.ic_close, 48f, false) { onClose() }.apply {
            contentDescription = service.getString(R.string.orb_close)
        }
        for (b in listOf(talkButton, muteButton, closeButton)) b.elevation = dp(8f).toFloat()

        val c = LinearLayout(service).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14f), dp(10f), dp(14f), dp(10f))
            background = Style.rounded(service, 0xF2131929.toInt(), 18f, 0x66FFB547)
            elevation = dp(10f).toFloat()
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        val maxText = minOf(metrics.widthPixels - dp(48f), dp(280f))
        stateView = TextView(service).apply {
            setTextColor(Style.TEXT)
            textSize = 15f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            maxLines = 1
            maxWidth = maxText
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        lineView = TextView(service).apply {
            setTextColor(0xFFD4DAE8.toInt())
            textSize = 14f
            maxLines = 3
            maxWidth = maxText
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        c.addView(stateView)
        c.addView(lineView)
        // The caption only shows; touches go through it.
        val cp = overlay().apply { flags = flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE }

        return try {
            wm.addView(o, p)
            orb = o
            orbParams = p
            for (b in listOf(talkButton, muteButton, closeButton)) {
                val bp = overlay()
                wm.addView(b, bp)
                buttons += b to bp
            }
            wm.addView(c, cp)
            caption = c
            captionParams = cp
            o.start()
            true
        } catch (e: Exception) {
            remove()
            false
        }
    }

    /** The buttons in an arc on the side of the orb that faces the middle of the screen; the caption above or below. */
    private fun layout() {
        val o = orb ?: return
        val p = orbParams ?: return
        val metrics = service.resources.displayMetrics
        val w = metrics.widthPixels
        val h = metrics.heightPixels
        val cx = p.x + o.sizePx / 2
        val cy = p.y + o.sizePx / 2
        val toRight = cx < w / 2
        val shownButtons = buildList {
            if (talking) add(muteButton)
            add(talkButton)
            add(closeButton)
        }
        muteButton.visibility = if (talking) View.VISIBLE else View.GONE
        val radius = o.sizePx / 2 + dp(34f)
        val spread = if (shownButtons.size == 3) 58.0 else 34.0
        // Near the top or bottom the arc turns so every button stays on screen.
        val tilt = when {
            cy < radius + dp(30f) -> 30.0
            cy > h - radius - dp(30f) -> -30.0
            else -> 0.0
        }
        shownButtons.forEachIndexed { i, b ->
            val bp = buttons.first { it.first === b }.second
            val size = dp(if (b === talkButton) 54f else 48f)
            val offset = if (shownButtons.size == 1) 0.0 else -spread + i * (2 * spread / (shownButtons.size - 1))
            val angle = (offset + tilt) * PI / 180
            val dx = cos(angle) * radius * (if (toRight) 1 else -1)
            val dy = sin(angle) * radius
            bp.width = size
            bp.height = size
            bp.x = (cx + dx - size / 2).toInt().coerceIn(0, w - size)
            bp.y = (cy + dy - size / 2).toInt().coerceIn(0, h - size)
            update(b, bp)
        }
        val c = caption ?: return
        val cp = captionParams ?: return
        c.visibility = if (hasCaption) View.VISIBLE else View.GONE
        if (!hasCaption) return
        c.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.AT_MOST), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.AT_MOST))
        val below = cy < h / 2
        val gap = radius + dp(30f)
        cp.x = (cx - c.measuredWidth / 2).coerceIn(dp(8f), maxOf(dp(8f), w - c.measuredWidth - dp(8f)))
        cp.y = (if (below) cy + gap else cy - gap - c.measuredHeight).coerceIn(0, maxOf(0, h - c.measuredHeight))
        update(c, cp)
    }

    /** The agent's picture (the app's icon, which Faro makes from it), or Faro's light without one. */
    private fun avatar(): Bitmap? = try {
        val drawable = service.getDrawable(R.drawable.ic_launcher_fg) ?: throw IllegalStateException()
        val size = dp(64f)
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Style.RAISED)
        // The icon keeps a margin round the picture (Android crops it to many shapes): zoom past it.
        val zoom = (size * 0.2f).toInt()
        drawable.setBounds(-zoom / 2, -zoom / 2, size + zoom / 2, size + zoom / 2)
        drawable.draw(canvas)
        bitmap
    } catch (_: Exception) {
        null
    }

    enum class Mood { IDLE, LISTEN, THINK, SPEAK, WORK, MUTED, ALERT }

    /** The round picture and its state effects, drawn by hand (still when the phone's animations are off). */
    private class OrbView(c: Context, picture: Bitmap?) : View(c) {
        val sizePx = Style.dp(c, 104f)
        private val face = Style.dp(c, 64f).toFloat()
        private val dpx = Style.dp(c, 1f).toFloat()
        private val facePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            if (picture != null) shader = BitmapShader(picture, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP) else color = Style.LAMP
        }
        private val hasPicture = picture != null
        private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
        private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
        private val letter = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Style.ON_LAMP
            textAlign = Paint.Align.CENTER
            typeface = Typeface.DEFAULT_BOLD
            textSize = Style.dp(c, 28f).toFloat()
        }
        private val badge = c.getDrawable(R.drawable.ic_mic_off)?.mutate()
        private val name = (Prefs.agent(c) ?: c.getString(R.string.agent_default)).take(1).uppercase()
        private var running = false
        var held = false
            set(v) { field = v; invalidate() }
        var mood = Mood.IDLE
            set(v) { if (field != v) { field = v; invalidate() } }

        init {
            isClickable = true
            isFocusable = true
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        }

        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) = setMeasuredDimension(sizePx, sizePx)

        fun start() {
            running = true
            postInvalidateOnAnimation()
        }

        fun stop() {
            running = false
        }

        override fun onDraw(canvas: Canvas) {
            try {
                paintOrb(canvas, width / 2f, height / 2f)
            } catch (_: Exception) {
                running = false
            }
        }

        private fun paintOrb(canvas: Canvas, cx: Float, cy: Float) {
            val r = face / 2
            val moving = ValueAnimator.areAnimatorsEnabled()
            val t = if (moving) (SystemClock.uptimeMillis() % 100_000L) / 1000f else 0f
            val breathe = if (moving) 0.5f + 0.5f * sin(t * 2.6f) else 1f
            // A soft shadow disc so it stands apart from any screen behind it.
            fill.color = 0x55000000
            canvas.drawCircle(cx, cy + dpx * 2, r + dpx * 6, fill)
            fill.color = 0xF2131929.toInt()
            canvas.drawCircle(cx, cy, r + dpx * 5, fill)
            when (mood) {
                Mood.SPEAK -> {
                    // Ripples going out from the picture.
                    ring.color = Style.EMBER
                    ring.strokeWidth = dpx * 3
                    for (k in 0 until 3) {
                        val phase = if (moving) ((t * 0.9f + k / 3f) % 1f) else k / 3f
                        ring.alpha = ((1f - phase) * 220).toInt()
                        canvas.drawCircle(cx, cy, r + dpx * 6 + phase * dpx * 14, ring)
                    }
                }
                Mood.WORK -> {
                    ring.color = Style.LAMP
                    ring.alpha = 70
                    ring.strokeWidth = dpx * 4
                    canvas.drawCircle(cx, cy, r + dpx * 8, ring)
                    ring.alpha = 255
                    val box = RectF(cx - r - dpx * 8, cy - r - dpx * 8, cx + r + dpx * 8, cy + r + dpx * 8)
                    canvas.drawArc(box, (t * 240f) % 360f, 110f, false, ring)
                }
                Mood.LISTEN -> {
                    ring.color = Style.LAMP
                    ring.strokeWidth = dpx * 4
                    ring.alpha = (120 + 135 * breathe).toInt()
                    canvas.drawCircle(cx, cy, r + dpx * 7 + breathe * dpx * 3, ring)
                }
                Mood.THINK -> {
                    ring.color = Style.LAMP_HOT
                    ring.strokeWidth = dpx * 3
                    ring.alpha = (60 + 120 * breathe).toInt()
                    canvas.drawCircle(cx, cy, r + dpx * 7, ring)
                    // Three dots turning slowly round it.
                    fill.color = Style.LAMP
                    for (k in 0 until 3) {
                        val a = (t * 1.6f + k * 2.0944f)
                        canvas.drawCircle(cx + cos(a) * (r + dpx * 7), cy + sin(a) * (r + dpx * 7), dpx * 3, fill)
                    }
                }
                Mood.ALERT -> {
                    ring.color = Style.DANGER
                    ring.strokeWidth = dpx * 4
                    ring.alpha = (150 + 105 * breathe).toInt()
                    canvas.drawCircle(cx, cy, r + dpx * 7, ring)
                }
                Mood.MUTED -> {
                    ring.color = Style.MUTED
                    ring.strokeWidth = dpx * 3
                    ring.alpha = 200
                    canvas.drawCircle(cx, cy, r + dpx * 7, ring)
                }
                Mood.IDLE -> {
                    ring.color = Style.LAMP
                    ring.strokeWidth = dpx * 2
                    ring.alpha = 140
                    canvas.drawCircle(cx, cy, r + dpx * 6, ring)
                }
            }
            // The picture.
            canvas.save()
            val scale = if (held) 0.94f else 1f
            canvas.scale(scale, scale, cx, cy)
            canvas.translate(cx - r, cy - r)
            canvas.drawCircle(r, r, r, facePaint)
            if (!hasPicture) canvas.drawText(name, r, r - (letter.descent() + letter.ascent()) / 2, letter)
            canvas.restore()
            if (mood == Mood.MUTED && badge != null) {
                val s = (dpx * 24).toInt()
                val bx = (cx + r * 0.72f - s / 2).toInt()
                val by = (cy + r * 0.72f - s / 2).toInt()
                fill.color = Style.DANGER
                canvas.drawCircle(bx + s / 2f, by + s / 2f, s / 2f + dpx * 2, fill)
                badge.setTint(0xFFFFFFFF.toInt())
                badge.setBounds(bx + s / 6, by + s / 6, bx + s - s / 6, by + s - s / 6)
                badge.draw(canvas)
            }
            if (running && moving && mood != Mood.IDLE && mood != Mood.MUTED) postInvalidateOnAnimation()
        }

        override fun onAttachedToWindow() {
            super.onAttachedToWindow()
            if (running) postInvalidateOnAnimation()
        }
    }
}
