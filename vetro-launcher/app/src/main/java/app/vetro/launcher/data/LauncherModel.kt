package app.vetro.launcher.data

import android.app.Application
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.MediaStore
import android.provider.Telephony
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch

/** Stato condiviso del launcher: app, disposizione, recenti, impostazioni. Vive quanto il processo. */
class LauncherModel(private val app: Application) {

    val repo = AppRepository(app)
    val weather = WeatherRepository(app)
    val icons = IconCache(app)
    val settings = LauncherSettings(app)
    val media = MediaHub(app)
    val controls = SystemControls(app)

    /** Pacchetto dell'app Calendario predefinita (la sua icona mostra la data di oggi). */
    val calendarPackage: String? by lazy {
        runCatching {
            app.packageManager.resolveActivity(
                Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_CALENDAR), 0
            )?.activityInfo?.packageName?.takeIf { it != "android" }
        }.getOrNull()
    }

    private val sp = app.getSharedPreferences("vetro_layout", Context.MODE_PRIVATE)
    private val scope = MainScope()

    var apps by mutableStateOf<List<AppInfo>>(emptyList())
        private set
    var appsByKey by mutableStateOf<Map<String, AppInfo>>(emptyMap())
        private set
    var layout by mutableStateOf(HomeLayout.fromJson(sp.getString("layout", null)) ?: HomeLayout.EMPTY)
        private set
    var recents by mutableStateOf(sp.getString("recents", "")!!.split(',').filter { it.isNotEmpty() })
        private set

    /** Incrementato quando si preme Home mentre si è già nella Home. */
    val homePressed = mutableIntStateOf(0)
    /** Incrementato quando si torna alla Home da un'app aperta da Vetro. */
    val returnedHome = mutableIntStateOf(0)
    var pendingReturn = false
    /** Incrementato a ogni ritorno in primo piano (per rileggere lo stato di sistema). */
    val resumed = mutableIntStateOf(0)

    fun onResume() {
        resumed.intValue++
        media.start()
        controls.refreshStats()
    }

    private var hasLayout = sp.contains("layout")

    init {
        repo.onPackageChanged = { pkg -> icons.evictPackage(pkg) }
        Notifs.onConnected = { media.start() }
        scope.launch {
            repo.apps.filterNotNull().collect { list ->
                apps = list
                appsByKey = list.associateBy { it.key }
                reconcile(list)
            }
        }
    }

    fun updateLayout(l: HomeLayout, persist: Boolean = true) {
        layout = l
        if (persist) {
            hasLayout = true
            sp.edit().putString("layout", l.toJson()).apply()
        }
    }

    fun noteLaunch(key: String) {
        recents = (listOf(key) + (recents - key)).take(8)
        sp.edit().putString("recents", recents.joinToString(",")).apply()
    }

    fun resetLayout() {
        if (apps.isNotEmpty()) updateLayout(defaultLayout(apps))
    }

    private fun reconcile(list: List<AppInfo>) {
        if (list.isEmpty()) return
        if (!hasLayout) {
            updateLayout(defaultLayout(list))
            return
        }
        val keys = list.mapTo(HashSet()) { it.key }
        val cur = layout
        var l = HomeLayout(
            pages = cur.pages.map { p -> p.filter { it in keys } },
            dock = cur.dock.filter { it in keys },
            hidden = cur.hidden.filterTo(HashSet()) { it in keys },
        )
        val placed = HashSet<String>().apply { l.pages.forEach(::addAll); addAll(l.dock); addAll(l.hidden) }
        // Le app nuove finiscono in fondo, come su iPhone.
        list.filter { it.key !in placed }.sortedBy { it.firstInstall }.forEach { a ->
            l = l.insertGrid(a.key, (l.pages.size - 1).coerceAtLeast(0), Int.MAX_VALUE)
        }
        l = l.compact()
        if (l != cur) updateLayout(l)
    }

    private fun defaultLayout(list: List<AppInfo>): HomeLayout {
        val pm = app.packageManager
        fun pkgFor(i: Intent): String? =
            runCatching { pm.resolveActivity(i, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName }
                .getOrNull()?.takeIf { it != "android" }

        val mine = list.filter { !it.isWork }
        fun firstOf(pkgs: List<String?>) = pkgs.firstNotNullOfOrNull { p -> mine.firstOrNull { it.packageName == p } }

        val dock = listOfNotNull(
            firstOf(listOf(pkgFor(Intent(Intent.ACTION_DIAL)), "com.google.android.dialer", "com.android.contacts")),
            firstOf(listOf(runCatching { Telephony.Sms.getDefaultSmsPackage(app) }.getOrNull(),
                "com.google.android.apps.messaging", "com.android.mms", "com.whatsapp")),
            firstOf(listOf(pkgFor(Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com"))),
                "com.android.chrome", "com.mi.globalbrowser", "org.mozilla.firefox")),
            firstOf(listOf(pkgFor(Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA)),
                "com.android.camera", "com.google.android.GoogleCamera")),
        ).map { it.key }.distinct().toMutableList()
        for (a in mine) { if (dock.size >= HomeLayout.DOCK_SIZE) break; if (a.key !in dock) dock += a.key }

        val rest = list.filter { it.key !in dock }
        val first = FIRST_PAGE.mapNotNull { p -> rest.firstOrNull { it.packageName == p }?.key }.distinct()
        val others = rest.map { it.key }.filter { it !in first }
        // Prima pagina: widget + 16 app comuni; poi le altre in ordine alfabetico.
        val cap0 = HomeLayout.PAGE_SIZE - HomeLayout.WIDGET_CELLS
        val ordered = first + others
        val pages = listOf(ordered.take(cap0)) + ordered.drop(cap0).chunked(HomeLayout.PAGE_SIZE)
        return HomeLayout(pages, dock, emptySet(), widgets = true)
    }

    companion object {
        /** App di sistema comuni (Xiaomi/Google) messe in prima pagina se presenti. */
        private val FIRST_PAGE = listOf(
            "com.google.android.gm", "com.android.calendar", "com.xiaomi.calendar", "com.google.android.calendar",
            "com.miui.gallery", "com.google.android.apps.photos", "com.android.deskclock",
            "com.google.android.deskclock", "com.miui.weather2", "com.google.android.apps.maps",
            "com.miui.notes", "com.google.android.keep", "com.android.vending", "com.google.android.youtube",
            "com.miui.calculator", "com.google.android.calculator", "com.android.contacts",
            "com.google.android.contacts", "com.mi.android.globalFileexplorer", "com.android.fileexplorer",
            "com.google.android.apps.nbu.files", "com.miui.securitycenter", "com.whatsapp",
            "com.instagram.android", "com.spotify.music", "com.android.settings",
        )
    }
}
