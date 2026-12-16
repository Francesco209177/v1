package app.vetro.launcher.data

import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.LauncherApps
import android.content.pm.ShortcutInfo
import android.graphics.Rect
import android.graphics.drawable.Drawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.UserHandle
import android.os.UserManager
import java.text.Collator
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** Elenca le app installate (tutti i profili) e segue installazioni e rimozioni. */
class AppRepository(private val context: Context) {

    private val launcherApps = context.getSystemService(LauncherApps::class.java)
    private val userManager = context.getSystemService(UserManager::class.java)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val requests = Channel<Unit>(Channel.CONFLATED)

    private val _apps = MutableStateFlow<List<AppInfo>?>(null)
    /** null finché il primo caricamento non è terminato. */
    val apps: StateFlow<List<AppInfo>?> = _apps.asStateFlow()

    /** Chiamato sul main thread quando un pacchetto cambia (per invalidare le icone). */
    var onPackageChanged: ((String) -> Unit)? = null

    private val callback = object : LauncherApps.Callback() {
        override fun onPackageRemoved(packageName: String, user: UserHandle) = changed(packageName)
        override fun onPackageAdded(packageName: String, user: UserHandle) = changed(packageName)
        override fun onPackageChanged(packageName: String, user: UserHandle) = changed(packageName)
        override fun onPackagesAvailable(packageNames: Array<out String>, user: UserHandle, replacing: Boolean) =
            packageNames.forEach(::changed)
        override fun onPackagesUnavailable(packageNames: Array<out String>, user: UserHandle, replacing: Boolean) =
            packageNames.forEach(::changed)
    }

    init {
        launcherApps.registerCallback(callback, Handler(Looper.getMainLooper()))
        scope.launch {
            for (unused in requests) {
                delay(120) // raggruppa eventi ravvicinati
                _apps.value = load()
            }
        }
        refresh()
    }

    fun refresh() {
        requests.trySend(Unit)
    }

    private fun changed(pkg: String) {
        onPackageChanged?.invoke(pkg)
        refresh()
    }

    private fun load(): List<AppInfo> {
        val self = context.packageName
        val me = Process.myUserHandle()
        val out = ArrayList<AppInfo>()
        for (user in userManager.userProfiles) {
            if (user != me && runCatching { userManager.isQuietModeEnabled(user) }.getOrDefault(false)) continue
            val serial = userManager.getSerialNumberForUser(user)
            val list = runCatching { launcherApps.getActivityList(null, user) }.getOrDefault(emptyList())
            for (lai in list) {
                val cn = lai.componentName
                if (cn.packageName == self) continue
                val ai = lai.applicationInfo
                out += AppInfo(
                    key = cn.flattenToShortString() + "#" + serial,
                    label = lai.label?.toString()?.trim().orEmpty().ifEmpty { cn.packageName },
                    component = cn,
                    user = user,
                    category = ai.category,
                    firstInstall = lai.firstInstallTime,
                    isSystem = ai.flags and
                        (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0,
                    isWork = user != me,
                    activity = lai,
                )
            }
        }
        val collator = Collator.getInstance(Locale.getDefault()).apply { strength = Collator.PRIMARY }
        out.sortWith { a, b -> collator.compare(a.label, b.label) }
        return out
    }

    fun launch(app: AppInfo, bounds: Rect?, options: Bundle?): Boolean = try {
        launcherApps.startMainActivity(app.component, app.user, bounds, options)
        true
    } catch (e: Exception) {
        false
    }

    fun openDetails(app: AppInfo, bounds: Rect?) {
        runCatching { launcherApps.startAppDetailsActivity(app.component, app.user, bounds, null) }
    }

    /** Scorciatoie dell'app (solo se Vetro è la Home predefinita). */
    fun shortcuts(app: AppInfo): List<ShortcutInfo> = try {
        if (!launcherApps.hasShortcutHostPermission()) emptyList()
        else {
            val q = LauncherApps.ShortcutQuery()
                .setPackage(app.packageName)
                .setQueryFlags(
                    LauncherApps.ShortcutQuery.FLAG_MATCH_DYNAMIC or
                        LauncherApps.ShortcutQuery.FLAG_MATCH_MANIFEST
                )
            launcherApps.getShortcuts(q, app.user).orEmpty()
                .filter { it.isEnabled && (it.activity == null || it.activity == app.component) }
                .sortedWith(compareBy({ !it.isDeclaredInManifest }, { it.rank }))
                .take(4)
        }
    } catch (e: Exception) {
        emptyList()
    }

    fun shortcutIcon(s: ShortcutInfo): Drawable? =
        runCatching { launcherApps.getShortcutIconDrawable(s, context.resources.displayMetrics.densityDpi) }.getOrNull()

    fun startShortcut(s: ShortcutInfo, bounds: Rect?) {
        runCatching { launcherApps.startShortcut(s, bounds, null) }
    }
}
