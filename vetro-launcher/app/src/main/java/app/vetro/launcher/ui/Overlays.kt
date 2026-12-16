@file:OptIn(ExperimentalFoundationApi::class)

package app.vetro.launcher.ui

import app.vetro.launcher.LockActivity

import android.app.role.RoleManager
import android.content.Intent
import android.os.SystemClock
import android.provider.Settings
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.ui.platform.LocalView
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.vetro.launcher.data.AppInfo
import app.vetro.launcher.data.IconArt
import app.vetro.launcher.data.IconLook
import app.vetro.launcher.data.IconStyle
import app.vetro.launcher.data.PanelStyle
import app.vetro.launcher.data.WidgetSet
import app.vetro.launcher.data.AccentColors
import app.vetro.launcher.data.Notifs
import androidx.compose.ui.graphics.compositeOver
import com.kyant.backdrop.Backdrop
import com.kyant.backdrop.drawBackdrop
import com.kyant.backdrop.effects.blur
import com.kyant.shapes.Capsule
import com.kyant.shapes.RoundedRectangle
import java.text.Normalizer
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val Destructive = Color(0xFFFF453A)
private val Accent = Color(0xFF0A84FF)

@Composable
fun OverlayHost(c: HomeController, m: HomeMetrics, backdrop: Backdrop) {
    val overlay = c.overlay
    val last = remember { arrayOf<Overlay>(Overlay.None) }
    if (overlay !is Overlay.None) last[0] = overlay
    AnimatedVisibility(
        visible = overlay !is Overlay.None,
        enter = fadeIn(tween(180)),
        exit = fadeOut(tween(160)),
    ) {
        when (val o = last[0]) {
            is Overlay.Search -> SearchOverlay(c, m, backdrop, o.library)
            is Overlay.Menu -> AppMenuOverlay(c, m, backdrop, o)
            is Overlay.Category -> CategoryOverlay(c, m, backdrop, o)
            is Overlay.Remove -> RemoveAlert(c, backdrop, o.app)
            is Overlay.Settings -> CustomizeSheet(c, m, backdrop, o.tab)
            Overlay.Control -> ControlCenter(c, backdrop)
            Overlay.Welcome -> WelcomeCard(c, backdrop)
            Overlay.NotifHelp -> NotifHelpAlert(c, backdrop)
            Overlay.LockHelp -> LockHelpAlert(c, backdrop)
            Overlay.Notifications -> NotificationCenter(c, backdrop)
            Overlay.None -> Unit
        }
    }
}

/** Sfondo sfocato (la Home dietro diventa vetro smerigliato). */
@Composable
fun BlurScrim(backdrop: Backdrop, radius: androidx.compose.ui.unit.Dp, dim: Float, onDismiss: (() -> Unit)?) {
    val full = LocalGlassFull.current
    Box(
        Modifier
            .fillMaxSize()
            .then(
                if (full) Modifier.drawBackdrop(
                    backdrop = backdrop,
                    shape = { RectangleShape },
                    effects = { blur(radius.toPx()) },
                    highlight = null,
                    shadow = null,
                    onDrawSurface = { drawRect(Color.Black.copy(alpha = dim)) },
                ) else Modifier.background(Color.Black.copy(alpha = (dim + 0.45f).coerceAtMost(0.85f)))
            )
            .then(
                if (onDismiss != null) Modifier.clickable(interactionSource = null, indication = null, onClick = onDismiss)
                else Modifier.pointerInput(Unit) { detectTapGestures { } }
            )
    )
}

/** Animazione di comparsa "a molla". */
@Composable
internal fun rememberAppear(key: Any?): Animatable<Float, *> {
    val a = remember(key) { Animatable(0f) }
    LaunchedEffect(key) { a.animateTo(1f, spring(0.74f, 380f)) }
    return a
}

// ------------------------------------------------------------------ Ricerca

private fun normalize(s: String) =
    Normalizer.normalize(s, Normalizer.Form.NFD).replace(Regex("\\p{Mn}+"), "").lowercase()

private fun searchApps(apps: List<AppInfo>, q: String): List<AppInfo> {
    val n = normalize(q.trim())
    if (n.isEmpty()) return emptyList()
    return apps.mapNotNull { a ->
        val l = normalize(a.label)
        val score = when {
            l.startsWith(n) -> 0
            l.split(' ', '-', '.', '_').any { it.startsWith(n) } -> 1
            l.contains(n) || a.packageName.contains(n) -> 2
            else -> return@mapNotNull null
        }
        score to a
    }.sortedBy { it.first }.map { it.second }
}

@Composable
private fun SearchOverlay(c: HomeController, m: HomeMetrics, backdrop: Backdrop, library: Boolean) {
    val model = c.model
    var query by rememberSaveable { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        delay(80)
        runCatching { focus.requestFocus() }
    }
    val results = remember(query, model.apps) { searchApps(model.apps, query) }
    val iconSize = m.dp(m.iconPx)

    BlurScrim(backdrop, 30.dp, 0.34f) { c.closeOverlay() }
    Column(Modifier.fillMaxSize().statusBarsPadding().imePadding()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                Modifier
                    .weight(1f)
                    .height(42.dp)
                    .glass(backdrop, Capsule(), GlassStyle.Menu)
                    .padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                GlyphIcon(Glyph.Search, Color.White.copy(alpha = 0.7f), 16.dp)
                Spacer(Modifier.width(8.dp))
                Box(Modifier.weight(1f)) {
                    if (query.isEmpty()) {
                        BasicText(
                            if (library) "Libreria app" else "Cerca",
                            style = vetroText(16.sp, color = Color.White.copy(alpha = 0.55f)),
                        )
                    }
                    BasicTextField(
                        value = query,
                        onValueChange = { query = it },
                        modifier = Modifier.fillMaxWidth().focusRequester(focus),
                        singleLine = true,
                        textStyle = vetroText(16.sp),
                        cursorBrush = SolidColor(Accent),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                        keyboardActions = KeyboardActions(onGo = {
                            val first = results.firstOrNull()
                            if (first != null) c.launch(first, null) else if (query.isNotBlank()) c.webSearch(query)
                        }),
                    )
                }
                if (query.isNotEmpty()) {
                    Box(
                        Modifier.size(20.dp).background(Color.White.copy(alpha = 0.3f), CircleShape)
                            .clickable(interactionSource = null, indication = null) { query = "" },
                        contentAlignment = Alignment.Center,
                    ) { GlyphIcon(Glyph.Close, Color.Black.copy(alpha = 0.7f), 10.dp) }
                }
            }
            Spacer(Modifier.width(12.dp))
            BasicText(
                "Annulla",
                style = vetroText(16.sp, FontWeight.Medium),
                modifier = Modifier.clickable(interactionSource = null, indication = null) { c.closeOverlay() },
            )
        }

        when {
            library && query.isBlank() -> AlphabeticalList(c, model.apps)
            query.isBlank() -> {
                val byKey = model.appsByKey
                val suggested = (model.recents.mapNotNull { byKey[it] } +
                    model.layout.pages.firstOrNull().orEmpty().mapNotNull { byKey[it] }).distinct().take(8)
                IconResults("Suggerimenti", suggested, c, iconSize, null)
            }
            else -> IconResults("App", results.take(16), c, iconSize, query)
        }
    }
}

