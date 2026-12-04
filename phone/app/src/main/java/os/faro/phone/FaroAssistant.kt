package os.faro.phone

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.SpeechRecognizer

/**
 * What makes Faro Phone selectable as the phone's digital assistant (Settings → Default apps →
 * Digital assistant app). Holding the power button then opens a session here, which starts a
 * call with the agent over whatever is on screen.
 */
class FaroInteractionService : VoiceInteractionService()

class FaroSessionService : VoiceInteractionSessionService() {
    override fun onNewSession(args: Bundle?): VoiceInteractionSession = FaroSession(this)
}

class FaroSession(context: Context) : VoiceInteractionSession(context) {
    override fun onShow(args: Bundle?, showFlags: Int) {
        super.onShow(args, showFlags)
        // The call starts from the invisible starter (Android lets the microphone start from there),
        // and this session gets out of the way at once.
        try {
            startAssistantActivity(Intent(context, VoiceActivity::class.java).setAction(Intent.ACTION_ASSIST))
        } catch (_: Exception) {
            try {
                context.startActivity(Intent(context, VoiceActivity::class.java).setAction(Intent.ACTION_ASSIST).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: Exception) {}
        }
        hide()
    }
}

/**
 * Android asks an assistant to bring a speech recognizer too, and makes it the phone's default
 * for apps that use the system's one. This one hands each request to the phone's own recognizer
 * (Google's, usually), so dictation in other apps keeps working exactly as before.
 */
class FaroRecognitionService : RecognitionService() {

    private var inner: SpeechRecognizer? = null

    private fun other(): ComponentName? {
        val found = packageManager.queryIntentServices(Intent(SERVICE_INTERFACE), 0)
            .map { ComponentName(it.serviceInfo.packageName, it.serviceInfo.name) }
            .filter { it.packageName != packageName }
        return found.firstOrNull { it.packageName.startsWith("com.google") } ?: found.firstOrNull()
    }

    override fun onStartListening(recognizerIntent: Intent, listener: Callback) {
        inner?.destroy()
        val target = other()
        if (target == null) {
            listener.error(SpeechRecognizer.ERROR_CLIENT)
            return
        }
        val recognizer = SpeechRecognizer.createSpeechRecognizer(this, target)
        inner = recognizer
        recognizer.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) = safe { listener.readyForSpeech(params ?: Bundle()) }
            override fun onBeginningOfSpeech() = safe { listener.beginningOfSpeech() }
            override fun onRmsChanged(rmsdB: Float) = safe { listener.rmsChanged(rmsdB) }
            override fun onBufferReceived(buffer: ByteArray?) = safe { if (buffer != null) listener.bufferReceived(buffer) }
            override fun onEndOfSpeech() = safe { listener.endOfSpeech() }
            override fun onError(error: Int) = safe { listener.error(error) }
            override fun onResults(results: Bundle?) = safe { listener.results(results ?: Bundle()) }
            override fun onPartialResults(partialResults: Bundle?) = safe { listener.partialResults(partialResults ?: Bundle()) }
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        recognizer.startListening(recognizerIntent)
    }

    override fun onStopListening(listener: Callback) {
        inner?.stopListening()
    }

    override fun onCancel(listener: Callback) {
        inner?.cancel()
    }

    override fun onDestroy() {
        inner?.destroy()
        inner = null
        super.onDestroy()
    }

    private inline fun safe(block: () -> Unit) {
        try { block() } catch (_: Exception) {}
    }
}
