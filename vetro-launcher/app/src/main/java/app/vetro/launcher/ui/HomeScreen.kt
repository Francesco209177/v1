@file:OptIn(ExperimentalLayoutApi::class)

package app.vetro.launcher.ui

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateIntOffsetAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsIgnoringVisibility
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsIgnoringVisibility
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.FloatState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.round
import androidx.compose.ui.unit.sp
import app.vetro.launcher.data.AppInfo
import app.vetro.launcher.data.IconLook
import app.vetro.launcher.data.LauncherModel
import app.vetro.launcher.data.AccentColors
import app.vetro.launcher.data.Notifs
import com.kyant.backdrop.Backdrop
import com.kyant.backdrop.backdrops.layerBackdrop
import com.kyant.backdrop.backdrops.rememberLayerBackdrop
import com.kyant.shapes.Capsule
import com.kyant.shapes.RoundedRectangle
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlinx.coroutines.flow.drop

@Composable
fun VetroRoot(model: LauncherModel) {
    val density = LocalDensity.current
    val view = LocalView.current
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val activity = LocalActivity.current
    val pager = rememberPagerState { model.layout.pages.size + 1 }
    val c = remember { HomeController(model, pager, scope, view, haptics) }
    val wallpaperBackdrop = rememberLayerBackdrop()
    val homeBackdrop = rememberLayerBackdrop()
    val settings = model.settings

    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
        val top = WindowInsets.statusBarsIgnoringVisibility.getTop(density).toFloat()
        val bottom = WindowInsets.navigationBarsIgnoringVisibility.getBottom(density).toFloat()
        val w = constraints.maxWidth.toFloat()
        val h = constraints.maxHeight.toFloat()
        val m = remember(w, h, top, bottom, density.density) { HomeMetrics(w, h, density.density, top, bottom) }
        SideEffect { c.metrics = m }

        val look = remember(settings.iconStyle, settings.tintHue) {
            IconLook(settings.iconStyle, tintGlyphColor(settings.tintHue), settings.themedIcons)
        }
        val glassConfig = remember(settings.panelStyle, settings.glassClarity, settings.glassBlur, settings.accent, settings.tintHue) {
            val argb = AccentColors.getOrElse(settings.accent) { AccentColors[0] }
            GlassConfig(
                style = settings.panelStyle,
                clarity = settings.glassClarity,
                blur = settings.glassBlur,
                accent = if (settings.accent >= AccentColors.size) Color.hsv(settings.tintHue, 0.6f, 1f) else Color(argb),
            )
        }
        CompositionLocalProvider(
            LocalIconCache provides model.icons,
            LocalIconPx provides m.iconSizePx,
            LocalGlassFull provides settings.glassFull,
            LocalIconLook provides look,
            LocalGlassConfig provides glassConfig,
            LocalCalendarPackage provides model.calendarPackage,
        ) {
            Box(
                Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        val s = c.homeScale.value
                        scaleX = s; scaleY = s
                        alpha = c.homeAlpha.value
                    }
                    .layerBackdrop(homeBackdrop)
            ) {
                Wallpaper(settings.wallpaper, Modifier.fillMaxSize().layerBackdrop(wallpaperBackdrop))
                CompositionLocalProvider(LocalIconBackdrop provides wallpaperBackdrop) {
                    HomeContent(c, m, wallpaperBackdrop)
                }
            }
            DragGhost(c, m)
            OverlayHost(c, m, homeBackdrop)
        }
    }

    BackHandler { c.onHomePressed() }
    LaunchedEffect(Unit) { snapshotFlow { model.homePressed.intValue }.drop(1).collect { c.onHomePressed() } }
    LaunchedEffect(Unit) { snapshotFlow { model.returnedHome.intValue }.drop(1).collect { c.onReturnHome() } }
    LaunchedEffect(Unit) {
        if (!settings.welcomed) {
            kotlinx.coroutines.delay(700)
            c.overlay = Overlay.Welcome
        }
    }
    val edgeDir = c.drag?.edgeDir ?: 0
    LaunchedEffect(edgeDir) { if (edgeDir != 0) c.edgePaging(edgeDir) }
    // In modalità modifica la barra di stato sparisce e lascia posto ai pulsanti, come su iPhone.
    LaunchedEffect(c.editMode) {
        val ctl = activity?.window?.insetsController ?: return@LaunchedEffect
        ctl.systemBarsBehavior = android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (c.editMode) ctl.hide(android.view.WindowInsets.Type.statusBars())
        else ctl.show(android.view.WindowInsets.Type.statusBars())
    }
}