@Composable
private fun IconResults(title: String, apps: List<AppInfo>, c: HomeController, iconSize: androidx.compose.ui.unit.Dp, webQuery: String?) {
    LazyVerticalGrid(
        columns = GridCells.Fixed(4),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        if (apps.isNotEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                BasicText(title, style = vetroText(13.sp, FontWeight.SemiBold, Color.White.copy(alpha = 0.7f)), modifier = Modifier.padding(start = 8.dp))
            }
            items(apps, key = { it.key }) { a -> LaunchableIcon(a, c, iconSize) }
        }
        if (webQuery != null) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Row(
                    Modifier
                        .padding(top = 4.dp)
                        .fillMaxWidth()
                        .height(52.dp)
                        .clip(RoundedRectangle(18.dp))
                        .background(Color.White.copy(alpha = 0.12f))
                        .clickable { c.webSearch(webQuery) }
                        .padding(horizontal = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    GlyphIcon(Glyph.Globe, Color.White, 20.dp)
                    Spacer(Modifier.width(12.dp))
                    BasicText("Cerca “$webQuery” sul web", style = vetroText(16.sp), maxLines = 1)
                }
            }
        }
    }
}

private val IndexLetters = ('A'..'Z').map { it.toString() } + "#"

private fun letterOf(a: AppInfo): String {
    val ch = normalize(a.label).firstOrNull()?.uppercaseChar() ?: '#'
    return if (ch in 'A'..'Z') ch.toString() else "#"
}

/** Elenco alfabetico della Libreria: righe con separatori e indice A–Z da scorrere col dito. */
@Composable
private fun AlphabeticalList(c: HomeController, apps: List<AppInfo>) {
    val sorted = remember(apps) {
        apps.sortedWith(compareBy<AppInfo> { letterOf(it) == "#" }.thenBy { normalize(it.label) })
    }
    val firstIndex = remember(sorted) {
        HashMap<String, Int>().also { m -> sorted.forEachIndexed { i, a -> m.putIfAbsent(letterOf(a), i) } }
    }
    val state = rememberLazyListState()
    val scope = rememberCoroutineScope()
    Box(Modifier.fillMaxSize()) {
        LazyColumn(
            state = state,
            contentPadding = PaddingValues(start = 20.dp, end = 34.dp, top = 6.dp, bottom = 24.dp),
        ) {
            itemsIndexed(sorted, key = { _, a -> a.key }) { i, a -> AppRow(a, c, divider = i < sorted.lastIndex) }
        }
        AlphabetIndex(Modifier.align(Alignment.CenterEnd).padding(end = 4.dp)) { letter ->
            // Lettera senza app: la prima lettera successiva che ne ha.
            val from = IndexLetters.indexOf(letter)
            val target = IndexLetters.drop(from).firstNotNullOfOrNull { firstIndex[it] }
                ?: IndexLetters.take(from).reversed().firstNotNullOfOrNull { firstIndex[it] }
            if (target != null) scope.launch { state.scrollToItem(target) }
        }
    }
}

@Composable
private fun AlphabetIndex(modifier: Modifier, onLetter: (String) -> Unit) {
    var last by remember { mutableStateOf<String?>(null) }
    val view = LocalView.current
    Column(
        modifier
            .pointerInput(Unit) {
                fun pick(y: Float) {
                    val i = (y / size.height * IndexLetters.size).toInt().coerceIn(0, IndexLetters.lastIndex)
                    val l = IndexLetters[i]
                    if (l != last) {
                        last = l
                        view.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK)
                        onLetter(l)
                    }
                }
                awaitEachGesture {
                    val down = awaitFirstDown()
                    down.consume()
                    pick(down.position.y)
                    while (true) {
                        val ev = awaitPointerEvent()
                        val ch = ev.changes.firstOrNull { it.id == down.id } ?: break
                        if (!ch.pressed) break
                        ch.consume()
                        pick(ch.position.y)
                    }
                    last = null
                }
            }
            .padding(horizontal = 4.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        IndexLetters.forEachIndexed { i, l ->
            // Come su iPhone: una lettera sì e una no, le altre sono pallini.
            val text = if (i % 2 == 1 && l != "#") "•" else l
            BasicText(
                text,
                style = vetroText(11.sp, FontWeight.SemiBold, Color.White.copy(alpha = 0.85f), TextAlign.Center),
                modifier = Modifier.height(17.dp),
            )
        }
    }
}

