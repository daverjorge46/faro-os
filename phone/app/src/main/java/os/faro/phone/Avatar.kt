package os.faro.phone

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Shader
import android.graphics.Typeface

/** The agent's picture: the app's icon, which Faro makes from the agent's avatar. */
object Avatar {

    /** The picture filling a square of [size] px (the icon's margin zoomed past), or null. */
    fun square(c: Context, size: Int): Bitmap? = try {
        val drawable = c.getDrawable(R.drawable.ic_launcher_fg) ?: throw IllegalStateException()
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

    /**
     * The picture in a circle on a dark disc, with a ring of [ring] colour round it: the agent as
     * the bubble shows it, for places that cannot animate (the home-screen widget).
     */
    fun badge(c: Context, size: Int, ring: Int, dim: Boolean = false): Bitmap {
        val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val r = size / 2f
        val stroke = size * 0.06f
        paint.color = 0xF0131929.toInt()
        canvas.drawCircle(r, r, r - 1, paint)
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = stroke
        paint.color = ring
        canvas.drawCircle(r, r, r - stroke / 2 - 1, paint)
        paint.style = Paint.Style.FILL
        val face = (size * 0.74f).toInt()
        val picture = square(c, face)
        val left = (size - face) / 2f
        if (picture != null) {
            paint.shader = BitmapShader(picture, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
            canvas.save()
            canvas.translate(left, left)
            if (dim) paint.alpha = 110
            canvas.drawCircle(face / 2f, face / 2f, face / 2f, paint)
            canvas.restore()
            paint.shader = null
            paint.alpha = 255
        } else {
            paint.color = Style.LAMP
            canvas.drawCircle(r, r, face / 2f, paint)
            paint.color = Style.ON_LAMP
            paint.textAlign = Paint.Align.CENTER
            paint.typeface = Typeface.DEFAULT_BOLD
            paint.textSize = face * 0.45f
            val name = (Prefs.agent(c) ?: c.getString(R.string.agent_default)).take(1).uppercase()
            canvas.drawText(name, r, r - (paint.descent() + paint.ascent()) / 2, paint)
        }
        return out
    }
}