@Composable
private fun HomeContent(c: HomeController, m: HomeMetrics, backdrop: Backdrop) {
    val model = c.model
    val apps = model.appsByKey
    val labels = model.settings.showLabels
    val jiggle = remember { mutableFloatStateOf(0f) }
    // Le icone tremano solo se la Home è visibile (nessun pannello sopra): risparmia batteria.
    val jiggling = c.editMode && c.overlay is Overlay.None
    LaunchedEffect(jiggling) {
        if (jiggling) {
            val t0 = withFrameNanos { it }
            while (true) withFrameNanos { jiggle.floatValue = (it - t0) / 1_000_000_000f }
        } else jiggle.floatValue = 0f
    }
    val libraryFraction: () -> Float = {
        ((c.pager.currentPage + c.pager.currentPageOffsetFraction) - (c.homePageCount - 1)).coerceIn(0f, 1f)
    }

    Box(Modifier.fillMaxSize().homeGestures(c)) {
        HorizontalPager(
            state = c.pager,
            modifier = Modifier.fillMaxSize(),
            beyondViewportPageCount = 0,
            userScrollEnabled = c.drag == null,
        ) { page ->
            val l = model.layout
            if (page < l.pages.size) {
                Box(Modifier.fillMaxSize()) {
                    if (page == 0 && l.widgets) WidgetsRow(c, m, backdrop, jiggle)
                    HomePage(l.pages[page], l.cellOffset(page), apps, m, c, labels, jiggle)
                }
            } else AppLibrary(c, m, backdrop)
        }
        SearchPill(c, m, backdrop, libraryFraction)
        Dock(c, m, backdrop, libraryFraction, jiggle)
        if (c.editMode) EditBar(c, m, backdrop)
    }
}

/** Gestisce tocco, pressione lunga, trascinamento e "scorri giù" sulla griglia della Home. */
private fun Modifier.homeGestures(c: HomeController): Modifier = pointerInput(c) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        val m = c.metrics ?: return@awaitEachGesture
        if (c.overlay !is Overlay.None) return@awaitEachGesture
        if (c.pager.currentPage >= c.homePageCount || c.pager.isScrollInProgress ||
            abs(c.pager.currentPageOffsetFraction) > 0.01f
        ) return@awaitEachGesture

        val start = down.position
        val hit = c.hitTest(start)
        if (hit != null && !hit.badge && !c.editMode) c.pressedKey = hit.key

        val slop = viewConfiguration.touchSlop
        var outcome = 0 // 0 annullato, 1 sollevato, 2 mosso, 3 pressione lunga
        var moveChange: androidx.compose.ui.input.pointer.PointerInputChange? = null
        val finished = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
            while (true) {
                val ev = awaitPointerEvent(PointerEventPass.Initial)
                val ch = ev.changes.firstOrNull { it.id == down.id }
                if (ch == null) { outcome = 0; break }
                if (!ch.pressed) { outcome = 1; break }
                if ((ch.position - start).getDistance() > slop) { outcome = 2; moveChange = ch; break }
            }
            true
        }
        if (finished == null) outcome = 3
        c.pressedKey = null

        when (outcome) {
            1 -> {
                if (c.editMode) {
                    when {
                        hit?.badge == true -> c.requestRemove(hit.key)
                        hit == null && start.y > m.top + m.px(4f) -> c.exitEdit()
                    }
                } else if (hit != null) c.launchKey(hit.key, hit.rect)
            }
            2 -> {
                val ch = moveChange!!
                val d = ch.position - start
                if (c.editMode) {
                    if (hit != null && !hit.badge) {
                        ch.consume()
                        c.startDrag(hit, ch.position)
                        dragLoop(c, down.id)
                    }
                } else if (d.y > 0 && abs(d.y) > abs(d.x) * 1.3f) {
                    // Dall'alto: a destra il Centro di Controllo, a sinistra le notifiche (come su iPhone).
                    when {
                        start.y < m.h * 0.18f && start.x > m.w * 0.5f -> c.openControl()
                        start.y < m.h * 0.18f -> c.expandNotifications()
                        else -> c.openSearch()
                    }
                }
            }
            3 -> when {
                hit == null -> if (!c.editMode) c.enterEdit()
                hit.badge -> Unit
                c.editMode -> {
                    c.startDrag(hit, start)
                    dragLoop(c, down.id)
                }
                else -> {
                    val app = c.model.appsByKey[hit.key]
                    if (app != null) c.openMenu(app, hit.rect, if (hit.inDock) MenuSource.Dock else MenuSource.Home)
                    // Se il dito si sposta dopo il menu, si passa a spostare l'icona (come su iPhone).
                    while (true) {
                        val ev = awaitPointerEvent(PointerEventPass.Initial)
                        val ch = ev.changes.firstOrNull { it.id == down.id } ?: break
                        if (!ch.pressed) break
                        ch.consume()
                        if ((ch.position - start).getDistance() > slop * 2) {
                            c.startDrag(hit, ch.position)
                            dragLoop(c, down.id)
                            break
                        }
                    }
                }
            }
        }
    }
}