@Composable
private fun AppRow(app: AppInfo, c: HomeController, divider: Boolean = false) {
    val bounds = remember { arrayOf(Rect.Zero) }
    Row(
        Modifier
            .fillMaxWidth()
            .combinedClickable(
                interactionSource = null, indication = null,
                onLongClick = { c.openMenu(app, bounds[0], MenuSource.Library) },
                onClick = { c.launch(app, bounds[0]) },
            ),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AppIconImage(app, 56.dp, Modifier.padding(vertical = 9.dp).onGloballyPositioned { bounds[0] = it.boundsInWindow() })
        Spacer(Modifier.width(18.dp))
        Box(Modifier.weight(1f).height(74.dp), contentAlignment = Alignment.CenterStart) {
            BasicText(app.label, style = vetroText(19.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (divider) {
                Box(
                    Modifier.align(Alignment.BottomStart).fillMaxWidth().height(0.6.dp)
                        .background(Color.White.copy(alpha = 0.16f))
                )
            }
        }
    }
}

// ------------------------------------------------------------------ Menu (pressione lunga)

private class MenuEntry(
    val label: String,
    val glyph: Glyph? = null,
    val bitmap: androidx.compose.ui.graphics.ImageBitmap? = null,
    val destructive: Boolean = false,
    val action: () -> Unit,
)

@Composable
private fun AppMenuOverlay(c: HomeController, m: HomeMetrics, backdrop: Backdrop, o: Overlay.Menu) {
    val app = o.app
    val appear = rememberAppear(o)
    val shortcuts by produceState(emptyList<ShortcutItem>(), o) { value = c.loadShortcuts(app) }
    val layout = c.model.layout
    val entries = buildList {
        shortcuts.forEach { s -> add(MenuEntry(s.label, bitmap = s.icon) { c.startShortcut(s, o.rect) }) }
        if (o.source == MenuSource.Library) {
            if (!layout.isOnHome(app.key)) add(MenuEntry("Aggiungi alla Home", Glyph.Plus) { c.addToHome(app) })
            add(MenuEntry("Info app", Glyph.Info) { c.openDetails(app, o.rect) })
            if (!app.isSystem) add(MenuEntry("Disinstalla app", Glyph.Trash, destructive = true) { c.uninstall(app) })
        } else {
            add(MenuEntry("Modifica schermata Home", Glyph.Grid) { c.enterEdit() })
            add(MenuEntry("Info app", Glyph.Info) { c.openDetails(app, o.rect) })
            add(MenuEntry("Rimuovi app", Glyph.Minus, destructive = true) { c.overlay = Overlay.Remove(app) })
        }
    }
    val firstActionIndex = shortcuts.size

    BlurScrim(backdrop, 18.dp, 0.18f) { c.closeOverlay() }
    AppIconImage(
        app,
        m.dp(o.rect.width),
        Modifier
            .offset { IntOffset(o.rect.left.roundToInt(), o.rect.top.roundToInt()) }
            .graphicsLayer {
                val s = 1f + 0.06f * appear.value
                scaleX = s; scaleY = s
                shadowElevation = 10.dp.toPx() * appear.value
                shape = IconShape
            },
    )
    val gap = with(LocalDensity.current) { 12.dp.roundToPx() }
    val margin = with(LocalDensity.current) { 12.dp.roundToPx() }
    Layout(
        content = {
            Column(Modifier.width(250.dp).glass(backdrop, RoundedRectangle(22.dp), GlassStyle.Menu)) {
                entries.forEachIndexed { i, e ->
                    if (i == firstActionIndex && i > 0) Box(Modifier.fillMaxWidth().height(7.dp).background(Color.Black.copy(alpha = 0.18f)))
                    else if (i > 0) Box(Modifier.fillMaxWidth().height(0.5.dp).background(Color.White.copy(alpha = 0.15f)))
                    MenuRow(e)
                }
            }
        },
        modifier = Modifier.fillMaxSize(),
    ) { measurables, constraints ->
        val p = measurables.first().measure(Constraints(maxWidth = constraints.maxWidth, maxHeight = constraints.maxHeight))
        layout(constraints.maxWidth, constraints.maxHeight) {
            val r = o.rect
            val leftAligned = r.center.x < constraints.maxWidth / 2f
            val x = (if (leftAligned) r.left else r.right - p.width).roundToInt()
                .coerceIn(margin, (constraints.maxWidth - p.width - margin).coerceAtLeast(margin))
            val belowY = (r.bottom + gap).roundToInt()
            val below = belowY + p.height < constraints.maxHeight - m.bottom - margin
            val y = if (below) belowY else (r.top - gap - p.height).roundToInt().coerceAtLeast((m.top + margin).roundToInt())
            p.placeWithLayer(x, y) {
                val a = appear.value
                scaleX = 0.55f + 0.45f * a; scaleY = scaleX
                alpha = a.coerceIn(0f, 1f)
                transformOrigin = TransformOrigin(if (leftAligned) 0f else 1f, if (below) 0f else 1f)
            }
        }
    }
}

@Composable
private fun MenuRow(e: MenuEntry) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val color = if (e.destructive) Destructive else Color.White
    Row(
        Modifier
            .fillMaxWidth()
            .background(if (pressed) Color.White.copy(alpha = 0.12f) else Color.Transparent)
            .clickable(interactionSource = interaction, indication = null, onClick = e.action)
            .padding(horizontal = 16.dp, vertical = 13.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        BasicText(e.label, Modifier.weight(1f), style = vetroText(16.sp, color = color), maxLines = 1)
        when {
            e.bitmap != null -> Image(e.bitmap, null, Modifier.size(22.dp))
            e.glyph != null -> GlyphIcon(e.glyph, color, 19.dp)
        }
    }
}

// ------------------------------------------------------------------ Cartella della Libreria

@Composable
private fun CategoryOverlay(c: HomeController, m: HomeMetrics, backdrop: Backdrop, o: Overlay.Category) {
    val appear = rememberAppear(o)
    BlurScrim(backdrop, 26.dp, 0.3f) { c.closeOverlay() }
    Box(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding(), contentAlignment = Alignment.Center) {
        Column(
            Modifier
                .padding(horizontal = 18.dp)
                .fillMaxWidth()
                .heightIn(max = m.dp(m.h * 0.72f))
                .graphicsLayer {
                    val s = 0.85f + 0.15f * appear.value
                    scaleX = s; scaleY = s; alpha = appear.value.coerceIn(0f, 1f)
                }
                .glass(backdrop, RoundedRectangle(34.dp), GlassStyle.Panel)
                .padding(18.dp)
        ) {
            BasicText(o.title, style = vetroText(22.sp, FontWeight.Bold))
            Spacer(Modifier.height(14.dp))
            LazyVerticalGrid(columns = GridCells.Fixed(4), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                items(o.apps, key = { it.key }) { a -> LaunchableIcon(a, c, m.dp(m.iconPx * 0.92f)) }
            }
        }
    }
}

// ------------------------------------------------------------------ Rimuovi app

@Composable
private fun RemoveAlert(c: HomeController, backdrop: Backdrop, app: AppInfo) {
    val appear = rememberAppear(app.key)
    BlurScrim(backdrop, 14.dp, 0.3f) { c.closeOverlay() }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(
            Modifier
                .width(280.dp)
                .graphicsLayer { val s = 1.12f - 0.12f * appear.value; scaleX = s; scaleY = s }
                .glass(backdrop, RoundedRectangle(26.dp), GlassStyle.Panel),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.height(20.dp))
            BasicText("Rimuovere “${app.label}”?", style = vetroText(17.sp, FontWeight.Bold, align = TextAlign.Center), modifier = Modifier.padding(horizontal = 16.dp))
            Spacer(Modifier.height(6.dp))
            BasicText(
                "Puoi toglierla dalla Home (resta nella Libreria app) oppure disinstallarla.",
                style = vetroText(13.sp, color = Color.White.copy(alpha = 0.8f), align = TextAlign.Center),
                modifier = Modifier.padding(horizontal = 18.dp),
            )
            Spacer(Modifier.height(16.dp))
            if (!app.isSystem) AlertButton("Disinstalla app", Destructive) { c.uninstall(app) }
            AlertButton("Rimuovi dalla Home", Accent) { c.hideFromHome(app) }
            AlertButton("Annulla", Accent, bold = true) { c.closeOverlay() }
        }
    }
}

