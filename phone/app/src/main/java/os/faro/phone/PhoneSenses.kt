package os.faro.phone

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.location.Geocoder
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.CalendarContract
import android.provider.MediaStore
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * What the agent can ask the phone besides its screen: where it is, the owner's calendar, and a
 * photo the owner takes. Each needs the owner's permission, given once in Faro Phone's setup; a
 * missing one comes back as a plain error that says where to give it.
 */
object PhoneSenses {
    private val background = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    private fun granted(c: Context, permission: String) = c.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    /** The phone's position now (a fresh fix when it comes within 20 s, else the latest known), with the street when the phone can tell. */
    fun location(c: Context, done: (JSONObject?, String?) -> Unit) {
        if (!granted(c, Manifest.permission.ACCESS_FINE_LOCATION) && !granted(c, Manifest.permission.ACCESS_COARSE_LOCATION)) {
            return done(null, "Faro Phone may not see the location yet: ask the owner to open Faro Phone → Setup → Location and allow it")
        }
        val lm = c.getSystemService(LocationManager::class.java) ?: return done(null, "no location service")
        val providers = listOf(LocationManager.FUSED_PROVIDER, LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
            .filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
        if (providers.isEmpty()) return done(null, "Location is switched off on the phone: ask the owner to turn it on in the quick settings")
        var finished = false
        val finish = { loc: Location? ->
            if (!finished) {
                finished = true
                val best = loc ?: providers.mapNotNull { p -> runCatching { @Suppress("MissingPermission") lm.getLastKnownLocation(p) }.getOrNull() }.maxByOrNull { it.time }
                if (best == null) done(null, "the phone could not find its position; try again outdoors or with Wi-Fi on")
                else background.execute { done(describe(c, best), null) }
            }
        }
        main.postDelayed({ finish(null) }, 20_000)
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                @Suppress("MissingPermission")
                lm.getCurrentLocation(providers.first(), null, c.mainExecutor) { loc -> finish(loc) }
            } else finish(null)
        } catch (e: Exception) {
            finish(null)
        }
    }

    private fun describe(c: Context, loc: Location): JSONObject {
        val out = JSONObject()
            .put("latitude", loc.latitude).put("longitude", loc.longitude)
            .put("accuracy_m", loc.accuracy.toInt())
            .put("age_s", ((System.currentTimeMillis() - loc.time) / 1000).coerceAtLeast(0))
            .put("map", "https://maps.google.com/?q=${loc.latitude},${loc.longitude}")
        try {
            @Suppress("DEPRECATION")
            val place = Geocoder(c, Locale.getDefault()).getFromLocation(loc.latitude, loc.longitude, 1)?.firstOrNull()
            if (place != null) out.put("address", (0..place.maxAddressLineIndex).joinToString(", ") { place.getAddressLine(it) })
        } catch (_: Exception) {}
        return out
    }

    /** The owner's events from now for `days` days, from every calendar on the phone. */
    fun calendar(c: Context, args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        if (!granted(c, Manifest.permission.READ_CALENDAR)) {
            return done(null, "Faro Phone may not read the calendar yet: ask the owner to open Faro Phone → Setup → Calendar and allow it")
        }
        background.execute {
            try {
                val days = args.optInt("days", 1).coerceIn(1, 31)
                val from = System.currentTimeMillis()
                val to = from + days * 86_400_000L
                val uri = CalendarContract.Instances.CONTENT_URI.buildUpon().also {
                    android.content.ContentUris.appendId(it, from)
                    android.content.ContentUris.appendId(it, to)
                }.build()
                val cols = arrayOf(
                    CalendarContract.Instances.TITLE, CalendarContract.Instances.BEGIN, CalendarContract.Instances.END,
                    CalendarContract.Instances.EVENT_LOCATION, CalendarContract.Instances.ALL_DAY, CalendarContract.Instances.CALENDAR_DISPLAY_NAME,
                )
                val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.US)
                val events = JSONArray()
                c.contentResolver.query(uri, cols, null, null, "${CalendarContract.Instances.BEGIN} ASC")?.use { cur ->
                    while (cur.moveToNext() && events.length() < 60) {
                        val allDay = cur.getInt(4) == 1
                        events.put(JSONObject()
                            .put("title", cur.getString(0) ?: "")
                            .put("start", if (allDay) iso.format(Date(cur.getLong(1))).take(10) else iso.format(Date(cur.getLong(1))))
                            .put("end", if (allDay) "" else iso.format(Date(cur.getLong(2))))
                            .put("all_day", allDay)
                            .put("place", cur.getString(3) ?: "")
                            .put("calendar", cur.getString(5) ?: ""))
                    }
                }
                done(JSONObject().put("days", days).put("events", events).put("time_zone", java.util.TimeZone.getDefault().id), null)
            } catch (e: Exception) {
                done(null, e.message ?: "could not read the calendar")
            }
        }
    }

    // ---- photo: the owner takes it with the phone's own camera app --------------------------
    private val waiting = ConcurrentHashMap<String, (JSONObject?, String?) -> Unit>()

    fun photo(c: Context, args: JSONObject, done: (JSONObject?, String?) -> Unit) {
        val id = java.util.UUID.randomUUID().toString()
        waiting[id] = done
        main.postDelayed({ waiting.remove(id)?.invoke(null, "the camera was not used in 2 minutes") }, 120_000)
        try {
            c.startActivity(Intent(c, PhotoActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                .putExtra(PhotoActivity.EXTRA_ID, id)
                .putExtra(PhotoActivity.EXTRA_FRONT, args.optBoolean("front")))
        } catch (e: Exception) {
            waiting.remove(id)?.invoke(null, e.message ?: "could not open the camera")
        }
    }

    internal fun photoTaken(id: String, file: File?) {
        val done = waiting.remove(id) ?: return
        if (file == null || !file.exists() || file.length() == 0L) return done(JSONObject().put("cancelled", true), null)
        background.execute {
            try {
                val jpeg = shrink(file)
                done(JSONObject().put("data", Base64.encodeToString(jpeg, Base64.NO_WRAP)).put("mime", "image/jpeg"), null)
            } catch (e: Exception) {
                done(null, e.message ?: "could not read the photo")
            } finally {
                file.delete()
            }
        }
    }

    /** At most 1600 px on the long side, JPEG: enough to see, small enough to send. */
    private fun shrink(file: File): ByteArray {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 1600) sample *= 2
        val bitmap = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: throw IllegalStateException("the photo could not be read")
        val rotated = rotate(file, bitmap)
        val out = ByteArrayOutputStream()
        rotated.compress(Bitmap.CompressFormat.JPEG, 85, out)
        return out.toByteArray()
    }

    private fun rotate(file: File, bitmap: Bitmap): Bitmap {
        val angle = try {
            when (android.media.ExifInterface(file.path).getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION, 1)) {
                android.media.ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                android.media.ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                android.media.ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                else -> 0f
            }
        } catch (_: Exception) { 0f }
        if (angle == 0f) return bitmap
        val m = android.graphics.Matrix().apply { postRotate(angle) }
        return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, m, true)
    }
}

