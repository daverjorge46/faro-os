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
        if (intent?.action == ACTION_END) {
            FaroAccessibilityService.instance?.endConversation()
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
            startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } catch (e: Exception) {
            FaroAccessibilityService.instance?.conversationProblem(getString(R.string.mic_permission))
            stopSelf()
            return START_NOT_STICKY
        }
        val service = FaroAccessibilityService.instance
        if (service == null) stopSelf() else service.beginConversation()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        FaroAccessibilityService.instance?.endConversation()
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "faro-voice"
        private const val NOTIF_ID = 2
        const val ACTION_END = "os.faro.phone.END_CONVERSATION"

        fun stop(context: Context) {
            context.stopService(Intent(context, FaroVoiceService::class.java))
        }
    }
}
