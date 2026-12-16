package app.vetro.launcher.data

import android.app.Notification
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot

/**
 * Legge le notifiche (solo il numero per app) per i "pallini" sulle icone,
 * e dà accesso alla musica in riproduzione. Va attivato dall'utente in "Accesso alle notifiche".
 */
class VetroNotificationService : NotificationListenerService() {
    override fun onListenerConnected() {
        Notifs.connected = true
        recount()
        Notifs.onConnected?.invoke()
    }

    override fun onListenerDisconnected() {
        Notifs.connected = false
        Snapshot.withMutableSnapshot { Notifs.counts.clear() }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) = recount()
    override fun onNotificationRemoved(sbn: StatusBarNotification?) = recount()

    private fun recount() {
        val list = runCatching { activeNotifications }.getOrNull() ?: return
        val map = HashMap<String, Int>()
        for (n in list) {
            if (n.isOngoing || !n.isClearable) continue
            if (n.notification.flags and Notification.FLAG_GROUP_SUMMARY != 0) continue
            val num = n.notification.number.takeIf { it > 0 } ?: 1
            map[n.packageName] = (map[n.packageName] ?: 0) + num
        }
        Snapshot.withMutableSnapshot {
            Notifs.counts.keys.retainAll(map.keys)
            Notifs.counts.putAll(map)
        }
    }
}

object Notifs {
    val counts = mutableStateMapOf<String, Int>()
    var connected by mutableStateOf(false)
    var onConnected: (() -> Unit)? = null

    fun component(ctx: Context) = ComponentName(ctx, VetroNotificationService::class.java)

    fun hasAccess(ctx: Context): Boolean = runCatching {
        ctx.getSystemService(NotificationManager::class.java).isNotificationListenerAccessGranted(component(ctx))
    }.getOrDefault(false)

    fun accessIntent(ctx: Context): Intent =
        if (Build.VERSION.SDK_INT >= 30) {
            Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, component(ctx).flattenToString())
        } else Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)

    fun requestAccess(ctx: Context) {
        val ok = runCatching { ctx.startActivity(accessIntent(ctx).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess
        if (!ok) runCatching {
            ctx.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }
}
