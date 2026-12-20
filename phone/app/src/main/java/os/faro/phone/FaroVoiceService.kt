package os.faro.phone

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder

/**
 * Keeps the microphone usable while other apps are on screen: Android lets an app listen
 * in the background only while it shows this kind of notification. Started from the
 * screen (the voice starter), so Android allows it; ends with the conversation.
 */
class FaroVoiceService : Service() {

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        running = true
        if (intent?.action == ACTION_END) {
            endCall()
            stopSelf()
            return START_NOT_STICKY
        }
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.voice_channel), NotificationManager.IMPORTANCE_LOW))
        val end = PendingIntent.getService(
            this, 3, Intent(this, FaroVoiceService::class.java).setAction(ACTION_END),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val agent = Prefs.agent(this) ?: getString(R.string.agent_default)
        val notification = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notif)
            .setContentTitle(getString(R.string.voice_notif, agent))
            .setOngoing(true)
            .addAction(Notification.Action.Builder(null, getString(R.string.bubble_end), end).build())
            .build()
        try {
            if (android.os.Build.VERSION.SDK_INT >= 30) startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            else startForeground(NOTIF_ID, notification)
        } catch (e: Exception) {
            FaroAccessibilityService.instance?.conversationProblem(getString(R.string.mic_permission))
            stopSelf()
            return START_NOT_STICKY
        }
        // Switched off: no call at all, whatever asked for it (widget, power button, the car).
        if (Power.refuse(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        // One call at a time: a call already on its own line goes on there, even if phone control
        // came back meanwhile (two lines would be two calls answering at once).
        if (link != null) return START_NOT_STICKY
        val service = FaroAccessibilityService.instance
        if (service != null) {
            service.beginConversation()
        } else {
            // Phone control is off: the call gets a line of its own, just to talk.
            if (link == null) link = CallLink(this) { stopSelf() }.also { it.start() }
        }
        return START_NOT_STICKY
    }

    /** The call in this service, if it has its own line. */
    private var link: CallLink? = null

    private fun endCall() {
        link?.end()
        link = null
        FaroAccessibilityService.instance?.endConversation()
    }

    override fun onDestroy() {
        running = false
        endCall()
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "faro-voice"
        private const val NOTIF_ID = 2
        const val ACTION_END = "os.faro.phone.END_CONVERSATION"

        /** This service is up (a call may be on it). */
        @Volatile var running = false
            private set

        /** Ends the call, whichever line it is on. */
        fun end(context: Context) {
            FaroAccessibilityService.instance?.endConversation()
            // Hanging up always shows the call as ended, even if nothing was there to end it.
            Prefs.setCallState(context, "off")
            Prefs.setTalking(context, false)
            stop(context)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, FaroVoiceService::class.java))
        }
    }
}
