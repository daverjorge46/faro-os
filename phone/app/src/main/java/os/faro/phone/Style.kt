package os.faro.phone

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/** Faro OS's look (shell/src/styles.css): lamp orange, soft cards, light or dark like the phone. */
object Style {
    var BG = 0xFF0B0F1A.toInt()
    var RAISED = 0xFF131929.toInt()
    var SUNKEN = 0xFF080B14.toInt()
    var LINE = 0xFF232B40.toInt()
    var TEXT = 0xFFE9EDF6.toInt()
    var MUTED = 0xFF8E98B0.toInt()
    var LAMP = 0xFFFFB547.toInt()
    var LAMP_HOT = 0xFFFFF3D6.toInt()
    var EMBER = 0xFFFF7A59.toInt()
    var ON_LAMP = 0xFF1A1204.toInt()
    var DANGER = 0xFFFF6B6B.toInt()
    var OK = 0xFF56D39B.toInt()
    var dark = true
        private set

    /** Takes the phone's light or dark mode, as Faro itself does. */
    fun follow(c: Context) {
        val night = (c.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES
        dark = night
        if (night) {
            BG = 0xFF0B0F1A.toInt(); RAISED = 0xFF131929.toInt(); SUNKEN = 0xFF080B14.toInt(); LINE = 0xFF232B40.toInt()
            TEXT = 0xFFE9EDF6.toInt(); MUTED = 0xFF8E98B0.toInt(); LAMP = 0xFFFFB547.toInt(); LAMP_HOT = 0xFFFFF3D6.toInt()
            EMBER = 0xFFFF7A59.toInt(); ON_LAMP = 0xFF1A1204.toInt(); DANGER = 0xFFFF6B6B.toInt(); OK = 0xFF56D39B.toInt()
        } else {
            BG = 0xFFF7F5F0.toInt(); RAISED = 0xFFFFFFFF.toInt(); SUNKEN = 0xFFEFECE4.toInt(); LINE = 0xFFE1DCCF.toInt()
            TEXT = 0xFF1B1F2B.toInt(); MUTED = 0xFF677086.toInt(); LAMP = 0xFFE8890C.toInt(); LAMP_HOT = 0xFFFFF1CF.toInt()
            EMBER = 0xFFE2553A.toInt(); ON_LAMP = 0xFFFFFFFF.toInt(); DANGER = 0xFFC93A3A.toInt(); OK = 0xFF1F9D68.toInt()
        }
    }

    fun dp(c: Context, v: Float): Int = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, c.resources.displayMetrics).toInt()

    fun rounded(c: Context, color: Int, radius: Float, stroke: Int? = null): GradientDrawable = GradientDrawable().apply {
        cornerRadius = dp(c, radius).toFloat()
        setColor(color)
        if (stroke != null) setStroke(dp(c, 1f), stroke)
    }

    fun lampGradient(c: Context, radius: Float): GradientDrawable =
        GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(LAMP, EMBER)).apply { cornerRadius = dp(c, radius).toFloat() }

    private fun ripple(c: Context, content: GradientDrawable, radius: Float) =
        RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), content, rounded(c, 0xFFFFFFFF.toInt(), radius))

    fun card(c: Context): LinearLayout = LinearLayout(c).apply {
        orientation = LinearLayout.VERTICAL
        val pad = dp(c, 16f)
        setPadding(pad, pad, pad, pad)
        background = rounded(c, RAISED, 18f, LINE)
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(c, 14f) }
    }

    fun title(c: Context, text: String): TextView = TextView(c).apply {
        this.text = text
        setTextColor(TEXT)
        textSize = 16f
        setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        setPadding(0, 0, 0, dp(c, 6f))
    }

    fun body(c: Context, text: String = "", muted: Boolean = true): TextView = TextView(c).apply {
        this.text = text
        setTextColor(if (muted) MUTED else TEXT)
        textSize = 14f
        setLineSpacing(0f, 1.2f)
    }

    /** primary: the lamp gradient; quiet: a sunken pill; danger: red text on a sunken pill. */
    fun button(c: Context, label: String, kind: String = "quiet", onClick: () -> Unit): TextView = TextView(c).apply {
        text = label
        textSize = 14f
        gravity = Gravity.CENTER
        setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        val padH = dp(c, 16f)
        val padV = dp(c, 11f)
        setPadding(padH, padV, padH, padV)
        when (kind) {
            "primary" -> { setTextColor(ON_LAMP); background = ripple(c, lampGradient(c, 999f), 999f) }
            "danger" -> { setTextColor(DANGER); background = ripple(c, rounded(c, SUNKEN, 999f, LINE), 999f) }
            else -> { setTextColor(TEXT); background = ripple(c, rounded(c, SUNKEN, 999f, LINE), 999f) }
        }
        isClickable = true
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(c, 8f)
            marginEnd = dp(c, 8f)
        }
    }

    /** A round icon button: lamp-filled (primary) or quiet. */
    fun iconButton(c: Context, icon: Int, sizeDp: Float, primary: Boolean, onClick: () -> Unit): ImageView = ImageView(c).apply {
        setImageResource(icon)
        val size = dp(c, sizeDp)
        val pad = (size * 0.26f).toInt()
        setPadding(pad, pad, pad, pad)
        imageTintList = ColorStateList.valueOf(if (primary) ON_LAMP else LAMP)
        background = ripple(c, if (primary) lampGradient(c, 999f) else rounded(c, SUNKEN, 999f, LINE), 999f)
        isClickable = true
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(size, size)
    }

    fun dot(c: Context, color: Int, sizeDp: Float = 9f): View = View(c).apply {
        background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(color) }
        val size = dp(c, sizeDp)
        layoutParams = LinearLayout.LayoutParams(size, size).apply { marginEnd = dp(c, 8f) }
    }
}
