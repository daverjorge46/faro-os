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
 * The agent on top of the phone's screens: one round bubble with a lamp-coloured border holding
 * everything: what it is doing at the top, its picture in the middle with its state shown around
 * it as in Faro (a breathing ring while it listens, dots while it thinks, a turning arc while it
 * works, ripples while it speaks, red on a problem), and big round buttons round it (talk or hang
 * up, mute, close). Its last words show in a card just under (or over) the circle. Touching the
 * picture opens the chat in Faro; holding it starts or ends a call; the circle can be dragged.
 * Everything is big enough to hit easily (48 dp and up), named for TalkBack, and still when the
 * phone's animations are off.
 */
class Bubble(private val service: FaroAccessibilityService, private val onTalk: () -> Unit, private val onMute: () -> Unit, private val onFaro: () -> Unit, private val onClose: () -> Unit, private val onStopHands: () -> Unit) {

    private val wm = service.getSystemService(WindowManager::class.java)
    /** The round bubble: a bordered disc with the agent in the middle and its buttons round it. */
    private var disc: android.widget.FrameLayout? = null
    private var discParams: WindowManager.LayoutParams? = null
    private var orb: OrbView? = null
    private var caption: LinearLayout? = null
    private var captionParams: WindowManager.LayoutParams? = null
    private lateinit var stateView: TextView
    private lateinit var lineView: TextView
    private lateinit var talkButton: ImageView
    private lateinit var muteButton: ImageView
    private lateinit var closeButton: ImageView
    /** Stop, in the close button's place, while the phone's hands are doing a task. */
    private lateinit var stopButton: ImageView
    private var handsBusy = false
    private var talking = false
    private var hasCaption = false
    private var touchable = true
    /** Dragged onto the ✕ during a call: hidden until that call ends (the call goes on). */
    private var hiddenForCall = false
    /** The ✕ at the bottom of the screen, shown while the bubble is dragged. */
    private var dismissTarget: ImageView? = null

    val shown: Boolean get() = disc != null

    private fun dp(v: Float) = Style.dp(service, v)
    private val agent: String get() = Prefs.agent(service) ?: service.getString(R.string.agent_default)

    /** `state` may start with an emoji naming the moment (🎤 💭 🔊 ⚙️ ⚠️ 🔇): it becomes the orb's effect. */
    private val mainHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private fun onMain(): Boolean = android.os.Looper.myLooper() == android.os.Looper.getMainLooper()

    fun show(state: String, line: String?, talking: Boolean) {
        if (!onMain()) { mainHandler.post { show(state, line, talking) }; return }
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
        if (!talking) hiddenForCall = false
        if (hiddenForCall) return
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
        // Muted shows whatever the agent is doing (only a problem shows over it): the owner must see it.
        val muted = talking && Conversation.muted
        orb?.mood = if (muted && mood != Mood.ALERT && mood != Mood.SPEAK && mood != Mood.WORK) Mood.MUTED else mood
        orb?.mutedBadge = muted
        orb?.contentDescription = service.getString(R.string.orb_describe, agent, text.trim())
        stateView.text = text.trim()
        lineView.text = line.orEmpty()
        lineView.visibility = if (line.isNullOrBlank()) View.GONE else View.VISIBLE
        hasCaption = !line.isNullOrBlank()
        talkButton.setImageResource(if (talking) R.drawable.ic_call_end else R.drawable.ic_mic)
        talkButton.contentDescription = service.getString(if (talking) R.string.conv_end_with else R.string.orb_talk, agent)
        muteButton.setImageResource(if (Conversation.muted) R.drawable.ic_mic_off else R.drawable.ic_mic)
        muteButton.contentDescription = service.getString(if (Conversation.muted) R.string.conv_unmute else R.string.conv_mute)
        layout()
    }

    /** While the agent taps or swipes, its touches go through the bubble to the app underneath. */
    /** The phone's hands started or finished a task: Stop shows (or goes) in the close button's place. */
    fun setHandsBusy(on: Boolean) {
        if (!onMain()) { mainHandler.post { setHandsBusy(on) }; return }
        if (handsBusy == on) return
        handsBusy = on
        try {
            if (disc != null) layout()
        } catch (_: Exception) {}
    }

    fun passThrough(on: Boolean) {
        if (!onMain()) { mainHandler.post { passThrough(on) }; return }
        if (touchable == !on) return
        touchable = !on
        val d = disc ?: return
        val p = discParams ?: return
        p.flags = if (on) p.flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE else p.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE.inv()
        update(d, p)
    }

    /**
     * Dragged onto the ✕: out of the way. In a call the call goes on and the bubble stays hidden
     * until it ends; with no call it is simply closed.
     */
    private fun dismiss() {
        if (talking) {
            hiddenForCall = true
            remove()
            android.widget.Toast.makeText(service, service.getString(R.string.bubble_hidden, agent), android.widget.Toast.LENGTH_LONG).show()
        } else onClose()
    }

