package os.faro.phone

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.location.LocationManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar
import java.util.concurrent.Executors

/**
 * The sky around the owner: the part of the day (dawn, day, dusk, night) and the weather where
 * the phone is (from Open-Meteo: free, no account, only the rounded position is sent, at most
 * every half hour). The Companion's face and its widget take their colours from it.
 */
object Sky {
    private val background = Executors.newSingleThreadExecutor()
    private const val FRESH_MS = 30 * 60_000L

    enum class Part { DAWN, DAY, DUSK, NIGHT }

    fun part(hour: Int = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)): Part = when (hour) {
        in 5..7 -> Part.DAWN
        in 8..16 -> Part.DAY
        in 17..20 -> Part.DUSK
        else -> Part.NIGHT
    }

    /** clear, cloudy, fog, rain, snow, storm, or "" when not known. */
    fun weather(c: Context): String = Prefs.of(c).getString("sky-kind", "") ?: ""
    fun temperature(c: Context): Int? = Prefs.of(c).getInt("sky-temp", Int.MIN_VALUE).takeIf { it != Int.MIN_VALUE }

    fun symbol(kind: String, part: Part = part()): String = when (kind) {
        "clear" -> if (part == Part.NIGHT) "☾" else "☀"
        "cloudy" -> "☁"
        "fog" -> "≋"
        "rain" -> "☂"
        "snow" -> "❄"
        "storm" -> "⚡"
        else -> ""
    }

    /** The Companion screen's view of it (for Faro's page, through the bridge). */
    fun json(c: Context): String = JSONObject()
        .put("part", part().name.lowercase())
        .put("weather", weather(c))
        .put("symbol", symbol(weather(c)))
        .put("temp", temperature(c) ?: JSONObject.NULL)
        .toString()

    /** Gets the weather again when the last reading is older than half an hour (in the background). */
    fun refresh(c: Context, then: (() -> Unit)? = null) {
        val prefs = Prefs.of(c)
        if (System.currentTimeMillis() - prefs.getLong("sky-at", 0) < FRESH_MS) return
        if (c.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) return
        prefs.edit().putLong("sky-at", System.currentTimeMillis()).apply()
        val app = c.applicationContext
        background.execute {
            try {
                val lm = app.getSystemService(LocationManager::class.java) ?: return@execute
                @Suppress("MissingPermission")
                val loc = lm.getProviders(true).mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }.maxByOrNull { it.time } ?: return@execute
                // Rounded to about 10 km: enough for the weather, not an address.
                val lat = "%.1f".format(java.util.Locale.US, loc.latitude)
                val lon = "%.1f".format(java.util.Locale.US, loc.longitude)
                val conn = URL("https://api.open-meteo.com/v1/forecast?latitude=$lat&longitude=$lon&current=weather_code,temperature_2m").openConnection() as HttpURLConnection
                conn.connectTimeout = 8000
                conn.readTimeout = 8000
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val current = JSONObject(body).getJSONObject("current")
                val code = current.optInt("weather_code", -1)
                val kind = when (code) {
                    0, 1 -> "clear"
                    2, 3 -> "cloudy"
                    45, 48 -> "fog"
                    in 51..67, in 80..82 -> "rain"
                    in 71..77, 85, 86 -> "snow"
                    in 95..99 -> "storm"
                    else -> ""
                }
                prefs.edit().putString("sky-kind", kind).putInt("sky-temp", Math.round(current.optDouble("temperature_2m", 0.0)).toInt()).apply()
                then?.invoke()
            } catch (_: Exception) {
            }
        }
    }

    /** Two colours for the round glow: the centre and the edge, by the part of the day and the weather. */
    fun colors(c: Context): Pair<Int, Int> {
        val (inner, outer) = when (part()) {
            Part.DAWN -> 0xFFFF9A6B.toInt() to 0xFF3A1F3D.toInt()
            Part.DAY -> 0xFF3AA0D8.toInt() to 0xFF0E2A4A.toInt()
            Part.DUSK -> 0xFFC2508A.toInt() to 0xFF2A1240.toInt()
            Part.NIGHT -> 0xFF2B3F7A.toInt() to 0xFF070B18.toInt()
        }
        val toward = when (weather(c)) {
            "rain", "storm" -> 0xFF4A5A70.toInt() to 0.5f
            "cloudy", "fog" -> 0xFF5A6578.toInt() to 0.3f
            "snow" -> 0xFFCFE3FF.toInt() to 0.35f
            else -> null
        }
        return if (toward == null) inner to outer else mix(inner, toward.first, toward.second) to mix(outer, toward.first, toward.second / 2)
    }

    private fun mix(a: Int, b: Int, t: Float): Int = Color.rgb(
        (Color.red(a) * (1 - t) + Color.red(b) * t).toInt(),
        (Color.green(a) * (1 - t) + Color.green(b) * t).toInt(),
        (Color.blue(a) * (1 - t) + Color.blue(b) * t).toInt(),
    )

    /** The widget's round background: a soft glow of the sky's colours. */
    fun circle(c: Context, sizePx: Int): Bitmap {
        val (inner, outer) = colors(c)
        val bitmap = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
        val r = sizePx / 2f
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = RadialGradient(r, r * 0.8f, r * 1.1f, intArrayOf(inner, mix(inner, outer, 0.55f), outer), floatArrayOf(0f, 0.55f, 1f), Shader.TileMode.CLAMP)
        }
        Canvas(bitmap).drawCircle(r, r, r, paint)
        return bitmap
    }
}