private suspend fun AwaitPointerEventScope.dragLoop(c: HomeController, id: PointerId) {
    try {
        while (true) {
            val ev = awaitPointerEvent(PointerEventPass.Initial)
            val ch = ev.changes.firstOrNull { it.id == id } ?: break
            if (!ch.pressed) break
            ch.consume()
            c.updateDrag(ch.position)
        }
    } finally {
        c.endDrag()
    }
}

fun jiggleAngle(t: Float, seed: Float) = sin((t * 3.3f + seed) * 2f * PI.toFloat()) * 1.7f

@Composable
private fun HomePage(
    items: List<String>,
    offset: Int,
    apps: Map<String, AppInfo>,
    m: HomeMetrics,
    c: HomeController,
    labels: Boolean,
    jiggle: FloatState,
) {
    Box(Modifier.fillMaxSize()) {
        items.forEachIndexed { i, k ->
            key(k) {
                val app = apps[k]
                if (app != null) {
                    val off by animateIntOffsetAsState(m.cellOrigin(i + offset), spring(0.86f, 420f), label = "cella")
                    GridIcon(app, m, c, labels, jiggle, Modifier.offset { off })
                }
            }
        }
    }
}

@Composable
private fun GridIcon(
    app: AppInfo,
    m: HomeMetrics,
    c: HomeController,
    labels: Boolean,
    jiggle: FloatState,
    modifier: Modifier,
) {
    val dragging = c.drag?.key == app.key
    val edit = c.editMode
    val seed = remember(app.key) { (app.key.hashCode() and 0xffff) / 65535f }
    Column(
        modifier
            .width(m.cellWDp)
            .graphicsLayer {
                alpha = if (dragging) 0f else 1f
                if (edit) {
                    rotationZ = jiggleAngle(jiggle.floatValue, seed)
                    transformOrigin = TransformOrigin(0.5f, ((m.iconTopInCell + m.iconPx / 2f) / size.height).coerceIn(0f, 1f))
                }
            },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.height(m.dp(m.iconTopInCell)))
        Box {
            AppIconImage(app, m.iconDp, pressed = c.pressedKey == app.key)
            if (edit) MinusBadge(Modifier.offset((-7).dp, (-7).dp).size(22.dp))
            else NotificationBadge(Notifs.counts[app.packageName] ?: 0, Modifier.align(Alignment.TopEnd).offset(7.dp, (-7).dp))
        }
        if (labels) {
            Spacer(Modifier.height(m.dp(m.labelGap)))
            IconLabel(app.label, Modifier.padding(horizontal = 2.dp))
        }
    }
}

@Composable
private fun Dock(c: HomeController, m: HomeMetrics, backdrop: Backdrop, libraryFraction: () -> Float, jiggle: FloatState) {
    val keys = c.model.layout.dock
    val apps = c.model.appsByKey
    val shape = remember(m) { RoundedRectangle(m.dockCornerDp) }
    Box(
        Modifier.fillMaxSize().graphicsLayer {
            val f = libraryFraction()
            alpha = 1f - f
            translationY = f * m.px(40f)
        }
    ) {
        Box(
            Modifier
                .offset { IntOffset(m.dockLeft.roundToInt(), m.dockTop.roundToInt()) }
                .size(m.dp(m.dockRight - m.dockLeft), m.dp(m.dockH))
                .glass(backdrop, shape, GlassStyle.Dock)
        )
        keys.forEachIndexed { i, k ->
            key(k) {
                val app = apps[k]
                if (app != null) {
                    val r = m.dockIconRect(i, keys.size)
                    val off by animateIntOffsetAsState(IntOffset(r.left.roundToInt(), r.top.roundToInt()), spring(0.86f, 420f), label = "dock")
                    val dragging = c.drag?.key == k
                    val seed = remember(k) { (k.hashCode() and 0xffff) / 65535f }
                    Box(
                        Modifier.offset { off }.graphicsLayer {
                            alpha = if (dragging) 0f else 1f
                            if (c.editMode) rotationZ = jiggleAngle(jiggle.floatValue, seed)
                        }
                    ) {
                        AppIconImage(app, m.iconDp, pressed = c.pressedKey == k)
                        if (c.editMode) MinusBadge(Modifier.offset((-7).dp, (-7).dp).size(22.dp))
                        else NotificationBadge(Notifs.counts[app.packageName] ?: 0, Modifier.align(Alignment.TopEnd).offset(7.dp, (-7).dp))
                    }
                }
            }
        }
    }
}