    private fun showDismissTarget() {
        if (dismissTarget != null) return
        val sizePx = dp(64f)
        val target = ImageView(service).apply {
            setImageResource(R.drawable.ic_close)
            imageTintList = android.content.res.ColorStateList.valueOf(0xFFFFFFFF.toInt())
            setPadding(dp(18f), dp(18f), dp(18f), dp(18f))
            background = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.OVAL
                setColor(0xE6131929.toInt())
                setStroke(dp(2f), 0xFFFF6B6B.toInt())
            }
            contentDescription = service.getString(R.string.bubble_drop_here)
        }
        val metrics = service.resources.displayMetrics
        val tp = overlay().apply {
            flags = flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
            width = sizePx
            height = sizePx
            x = (metrics.widthPixels - sizePx) / 2
            y = metrics.heightPixels - sizePx - dp(56f)
        }
        try {
            wm.addView(target, tp)
            dismissTarget = target
        } catch (_: Exception) {}
    }

    private fun markDismissTarget(over: Boolean) {
        val t = dismissTarget ?: return
        val scale = if (over) 1.25f else 1f
        if (t.scaleX != scale) t.animate().scaleX(scale).scaleY(scale).setDuration(120).start()
    }

    private fun hideDismissTarget() {
        dismissTarget?.let { try { wm.removeView(it) } catch (_: Exception) {} }
        dismissTarget = null
    }

    /** Whether the bubble's centre is over the ✕ (bottom centre of the screen). */
    private fun overDismissTarget(p: WindowManager.LayoutParams): Boolean {
        if (dismissTarget == null) return false
        val metrics = service.resources.displayMetrics
        val cx = p.x + discSize / 2f
        val cy = p.y + discSize / 2f
        val tx = metrics.widthPixels / 2f
        val ty = metrics.heightPixels - dp(56f) - dp(32f)
        val reach = dp(90f)
        return (cx - tx) * (cx - tx) + (cy - ty) * (cy - ty) < reach * reach
    }

    fun remove() {
        if (!onMain()) { mainHandler.post { remove() }; return }
        hideDismissTarget()
        disc?.let { try { wm.removeView(it) } catch (_: Exception) {} }
        caption?.let { try { wm.removeView(it) } catch (_: Exception) {} }
        orb?.stop()
        orb = null
        disc = null
        discParams = null
        caption = null
        captionParams = null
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

    private val discSize get() = dp(DISC_DP)

    private fun createNow(): Boolean {
        // Only one bubble on screen, ever: one left over by an earlier start of the service goes.
        live?.takeIf { it !== this }?.remove()
        live = this
        if (disc != null) remove()
        val metrics = service.resources.displayMetrics
        val size = discSize
        val d = android.widget.FrameLayout(service).apply {
            // One closed circle with a lamp-coloured border holds everything, so it reads as one
            // thing above any screen.
            background = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.OVAL
                setColor(0xF0131929.toInt())
                setStroke(dp(3f), Style.LAMP)
            }
            elevation = dp(12f).toFloat()
            clipChildren = false
        }
        val p = overlay().apply {
            width = size
            height = size
            val saved = Prefs.bubbleAt(service)
            x = (saved?.first ?: dp(12f)).coerceIn(0, maxOf(0, metrics.widthPixels - size))
            y = (saved?.second ?: (metrics.heightPixels * 0.55f).toInt()).coerceIn(0, maxOf(0, metrics.heightPixels - size))
        }
        val o = OrbView(service, avatar())
        d.addView(o, android.widget.FrameLayout.LayoutParams(o.sizePx, o.sizePx, Gravity.CENTER))
        // What it is doing, at the top inside the circle.
        stateView = TextView(service).apply {
            setTextColor(Style.TEXT)
            textSize = 13f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            maxLines = 1
            gravity = Gravity.CENTER
            ellipsize = android.text.TextUtils.TruncateAt.END
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        d.addView(stateView, android.widget.FrameLayout.LayoutParams(dp(150f), android.widget.FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply { topMargin = dp(26f) })

        talkButton = Style.iconButton(service, R.drawable.ic_mic, TALK_DP, true) { onTalk() }
        muteButton = Style.iconButton(service, R.drawable.ic_mic, BUTTON_DP, false) { onMute() }
        closeButton = Style.iconButton(service, R.drawable.ic_close, BUTTON_DP, false) { onClose() }.apply {
            contentDescription = service.getString(R.string.orb_close)
        }
        stopButton = Style.iconButton(service, R.drawable.ic_stop, BUTTON_DP, true) { onStopHands() }.apply {
            contentDescription = service.getString(R.string.hands_stop)
        }
        for (b in listOf(talkButton, muteButton, closeButton, stopButton)) {
            val s = dp(if (b === talkButton) TALK_DP else BUTTON_DP)
            d.addView(b, android.widget.FrameLayout.LayoutParams(s, s, Gravity.TOP or Gravity.START))
        }

        // Touch the agent: open the chat. Hold: start or end a call. Drag the bubble anywhere.
        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        var moved = false
        var longPressed = false
        val hold = Runnable {
            longPressed = true
            o.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            onTalk()
        }
        val drag = View.OnTouchListener { _, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = event.rawX; downY = event.rawY; startX = p.x; startY = p.y; moved = false; longPressed = false
                    o.held = true
                    o.postDelayed(hold, 600)
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downX
                    val dy = event.rawY - downY
                    if (!moved && abs(dx) + abs(dy) > dp(10f)) {
                        moved = true
                        o.held = false
                        o.removeCallbacks(hold)
                        showDismissTarget()
                    }
                    if (moved) {
                        p.x = (startX + dx).toInt().coerceIn(0, maxOf(0, metrics.widthPixels - size))
                        p.y = (startY + dy).toInt().coerceIn(0, maxOf(0, metrics.heightPixels - size))
                        update(d, p)
                        placeCaption()
                        markDismissTarget(overDismissTarget(p))
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    o.removeCallbacks(hold)
                    o.held = false
                    val dropped = moved && overDismissTarget(p)
                    hideDismissTarget()
                    if (dropped) {
                        o.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                        dismiss()
                    } else if (moved) Prefs.setBubbleAt(service, p.x, p.y)
                    else if (!longPressed && event.actionMasked == MotionEvent.ACTION_UP) {
                        o.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        onFaro()
                    }
                }
            }
            true
        }
        o.setOnTouchListener(drag)
        d.setOnTouchListener(drag)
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

        val c = LinearLayout(service).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14f), dp(10f), dp(14f), dp(10f))
            background = Style.rounded(service, 0xF2131929.toInt(), 18f, Style.LAMP)
            elevation = dp(10f).toFloat()
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        val maxText = minOf(metrics.widthPixels - dp(48f), dp(280f))
        lineView = TextView(service).apply {
            setTextColor(0xFFD4DAE8.toInt())
            textSize = 14f
            maxLines = 3
            maxWidth = maxText
            ellipsize = android.text.TextUtils.TruncateAt.END
        }
        c.addView(lineView)
        // The caption only shows; touches go through it.
        val cp = overlay().apply { flags = flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE }

        wm.addView(d, p)
        disc = d
        discParams = p
        orb = o
        wm.addView(c, cp)
        caption = c
        captionParams = cp
        o.start()
        return true
    }

    /** The buttons round the agent inside the circle: talk at the bottom, mute and close either side. */
    private fun layout() {
        val d = disc ?: return
        val size = discSize
        val c = size / 2f
        val radius = dp(RING_DP).toFloat()
        // Few buttons, each with one meaning: talk or hang up in the middle; in a call, mute; when
        // the agent is doing a task on the phone, stop that task; otherwise, close the bubble.
        // (Hanging up already ends the call: no close button beside it.)
        muteButton.visibility = if (talking) View.VISIBLE else View.GONE
        stopButton.visibility = if (handsBusy) View.VISIBLE else View.GONE
        closeButton.visibility = if (!handsBusy && !talking) View.VISIBLE else View.GONE
        val corner = when {
            handsBusy -> stopButton
            !talking -> closeButton
            else -> null
        }
        // The state is at the top: the buttons take the lower half, talk in the middle.
        val places = listOfNotNull(talkButton to 90.0, if (talking) muteButton to 150.0 else null, corner?.let { it to 30.0 })
        for ((b, degrees) in places) {
            val lp = b.layoutParams as android.widget.FrameLayout.LayoutParams
            val a = degrees * PI / 180
            lp.leftMargin = (c + cos(a) * radius - lp.width / 2f).toInt()
            lp.topMargin = (c + sin(a) * radius - lp.height / 2f).toInt()
            b.layoutParams = lp
        }
        d.requestLayout()
        placeCaption()
    }

    /** The caption under the circle (over it when the circle is low on the screen). */
    private fun placeCaption() {
        val p = discParams ?: return
        val c = caption ?: return
        val cp = captionParams ?: return
        c.visibility = if (hasCaption) View.VISIBLE else View.GONE
        if (!hasCaption) return
        val metrics = service.resources.displayMetrics
        val w = metrics.widthPixels
        val h = metrics.heightPixels
        val size = discSize
        c.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.AT_MOST), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.AT_MOST))
        val cx = p.x + size / 2
        val below = p.y + size / 2 < h / 2
        cp.x = (cx - c.measuredWidth / 2).coerceIn(dp(8f), maxOf(dp(8f), w - c.measuredWidth - dp(8f)))
        cp.y = (if (below) p.y + size + dp(4f) else p.y - dp(4f) - c.measuredHeight).coerceIn(0, maxOf(0, h - c.measuredHeight))
        update(c, cp)
    }

    private fun avatar(): Bitmap? = Avatar.square(service, dp(64f))

    enum class Mood { IDLE, LISTEN, THINK, SPEAK, WORK, MUTED, ALERT }

    private companion object {
        /** The bubble now on screen (an earlier service start may have left one behind). */
        var live: Bubble? = null
        /** The circle, the ring the buttons sit on, and the buttons (all at least 48 dp to hit). */
        const val DISC_DP = 216f
        const val RING_DP = 76f
        const val BUTTON_DP = 48f
        const val TALK_DP = 54f
    }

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
        /** The muted badge, shown over any state while the microphone is off. */
        var mutedBadge = false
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
            if ((mood == Mood.MUTED || mutedBadge) && badge != null) {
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
