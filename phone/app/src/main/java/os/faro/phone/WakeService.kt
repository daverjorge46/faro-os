package os.faro.phone

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer
import org.vosk.android.RecognitionListener
import java.io.File
import java.util.zip.ZipInputStream

/**
 * The wake phrase ("hey Norton"): while the simple view is on, the phone listens for that phrase
 * and nothing else, and saying it starts a call with the agent, as Google's "Hey Google" does.
 *
 * Everything happens on the phone: a small offline speech model (Vosk) that is only allowed to
 * recognise the phrase itself (anything else is "unknown"), no sound ever leaves the phone, and
 * nothing is kept. Listening pauses during a call and comes back after it. A notification says
 * it is listening, with a button to stop.
 */
class WakeService : Service(), RecognitionListener, SharedPreferences.OnSharedPreferenceChangeListener {

    private val main = Handler(Looper.getMainLooper())
    private var model: Model? = null
    private var speech: EchoFreeMic? = null
    private var phrases: List<String> = emptyList()
    private var loading = false
    private var name = ""
    private var greetingKnown = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            Prefs.setWakeOn(this, false)
            stopSelf()
            return START_NOT_STICKY
        }
        if (!showNotification(getString(R.string.wake_preparing))) return START_NOT_STICKY
        Prefs.of(this).registerOnSharedPreferenceChangeListener(this)
        prepare()
        return START_STICKY
    }

    override fun onSharedPreferenceChanged(prefs: SharedPreferences?, key: String?) {
        when (key) {
            "talking" -> main.post { if (Prefs.talking(this)) pause() else resume() }
            Prefs.WAKE_PHRASE, Prefs.VOICE_LANG -> main.post { pause(); model?.close(); model = null; prepare() }
        }
    }

    private fun showNotification(text: String): Boolean {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.wake_channel), NotificationManager.IMPORTANCE_LOW))
        Prefs.setWakeState(this, text)
        val stop = PendingIntent.getService(this, 7, Intent(this, WakeService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val open = PendingIntent.getActivity(this, 8, Intent(this, FaroWebActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notif)
            .setContentTitle(text)
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(Notification.Action.Builder(null, getString(R.string.wake_stop), stop).build())
            .build()
        return try {
            if (android.os.Build.VERSION.SDK_INT >= 30) startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            else startForeground(NOTIF_ID, notification)
            true
        } catch (e: Throwable) {
            Prefs.setWakeState(this, getString(R.string.wake_no_mic, e.javaClass.simpleName))
            stopSelf()
            false
        }
    }

    /** The phrase as the words to listen for, in the language its words are known in. */
    private fun prepare() {
        if (loading) return
        loading = true
        val phrase = Prefs.wakePhrase(this)
        Thread {
            val dir = try {
                modelFor(phrase)
            } catch (_: Throwable) {
                null
            }
            main.post {
                loading = false
                if (dir == null) {
                    showNotification(if (downloaded.isEmpty()) getString(R.string.wake_no_model) else getString(R.string.wake_unknown_words, phrase))
                    return@post
                }
                try {
                    model = Model(dir.absolutePath)
                } catch (e: Throwable) {
                    showNotification(getString(R.string.wake_model_failed, e.javaClass.simpleName))
                    return@post
                }
                name = clean(phrase).split(' ').lastOrNull { it.isNotBlank() } ?: ""
                // Each word on its own (the greetings this model knows, and the name): a phrase listed
                // whole made the recogniser force any "hey" or "hola" into "hey norton".
                phrases = variants(phrase).flatMap { it.split(' ') }.filter { it.isNotBlank() && knows(dir, it) }.distinct()
                greetingKnown = clean(phrase).split(' ').filter { it.isNotBlank() }.dropLast(1).let { it.isNotEmpty() && it.all { w -> knows(dir, w) } }
                fstBytes.clear()
                showNotification(getString(R.string.wake_listening, phrase))
                if (!Prefs.talking(this)) resume()
            }
        }.start()
    }

    /** "hey norton" also as "oye norton"/"ok norton": people say the greeting either way. */
    private fun variants(phrase: String): List<String> {
        val words = clean(phrase).split(' ').filter { it.isNotBlank() }
        if (words.isEmpty()) return emptyList()
        val name = words.last()
        return (listOf(words.joinToString(" ")) + GREETINGS.map { "$it $name" }).distinct()
    }

    private fun resume() {
        val m = model ?: return
        if (speech != null || phrases.isEmpty() || !Prefs.wakeOn(this) || !Prefs.wakeWanted(this)) return
        try {
            val grammar = JSONArray(phrases + "[unk]").toString()
            val recognizer = Recognizer(m, 16000f, grammar).apply { setWords(true) }
            speech = EchoFreeMic(recognizer, this).takeIf { it.start() }
                ?: throw IllegalStateException("microphone busy")
        } catch (e: IllegalStateException) {
            // Another app has the microphone (a call, a voice note): try again in a moment.
            speech = null
            main.postDelayed({ resume() }, 3000)
        } catch (e: Throwable) {
            speech = null
            showNotification(getString(R.string.wake_model_failed, e.javaClass.simpleName))
        }
    }

    private fun pause() {
        speech?.stop()
        speech = null
    }

    /**
     * A finished phrase (never a partial guess): the name heard clearly, right after another word
     * (a greeting, or a word the model does not know, as "hola" in English). "Hey" or "hola" alone,
     * or the name alone in the middle of a conversation, do nothing.
     */
    private fun heard(json: String?) {
        val result = runCatching { JSONObject(json ?: "{}").optJSONArray("result") }.getOrNull() ?: return
        val words = (0 until result.length()).mapNotNull { i -> result.optJSONObject(i)?.let { clean(it.optString("word")) to it.optDouble("conf", 0.0) } }
        val at = words.indexOfFirst { (word, conf) -> word == name && conf >= MIN_CONFIDENCE }
        if (at < 0) return
        // The owner's greeting, when this model knows it ("hey"), must come right before the name;
        // when it does not ("hola" in the English model), the name heard clearly is enough.
        if (greetingKnown) {
            val before = if (at > 0) words[at - 1].first else ""
            if (before.isEmpty() || before == name) return
        }
        // The phrase: listening stops (the call needs the microphone) and the call starts.
        if (Power.isOff(this)) { stopSelf(); return }
        // A call already going on (started from a button, the widget…): never a second one.
        if (Prefs.talking(this)) return
        pause()
        Prefs.setCallTarget(this, "main", null, getString(R.string.wake_ask))
        val service = FaroAccessibilityService.instance
        if (service != null) {
            service.duckNow()
            service.greetThenListen()
            service.startConversation()
        }
        else startForegroundService(Intent(this, FaroVoiceService::class.java))
    }

    override fun onPartialResult(hypothesis: String?) {}
    override fun onResult(hypothesis: String?) = heard(hypothesis)
    override fun onFinalResult(hypothesis: String?) = heard(hypothesis)
    override fun onError(exception: Exception?) { main.postDelayed({ pause(); resume() }, 2000) }
    override fun onTimeout() { main.post { pause(); resume() } }

    override fun onDestroy() {
        if (Prefs.wakeState(this).isNotEmpty() && !Prefs.wakeState(this).startsWith("⚠")) Prefs.setWakeState(this, "")
        Prefs.of(this).unregisterOnSharedPreferenceChangeListener(this)
        pause()
        model?.close()
        model = null
        super.onDestroy()
    }

    /** The offline model whose vocabulary has every word of the phrase (downloaded once, ~40 MB). */
    private fun modelFor(phrase: String): File? {
        val words = clean(phrase).split(' ').filter { it.isNotBlank() }
        val first = if (Prefs.voiceLang(this).startsWith("es")) listOf("es", "en") else listOf("en", "es")
        val dirs = first.mapNotNull { download(it) }
        return dirs.firstOrNull { dir -> words.all { knows(dir, it) } }
            ?: dirs.firstOrNull { dir -> words.lastOrNull()?.let { knows(dir, it) } == true }
    }

    /**
     * Whether a model can hear a word: a word it does not know is dropped from the phrase, and the
     * phrase would never be recognised. Small models keep their words inside graph/Gr.fst (an
     * OpenFst symbol table: each word as its byte length, then its bytes); large ones in words.txt.
     */
    private fun knows(dir: File, word: String): Boolean {
        val listed = vocab.getOrPut(dir.path) {
            val list = File(dir, "graph/words.txt")
            if (list.exists()) list.useLines { lines -> lines.map { it.substringBefore(' ') }.toHashSet() } else hashSetOf()
        }
        if (listed.isNotEmpty()) return word in listed
        val fst = File(dir, "graph/Gr.fst").takeIf { it.exists() } ?: return true
        val bytes = fstBytes.getOrPut(fst.path) { fst.readBytes() }
        // No word list found in it at all (the common "a" is in every language): cannot tell, assume yes.
        if (!holds(bytes, "a")) return true
        return holds(bytes, word)
    }

    private fun holds(bytes: ByteArray, word: String): Boolean {
        val w = word.toByteArray(Charsets.UTF_8)
        val needle = java.nio.ByteBuffer.allocate(4 + w.size).order(java.nio.ByteOrder.LITTLE_ENDIAN).putInt(w.size).put(w).array()
        outer@ for (i in 0..bytes.size - needle.size) {
            for (j in needle.indices) if (bytes[i + j] != needle[j]) continue@outer
            return true
        }
        return false
    }

    private val vocab = HashMap<String, HashSet<String>>()
    private val fstBytes = HashMap<String, ByteArray>()

    private val downloaded = HashSet<String>()

    private fun download(lang: String): File? {
        val root = File(filesDir, "wake")
        val dir = File(root, lang)
        if (File(dir, ".ready").exists()) return dir.also { downloaded += lang }
        root.mkdirs()
        dir.deleteRecursively()
        val url = MODELS[lang] ?: return null
        val client = okhttp3.OkHttpClient.Builder().readTimeout(120, java.util.concurrent.TimeUnit.SECONDS).build()
        client.newCall(okhttp3.Request.Builder().url(url).build()).execute().use { response ->
            if (!response.isSuccessful) return null
            ZipInputStream(response.body!!.byteStream()).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: break
                    // The archive holds one top folder: its contents go straight into dir.
                    val inner = entry.name.substringAfter('/', "")
                    if (inner.isEmpty() || inner.contains("..")) continue
                    val out = File(dir, inner)
                    if (entry.isDirectory) out.mkdirs()
                    else {
                        out.parentFile?.mkdirs()
                        out.outputStream().use { zip.copyTo(it) }
                    }
                }
            }
        }
        File(dir, ".ready").writeText("ok")
        downloaded += lang
        return dir
    }

    companion object {
        private const val CHANNEL = "faro-wake-low"
        private const val NOTIF_ID = 5
        private const val ACTION_STOP = "os.faro.phone.STOP_WAKE"
        /** How sure the model must be that it heard the name (0–1). */
        private const val MIN_CONFIDENCE = 0.8
        private val GREETINGS = listOf("hey", "oye", "hola", "ok", "okay")
        private val MODELS = mapOf(
            "es" to "https://alphacephei.com/vosk/models/vosk-model-small-es-0.42.zip",
            "en" to "https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip",
        )

        fun clean(text: String): String =
            java.text.Normalizer.normalize(text.lowercase(), java.text.Normalizer.Form.NFD)
                .replace(Regex("\\p{M}"), "")
                .replace(Regex("[^a-z0-9ñ ]"), " ")
                .replace(Regex("\\s+"), " ")
                .trim()

        private val expiry = android.os.Handler(android.os.Looper.getMainLooper())

        /** On when the simple view (or the Companion) is on, or for a while after a call, and the owner did not turn the wake phrase off. */
        fun sync(c: Context) {
            val mic = c.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED
            val want = Prefs.wakeWanted(c) && Prefs.wakeOn(c) && !Prefs.paused(c) && mic
            if (Prefs.wakeWanted(c) && Prefs.wakeOn(c) && !mic) Prefs.setWakeState(c, c.getString(R.string.wake_needs_mic))
            // On only for a while after a call: it turns itself off when that time is up.
            val left = Prefs.wakeUntil(c) - System.currentTimeMillis()
            if (want && !Prefs.simpleOn(c) && left > 0) {
                expiry.removeCallbacksAndMessages(null)
                expiry.postDelayed({ sync(c.applicationContext) }, left + 1000)
            }
            try {
                if (want) c.startForegroundService(Intent(c, WakeService::class.java))
                else c.stopService(Intent(c, WakeService::class.java))
            } catch (e: Throwable) {
                Prefs.setWakeState(c, c.getString(R.string.wake_no_mic, e.javaClass.simpleName))
                // Started only from the screen; from the background Android may refuse, and the next visit to the simple view starts it.
            }
        }
    }
}