/**
 * Come collegare musica e notifiche. Per le app installate da file Android blocca l'interruttore
 * ("impostazione con limitazioni"): prima va sbloccato da Info app.
 */
@Composable
private fun NotifHelpAlert(c: HomeController, backdrop: Backdrop) {
    val ctx = LocalContext.current
    val appear = rememberAppear(Unit)
    BlurScrim(backdrop, 14.dp, 0.3f) { c.closeOverlay() }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(
            Modifier
                .width(300.dp)
                .graphicsLayer { val s = 1.12f - 0.12f * appear.value; scaleX = s; scaleY = s }
                .glass(backdrop, RoundedRectangle(26.dp), GlassStyle.Panel),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.height(20.dp))
            BasicText("Collega musica e notifiche", style = vetroText(17.sp, FontWeight.Bold, align = TextAlign.Center), modifier = Modifier.padding(horizontal = 16.dp))
            Spacer(Modifier.height(8.dp))
            BasicText(
                "Serve per il Centro Notifiche, per comandare la musica dai widget e per i pallini rossi sulle icone.",
                style = vetroText(13.sp, color = Color.White.copy(alpha = 0.85f), align = TextAlign.Center),
                modifier = Modifier.padding(horizontal = 18.dp),
            )
            Spacer(Modifier.height(10.dp))
            BasicText(
                "Se l'interruttore di Vetro è grigio: tocca «Apri Info app», poi ⋮ in alto a destra e " +
                    "«Consenti impostazioni con limitazioni». Torna qui e tocca «Attiva accesso».",
                style = vetroText(12.5.sp, color = Color.White.copy(alpha = 0.7f), align = TextAlign.Center),
                modifier = Modifier.padding(horizontal = 18.dp),
            )
            Spacer(Modifier.height(16.dp))
            AlertButton("Attiva accesso", Accent, bold = true) {
                Notifs.requestAccess(ctx)
                c.closeOverlay()
            }
            AlertButton("Apri Info app", Accent) {
                runCatching {
                    ctx.startActivity(
                        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.fromParts("package", ctx.packageName, null))
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                }
            }
            AlertButton("Annulla", Accent) { c.closeOverlay() }
        }
    }
}

/** Come funziona la schermata di blocco di Vetro e quali permessi servono su HyperOS. */
@Composable
private fun LockHelpAlert(c: HomeController, backdrop: Backdrop) {
    val ctx = LocalContext.current
    val appear = rememberAppear(Unit)
    BlurScrim(backdrop, 14.dp, 0.3f) { c.closeOverlay() }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(
            Modifier
                .width(300.dp)
                .graphicsLayer { val s = 1.12f - 0.12f * appear.value; scaleX = s; scaleY = s }
                .glass(backdrop, RoundedRectangle(26.dp), GlassStyle.Panel),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.height(20.dp))
            BasicText("Schermata di blocco", style = vetroText(17.sp, FontWeight.Bold, align = TextAlign.Center), modifier = Modifier.padding(horizontal = 16.dp))
            Spacer(Modifier.height(8.dp))
            BasicText(
                "Appare quando spegni lo schermo, sopra quella del telefono. Scorri in alto per sbloccare: " +
                    "PIN, impronta e sequenza restano quelli di sempre.",
                style = vetroText(13.sp, color = Color.White.copy(alpha = 0.85f), align = TextAlign.Center),
                modifier = Modifier.padding(horizontal = 18.dp),
            )
            if (LockActivity.isXiaomi) {
                Spacer(Modifier.height(10.dp))
                BasicText(
                    "Su HyperOS tocca «Apri permessi» e consenti «Mostra sulla schermata di blocco» e " +
                        "«Apri nuove finestre durante l'esecuzione in background».",
                    style = vetroText(12.5.sp, color = Color.White.copy(alpha = 0.7f), align = TextAlign.Center),
                    modifier = Modifier.padding(horizontal = 18.dp),
                )
            }
            Spacer(Modifier.height(16.dp))
            AlertButton("Apri permessi", Accent, bold = true) { LockActivity.openExtraPermissions(ctx) }
            AlertButton("Prova ora", Accent) {
                c.closeOverlay()
                runCatching { ctx.startActivity(Intent(ctx, LockActivity::class.java)) }
            }
            AlertButton("Fine", Accent) { c.closeOverlay() }
        }
    }
}