/** Opens the phone's camera app for one photo and hands it back to PhoneSenses. */
class PhotoActivity : Activity() {
    companion object {
        const val EXTRA_ID = "id"
        const val EXTRA_FRONT = "front"
        private const val TAKE = 7411
    }

    private var file: File? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = intent.getStringExtra(EXTRA_ID) ?: return finish()
        val dir = File(cacheDir, "photos").apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }
        val target = File(dir, "$id.jpg").also { file = it }
        val uri: Uri = PhotoFiles.uriFor(this, target)
        val take = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        if (intent.getBooleanExtra(EXTRA_FRONT, false)) {
            take.putExtra("android.intent.extras.CAMERA_FACING", 1).putExtra("android.intent.extras.LENS_FACING_FRONT", 1).putExtra("android.intent.extra.USE_FRONT_CAMERA", true)
        }
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(take, TAKE)
        } catch (e: Exception) {
            PhoneSenses.photoTaken(id, null)
            finish()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        val id = intent.getStringExtra(EXTRA_ID)
        if (requestCode == TAKE && id != null) PhoneSenses.photoTaken(id, if (resultCode == RESULT_OK) file else null)
        finish()
    }
}

/** The camera app writes the photo here, through a content address only it is given. */
class PhotoFiles : androidx.core.content.FileProvider() {
    companion object {
        fun uriFor(c: Context, file: File): Uri = getUriForFile(c, "${c.packageName}.photos", file)
    }
}
