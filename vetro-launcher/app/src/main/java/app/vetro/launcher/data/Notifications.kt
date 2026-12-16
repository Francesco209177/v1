package app.vetro.launcher.data

import android.app.ActivityOptions
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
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
        Notifs.service = this
        recount()
        Notifs.onConnected?.invoke()
    }

    override fun onListenerDisconnected() {
        Notifs.connected = false
        if (Notifs.service === this) Notifs.service = null
        Snapshot.withMutableSnapshot {
            Notifs.counts.clear()
            Notifs.items.clear()
        }
    }

    override fun onDestroy() {
        if (Notifs.service === this) Notifs.service = null
        super.onDestroy()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) = recount()
    override fun onNotificationRemoved(sbn: StatusBarNotification?) = recount()

    private fun recount() {
        val list = runCatching { activeNotifications }.getOrNull() ?: return
        val map = HashMap<String, Int>()
        val items = ArrayList<NotifItem>()
        for (n in list) {
            if (n.isOngoing || !n.isClearable) continue
            if (n.notification.flags and Notification.FLAG_GROUP_SUMMARY != 0) continue
            val num = n.notification.number.takeIf { it > 0 } ?: 1
            map[n.packageName] = (map[n.packageName] ?: 0) + num
            NotifItem.from(n)?.let(items::add)
        }
        items.sortByDescending { it.time }
        Snapshot.withMutableSnapshot {
            Notifs.counts.keys.retainAll(map.keys)
            Notifs.counts.putAll(map)
            Notifs.items.clear()
            Notifs.items.addAll(items.take(MAX_ITEMS))
        }
    }

    private companion object {
        const val MAX_ITEMS = 60
    }
}

/** Una notifica come la mostra il Centro Notifiche di Vetro. */
class NotifItem(
    val key: String,
    val pkg: String,
    val title: String,
    val text: String,
    val time: Long,
    val intent: PendingIntent?,
    val autoCancel: Boolean,
) {
    companion object {
        fun from(n: StatusBarNotification): NotifItem? {
            val e = n.notification.extras
            val title = (e.getCharSequence(Notification.EXTRA_TITLE_BIG) ?: e.getCharSequence(Notification.EXTRA_TITLE))
                ?.toString()?.trim().orEmpty()
            val text = (e.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: e.getCharSequence(Notification.EXTRA_TEXT))
                ?.toString()?.trim().orEmpty()
            if (title.isEmpty() && text.isEmpty()) return null
            return NotifItem(
                key = n.key,
                pkg = n.packageName,
                title = title,
                text = text,
                time = n.notification.`when`.takeIf { it > 0 } ?: n.postTime,
                intent = n.notification.contentIntent,
                autoCancel = n.notification.flags and Notification.FLAG_AUTO_CANCEL != 0,
            )
        }
    }
}

object Notifs {
    val counts = mutableStateMapOf<String, Int>()
    /** Notifiche attive, dalla più recente. */
    val items = mutableStateListOf<NotifItem>()
    var connected by mutableStateOf(false)
    var onConnected: (() -> Unit)? = null
    internal var service: VetroNotificationService? = null

    /** Toglie una notifica (come scorrerla via nella tendina). */
    fun dismiss(keys: Collection<String>) {
        val s = service
        if (s != null) runCatching { s.cancelNotifications(keys.toTypedArray()) }
        Snapshot.withMutableSnapshot { items.removeAll { it.key in keys } }
    }

    fun dismissAll() {
        runCatching { service?.cancelAllNotifications() }
        Snapshot.withMutableSnapshot { items.clear() }
    }

    /** Apre la notifica nella sua app; se non si può, apre l'app. */
    fun open(ctx: Context, item: NotifItem) {
        val pi = item.intent
        val ok = pi != null && runCatching {
            val opts = ActivityOptions.makeBasic()
            if (Build.VERSION.SDK_INT >= 36) {
                opts.setPendingIntentBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOW_IF_VISIBLE)
            } else if (Build.VERSION.SDK_INT >= 34) {
                @Suppress("DEPRECATION")
                opts.setPendingIntentBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED)
            }
            pi.send(ctx, 0, null, null, null, null, opts.toBundle())
        }.isSuccess
        if (!ok) runCatching {
            ctx.packageManager.getLaunchIntentForPackage(item.pkg)
                ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                ?.let(ctx::startActivity)
        }
        if (item.autoCancel) dismiss(listOf(item.key))
    }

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