@Composable
private fun AlertButton(text: String, color: Color, bold: Boolean = false, onClick: () -> Unit) {
    Box(Modifier.fillMaxWidth().height(0.5.dp).background(Color.White.copy(alpha = 0.18f)))
    Box(
        Modifier.fillMaxWidth().height(46.dp).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { BasicText(text, style = vetroText(17.sp, if (bold) FontWeight.SemiBold else FontWeight.Normal, color)) }
}

// ------------------------------------------------------------------ Personalizza

private val CustomizeTabs = listOf("Icone", "Sfondo", "Vetro", "Home")

@Composable
private fun CustomizeSheet(c: HomeController, m: HomeMetrics, backdrop: Backdrop, initialTab: Int) {
    val s = c.model.settings
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val appear = rememberAppear(Unit)
    var tab by rememberSaveable { mutableStateOf(initialTab) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            if (WallpaperStore.importPhoto(ctx, uri, m.w.roundToInt(), m.h.roundToInt())) {
                s.updateWallpaper("photo:${System.currentTimeMillis()}")
            }
        }
    }
    var roleAskedAt by remember { mutableStateOf(0L) }
    var roleTick by remember { mutableStateOf(0) }
    val roleLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        roleTick++
        // Se il sistema non ha mostrato nessuna richiesta, apri le impostazioni delle app predefinite.
        if (!isDefaultHome(ctx) && SystemClock.elapsedRealtime() - roleAskedAt < 600) openHomeSettings(ctx)
    }
    val resumed = c.model.resumed.intValue
    val isDefault = remember(roleTick, resumed) { isDefaultHome(ctx) }
    val notifAccess = remember(resumed) { Notifs.hasAccess(ctx) }
    val sample = remember(c.model.layout.dock, c.model.apps) {
        c.model.layout.dock.firstNotNullOfOrNull { c.model.appsByKey[it] } ?: c.model.apps.firstOrNull()
    }
    val cfg = LocalGlassConfig.current

    BlurScrim(backdrop, 20.dp, 0.22f) { c.closeOverlay() }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
        Column(
            Modifier
                .padding(8.dp)
                .navigationBarsPadding()
                .fillMaxWidth()
                .heightIn(max = m.dp(m.h * 0.8f))
                .graphicsLayer { translationY = (1f - appear.value) * 220.dp.toPx() }
                .glass(backdrop, RoundedRectangle(36.dp), GlassStyle.Panel)
                .pointerInput(Unit) { detectTapGestures { } }
                .padding(horizontal = 18.dp, vertical = 12.dp)
        ) {
            Box(Modifier.align(Alignment.CenterHorizontally).size(36.dp, 5.dp).background(Color.White.copy(alpha = 0.35f), CircleShape))
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                BasicText("Personalizza", Modifier.weight(1f), style = vetroText(20.sp, FontWeight.Bold))
                Box(
                    Modifier.clip(Capsule()).background(cfg.accent).clickable { c.closeOverlay() }.padding(horizontal = 16.dp, vertical = 7.dp)
                ) { BasicText("Fine", style = vetroText(15.sp, FontWeight.SemiBold)) }
            }
            Spacer(Modifier.height(12.dp))
            SegmentedTabs(CustomizeTabs, tab) { tab = it }
            Spacer(Modifier.height(6.dp))

            Column(Modifier.verticalScroll(rememberScrollState())) {
                when (tab) {
                    0 -> {
                        SectionTitle("Stile icone")
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            for (style in IconStyle.entries) {
                                val selected = s.iconStyle == style
                                Column(
                                    Modifier.clickable(interactionSource = null, indication = null) { s.updateIconStyle(style) },
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                ) {
                                    Box(
                                        Modifier
                                            .size(68.dp)
                                            .border(2.dp, if (selected) cfg.accent else Color.Transparent, RoundedRectangle(20.dp))
                                            .padding(6.dp)
                                    ) {
                                        if (sample != null) {
                                            CompositionLocalProvider(
                                                LocalIconLook provides IconLook(style, tintGlyphColor(s.tintHue), s.themedIcons),
                                            ) { AppIconImage(sample, 56.dp) }
                                        }
                                    }
                                    Spacer(Modifier.height(6.dp))
                                    BasicText(style.title, style = vetroText(12.sp, if (selected) FontWeight.Bold else FontWeight.Medium))
                                }
                            }
                        }
                        if (s.iconStyle == IconStyle.Tinted) {
                            SectionTitle("Colore")
                            HueSlider(s.tintHue) { s.updateTintHue(it) }
                        }
                        SectionTitle("Icone di sistema")
                        ToggleRow(
                            "Icone ridisegnate",
                            "Telefono, Messaggi, Fotocamera, Foto, Impostazioni e altre ${IconArt.all.size - 5} app",
                            s.themedIcons,
                        ) { s.updateThemedIcons(it) }
                        if (s.themedIcons) {
                            Spacer(Modifier.height(10.dp))
                            CompositionLocalProvider(
                                LocalIconLook provides IconLook(s.iconStyle, tintGlyphColor(s.tintHue), true),
                            ) {
                                LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    items(IconArt.all) { art ->
                                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                            ArtIconImage(art, 52.dp)
                                            Spacer(Modifier.height(5.dp))
                                            BasicText(art.name, style = vetroText(11.sp, color = Color.White.copy(alpha = 0.8f)), maxLines = 1)
                                        }
                                    }
                                }
                            }
                        }
                        SectionTitle("Etichette")
                        ToggleRow("Nomi delle app", null, s.showLabels) { s.updateShowLabels(it) }
                    }
                    1 -> {
                        SectionTitle("Sfondo")
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            itemsIndexed(WallpaperPresets) { i, p ->
                                WallpaperThumb(p.name, s.wallpaper == "preset:$i", { s.updateWallpaper("preset:$i") }) {
                                    Canvas(Modifier.fillMaxSize()) { drawPreset(p) }
                                }
                            }
                            item {
                                WallpaperThumb("Foto", s.wallpaper.startsWith("photo"), {
                                    picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                                }) {
                                    Box(Modifier.fillMaxSize().background(Color.White.copy(alpha = 0.15f)), contentAlignment = Alignment.Center) {
                                        GlyphIcon(Glyph.Plus, Color.White, 26.dp)
                                    }
                                }
                            }
                        }
                        Spacer(Modifier.height(14.dp))
                        SheetButton("Usa anche come sfondo di blocco") {
                            scope.launch {
                                val ok = WallpaperStore.applyToSystem(ctx, s.wallpaper, m.w.roundToInt(), m.h.roundToInt())
                                Toast.makeText(ctx, if (ok) "Sfondo applicato" else "Impossibile applicare lo sfondo", Toast.LENGTH_SHORT).show()
                            }
                        }
                    }
                    2 -> {
                        SectionTitle("Stile moduli")
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            for (st in PanelStyle.entries) {
                                val selected = s.panelStyle == st
                                Column(
                                    Modifier.clickable(interactionSource = null, indication = null) { s.updatePanelStyle(st) },
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                ) {
                                    PanelStylePreview(st, selected, cfg.accent)
                                    Spacer(Modifier.height(6.dp))
                                    BasicText(st.title, style = vetroText(11.5.sp, if (selected) FontWeight.Bold else FontWeight.Medium))
                                }
                            }
                        }
                        Spacer(Modifier.height(16.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                            PercentSlider("Trasparenza vetro", s.glassClarity, cfg.accent, Modifier.weight(1f)) { s.updateGlassClarity(it) }
                            PercentSlider("Sfumatura liquida", s.glassBlur, cfg.accent, Modifier.weight(1f)) { s.updateGlassBlur(it) }
                        }
                        SectionTitle("Tavolozza accenti")
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            AccentColors.forEachIndexed { i, argb ->
                                ColorSphere(Color(argb), s.accent == i) { s.updateAccent(i) }
                            }
                            ColorSphere(null, s.accent >= AccentColors.size) { s.updateAccent(AccentColors.size) }
                        }
                        if (s.accent >= AccentColors.size) {
                            Spacer(Modifier.height(12.dp))
                            HueSlider(s.tintHue) { s.updateTintHue(it) }
                        }
                        SectionTitle("Prestazioni")
                        ToggleRow("Effetto vetro completo", "Disattivalo se vuoi più fluidità e batteria", s.glassFull) { s.updateGlassFull(it) }
                    }
                    else -> {
                        SectionTitle("Home")
                        ToggleRow("Widget in prima pagina", s.widgetSet.title, c.model.layout.widgets) {
                            c.model.updateLayout(c.model.layout.withWidgets(it))
                        }
                        if (c.model.layout.widgets) {
                            Spacer(Modifier.height(8.dp))
                            SegmentedTabs(WidgetSet.entries.map { it.title }, s.widgetSet.ordinal, tagPrefix = "widgets") {
                                s.updateWidgetSet(WidgetSet.entries[it])
                            }
                        }
                        ToggleRow(
                            "Notifiche e musica",
                            if (notifAccess) "Attivo: pallini sulle icone e musica nei widget"
                            else "Tocca per attivare i pallini e la musica",
                            notifAccess,
                        ) { if (notifAccess) Notifs.requestAccess(ctx) else c.overlay = Overlay.NotifHelp }
                        ToggleRow(
                            "Schermata di blocco Vetro",
                            "Ora di vetro, widget, notifiche, torcia e fotocamera",
                            s.lockScreen,
                        ) {
                            s.updateLockScreen(it)
                            if (it) c.overlay = Overlay.LockHelp
                        }
                        if (s.lockScreen) {
                            SheetButton("Personalizza la schermata di blocco", cfg.accent) {
                                c.closeOverlay()
                                LockActivity.edit(ctx)
                            }
                            Spacer(Modifier.height(8.dp))
                            SheetButton("Permessi e prova della schermata di blocco") { c.overlay = Overlay.LockHelp }
                            Spacer(Modifier.height(6.dp))
                        }
                        BasicText(
                            "Centro di Controllo: scorri in giù dall'alto a destra della Home.",
                            style = vetroText(12.sp, color = Color.White.copy(alpha = 0.55f)),
                            modifier = Modifier.padding(top = 6.dp),
                        )
                        SectionTitle("Sistema")
                        if (!isDefault) {
                            SheetButton("Imposta Vetro come Home predefinita", cfg.accent) {
                                roleAskedAt = SystemClock.elapsedRealtime()
                                runCatching { roleLauncher.launch(homeRoleIntent(ctx)) }.onFailure { openHomeSettings(ctx) }
                            }
                            Spacer(Modifier.height(8.dp))
                        } else {
                            SheetButton("Torna alla Home di Xiaomi") { openHomeSettings(ctx) }
                            BasicText(
                                "Nella pagina che si apre scegli «Launcher di sistema».",
                                style = vetroText(12.sp, color = Color.White.copy(alpha = 0.55f)),
                                modifier = Modifier.padding(top = 6.dp, bottom = 8.dp),
                            )
                        }
                        SheetButton("Ripristina disposizione icone") {
                            c.model.resetLayout()
                            c.closeOverlay()
                        }
                        Spacer(Modifier.height(14.dp))
                        BasicText(
                            "Vetro 0.9 · Home in stile vetro liquido\nCarattere Inter (SIL Open Font License)",
                            style = vetroText(12.sp, color = Color.White.copy(alpha = 0.5f), align = TextAlign.Center),
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
            }
        }
    }
}

