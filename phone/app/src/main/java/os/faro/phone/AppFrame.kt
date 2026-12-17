package os.faro.phone

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.WindowManager

/**
 * An app opened from the Companion (WhatsApp, YouTube…) shows inside a soft glowing frame, like a
 * little TV on the Companion's sky, with the agent's face resting at the bottom edge. The frame is
 * drawn over the app's edges only and lets every touch through: the app works as always. It goes
 * away when Faro or the home screen comes back.
 */
class AppFrame(private val service: AccessibilityService) {
    private val wm = service.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private var view: FrameView? = null

    /** The app the frame is around. */
    var around: String? = null
        private set

    fun show(pkg: String) {
        around = pkg
        if (view != null) return
        val frame = FrameView(service)
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            if (android.os.Build.VERSION.SDK_INT >= 28) layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        try {
            wm.addView(frame, params)
            view = frame
        } catch (e: Exception) {
            android.util.Log.e("FaroFrame", "frame failed", e)
        }
    }

    fun hide() {
        around = null
        val v = view ?: return
        view = null
        try { wm.removeView(v) } catch (_: Exception) {}
    }

    /** The glow along the screen's edges, and the little face resting at the bottom. */
    private class FrameView(context: Context) : View(context) {
        private val dp = context.resources.displayMetrics.density
        private val glow = Color.rgb(0x7f, 0xd3, 0xff)
        private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
        private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
        private val rect = RectF()
        private val born = SystemClock.uptimeMillis()
        private var blinkAt = born + 2500

        init {
            alpha = 0f
            animate().alpha(1f).setDuration(450).start()
        }

        override fun onDraw(canvas: Canvas) {
            val w = width.toFloat()
            val h = height.toFloat()
            val radius = 34 * dp
            // The glow: a few soft strokes, brightest at the edge, fading inwards.
            for (i in 0 until 7) {
                val inset = i * 2.4f * dp
                line.strokeWidth = 3 * dp
                line.color = Color.argb((150 - i * 20).coerceAtLeast(10), Color.red(glow), Color.green(glow), Color.blue(glow))
                rect.set(inset, inset, w - inset, h - inset)
                canvas.drawRoundRect(rect, radius, radius, line)
            }
            // The face, small, at the bottom edge (over the gesture bar, where apps draw nothing).
            val now = SystemClock.uptimeMillis()
            if (now > blinkAt + 160) blinkAt = now + 2500 + (Math.random() * 3500).toLong()
            val closed = now in blinkAt..(blinkAt + 160)
            val cx = w / 2
            val cy = h - 15 * dp
            fill.color = Color.argb(150, 6, 19, 34)
            rect.set(cx - 30 * dp, cy - 11 * dp, cx + 30 * dp, cy + 11 * dp)
            canvas.drawRoundRect(rect, 11 * dp, 11 * dp, fill)
            fill.color = glow
            for (side in listOf(-1f, 1f)) {
                val ex = cx + side * 9 * dp
                val eh = if (closed) 1.2f * dp else 7 * dp
                rect.set(ex - 3.4f * dp, cy - 3 * dp - eh / 2, ex + 3.4f * dp, cy - 3 * dp + eh / 2)
                canvas.drawRoundRect(rect, 2.4f * dp, 2.4f * dp, fill)
            }
            line.color = glow
            line.strokeWidth = 1.8f * dp
            line.strokeCap = Paint.Cap.ROUND
            rect.set(cx - 5 * dp, cy + 0.5f * dp, cx + 5 * dp, cy + 6.5f * dp)
            canvas.drawArc(rect, 20f, 140f, false, line)
            // Only the face changes (a blink now and then): redrawn a few times a second.
            postInvalidateDelayed(120, (cx - 32 * dp).toInt(), (cy - 14 * dp).toInt(), (cx + 32 * dp).toInt(), (cy + 14 * dp).toInt())
        }
    }
}
