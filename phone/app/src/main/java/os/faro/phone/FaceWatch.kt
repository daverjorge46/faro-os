package os.faro.phone

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.graphics.PointF
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.graphics.ImageFormat
import android.media.FaceDetector
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock

/**
 * The Companion looks at the person in front of the phone: the front camera, a few small frames a
 * second, and Android's own face finder, all on the phone. No picture is kept or sent anywhere:
 * only where a face is (left/right, up/down) reaches the page, so the eyes can follow it.
 */
object FaceWatch {
    /** Where the nearest face is: x and y from -1 to 1 (as the owner sees the screen), its size 0..1. */
    @Volatile var seen: Triple<Float, Float, Float>? = null
        private set
    @Volatile private var seenAt = 0L

    private var thread: HandlerThread? = null
    private var handler: Handler? = null
    private var camera: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var reader: ImageReader? = null
    private var orientation = 270
    private var lastFrame = 0L
    /** A turn on top of the sensor's (0 or 180): phones differ, and an upside-down face is not found. */
    private var extra = 0
    private var misses = 0

    /** The latest face, if one was seen in the last moment ("" when none): "x,y,size". */
    fun latest(): String {
        val s = seen ?: return ""
        if (SystemClock.uptimeMillis() - seenAt > 1500) return ""
        return "%.3f,%.3f,%.3f".format(java.util.Locale.ROOT, s.first, s.second, s.third)
    }

    @Synchronized
    fun start(c: Context) {
        if (camera != null || thread != null) return
        val manager = c.getSystemService(CameraManager::class.java) ?: return
        val id = try {
            manager.cameraIdList.firstOrNull { manager.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT }
        } catch (_: Exception) { null } ?: return
        orientation = manager.getCameraCharacteristics(id).get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 270
        val t = HandlerThread("faro-face").also { it.start() }
        thread = t
        val h = Handler(t.looper)
        handler = h
        val r = ImageReader.newInstance(320, 240, ImageFormat.YUV_420_888, 2)
        reader = r
        r.setOnImageAvailableListener({ rd ->
            val image = try { rd.acquireLatestImage() } catch (_: Exception) { null } ?: return@setOnImageAvailableListener
            try {
                // A few looks a second are enough for eyes, and light on the battery.
                val now = SystemClock.uptimeMillis()
                if (now - lastFrame < 280) return@setOnImageAvailableListener
                lastFrame = now
                find(image)
            } catch (_: Exception) {
            } finally {
                image.close()
            }
        }, h)
        try {
            manager.openCamera(id, object : CameraDevice.StateCallback() {
                override fun onOpened(device: CameraDevice) {
                    camera = device
                    try {
                        @Suppress("DEPRECATION")
                        device.createCaptureSession(listOf(r.surface), object : CameraCaptureSession.StateCallback() {
                            override fun onConfigured(s: CameraCaptureSession) {
                                session = s
                                try {
                                    val request = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply { addTarget(r.surface) }
                                    s.setRepeatingRequest(request.build(), null, h)
                                } catch (_: Exception) { stop() }
                            }
                            override fun onConfigureFailed(s: CameraCaptureSession) { stop() }
                        }, h)
                    } catch (_: Exception) { stop() }
                }
                override fun onDisconnected(device: CameraDevice) { stop() }
                override fun onError(device: CameraDevice, error: Int) { stop() }
            }, h)
        } catch (_: SecurityException) {
            stop()
        } catch (_: Exception) {
            stop()
        }
    }

    @Synchronized
    fun stop() {
        try { session?.close() } catch (_: Exception) {}
        try { camera?.close() } catch (_: Exception) {}
        try { reader?.close() } catch (_: Exception) {}
        thread?.quitSafely()
        session = null
        camera = null
        reader = null
        thread = null
        handler = null
        seen = null
    }

    /** The brightness plane, turned upright, and Android's face finder on it. */
    private fun find(image: android.media.Image) {
        val plane = image.planes[0]
        val w = image.width
        val h = image.height
        val rowStride = plane.rowStride
        val buffer = plane.buffer
        val pixels = IntArray(w * h)
        val row = ByteArray(rowStride)
        for (y in 0 until h) {
            buffer.position(y * rowStride)
            buffer.get(row, 0, minOf(rowStride, buffer.remaining()))
            for (x in 0 until w) {
                val v = row[x].toInt() and 0xff
                pixels[y * w + x] = (0xff shl 24) or (v shl 16) or (v shl 8) or v
            }
        }
        val raw = Bitmap.createBitmap(pixels, w, h, Bitmap.Config.ARGB_8888)
        // Nothing for a while: perhaps this phone turns its camera the other way; try it so.
        if (misses > 12) {
            extra = (extra + 180) % 360
            misses = 0
        }
        // Upright as the person stands, and mirrored as in a mirror (the front camera).
        val m = Matrix().apply {
            postRotate(((orientation + extra) % 360).toFloat())
            postScale(-1f, 1f)
        }
        val turned = Bitmap.createBitmap(raw, 0, 0, w, h, m, true)
        raw.recycle()
        // The face finder wants an even width and RGB 565.
        val evenWidth = turned.width and 1.inv()
        val upright = turned.copy(Bitmap.Config.RGB_565, false).let {
            if (it.width == evenWidth) it else Bitmap.createBitmap(it, 0, 0, evenWidth, it.height).also { _ -> it.recycle() }
        }
        turned.recycle()
        val faces = arrayOfNulls<FaceDetector.Face>(1)
        val found = FaceDetector(upright.width, upright.height, 1).findFaces(upright, faces)
        val face = faces[0]
        if (found > 0 && face != null && face.confidence() >= 0.3f) {
            val mid = PointF()
            face.getMidPoint(mid)
            val x = (mid.x / upright.width) * 2f - 1f
            val y = (mid.y / upright.height) * 2f - 1f
            val size = (face.eyesDistance() * 3f / upright.width).coerceIn(0f, 1f)
            seen = Triple(x.coerceIn(-1f, 1f), y.coerceIn(-1f, 1f), size)
            seenAt = SystemClock.uptimeMillis()
            misses = 0
        } else misses++
        upright.recycle()
    }
}