/** Miniatura di uno stile dei moduli, su un pezzetto di sfondo. */
@Composable
private fun PanelStylePreview(st: PanelStyle, selected: Boolean, accent: Color) {
    Box(
        Modifier
            .size(76.dp, 54.dp)
            .clip(RoundedRectangle(14.dp))
            .border(2.dp, if (selected) accent else Color.White.copy(alpha = 0.15f), RoundedRectangle(14.dp))
    ) {
        Canvas(Modifier.fillMaxSize()) { drawPreset(WallpaperPresets[0]) }
        Row(Modifier.fillMaxSize().padding(8.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            @Composable
            fun Tile(mod: Modifier) {
                val shape = RoundedRectangle(7.dp)
                val m = when (st) {
                    PanelStyle.Liquid -> mod.clip(shape).background(Color.White.copy(alpha = 0.16f))
                        .border(1.dp, Brush.linearGradient(listOf(Color.White.copy(alpha = 0.8f), Color.White.copy(alpha = 0.1f))), shape)
                    PanelStyle.Frosted -> mod.clip(shape).background(Color.White.copy(alpha = 0.34f))
                    PanelStyle.Neo -> mod.clip(shape)
                        .background(Brush.linearGradient(listOf(accent.copy(alpha = 0.45f), Color(0xE6101018), Color(0xE6101018))))
                    PanelStyle.Outline -> mod.border(1.dp, Color.White.copy(alpha = 0.7f), shape)
                }
                Box(m)
            }
            Tile(Modifier.weight(1f).fillMaxSize())
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Tile(Modifier.fillMaxWidth().weight(1f))
                Tile(Modifier.fillMaxWidth().weight(1f))
            }
        }
    }
}

