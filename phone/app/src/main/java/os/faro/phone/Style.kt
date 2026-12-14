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

/**
 * The YoYoClaw · Faro design system (the same tokens as Faro's styles.css): ink, YoYoClaw orange
 * (BRAND) for actions, amber (LAMP) for the lighthouse light, light or dark like the phone.
 */
object Style {
    var BG = 0xFF0B0F17.toInt()
    var RAISED = 0xFF121826.toInt()
    var SUNKEN = 0xFF080B12.toInt()
    var LINE = 0xFF263048.toInt()
    var LINE_STRONG = 0xFF3A4560.toInt()
    var TEXT = 0xFFECEFF5.toInt()
    var MUTED = 0xFF9AA4BA.toInt()
    var BRAND = 0xFFFF7A1A.toInt()
    var ON_BRAND = 0xFF1A0E04.toInt()
    var LAMP = 0xFFFFB547.toInt()
    var LAMP_HOT = 0xFFFFF3D6.toInt()
    var EMBER = 0xFFFF7A1A.toInt()
    var ON_LAMP = 0xFF1A1206.toInt()
    var DANGER = 0xFFFF6B6B.toInt()
    var OK = 0xFF4CC38A.toInt()
    var WARNING = 0xFFF5B23D.toInt()
    var dark = true
        private set

    /** The dark tokens, for what is always dark whatever the phone's mode (widgets, the bubble). */
    object Dark {
        val SURFACE = 0xFF121826.toInt()
        val TEXT = 0xFFECEFF5.toInt()
        val MUTED = 0xFF9AA4BA.toInt()
        val OK = 0xFF4CC38A.toInt()
        val DANGER = 0xFFFF6B6B.toInt()
    }

    /** Takes the phone's light or dark mode, as Faro itself does. */
    fun follow(c: Context) {
        val night = (c.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES
        dark = night
        if (night) {
            BG = 0xFF0B0F17.toInt(); RAISED = 0xFF121826.toInt(); SUNKEN = 0xFF080B12.toInt(); LINE = 0xFF263048.toInt(); LINE_STRONG = 0xFF3A4560.toInt()
            TEXT = 0xFFECEFF5.toInt(); MUTED = 0xFF9AA4BA.toInt(); BRAND = 0xFFFF7A1A.toInt(); ON_BRAND = 0xFF1A0E04.toInt()
            LAMP = 0xFFFFB547.toInt(); LAMP_HOT = 0xFFFFF3D6.toInt(); EMBER = 0xFFFF7A1A.toInt(); ON_LAMP = 0xFF1A1206.toInt()
            DANGER = 0xFFFF6B6B.toInt(); OK = 0xFF4CC38A.toInt(); WARNING = 0xFFF5B23D.toInt()
        } else {
            BG = 0xFFF7F5F0.toInt(); RAISED = 0xFFFFFFFF.toInt(); SUNKEN = 0xFFEFECE4.toInt(); LINE = 0xFFE2DDD2.toInt(); LINE_STRONG = 0xFFC9C2B2.toInt()
            TEXT = 0xFF1B1F2B.toInt(); MUTED = 0xFF626B80.toInt(); BRAND = 0xFFC2410C.toInt(); ON_BRAND = 0xFFFFFFFF.toInt()
            LAMP = 0xFF9A5B00.toInt(); LAMP_HOT = 0xFFFFF1CF.toInt(); EMBER = 0xFFC2410C.toInt(); ON_LAMP = 0xFFFFFFFF.toInt()
            DANGER = 0xFFC0362F.toInt(); OK = 0xFF1F7A52.toInt(); WARNING = 0xFF9A5B00.toInt()
        }
    }

    fun dp(c: Context, v: Float): Int = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, c.resources.displayMetrics).toInt()

    fun rounded(c: Context, color: Int, radius: Float, stroke: Int? = null): GradientDrawable = GradientDrawable().apply {
        cornerRadius = dp(c, radius).toFloat()
        setColor(color)
        if (stroke != null) setStroke(dp(c, 1f), stroke)
    }

    /** The main action's fill: flat YoYoClaw orange (the old amber gradient is retired). */
    fun brandFill(c: Context, radius: Float): GradientDrawable = rounded(c, BRAND, radius)

    private fun ripple(c: Context, content: GradientDrawable, radius: Float) =
        RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), content, rounded(c, 0xFFFFFFFF.toInt(), radius))

    fun card(c: Context): LinearLayout = LinearLayout(c).apply {
        orientation = LinearLayout.VERTICAL
        val pad = dp(c, 16f)
        setPadding(pad, pad, pad, pad)
        background = rounded(c, RAISED, 14f, LINE)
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

    /** primary: flat brand orange; quiet: a sunken pill; danger: red text on a sunken pill. */
    fun button(c: Context, label: String, kind: String = "quiet", onClick: () -> Unit): TextView = TextView(c).apply {
        text = label
        textSize = 14f
        gravity = Gravity.CENTER
        setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        val padH = dp(c, 16f)
        val padV = dp(c, 11f)
        setPadding(padH, padV, padH, padV)
        when (kind) {
            "primary" -> { setTextColor(ON_BRAND); background = ripple(c, brandFill(c, 999f), 999f) }
            "danger" -> { setTextColor(DANGER); background = ripple(c, rounded(c, SUNKEN, 999f, LINE_STRONG), 999f) }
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
        imageTintList = ColorStateList.valueOf(if (primary) ON_BRAND else LAMP)
        background = ripple(c, if (primary) brandFill(c, 999f) else rounded(c, SUNKEN, 999f, LINE_STRONG), 999f)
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
