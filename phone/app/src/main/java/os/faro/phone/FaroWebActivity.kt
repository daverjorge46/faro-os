package os.faro.phone

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature

/**
 * Faro itself, inside Faro Phone: the same pages as in the browser, served by the owner's
 * server, so every improvement to Faro shows up here without a new app. What a web page
 * cannot do on a phone (keep talking in the background, use other apps) the app adds.
 */
class FaroWebActivity : Activity() {

    private lateinit var web: WebView
    private var host: String = ""
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPermission: PermissionRequest? = null
    /** The page asked for the camera and Android is asking the owner. */
    private var pendingCamera: PermissionRequest? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        shown = this
        val url = Prefs.url(this)?.let { Uri.parse(it) }
        if (url?.host == null) {
            // Not linked yet: the step-by-step guide first.
            startActivity(Intent(this, SetupGuideActivity::class.java))
            finish()
            return
        }
        host = url.host!!
        cleanFinishedUpdate()
        val filter = android.content.IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE)
        // The system's download manager sends it, so it must be exported.
        androidx.core.content.ContextCompat.registerReceiver(this, downloadDone, filter, androidx.core.content.ContextCompat.RECEIVER_EXPORTED)
        receiving = true
        // The bars take Faro's own background, light or dark, as in the installed web app.
        val night = (resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES
        val bar = if (night) Style.BG else 0xFFF7F5F0.toInt() /* light bg token */
        window.statusBarColor = bar
        window.navigationBarColor = bar
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            val light = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.insetsController?.setSystemBarsAppearance(if (night) 0 else light, light)
        }

        web = WebView(this)
        web.setBackgroundColor(bar)
        val settings = web.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        // Never an http picture or script inside Faro's https pages, nor a file of the phone by its path.
        settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.allowFileAccess = false
        settings.mediaPlaybackRequiresUserGesture = false
        settings.setSupportMultipleWindows(false)
        settings.userAgentString = settings.userAgentString + " FaroPhone/" + appVersion()
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
            WebSettingsCompat.setWebAuthenticationSupport(settings, WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP)
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val target = request.url
                // Google does not allow signing in inside an app's web view: it happens in the
                // phone's browser, which then hands the session back to this app (see signInBack).
                if (target.host == host && target.path == "/faro/api/google/start") {
                    signInWithGoogle()
                    return true
                }
                // Faro's own pages stay here, and only over https; everything else opens where it belongs.
                if (target.scheme == "https" && target.host == host) return false
                if (target.scheme == "farophone") {
                    startActivity(Intent(this@FaroWebActivity, MainActivity::class.java).setData(target))
                    return true
                }
                openOutside(target)
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread { grant(request) }
            }

            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                // "Scan with the camera" (a camera picture asked for): Google's document scanner opens
                // the camera, finds the document's edges, crops and straightens it.
                if (params.isCaptureEnabled && params.acceptTypes.any { it.isBlank() || it.startsWith("image") }) {
                    scanDocument(params)
                    return true
                }
                val intent = params.createIntent().apply {
                    if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }
                return try {
                    startActivityForResult(intent, PICK_FILES)
                    true
                } catch (e: ActivityNotFoundException) {
                    fileCallback = null
                    false
                }
            }
        }
        web.setDownloadListener { link, userAgent, disposition, mime, _ -> download(link, userAgent, disposition, mime) }
        web.addJavascriptInterface(Bridge(), "FaroPhone")

        val frame = FrameLayout(this)
        frame.setBackgroundColor(bar)
        frame.addView(web)
        // Below the bars (the theme opts out of drawing under them), the keyboard resizes the window:
        // the page lays itself out exactly as in Chrome, with no margins added by the app.
        setContentView(frame)

        // Notifications when the agent finishes or needs the owner.
        if (android.os.Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf("android.permission.POST_NOTIFICATIONS"), ASK_NOTIFY)
        }
        when {
            signInBack(intent?.data) -> Unit
            savedInstanceState != null -> web.restoreState(savedInstanceState)
            else -> web.loadUrl(intent?.data?.takeIf { it.host == host && it.scheme == "https" }?.toString() ?: "https://$host/faro/" + if (intent?.getBooleanExtra(EXTRA_SIMPLE, false) == true) "?simple=1" else "")
        }
        callIfAsked(intent)
    }

    /** Opened from the Companion widget's face: Faro in its chosen view, and a call with the agent. */
    private fun callIfAsked(intent: Intent?) {
        if (intent?.getBooleanExtra(EXTRA_CALL, false) != true) return
        intent.removeExtra(EXTRA_CALL)
        if (FaroAccessibilityService.instance?.inCall() == true) return
        web.postDelayed({ startNativeCall() }, 900)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (signInBack(intent.data)) return
        // The home button while Faro is open: back to the car view, without loading the page again.
        val showing = Uri.parse(web.url ?: "")
        if (intent.getBooleanExtra(EXTRA_CAR, false) && showing.host == host && showing.getQueryParameter("section") == null) {
            web.evaluateJavascript("window.dispatchEvent(new Event('faro:car'))", null)
            return
        }
        // A call ended with its task done, or the widget's face: back to the chosen view (the car view stays if it is on).
        if (intent.getBooleanExtra(EXTRA_SIMPLE, false) && showing.host == host) {
            web.evaluateJavascript("window.dispatchEvent(new Event('faro:simple'))", null)
            callIfAsked(intent)
            return
        }
        intent.data?.takeIf { it.host == host && it.scheme == "https" }?.let { web.loadUrl(it.toString()) }
    }

    /** Opens Google sign-in in the phone's browser, with a secret only this app keeps. */
    private fun signInWithGoogle() {
        val verifier = Base64.encodeToString(java.security.SecureRandom().let { r -> ByteArray(32).also { r.nextBytes(it) } }, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        Prefs.of(this).edit().putString("google-verifier", verifier).apply()
        val challenge = Base64.encodeToString(
            java.security.MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()),
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP
        )
        openOutside(Uri.parse("https://$host/faro/api/google/start?app=$challenge"))
    }

    /** The browser finished Google sign-in and sent the session back: redeem it here. */
    private fun signInBack(data: Uri?): Boolean {
        if (data?.scheme != "farophone" || data.host != "signin") return false
        val code = data.getQueryParameter("code") ?: return true
        val verifier = Prefs.of(this).getString("google-verifier", null) ?: return true
        Prefs.of(this).edit().remove("google-verifier").apply()
        web.loadUrl("https://$host/faro/api/app/signin?code=${Uri.encode(code)}&verifier=${Uri.encode(verifier)}")
        return true
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (::web.isInitialized) web.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        LocalHearing.prepare(this)
        if (::web.isInitialized) web.onResume()
        onScreen = true
        FaroAccessibilityService.instance?.faroOnScreen(true)
        // Back from allowing installs: the update that was waiting opens now.
        if (pendingInstall >= 0 && packageManager.canRequestPackageInstalls()) {
            val id = pendingInstall
            pendingInstall = -1L
            openDownload(id)
        }
    }

    override fun onPause() {
        // The camera is never on behind the owner's back: the page turns it on again when it shows.
        FaceWatch.stop()
        onScreen = false
        FaroAccessibilityService.instance?.faroOnScreen(false)
        if (::web.isInitialized) {
            web.onPause()
            CookieManager.getInstance().flush()
        }
        super.onPause()
    }

    private var receiving = false

    override fun onDestroy() {
        if (shown === this) shown = null
        if (receiving) try { unregisterReceiver(downloadDone) } catch (_: Exception) {}
        if (::web.isInitialized) web.destroy()
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (::web.isInitialized && web.canGoBack()) web.goBack()
        else moveTaskToBack(true)
    }

    // ---- what a page asks the phone for ------------------------------------------------------

    /** The microphone for spoken conversations; the camera is not used by Faro. */
    private fun grant(request: PermissionRequest) {
        if (request.origin.host != host) return request.deny()
        // The camera, for Faro's own pages only: the animated screen recognising the family (on the phone).
        if (request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
            val video = arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
            if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) return request.grant(video)
            pendingCamera?.deny()
            pendingCamera = request
            requestPermissions(arrayOf(Manifest.permission.CAMERA), ASK_WEB_CAMERA)
            return
        }
        val audio = request.resources.filter { it == PermissionRequest.RESOURCE_AUDIO_CAPTURE }.toTypedArray()
        if (audio.isEmpty()) return request.deny()
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            request.grant(audio)
        } else {
            pendingPermission?.deny()
            pendingPermission = request
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), ASK_MIC)
        }
    }

    /** Starts the app's own call (Faro is in front, so Android lets it use the microphone from now on, in the background too). */
    private fun startNativeCall() {
        if (Power.refuse(this)) return
        if (Prefs.url(this).isNullOrBlank()) {
            Toast.makeText(this, getString(R.string.call_needs_link), Toast.LENGTH_LONG).show()
            startActivity(Intent(this, MainActivity::class.java))
            return
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), ASK_CALL)
            return
        }
        startForegroundService(Intent(this, FaroVoiceService::class.java))
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == ASK_WEB_CAMERA) {
            val request = pendingCamera ?: return
            pendingCamera = null
            if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else request.deny()
            return
        }
        if (requestCode == ASK_CAMERA) {
            if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
                FaceWatch.start(this)
                if (::web.isInitialized) web.evaluateJavascript("window.dispatchEvent(new Event('faro:camera'))", null)
            }
            return
        }
        if (requestCode == ASK_CALL) {
            if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) startNativeCall()
            else Toast.makeText(this, getString(R.string.mic_permission), Toast.LENGTH_LONG).show()
            return
        }
        if (requestCode != ASK_MIC) return
        val request = pendingPermission ?: return
        pendingPermission = null
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
        else request.deny()
    }

    @Deprecated("Deprecated in Java")
    /** The document scanner; if Google Play services cannot run it, the usual file chooser. */
    private fun scanDocument(params: WebChromeClient.FileChooserParams) {
        val options = com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions.Builder()
            .setGalleryImportAllowed(false)
            .setPageLimit(10)
            .setResultFormats(
                com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions.RESULT_FORMAT_JPEG,
                com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions.RESULT_FORMAT_PDF,
            )
            .setScannerMode(com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions.SCANNER_MODE_FULL)
            .build()
        val fallback = {
            try { startActivityForResult(params.createIntent(), PICK_FILES) } catch (_: Exception) { fileCallback?.onReceiveValue(null); fileCallback = null }
        }
        try {
            com.google.mlkit.vision.documentscanner.GmsDocumentScanning.getClient(options).getStartScanIntent(this)
                .addOnSuccessListener { sender ->
                    try { startIntentSenderForResult(sender, SCAN_DOCUMENT, null, 0, 0, 0) } catch (_: Exception) { fallback() }
                }
                .addOnFailureListener { fallback() }
        } catch (_: Exception) {
            fallback()
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == SCAN_DOCUMENT) {
            val callback = fileCallback ?: return
            fileCallback = null
            val result = if (resultCode == RESULT_OK) com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult.fromActivityResultIntent(data) else null
            val pages = result?.pages.orEmpty()
            // One page: the cropped picture. Several: one PDF with all of them.
            val uri = if (pages.size > 1) result?.pdf?.uri ?: pages.first().imageUri else pages.firstOrNull()?.imageUri
            callback.onReceiveValue(uri?.let { arrayOf(it) })
            return
        }
        if (requestCode != PICK_FILES) return
        val callback = fileCallback ?: return
        fileCallback = null
        if (resultCode != RESULT_OK || data == null) return callback.onReceiveValue(null)
        val clip = data.clipData
        val picked = if (clip != null) Array(clip.itemCount) { clip.getItemAt(it).uri } else data.data?.let { arrayOf(it) }
        callback.onReceiveValue(picked)
    }

    private fun openOutside(target: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, target).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Exception) {
            Toast.makeText(this, target.toString(), Toast.LENGTH_SHORT).show()
        }
    }

    /** Files from Faro go to Downloads, with the owner's session for Faro's own addresses. */
    private fun download(link: String, userAgent: String, disposition: String?, mime: String?) {
        val target = Uri.parse(link)
        if (target.scheme == "blob" || target.scheme == "data") {
            // Made by the page itself: the page hands the bytes over.
            web.evaluateJavascript(
                """(async () => { try {
                    const blob = await (await fetch(${jsString(link)})).blob();
                    const reader = new FileReader();
                    reader.onload = () => FaroPhone.saveFile(reader.result.split(',')[1] || '', ${jsString(guessName(link, disposition, mime))}, blob.type || ${jsString(mime ?: "application/octet-stream")});
                    reader.readAsDataURL(blob);
                } catch (e) { FaroPhone.saveFailed(String(e)); } })();""",
                null
            )
            return
        }
        if (target.scheme != "https" && target.scheme != "http") return
        val name = guessName(link, disposition, mime)
        val request = DownloadManager.Request(target)
            .setTitle(name)
            .setMimeType(mime)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            .addRequestHeader("User-Agent", userAgent)
        if (target.host == host) CookieManager.getInstance().getCookie(link)?.let { request.addRequestHeader("Cookie", it) }
        val apk = mime == "application/vnd.android.package-archive" || name.endsWith(".apk", ignoreCase = true)
        // A new update replaces the copies of earlier ones (they piled up in Downloads).
        if (apk) removeUpdateDownloads()
        val id = getSystemService(DownloadManager::class.java).enqueue(request)
        downloads += id
        // Remembered with the version installed now: once the app runs a newer one, the update is done and its file goes.
        if (apk) Prefs.of(this).edit().putString(UPDATE_FROM, appVersion()).apply()
        Toast.makeText(this, getString(R.string.downloading, name), Toast.LENGTH_SHORT).show()
    }

    /** Downloads started here: when one finishes, it opens (an app update goes to the installer). */
    private val downloads = mutableSetOf<Long>()
    private val downloadDone = object : android.content.BroadcastReceiver() {
        override fun onReceive(context: android.content.Context, intent: Intent) {
            val id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
            if (!downloads.remove(id)) return
            openDownload(id)
        }
    }

    private fun openDownload(id: Long) {
        val dm = getSystemService(DownloadManager::class.java)
        val uri = dm.getUriForDownloadedFile(id)
        if (uri == null) {
            Toast.makeText(this, getString(R.string.download_failed), Toast.LENGTH_LONG).show()
            return
        }
        val mime = dm.getMimeTypeForDownloadedFile(id) ?: "application/octet-stream"
        val apk = mime == "application/vnd.android.package-archive"
        if (apk && !packageManager.canRequestPackageInstalls()) {
            // Android asks once whether this app may install updates; then the download opens again.
            pendingInstall = id
            Toast.makeText(this, getString(R.string.allow_installs), Toast.LENGTH_LONG).show()
            try {
                startActivity(Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            } catch (_: Exception) {}
            return
        }
        val open = Intent(Intent.ACTION_VIEW).setDataAndType(uri, if (apk) "application/vnd.android.package-archive" else mime)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            startActivity(open)
        } catch (_: Exception) {
            Toast.makeText(this, getString(R.string.download_saved), Toast.LENGTH_LONG).show()
        }
    }

    /**
     * Removes the app updates this app downloaded (the file goes with the download): before a new
     * one, and once the update is installed. Downloads still running are left alone.
     */
    private fun removeUpdateDownloads() {
        try {
            val dm = getSystemService(DownloadManager::class.java)
            val ids = mutableListOf<Long>()
            dm.query(DownloadManager.Query()).use { c ->
                val idCol = c.getColumnIndexOrThrow(DownloadManager.COLUMN_ID)
                val typeCol = c.getColumnIndexOrThrow(DownloadManager.COLUMN_MEDIA_TYPE)
                val titleCol = c.getColumnIndexOrThrow(DownloadManager.COLUMN_TITLE)
                val statusCol = c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)
                while (c.moveToNext()) {
                    val apk = c.getString(typeCol) == "application/vnd.android.package-archive" || (c.getString(titleCol) ?: "").endsWith(".apk", ignoreCase = true)
                    val status = c.getInt(statusCol)
                    if (apk && status != DownloadManager.STATUS_RUNNING && status != DownloadManager.STATUS_PENDING) ids += c.getLong(idCol)
                }
            }
            if (ids.isNotEmpty()) dm.remove(*ids.toLongArray())
        } catch (_: Exception) {
            // Nothing to clean, or the download list could not be read: the files stay.
        }
    }

    /** The update downloaded earlier is installed now (this app runs a newer version): its file goes. */
    private fun cleanFinishedUpdate() {
        val from = Prefs.of(this).getString(UPDATE_FROM, null) ?: return
        if (from == appVersion()) return
        removeUpdateDownloads()
        Prefs.of(this).edit().remove(UPDATE_FROM).apply()
    }

    /** An app update waiting for the owner to allow installs from this app. */
    private var pendingInstall = -1L

    private fun guessName(link: String, disposition: String?, mime: String?): String =
        URLUtil.guessFileName(link, disposition, mime).replace(Regex("[\\\\/:*?\"<>|]"), "_")

    private fun jsString(value: String): String = org.json.JSONObject.quote(value)

    private fun saveBytes(base64: String, name: String, mime: String) {
        try {
            val bytes = Base64.decode(base64, Base64.DEFAULT)
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, mime)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IllegalStateException("no room")
            contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            contentResolver.update(uri, values, null, null)
            Toast.makeText(this, getString(R.string.downloaded, name), Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            Toast.makeText(this, getString(R.string.download_failed), Toast.LENGTH_LONG).show()
        }
    }

    /** What Faro's pages may ask of the app. Only Faro's own pages ever load here. */
    inner class Bridge {
        /** Only Faro's own pages, over https, may use the app (an http page could have been tampered with on the way). */
        private fun fromFaro(): Boolean = Uri.parse(webUrl()).let { it.scheme == "https" && it.host == host }

        private fun webUrl(): String {
            var current = ""
            val done = java.util.concurrent.CountDownLatch(1)
            runOnUiThread { current = web.url.orEmpty(); done.countDown() }
            done.await(1, java.util.concurrent.TimeUnit.SECONDS)
            return current
        }

        @JavascriptInterface
        fun version(): String = appVersion()

        /**
         * The language Faro's page is in (auto, es or en): the app's own screens (this one, the
         * bubble, the widgets) follow it. Android 13 and later; earlier ones keep the phone's.
         */
        @JavascriptInterface
        fun setLanguage(choice: String) {
            if (!fromFaro() || android.os.Build.VERSION.SDK_INT < 33) return
            val wanted = when (choice) {
                "es", "en" -> android.os.LocaleList.forLanguageTags(choice)
                else -> android.os.LocaleList.getEmptyLocaleList()
            }
            runOnUiThread {
                try {
                    val locales = getSystemService(android.app.LocaleManager::class.java)
                    // Only a change: setting it makes Android recreate the screen.
                    if (locales.applicationLocales.toLanguageTags() != wanted.toLanguageTags()) locales.applicationLocales = wanted
                } catch (_: Exception) {}
            }
        }

        /** The call with the agent, run by the app: it goes on in the background. */
        @JavascriptInterface
        fun startCall() {
            if (!fromFaro()) return
            runOnUiThread { startNativeCall() }
        }

        /** The simple view came on or went: the wake phrase listens while it is on. */
        @JavascriptInterface
        fun simpleView(on: Boolean) {
            if (!fromFaro()) return
            Prefs.setSimpleOn(this@FaroWebActivity, on)
            runOnUiThread { WakeService.sync(this@FaroWebActivity) }
        }

        /** What the wake phrase is doing right now (listening, preparing, or what went wrong). */
        @JavascriptInterface
        fun wakeState(): String = if (fromFaro()) Prefs.wakeState(this@FaroWebActivity) else ""

        /** The wake phrase the simple view shows ("Say «hey Norton»"), or "" when it is off. */
        @JavascriptInterface
        fun wakePhrase(): String = if (fromFaro() && Prefs.wakeOn(this@FaroWebActivity) && !Prefs.paused(this@FaroWebActivity)) Prefs.wakePhrase(this@FaroWebActivity) else ""

        /** Faro Phone switched off ("off") or on ("on"), for the power button on Faro's page. */
        @JavascriptInterface
        fun powerState(): String = if (!fromFaro()) "" else if (Power.isOff(this@FaroWebActivity)) "off" else "on"

        /** The owner's power button on Faro's page: off stops everything on this phone, on brings it back. */
        @JavascriptInterface
        fun setPower(on: Boolean) {
            if (!fromFaro()) return
            runOnUiThread { Power.set(this@FaroWebActivity, !on) }
        }

        /** The simple view's quick buttons: the call starts with that request, said for the owner. */
        @JavascriptInterface
        fun startCallAsking(ask: String) {
            if (!fromFaro()) return
            Prefs.setCallTarget(this@FaroWebActivity, "main", null, ask.trim().take(800).ifEmpty { null })
            runOnUiThread { startNativeCall() }
        }

        /** The Companion screen: the call goes to its own conversation (children's or older people's), with an optional first request. */
        @JavascriptInterface
        fun startCallIn(session: String, ask: String) {
            if (!fromFaro()) return
            if (!Regex("^faro-mode-[a-z-]{2,40}$").matches(session)) return
            // A call is already on: nothing is kept for "the next call" (an old button's request
            // would open a later call, long after); the page sends it to the call going on instead.
            if (Prefs.talking(this@FaroWebActivity)) return
            Prefs.setCallTarget(this@FaroWebActivity, session, null, ask.trim().take(800).ifEmpty { null })
            runOnUiThread { startNativeCall() }
        }

        /** The Companion screen is open (or closed): calls go to it, and no bubble covers anything. */
        @JavascriptInterface
        fun companion(on: Boolean) {
            if (!fromFaro()) return
            Prefs.setCompanionOn(this@FaroWebActivity, on)
            Prefs.setSimpleOn(this@FaroWebActivity, on)
            runOnUiThread { WakeService.sync(this@FaroWebActivity) }
        }

        /** The sky around the phone (part of the day, weather, temperature) for the Companion's colours. */
        @JavascriptInterface
        fun sky(): String {
            if (!fromFaro()) return "{}"
            Sky.refresh(this@FaroWebActivity) { NortonWidgets.refresh(this@FaroWebActivity) }
            return Sky.json(this@FaroWebActivity)
        }

        /** The Companion screen fills the whole screen: the phone's own bars hide while it is open. */
        @JavascriptInterface
        fun immersive(on: Boolean) {
            if (!fromFaro()) return
            runOnUiThread {
                if (android.os.Build.VERSION.SDK_INT >= 30) {
                    val bars = android.view.WindowInsets.Type.systemBars()
                    window.insetsController?.let {
                        if (on) {
                            it.hide(bars)
                            it.systemBarsBehavior = android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                        } else it.show(bars)
                    }
                } else {
                    @Suppress("DEPRECATION")
                    window.decorView.systemUiVisibility = if (on) (android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or android.view.View.SYSTEM_UI_FLAG_FULLSCREEN or android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION) else 0
                }
            }
        }

        @JavascriptInterface
        fun endCall() {
            if (!fromFaro()) return
            FaroVoiceService.end(this@FaroWebActivity)
        }

        /** Who is calling the phone now ({"name","number"}), or "" when nothing rings. */
        @JavascriptInterface
        fun ringing(): String = if (fromFaro()) IncomingCalls.current?.toString().orEmpty() else ""

        @JavascriptInterface
        fun answerCall(): String = if (fromFaro()) IncomingCalls.answer(this@FaroWebActivity, true).orEmpty() else "not allowed"

        @JavascriptInterface
        fun declineCall(): String = if (fromFaro()) IncomingCalls.decline(this@FaroWebActivity).orEmpty() else "not allowed"

        /** off, listening, thinking, working or speaking. */
        @JavascriptInterface
        fun callState(): String {
            val state = Prefs.callState(this@FaroWebActivity)
            // A call left marked as on (the app stopped or the phone restarted mid-call) while no call
            // is running anywhere: it is over, so the screen does not stay stuck in a call.
            val live = FaroVoiceService.running || FaroAccessibilityService.instance?.conversationActive() == true
            if (state != "off" && !live) {
                Prefs.setCallState(this@FaroWebActivity, "off")
                Prefs.setTalking(this@FaroWebActivity, false)
                return "off"
            }
            return state
        }

        /** The car view: opens a driver's app (maps, waze, music, phone). False if there is none. */
        @JavascriptInterface
        fun openApp(kind: String): Boolean {
            if (!fromFaro()) return false
            val pm = packageManager
            val intent: Intent? = when (kind) {
                "maps" -> pm.getLaunchIntentForPackage("com.google.android.apps.maps")
                    ?: Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q="))
                "waze" -> pm.getLaunchIntentForPackage("com.waze")
                "music" -> listOf("com.spotify.music", "com.google.android.apps.youtube.music", "com.apple.android.music", "com.amazon.mp3", "deezer.android.app")
                    .firstNotNullOfOrNull { pm.getLaunchIntentForPackage(it) }
                    ?: Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_MUSIC)
                "phone" -> Intent(Intent.ACTION_DIAL)
                else -> null
            }
            intent ?: return false
            return beside(intent)
        }

        /** The car view: any app from the tablet's list (Faro is its home screen, so it has no other). */
        @JavascriptInterface
        fun launch(pkg: String): Boolean {
            if (!fromFaro() || pkg == packageName) return false
            val intent = packageManager.getLaunchIntentForPackage(pkg) ?: return false
            return beside(intent)
        }

        /** The apps a person can open, with their names and small icons, for the car view's list. */
        @JavascriptInterface
        fun listApps(): String {
            if (!fromFaro()) return "[]"
            val pm = packageManager
            val all = pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
                .filter { it.activityInfo.packageName != packageName }
                .distinctBy { it.activityInfo.packageName }
                .sortedBy { it.loadLabel(pm).toString().lowercase() }
            val list = org.json.JSONArray()
            for (info in all.take(120)) {
                list.put(
                    org.json.JSONObject()
                        .put("p", info.activityInfo.packageName)
                        .put("l", info.loadLabel(pm).toString())
                        .put("i", iconOf(info.loadIcon(pm)))
                )
            }
            return list.toString()
        }

        /** Music without leaving Faro: play or pause, next, previous, for whatever app is playing. */
        @JavascriptInterface
        fun media(action: String) {
            if (!fromFaro()) return
            val key = when (action) {
                "toggle" -> android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
                "next" -> android.view.KeyEvent.KEYCODE_MEDIA_NEXT
                "previous" -> android.view.KeyEvent.KEYCODE_MEDIA_PREVIOUS
                else -> return
            }
            val audio = getSystemService(android.media.AudioManager::class.java)
            audio.dispatchMediaKeyEvent(android.view.KeyEvent(android.view.KeyEvent.ACTION_DOWN, key))
            audio.dispatchMediaKeyEvent(android.view.KeyEvent(android.view.KeyEvent.ACTION_UP, key))
        }

        @JavascriptInterface
        fun musicPlaying(): Boolean = getSystemService(android.media.AudioManager::class.java).isMusicActive

        /** What the agent last put on, to show with the player's buttons ("" when it only resumed). */
        @JavascriptInterface
        fun nowPlaying(): String = if (fromFaro()) NowPlaying.label else ""

        /** How loud the agent's voice is right now (0..1): the Companion's mouth follows it. */
        @JavascriptInterface
        fun voiceLevel(): Float = if (fromFaro()) Conversation.voiceLevel else 0f

        /**
         * The Companion's eyes follow the person in front: the front camera on (asks for the camera
         * the first time) or off. Only where a face is reaches the page; no picture leaves the phone.
         */
        @JavascriptInterface
        fun watchFaces(on: Boolean): String {
            if (!fromFaro()) return "not allowed"
            if (!on) {
                FaceWatch.stop()
                return "off"
            }
            if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread { requestPermissions(arrayOf(Manifest.permission.CAMERA), ASK_CAMERA) }
                return "asking"
            }
            FaceWatch.start(this@FaroWebActivity)
            return "on"
        }

        /** Where the person in front is ("x,y,size", -1..1), or "" when nobody is seen. */
        @JavascriptInterface
        fun gaze(): String = if (fromFaro()) FaceWatch.latest() else ""

        /** How loud the owner is speaking right now (0..1): the Companion shows it is listening. */
        @JavascriptInterface
        fun micLevel(): Float = if (fromFaro()) Conversation.micLevel else 0f

        /** Whether Faro is this tablet's home screen (then the car view has no "exit"). */
        @JavascriptInterface
        fun isHome(): Boolean = CarHomeActivity.isHome(this@FaroWebActivity)

        /** The car view keeps the screen on while it is open. */
        @JavascriptInterface
        fun keepAwake(on: Boolean) {
            if (!fromFaro()) return
            runOnUiThread {
                if (on) window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }

        /** The microphone is muted during the call (the call goes on). */
        @JavascriptInterface
        fun muted(): Boolean = Prefs.talking(this@FaroWebActivity) && Conversation.muted

        @JavascriptInterface
        fun setMuted(on: Boolean) {
            if (!fromFaro() || !Prefs.talking(this@FaroWebActivity)) return
            Conversation.muted = on
            FaroAccessibilityService.instance?.setMuted(on)
        }

        @JavascriptInterface
        fun openSettings() {
            if (!fromFaro()) return
            runOnUiThread { startActivity(Intent(this@FaroWebActivity, MainActivity::class.java)) }
        }

        @JavascriptInterface
        fun saveFile(base64: String, name: String, mime: String) {
            if (!fromFaro()) return
            runOnUiThread { saveBytes(base64, name, mime) }
        }

        /** Whether the agent is on the home screen under its own name: "pinned", "ask" or "unsupported" ("" outside Faro). */
        @JavascriptInterface
        fun agentShortcut(): String = if (fromFaro()) AgentShortcut.state(this@FaroWebActivity) else ""

        /**
         * Asks the home screen for the agent under its own name and picture (base64; empty for its
         * initial): the person confirms it there. Only when they tapped the button for it in Faro.
         */
        @JavascriptInterface
        fun pinAgent(name: String, picture: String): String {
            if (!fromFaro() || name.length > 200 || picture.length > 5_000_000) return "not allowed"
            return AgentShortcut.ask(this@FaroWebActivity, name, picture)
        }

        /** Puts text on the phone's clipboard: the WebView's own clipboard API often fails silently. */
        @JavascriptInterface
        fun copyText(text: String): Boolean {
            if (!fromFaro() || text.length > 10_000) return false
            return try {
                val clipboard = getSystemService(android.content.ClipboardManager::class.java)
                clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Faro", text))
                true
            } catch (e: Exception) { false }
        }

        @JavascriptInterface
        fun saveFailed(reason: String) {
            runOnUiThread { Toast.makeText(this@FaroWebActivity, getString(R.string.download_failed), Toast.LENGTH_LONG).show() }
        }
    }

    private fun appVersion(): String = try {
        packageManager.getPackageInfo(packageName, 0).versionName ?: "?"
    } catch (e: Exception) { "?" }

    /**
     * Opens an app from the car view. On a tablet it goes beside Faro (split screen: the map on
     * one side, the call and the buttons on the other) where Android allows it; otherwise full
     * screen, and the home button or the bubble brings Faro back.
     */
    private fun beside(intent: Intent): Boolean {
        var flags = Intent.FLAG_ACTIVITY_NEW_TASK
        if (resources.configuration.smallestScreenWidthDp >= 560 && Prefs.splitApps(this)) flags = flags or Intent.FLAG_ACTIVITY_LAUNCH_ADJACENT
        return try {
            startActivity(intent.addFlags(flags))
            true
        } catch (_: Exception) {
            try {
                startActivity(intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                true
            } catch (_: Exception) {
                false
            }
        }
    }

    private fun iconOf(drawable: android.graphics.drawable.Drawable): String {
        val size = 96
        val bitmap = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bitmap)
        drawable.setBounds(0, 0, size, size)
        drawable.draw(canvas)
        val out = java.io.ByteArrayOutputStream()
        bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out)
        bitmap.recycle()
        return "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    companion object {
        /** Opened by the home button (Faro is the car tablet's home screen): the car view. */
        const val EXTRA_CAR = "os.faro.phone.CAR"
        private const val SCAN_DOCUMENT = 7311
        /** The app version when its update was downloaded. */
        private const val UPDATE_FROM = "update-downloaded-from"
        /** Open in the simple view (after a call whose task is done). */
        const val EXTRA_SIMPLE = "os.faro.phone.SIMPLE"
        /** Also start a call once Faro is open (the Companion widget's face). */
        const val EXTRA_CALL = "os.faro.phone.CALL"
        private const val PICK_FILES = 11
        private const val ASK_MIC = 12
        private const val ASK_CALL = 13
        private const val ASK_NOTIFY = 14
        private const val ASK_CAMERA = 15
        private const val ASK_WEB_CAMERA = 16

        /** Faro is the app in front (the call's pill stays off it). */
        @Volatile
        var onScreen = false

        @Volatile
        private var shown: FaroWebActivity? = null

        /** The call's voice shows something on the Companion screen (only these fields, quoted as JSON). */
        fun show(msg: org.json.JSONObject) {
            val clean = org.json.JSONObject()
                .put("thing", msg.optString("thing").take(20))
                .put("color", msg.optString("color").take(12))
                .put("text", msg.optString("text").take(24))
                .put("count", msg.optInt("count", 1))
            val activity = shown ?: return
            activity.runOnUiThread {
                if (activity::web.isInitialized) activity.web.evaluateJavascript("window.dispatchEvent(new CustomEvent('faro:show',{detail:JSON.parse(${org.json.JSONObject.quote(clean.toString())})}))", null)
            }
        }

        /** A card from the agent's work: the Companion shows it (the page checks every field again). */
        fun card(card: org.json.JSONObject) {
            val text = card.toString()
            if (text.length > 6000) return
            val activity = shown ?: return
            activity.runOnUiThread {
                if (activity::web.isInitialized) activity.web.evaluateJavascript("window.dispatchEvent(new CustomEvent('faro:card',{detail:JSON.parse(${org.json.JSONObject.quote(text)})}))", null)
            }
        }

        /** The call's voice chose a face (happy, love…): the Companion screen shows it. */
        fun face(expression: String) {
            if (!Regex("^[a-z]{2,20}$").matches(expression)) return
            val activity = shown ?: return
            activity.runOnUiThread {
                if (activity::web.isInitialized) activity.web.evaluateJavascript("window.dispatchEvent(new CustomEvent('faro:face',{detail:'$expression'}))", null)
            }
        }

        /** The phone started or stopped ringing: Faro's page (the simple view) looks again. */
        fun ringingChanged() {
            val activity = shown ?: return
            activity.runOnUiThread {
                if (activity::web.isInitialized) activity.web.evaluateJavascript("window.dispatchEvent(new Event('faro:ringing'))", null)
            }
        }
    }
}