@Composable
internal fun SegmentedTabs(tabs: List<String>, selected: Int, tagPrefix: String = "tab", onSelect: (Int) -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(38.dp)
            .clip(Capsule())
            .background(Color.White.copy(alpha = 0.08f))
            .padding(3.dp)
    ) {
        tabs.forEachIndexed { i, t ->
            val on = i == selected
            Box(
                Modifier
                    .weight(1f)
                    .fillMaxSize()
                    .clip(Capsule())
                    .background(if (on) Color.White.copy(alpha = 0.2f) else Color.Transparent)
                    .testTag("$tagPrefix-$i")
                    .clickable(interactionSource = null, indication = null) { onSelect(i) },
                contentAlignment = Alignment.Center,
            ) {
                BasicText(t, style = vetroText(13.5.sp, if (on) FontWeight.SemiBold else FontWeight.Medium, Color.White.copy(alpha = if (on) 1f else 0.7f)), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
internal fun PercentSlider(title: String, value: Float, accent: Color, modifier: Modifier = Modifier, onChange: (Float) -> Unit) {
    Column(modifier) {
        Row {
            BasicText(title, Modifier.weight(1f), style = vetroText(13.sp, FontWeight.SemiBold), maxLines = 1)
            BasicText("${(value * 100).roundToInt()}%", style = vetroText(13.sp, color = Color.White.copy(alpha = 0.6f)))
        }
        Spacer(Modifier.height(6.dp))
        BoxWithConstraints(
            Modifier
                .fillMaxWidth()
                .height(28.dp)
                .pointerInput(Unit) { detectTapGestures { onChange((it.x / size.width).coerceIn(0f, 1f)) } }
                .pointerInput(Unit) {
                    detectHorizontalDragGestures { ch, _ -> onChange((ch.position.x / size.width).coerceIn(0f, 1f)) }
                },
            contentAlignment = Alignment.CenterStart,
        ) {
            Box(Modifier.fillMaxWidth().height(6.dp).clip(Capsule()).background(Color.White.copy(alpha = 0.18f)))
            Box(Modifier.width(maxWidth * value).height(6.dp).clip(Capsule()).background(accent))
            Box(
                Modifier
                    .offset(x = (maxWidth * value - 11.dp).coerceIn(0.dp, maxWidth - 22.dp))
                    .size(22.dp)
                    .background(Color.White, CircleShape)
                    .border(0.5.dp, Color.Black.copy(alpha = 0.1f), CircleShape)
            )
        }
    }
}

/** Sfera di colore della tavolozza; null = arcobaleno (colore personalizzato). */
@Composable
internal fun ColorSphere(color: Color?, selected: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .size(36.dp)
            .border(2.dp, if (selected) Color.White else Color.Transparent, CircleShape)
            .padding(4.dp)
            .clip(CircleShape)
            .background(
                if (color != null) Brush.radialGradient(listOf(Color.White.copy(alpha = 0.55f).compositeOver(color), color, color.copy(alpha = 0.85f)))
                else Brush.sweepGradient((0..6).map { Color.hsv(it * 60f % 360f, 0.75f, 1f) })
            )
            .clickable(onClick = onClick)
    )
}

@Composable
internal fun SectionTitle(text: String) {
    Spacer(Modifier.height(20.dp))
    BasicText(text.uppercase(), style = vetroText(12.sp, FontWeight.SemiBold, Color.White.copy(alpha = 0.55f)))
    Spacer(Modifier.height(8.dp))
}

@Composable
internal fun WallpaperThumb(name: String, selected: Boolean, onClick: () -> Unit, content: @Composable () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier
                .size(58.dp, 104.dp)
                .clip(RoundedRectangle(14.dp))
                .border(if (selected) 2.5.dp else 0.5.dp, if (selected) Color.White else Color.White.copy(alpha = 0.25f), RoundedRectangle(14.dp))
                .clickable(onClick = onClick)
        ) { content() }
        Spacer(Modifier.height(4.dp))
        BasicText(name, style = vetroText(11.sp, if (selected) FontWeight.Bold else FontWeight.Normal))
    }
}

@Composable
internal fun SheetButton(text: String, color: Color = Color.White, onClick: () -> Unit) {
    Box(
        Modifier
            .fillMaxWidth()
            .height(46.dp)
            .clip(RoundedRectangle(14.dp))
            .background(Color.White.copy(alpha = 0.1f))
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { BasicText(text, style = vetroText(16.sp, FontWeight.Medium, color)) }
}

@Composable
internal fun ToggleRow(title: String, subtitle: String?, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(interactionSource = null, indication = null) { onChange(!checked) }
            .padding(vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            BasicText(title, style = vetroText(16.sp))
            if (subtitle != null) BasicText(subtitle, style = vetroText(12.sp, color = Color.White.copy(alpha = 0.55f)))
        }
        Switch(checked)
    }
}

/** Interruttore in stile iOS (verde quando acceso). */
@Composable
private fun Switch(checked: Boolean) {
    val knob by animateDpAsState(if (checked) 22.dp else 2.dp, spring(0.7f, 500f), label = "knob")
    val track by animateColorAsState(if (checked) Color(0xFF34C759) else Color.White.copy(alpha = 0.22f), label = "track")
    Box(Modifier.size(51.dp, 31.dp).background(track, Capsule())) {
        Box(Modifier.offset(x = knob, y = 2.dp).size(27.dp).background(Color.White, CircleShape))
    }
}

@Composable
private fun HueSlider(hue: Float, onChange: (Float) -> Unit) {
    val colors = remember { (0..12).map { Color.hsv(it * 30f % 360f, 0.7f, 1f) } }
    BoxWithConstraints(
        Modifier
            .fillMaxWidth()
            .height(28.dp)
            .clip(Capsule())
            .background(Brush.horizontalGradient(colors))
            .pointerInput(Unit) {
                detectTapGestures { onChange((it.x / size.width * 360f).coerceIn(0f, 359f)) }
            }
            .pointerInput(Unit) {
                detectHorizontalDragGestures { ch, _ -> onChange((ch.position.x / size.width * 360f).coerceIn(0f, 359f)) }
            }
    ) {
        val x = maxWidth * (hue / 360f)
        Box(
            Modifier
                .offset(x = (x - 12.dp).coerceIn(0.dp, maxWidth - 24.dp), y = 2.dp)
                .size(24.dp)
                .background(Color.hsv(hue, 0.7f, 1f), CircleShape)
                .border(3.dp, Color.White, CircleShape)
        )
    }
}

private fun isDefaultHome(ctx: android.content.Context): Boolean {
    val rm = ctx.getSystemService(RoleManager::class.java) ?: return false
    return runCatching { rm.isRoleHeld(RoleManager.ROLE_HOME) }.getOrDefault(false)
}

private fun homeRoleIntent(ctx: android.content.Context): Intent {
    val rm = ctx.getSystemService(RoleManager::class.java)
    return if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_HOME)) rm.createRequestRoleIntent(RoleManager.ROLE_HOME)
    else Intent(Settings.ACTION_HOME_SETTINGS)
}

