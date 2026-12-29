package os.faro.phone

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.Icon
import android.util.Base64

/**
 * The agent on the home screen under its own name and picture ("Luna", not the app's name).
 *
 * Android installs every app under the name it was built with, and the app YoYoClaw hands out is
 * one app for everyone, so it installs as "YoYoClaw". What Android does let an app do is ask the
 * home screen for a shortcut with any name and picture: the person confirms it with one tap. The
 * shortcut opens Faro as the app's icon does. Asked again (a new name or picture), it is updated.
 */
object AgentShortcut {
    private const val ID = "agent"
    private const val MAX_PICTURE_BYTES = 3 * 1024 * 1024
    /** An adaptive icon is 108 dp with the middle 72 dp always shown: drawn at 4x (432 px). */
    private const val ICON_PX = 432

    /** "pinned" (already on the home screen), "ask" (it can be asked for) or "unsupported". */
    fun state(c: Context): String {
        val shortcuts = c.getSystemService(ShortcutManager::class.java) ?: return "unsupported"
        if (shortcuts.pinnedShortcuts.any { it.id == ID && it.isEnabled }) return "pinned"
        return if (shortcuts.isRequestPinShortcutSupported) "ask" else "unsupported"
    }

    /**
     * Asks the home screen for the shortcut (or updates the one there). [picture] is the agent's
     * picture as base64 PNG/JPEG (or empty: its initial on Faro's colour). Returns the state after.
     */
    fun ask(c: Context, name: String, picture: String): String {
        val shortcuts = c.getSystemService(ShortcutManager::class.java) ?: return "unsupported"
        val label = name.trim().take(40).ifEmpty { c.getString(R.string.agent_default) }
        val info = ShortcutInfo.Builder(c, ID)
            // The home screen shows the short label under the icon: a long name keeps its first word.
            .setShortLabel(if (label.length <= 10) label else label.substringBefore(' ').take(10))
            .setLongLabel(label)
            .setIcon(Icon.createWithAdaptiveBitmap(icon(c, label, decode(picture))))
            .setIntent(
                Intent(c, FaroWebActivity::class.java)
                    .setAction(Intent.ACTION_MAIN)
                    .addCategory(Intent.CATEGORY_LAUNCHER)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            .build()
        return try {
            if (shortcuts.pinnedShortcuts.any { it.id == ID }) {
                shortcuts.updateShortcuts(listOf(info))
                if (shortcuts.pinnedShortcuts.any { it.id == ID && !it.isEnabled }) shortcuts.enableShortcuts(listOf(ID))
                "pinned"
            } else if (shortcuts.isRequestPinShortcutSupported) {
                shortcuts.requestPinShortcut(info, null)
                "asked"
            } else {
                "unsupported"
            }
        } catch (_: Exception) {
            // The home screen refused (limits, an app in the background): nothing changed.
            "unsupported"
        }
    }

    private fun decode(picture: String): Bitmap? {
        if (picture.isEmpty()) return null
        return try {
            val bytes = Base64.decode(picture.substringAfter(","), Base64.DEFAULT)
            if (bytes.size > MAX_PICTURE_BYTES) return null
            // Only its size first: a huge picture is read at a fraction of it (never all in memory).
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
            var sample = 1
            while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= ICON_PX) sample *= 2
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
        } catch (_: Exception) {
            null
        }
    }

    /** The picture filling the icon (cropped to a square from its middle), or the initial on Faro's colour. */
    private fun icon(c: Context, name: String, picture: Bitmap?): Bitmap {
        val out = Bitmap.createBitmap(ICON_PX, ICON_PX, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        if (picture != null) {
            val side = minOf(picture.width, picture.height)
            val src = Rect((picture.width - side) / 2, (picture.height - side) / 2, (picture.width + side) / 2, (picture.height + side) / 2)
            canvas.drawBitmap(picture, src, RectF(0f, 0f, ICON_PX.toFloat(), ICON_PX.toFloat()), paint)
            return out
        }
        canvas.drawColor(Style.LAMP)
        paint.color = Style.ON_LAMP
        paint.textAlign = Paint.Align.CENTER
        paint.typeface = Typeface.DEFAULT_BOLD
        paint.textSize = ICON_PX * 0.36f
        val r = ICON_PX / 2f
        canvas.drawText(name.take(1).uppercase(), r, r - (paint.descent() + paint.ascent()) / 2, paint)
        return out
    }
}
