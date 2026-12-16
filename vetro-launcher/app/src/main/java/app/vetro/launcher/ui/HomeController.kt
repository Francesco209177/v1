package app.vetro.launcher.ui

import android.annotation.SuppressLint
import android.app.ActivityOptions
import android.app.SearchManager
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.net.Uri
import android.view.View
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.pager.PagerState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import app.vetro.launcher.data.AppInfo
import app.vetro.launcher.data.HomeLayout
import app.vetro.launcher.data.LauncherModel
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

enum class MenuSource { Home, Dock, Library }

sealed interface Overlay {
    data object None : Overlay
    data class Search(val library: Boolean) : Overlay
    data class Menu(val app: AppInfo, val rect: Rect, val source: MenuSource) : Overlay
    data class Category(val title: String, val apps: List<AppInfo>) : Overlay
    data class Remove(val app: AppInfo) : Overlay
    data class Settings(val tab: Int = 0) : Overlay
    data object Control : Overlay
    data object Welcome : Overlay
    /** Guida per collegare musica e notifiche (accesso alle notifiche). */
    data object NotifHelp : Overlay
    data object LockHelp : Overlay
    /** Centro Notifiche di Vetro (scorri giù dall'alto a sinistra). */
    data object Notifications : Overlay
}

@Stable
class DragState(val key: String, val grab: Offset, start: Offset) {
    var pos by mutableStateOf(start)
    var edgeDir by mutableIntStateOf(0)
}

class Hit(val key: String, val rect: Rect, val inDock: Boolean, val badge: Boolean)

class ShortcutItem(val info: ShortcutInfo, val label: String, val icon: ImageBitmap?)