private fun openHomeSettings(ctx: android.content.Context) {
    val intents = listOf(
        Intent(Settings.ACTION_HOME_SETTINGS),
        Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS),
        Intent(Settings.ACTION_SETTINGS),
    )
    for (i in intents) {
        if (runCatching { ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess) return
    }
}

// ------------------------------------------------------------------ Benvenuto

@Composable
private fun WelcomeCard(c: HomeController, backdrop: Backdrop) {
    val ctx = LocalContext.current
    val appear = rememberAppear(Unit)
    var askedAt by remember { mutableStateOf(0L) }
    val roleLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        if (!isDefaultHome(ctx) && SystemClock.elapsedRealtime() - askedAt < 600) openHomeSettings(ctx)
    }
    fun done() {
        c.model.settings.markWelcomed()
        c.closeOverlay()
    }
    BlurScrim(backdrop, 24.dp, 0.3f, null)
    Box(Modifier.fillMaxSize().padding(20.dp), contentAlignment = Alignment.Center) {
        Column(
            Modifier
                .fillMaxWidth()
                .graphicsLayer { val s = 0.9f + 0.1f * appear.value; scaleX = s; scaleY = s }
                .glass(backdrop, RoundedRectangle(34.dp), GlassStyle.Panel)
                .padding(22.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            BasicText("Benvenuto in Vetro", style = vetroText(24.sp, FontWeight.Bold, align = TextAlign.Center))
            Spacer(Modifier.height(8.dp))
            BasicText(
                "La tua nuova Home in stile vetro liquido.",
                style = vetroText(15.sp, color = Color.White.copy(alpha = 0.8f), align = TextAlign.Center),
            )
            Spacer(Modifier.height(18.dp))
            for ((g, t) in listOf(
                Glyph.Bell to "Dall'alto: a sinistra le notifiche, a destra il Centro di Controllo",
                Glyph.Search to "Scorri in giù per cercare app e web",
                Glyph.Grid to "Scorri a sinistra fino in fondo per la Libreria app",
                Glyph.Info to "Tieni premuta un'icona per il menu rapido",
                Glyph.Gear to "Tieni premuto uno spazio vuoto per modificare e personalizzare",
            )) {
                Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    GlyphIcon(g, Accent, 22.dp)
                    Spacer(Modifier.width(14.dp))
                    BasicText(t, style = vetroText(14.sp))
                }
            }
            Spacer(Modifier.height(18.dp))
            Box(
                Modifier.fillMaxWidth().height(50.dp).clip(Capsule()).background(Accent)
                    .clickable {
                        askedAt = SystemClock.elapsedRealtime()
                        runCatching { roleLauncher.launch(homeRoleIntent(ctx)) }.onFailure { openHomeSettings(ctx) }
                        done()
                    },
                contentAlignment = Alignment.Center,
            ) { BasicText("Imposta come Home", style = vetroText(17.sp, FontWeight.SemiBold)) }
            Spacer(Modifier.height(10.dp))
            Row(
                Modifier.fillMaxWidth().height(46.dp).clip(Capsule()).background(Color.White.copy(alpha = 0.14f))
                    .clickable { runCatching { ctx.startActivity(Intent(ctx, LockActivity::class.java)) } },
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                GlyphIcon(Glyph.Lock, Color.White, 16.dp)
                Spacer(Modifier.width(8.dp))
                BasicText("Guarda la schermata di blocco", style = vetroText(15.sp, FontWeight.SemiBold))
            }
            Spacer(Modifier.height(6.dp))
            BasicText(
                "Più tardi",
                style = vetroText(16.sp, FontWeight.Medium, Accent),
                modifier = Modifier.clickable(interactionSource = null, indication = null) { done() }.padding(6.dp),
            )
        }
    }
}