@Composable
private fun SearchPill(c: HomeController, m: HomeMetrics, backdrop: Backdrop, libraryFraction: () -> Float) {
    val pages = c.homePageCount
    val showDots = c.pager.isScrollInProgress || c.editMode
    val pillW = maxOf(96, pages * 14 + 30).dp
    val pillWpx = with(LocalDensity.current) { pillW.toPx() }
    Box(
        Modifier
            .offset { IntOffset(((m.w - pillWpx) / 2f).roundToInt(), m.pillTop.roundToInt()) }
            .graphicsLayer { alpha = 1f - libraryFraction() }
            .size(pillW, m.dp(m.pillH))
            .glass(backdrop, Capsule(), GlassStyle.Pill)
            .clickable(interactionSource = null, indication = null, enabled = !c.editMode) { c.openSearch() },
        contentAlignment = Alignment.Center,
    ) {
        Crossfade(targetState = showDots, label = "pill") { dots ->
            if (dots) PageDots(pages, c.pager)
            else Row(verticalAlignment = Alignment.CenterVertically) {
                GlyphIcon(Glyph.Search, Color.White, 13.dp)
                Spacer(Modifier.width(5.dp))
                BasicText("Cerca", style = vetroText(14.sp, FontWeight.SemiBold))
            }
        }
    }
}

@Composable
private fun PageDots(count: Int, pager: PagerState) {
    Row(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) {
        for (i in 0 until count) {
            val active = pager.currentPage == i
            Box(
                Modifier.size(7.dp).background(
                    if (active) Color.White else Color.White.copy(alpha = 0.4f), CircleShape
                )
            )
        }
    }
}

@Composable
private fun EditBar(c: HomeController, m: HomeMetrics, backdrop: Backdrop) {
    val y = ((m.top - m.px(32f)) / 2f).coerceAtLeast(m.px(6f))
    Box(Modifier.fillMaxSize()) {
        GlassButton("Personalizza", backdrop, Modifier.offset { IntOffset(m.px(16f).roundToInt(), y.roundToInt()) }) {
            c.overlay = Overlay.Settings()
        }
        GlassButton(
            "Fine", backdrop,
            Modifier.align(Alignment.TopEnd).offset { IntOffset(-m.px(16f).roundToInt(), y.roundToInt()) },
            bold = true,
        ) { c.exitEdit() }
    }
}

@Composable
fun GlassButton(text: String, backdrop: Backdrop, modifier: Modifier = Modifier, bold: Boolean = false, onClick: () -> Unit) {
    Box(
        modifier
            .height(32.dp)
            .glass(backdrop, Capsule(), GlassStyle.Button)
            .clickable(interactionSource = null, indication = null, onClick = onClick)
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        BasicText(text, style = vetroText(14.sp, if (bold) FontWeight.Bold else FontWeight.SemiBold))
    }
}

@Composable
private fun DragGhost(c: HomeController, m: HomeMetrics) {
    val d = c.drag ?: return
    val app = c.model.appsByKey[d.key] ?: return
    val lift = remember(d) { Animatable(1f) }
    LaunchedEffect(d) { lift.animateTo(1.12f, spring(0.6f, 500f)) }
    AppIconImage(
        app,
        m.iconDp,
        Modifier
            .offset { (d.pos - d.grab).round() }
            .graphicsLayer {
                scaleX = lift.value; scaleY = lift.value
                shadowElevation = 14.dp.toPx()
                shape = IconShape
            },
    )
}