/** Stato e azioni della Home (modalità modifica, pannelli, trascinamento, avvio app). */
@Stable
class HomeController(
    val model: LauncherModel,
    val pager: PagerState,
    private val scope: CoroutineScope,
    private val view: View,
    private val haptics: HapticFeedback,
) {
    var metrics: HomeMetrics? = null
    var editMode by mutableStateOf(false)
        private set
    var overlay by mutableStateOf<Overlay>(Overlay.None)
    var pressedKey by mutableStateOf<String?>(null)
    var drag by mutableStateOf<DragState?>(null)
        private set

    val homeScale = Animatable(1f)
    val homeAlpha = Animatable(1f)

    private val layout get() = model.layout
    val homePageCount get() = layout.pages.size

    // ---------- avvio app ----------

    fun launch(app: AppInfo, rect: Rect?) {
        val r = rect?.takeIf { !it.isEmpty }?.let {
            android.graphics.Rect(it.left.roundToInt(), it.top.roundToInt(), it.right.roundToInt(), it.bottom.roundToInt())
        }
        // L'app si apre "ingrandendosi" dall'icona.
        val opts = r?.let { ActivityOptions.makeScaleUpAnimation(view, it.left, it.top, it.width(), it.height()).toBundle() }
        if (!model.repo.launch(app, r, opts)) return
        model.noteLaunch(app.key)
        model.pendingReturn = true
        scope.launch { homeScale.animateTo(1.06f, tween(260, easing = FastOutSlowInEasing)) }
        scope.launch {
            delay(350)
            if (overlay !is Overlay.None) overlay = Overlay.None
            delay(1200)
            // Se l'app non si è aperta davvero, rimetti la Home a posto.
            if (view.hasWindowFocus() && homeScale.value != 1f) {
                model.pendingReturn = false
                homeScale.animateTo(1f, spring(0.85f, 300f))
            }
        }
    }

    fun launchKey(key: String, rect: Rect?) {
        model.appsByKey[key]?.let { launch(it, rect) }
    }

    /** Ritorno alla Home dopo un'app: la Home "rientra" con un leggero zoom, come su iPhone. */
    suspend fun onReturnHome() = coroutineScope {
        homeScale.snapTo(1.08f)
        homeAlpha.snapTo(0.3f)
        launch { homeScale.animateTo(1f, spring(0.86f, 240f)) }
        launch { homeAlpha.animateTo(1f, tween(240)) }
    }

    fun openDetails(app: AppInfo, rect: Rect?) {
        overlay = Overlay.None
        model.repo.openDetails(app, rect?.let {
            android.graphics.Rect(it.left.roundToInt(), it.top.roundToInt(), it.right.roundToInt(), it.bottom.roundToInt())
        })
    }

    fun uninstall(app: AppInfo) {
        overlay = Overlay.None
        runCatching {
            view.context.startActivity(
                Intent(Intent.ACTION_DELETE, Uri.fromParts("package", app.packageName, null))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        }
    }

    fun webSearch(q: String) {
        val ctx = view.context
        val ok = runCatching {
            ctx.startActivity(Intent(Intent.ACTION_WEB_SEARCH).putExtra(SearchManager.QUERY, q).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }.isSuccess
        if (!ok) runCatching {
            ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.google.com/search?q=" + Uri.encode(q)))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
        overlay = Overlay.None
    }

    suspend fun loadShortcuts(app: AppInfo): List<ShortcutItem> = withContext(Dispatchers.IO) {
        val px = metrics?.let { (it.px(22f)).roundToInt() } ?: 60
        model.repo.shortcuts(app).map { s ->
            val label = (s.shortLabel ?: s.longLabel ?: "").toString()
            val icon = model.repo.shortcutIcon(s)?.let { model.icons.renderDrawable(it, px) }
            ShortcutItem(s, label, icon)
        }
    }

    fun startShortcut(item: ShortcutItem, rect: Rect?) {
        overlay = Overlay.None
        model.repo.startShortcut(item.info, rect?.let {
            android.graphics.Rect(it.left.roundToInt(), it.top.roundToInt(), it.right.roundToInt(), it.bottom.roundToInt())
        })
    }

    // ---------- pannelli e modalità ----------

    fun haptic() = haptics.performHapticFeedback(HapticFeedbackType.LongPress)

    fun openMenu(app: AppInfo, rect: Rect, source: MenuSource) {
        haptic()
        overlay = Overlay.Menu(app, rect, source)
    }

    fun openSearch(library: Boolean = false) {
        overlay = Overlay.Search(library)
    }

    fun openControl() {
        haptic()
        overlay = Overlay.Control
    }

    fun closeOverlay() {
        overlay = Overlay.None
    }

    fun enterEdit() {
        overlay = Overlay.None
        if (!editMode) haptic()
        editMode = true
    }

    fun exitEdit() {
        editMode = false
        model.updateLayout(layout.compact())
    }

    fun requestRemove(key: String) {
        model.appsByKey[key]?.let { overlay = Overlay.Remove(it) }
    }

    fun hideFromHome(app: AppInfo) {
        overlay = Overlay.None
        model.updateLayout(layout.hide(app.key))
    }

    fun addToHome(app: AppInfo) {
        overlay = Overlay.None
        model.updateLayout(layout.addToHome(app.key))
    }

    /** Tasto Home o Indietro: chiude ciò che è aperto, altrimenti torna alla prima pagina. */
    fun onHomePressed() {
        when {
            overlay !is Overlay.None -> overlay = Overlay.None
            editMode -> exitEdit()
            pager.currentPage != 0 -> scope.launch { pager.animateScrollToPage(0) }
        }
    }

    /** Con l'accesso alle notifiche apre il Centro Notifiche di Vetro, altrimenti la tendina di sistema. */
    /** Centro Notifiche di Vetro (senza accesso alle notifiche mostra come attivarlo). */
    fun expandNotifications() {
        overlay = Overlay.Notifications
    }

    @SuppressLint("WrongConstant")
    fun expandSystemPanel() {
        val ok = runCatching {
            val sbm = view.context.getSystemService("statusbar")!!
            sbm.javaClass.getMethod("expandNotificationsPanel").invoke(sbm)
        }.isSuccess
        if (!ok) openSearch()
    }

    // ---------- tocchi sulla griglia ----------

    fun hitTest(p: Offset): Hit? {
        val m = metrics ?: return null
        val l = layout
        val page = pager.currentPage
        val items = l.pages.getOrNull(page) ?: return null
        val off = l.cellOffset(page)
        if (editMode) {
            l.dock.forEachIndexed { i, k ->
                val r = m.dockIconRect(i, l.dock.size)
                if (m.isOnBadge(p, r)) return Hit(k, r, inDock = true, badge = true)
            }
            items.forEachIndexed { i, k ->
                val r = m.iconRect(i + off)
                if (m.isOnBadge(p, r)) return Hit(k, r, inDock = false, badge = true)
            }
        }
        if (m.isInDock(p)) {
            val n = l.dock.size
            if (n == 0) return null
            val i = kotlin.math.floor((p.x - m.dockStart(n)) / m.cellW).toInt()
            if (i !in 0 until n) return null
            return Hit(l.dock[i], m.dockIconRect(i, n), inDock = true, badge = false)
        }
        val idx = (m.gridIndexAt(p) ?: return null) - off
        if (idx < 0) return null
        val key = items.getOrNull(idx) ?: return null
        return Hit(key, m.iconRect(idx + off), inDock = false, badge = false)
    }

    // ---------- trascinamento ----------

    fun startDrag(hit: Hit, pos: Offset) {
        overlay = Overlay.None
        if (!editMode) editMode = true
        haptic()
        drag = DragState(hit.key, pos - hit.rect.topLeft, pos)
    }

    fun updateDrag(pos: Offset) {
        val d = drag ?: return
        val m = metrics ?: return
        d.pos = pos
        d.edgeDir = when {
            pos.x < m.edge -> -1
            pos.x > m.w - m.edge -> 1
            else -> 0
        }
        val l = layout
        if (pos.y > m.dockTop - m.iconPx * 0.2f) {
            val inDock = d.key in l.dock
            if (!inDock && l.dock.size >= HomeLayout.DOCK_SIZE) return
            val n = if (inDock) l.dock.size else l.dock.size + 1
            val idx = m.dockSlotAt(pos.x, n)
            if (inDock && l.dock.indexOf(d.key) == idx) return
            l.insertDock(d.key, idx)?.let { model.updateLayout(it, persist = false) }
        } else {
            val page = pager.currentPage.coerceIn(0, (l.pages.size - 1).coerceAtLeast(0))
            val cell = ((m.gridIndexAt(pos) ?: return) - l.cellOffset(page)).coerceAtLeast(0)
            val items = l.pages.getOrElse(page) { emptyList() }
            val already = items.indexOf(d.key)
            val max = if (already >= 0) items.size - 1 else items.size
            val idx = cell.coerceAtMost(max).coerceAtMost(l.capacity(page) - 1)
            if (already == idx) return
            model.updateLayout(l.insertGrid(d.key, page, idx), persist = false)
        }
    }

    fun endDrag() {
        if (drag == null) return
        drag = null
        model.updateLayout(layout.compact())
    }

    /** Tenendo l'icona vicino al bordo si passa alla pagina accanto (creandone una nuova se serve). */
    suspend fun edgePaging(dir: Int) {
        while (true) {
            delay(650)
            val d = drag ?: return
            val l = layout
            val cur = pager.currentPage
            val target = cur + dir
            if (target < 0) return
            if (target >= l.pages.size) {
                val curItems = l.pages.getOrElse(cur) { emptyList() }
                if (curItems.isEmpty() || (curItems.size == 1 && curItems[0] == d.key)) return
                model.updateLayout(l.withEmptyPage(), persist = false)
            }
            pager.animateScrollToPage(target)
            updateDrag(d.pos)
        }
    }
}
