package app.vetro.launcher.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.vetro.launcher.data.LauncherModel
import app.vetro.launcher.data.LockAction
import app.vetro.launcher.data.LockClockColors
import app.vetro.launcher.data.LockFilter
import app.vetro.launcher.data.LockStyle
import app.vetro.launcher.data.LockWeightNames
import app.vetro.launcher.data.LockWidget
import com.kyant.backdrop.Backdrop
import com.kyant.backdrop.backdrops.rememberLayerBackdrop
import com.kyant.shapes.Capsule
import com.kyant.shapes.RoundedRectangle
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

internal enum class LockSheet(val title: String) {
    Date("Data"),
    Clock("Carattere e colore"),
    Widgets("Widget"),
    Left("Pulsante a sinistra"),
    Right("Pulsante a destra"),
    Wallpaper("Sfondo"),
}

/**
 * Personalizzazione della schermata di blocco, come quella dei telefoni recenti: si tocca la parte da
 * cambiare (data, ora, widget, pulsanti), si scorre di lato per il filtro dello sfondo, "Fine" salva.
 */
@Composable
internal fun LockEditor(model: LauncherModel, onClose: () -> Unit, initialSheet: LockSheet? = null) {
    val s = model.settings
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var st by remember { mutableStateOf(s.lockStyle) }
    var sheet by remember { mutableStateOf(initialSheet) }
    val backdrop = rememberLayerBackdrop()
    val now by rememberNow()
    val cfg = LocalGlassConfig.current
    val filters = LockFilter.entries
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            val dm = ctx.resources.displayMetrics
            if (WallpaperStore.importPhoto(ctx, uri, dm.widthPixels, dm.heightPixels, lock = true)) {
                st = st.copy(wallpaper = "lockphoto:${System.currentTimeMillis()}")
            }
        }
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        LockWallpaper(lockWallpaperSpec(s, st), filters[st.filter], backdrop, Modifier.fillMaxSize())
        LockShade()
        // Scorrendo di lato sullo sfondo si cambia filtro.
        Box(
            Modifier.fillMaxSize().pointerInputFilterSwipe { dir ->
                st = st.copy(filter = (st.filter + dir).mod(filters.size))
            }
        )

        Column(
            Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding(),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                EditorPill("Annulla", null, backdrop, Modifier.testTag("lock-cancel"), onClose)
                Spacer(Modifier.weight(1f))
                EditorPill("Fine", cfg.accent, backdrop, Modifier.testTag("lock-done")) {
                    s.updateLockStyle(st)
                    onClose()
                }
            }
            Spacer(Modifier.height(8.dp))
            EditBox({ sheet = LockSheet.Date }) {
                LockDateLine(model, now, st.dateWeather)
            }
            Spacer(Modifier.height(8.dp))
            EditBox(
                { sheet = LockSheet.Clock },
                Modifier.testTag("lock-clock").pointerInputPinch { zoom ->
                    st = st.copy(size = (st.size + (zoom - 1f) * 0.9f).coerceIn(0f, 1f))
                },
            ) {
                LockClock(lockTime(now), st, backdrop)
            }
            Spacer(Modifier.height(8.dp))
            SizeStepper(st.size, backdrop) { st = st.copy(size = it) }
            Spacer(Modifier.height(10.dp))
            EditBox({ sheet = LockSheet.Widgets }, Modifier.fillMaxWidth().heightIn(min = 74.dp)) {
                if (st.widgets.isEmpty()) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        GlyphIcon(Glyph.Plus, Color.White, 16.dp)
                        Spacer(Modifier.width(6.dp))
                        BasicText("AGGIUNGI WIDGET", style = vetroText(14.sp, FontWeight.SemiBold, shadow = true))
                    }
                } else {
                    LockWidgetsRow(model, st.widgets, backdrop)
                }
            }
            Spacer(Modifier.weight(1f))
            Row(
                Modifier
                    .clip(Capsule())
                    .glass(backdrop, Capsule(), GlassStyle.Pill)
                    .clickable { sheet = LockSheet.Wallpaper }
                    .padding(horizontal = 16.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                GlyphIcon(Glyph.Sparkle, Color.White, 16.dp)
                Spacer(Modifier.width(7.dp))
                BasicText("Cambia sfondo", style = vetroText(14.sp, FontWeight.SemiBold))
            }
            Spacer(Modifier.height(18.dp))
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 34.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ActionSlot(st.left, model, backdrop, "lock-left", { sheet = LockSheet.Left }) {
                    st = st.copy(left = LockAction.None.id)
                }
                Spacer(Modifier.weight(1f))
                FilterSwitcher(st.filter) { st = st.copy(filter = it) }
                Spacer(Modifier.weight(1f))
                ActionSlot(st.right, model, backdrop, "lock-right", { sheet = LockSheet.Right }) {
                    st = st.copy(right = LockAction.None.id)
                }
            }
            Spacer(Modifier.height(20.dp))
        }

        sheet?.let { current ->
            Box(
                Modifier
                    .fillMaxSize()
                    .background(Color.Black.copy(alpha = 0.3f))
                    .clickable(interactionSource = null, indication = null) { sheet = null }
            )
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
                Column(
                    Modifier
                        .padding(8.dp)
                        .navigationBarsPadding()
                        .fillMaxWidth()
                        .glass(backdrop, RoundedRectangle(34.dp), GlassStyle.Panel)
                        .pointerInputBlock()
                        .padding(horizontal = 18.dp, vertical = 14.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        BasicText(current.title, Modifier.weight(1f), style = vetroText(19.sp, FontWeight.Bold))
                        Box(
                            Modifier.clip(Capsule()).background(cfg.accent).clickable { sheet = null }
                                .padding(horizontal = 16.dp, vertical = 7.dp)
                        ) { BasicText("OK", style = vetroText(15.sp, FontWeight.SemiBold)) }
                    }
                    Spacer(Modifier.height(6.dp))
                    when (current) {
                        LockSheet.Date -> {
                            ToggleRow(
                                "Meteo accanto alla data",
                                if (model.weather.info == null) "Compare quando il meteo della Home è attivo" else null,
                                st.dateWeather,
                            ) { st = st.copy(dateWeather = it) }
                        }
                        LockSheet.Clock -> ClockOptions(st, cfg.accent) { st = it }
                        LockSheet.Widgets -> WidgetOptions(model, st) { st = it }
                        LockSheet.Left -> ActionOptions(st.left, model) { st = st.copy(left = it) }
                        LockSheet.Right -> ActionOptions(st.right, model) { st = st.copy(right = it) }
                        LockSheet.Wallpaper -> {
                            Spacer(Modifier.height(8.dp))
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                item {
                                    WallpaperThumb("Come la Home", st.wallpaper.isEmpty(), { st = st.copy(wallpaper = "") }) {
                                        Wallpaper(s.wallpaper, Modifier.fillMaxSize())
                                    }
                                }
                                if (st.wallpaper.startsWith("lockphoto")) item {
                                    WallpaperThumb("La tua foto", true, {}) { Wallpaper(st.wallpaper, Modifier.fillMaxSize()) }
                                }
                                itemsIndexed(WallpaperPresets) { i, p ->
                                    WallpaperThumb(p.name, st.wallpaper == "preset:$i", { st = st.copy(wallpaper = "preset:$i") }) {
                                        Canvas(Modifier.fillMaxSize()) { drawPreset(p) }
                                    }
                                }
                                item {
                                    WallpaperThumb("Foto", false, {
                                        picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                                    }) {
                                        Box(Modifier.fillMaxSize().background(Color.White.copy(alpha = 0.15f)), contentAlignment = Alignment.Center) {
                                            GlyphIcon(Glyph.Plus, Color.White, 26.dp)
                                        }
                                    }
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            BasicText(
                                "Filtro: ${filters[st.filter].title}. Scorri di lato sullo sfondo per cambiarlo.",
                                style = vetroText(12.sp, color = Color.White.copy(alpha = 0.6f)),
                            )
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                }
            }
        }
    }
}

/** Blocca i tocchi che altrimenti passerebbero sotto il pannello. */
private fun Modifier.pointerInputBlock() = this.then(
    Modifier.pointerInput(Unit) { detectTapGestures { } }
)

private fun Modifier.pointerInputFilterSwipe(onStep: (Int) -> Unit) = this.then(
    Modifier.pointerInput(Unit) {
        var acc = 0f
        val step = 64.dp.toPx()
        detectHorizontalDragGestures(onDragStart = { acc = 0f }) { ch, dx ->
            ch.consume()
            acc += dx
            if (abs(acc) > step) {
                onStep(if (acc < 0) 1 else -1)
                acc = 0f
            }
        }
    }
)

/** Due dita sull'ora: allarga o stringe i numeri. */
private fun Modifier.pointerInputPinch(onZoom: (Float) -> Unit) = this.then(
    Modifier.pointerInput(Unit) {
        detectTransformGestures { _, _, zoom, _ -> if (zoom != 1f) onZoom(zoom) }
    }
)

@Composable
private fun EditorPill(text: String, color: Color?, backdrop: Backdrop, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Box(
        modifier
            .clip(Capsule())
            .then(if (color != null) Modifier.background(color) else Modifier.glass(backdrop, Capsule(), GlassStyle.Pill))
            .clickable(onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 8.dp)
    ) { BasicText(text, style = vetroText(15.sp, FontWeight.SemiBold)) }
}

/** Riquadro bianco sottile intorno a ciò che si può toccare per modificarlo. */
@Composable
private fun EditBox(onClick: () -> Unit, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(
        Modifier
            .padding(horizontal = 16.dp)
            .then(modifier)
            .border(1.5.dp, Color.White.copy(alpha = 0.8f), RoundedRectangle(20.dp))
            .clip(RoundedRectangle(20.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        contentAlignment = Alignment.Center,
    ) { content() }
}

/** "−  Numeri 50%  +": cambia la grandezza dell'ora senza aprire il pannello. */
@Composable
private fun SizeStepper(value: Float, backdrop: Backdrop, onChange: (Float) -> Unit) {
    Row(
        Modifier.glass(backdrop, Capsule(), GlassStyle.Pill).padding(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        StepButton(Glyph.Minus, "lock-smaller") { onChange((value - 0.1f).coerceIn(0f, 1f)) }
        BasicText(
            "Numeri ${(value * 100).roundToInt()}%",
            Modifier.width(104.dp),
            style = vetroText(13.sp, FontWeight.SemiBold, align = androidx.compose.ui.text.style.TextAlign.Center),
        )
        StepButton(Glyph.Plus, "lock-bigger") { onChange((value + 0.1f).coerceIn(0f, 1f)) }
    }
}

@Composable
private fun StepButton(glyph: Glyph, tag: String, onClick: () -> Unit) {
    Box(
        Modifier.size(32.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.16f)).testTag(tag).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { GlyphIcon(glyph, Color.White, 14.dp) }
}

/** Nome del filtro con i pallini sotto (tocca per passare al successivo). */
@Composable
private fun FilterSwitcher(index: Int, onChange: (Int) -> Unit) {
    val filters = LockFilter.entries
    Column(
        Modifier
            .testTag("lock-filter")
            .clickable(interactionSource = null, indication = null) { onChange((index + 1) % filters.size) }
            .padding(horizontal = 8.dp, vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        BasicText(filters[index].title, style = vetroText(15.sp, FontWeight.SemiBold, shadow = true))
        Spacer(Modifier.height(7.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            filters.indices.forEach { i ->
                Box(Modifier.size(6.dp).background(Color.White.copy(alpha = if (i == index) 1f else 0.4f), CircleShape))
            }
        }
    }
}

/** Pulsante in basso in modifica: con "−" per toglierlo, o "+" se lo spazio è vuoto. */
@Composable
private fun ActionSlot(id: String, model: LauncherModel, backdrop: Backdrop, tag: String, onPick: () -> Unit, onRemove: () -> Unit) {
    val a = LockAction.from(id)
    Box(Modifier.size(62.dp).testTag(tag)) {
        if (a == LockAction.None) {
            Box(
                Modifier
                    .align(Alignment.Center)
                    .size(52.dp)
                    .border(1.5.dp, Color.White.copy(alpha = 0.75f), CircleShape)
                    .clip(CircleShape)
                    .clickable(onClick = onPick),
                contentAlignment = Alignment.Center,
            ) { GlyphIcon(Glyph.Plus, Color.White, 20.dp) }
        } else {
            Box(Modifier.align(Alignment.Center)) {
                LockActionButton(a, model.controls, backdrop, {}, onClick = onPick)
            }
            Box(
                Modifier
                    .align(Alignment.TopStart)
                    .size(22.dp)
                    .background(Color(0xFFE5E5EA), CircleShape)
                    .clip(CircleShape)
                    .clickable(onClick = onRemove),
                contentAlignment = Alignment.Center,
            ) { GlyphIcon(Glyph.Minus, Color(0xFF1C1C1E), 12.dp) }
        }
    }
}

@Composable
private fun ClockOptions(st: LockStyle, accent: Color, onChange: (LockStyle) -> Unit) {
    Spacer(Modifier.height(6.dp))
    SegmentedTabs(listOf("Vetro", "Pieno"), if (st.glass) 0 else 1, tagPrefix = "lockglass") { onChange(st.copy(glass = it == 0)) }
    SectionTitle("Spessore")
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        for (w in 0..3) {
            val selected = st.weight == w
            val family = remember(w) { FontFamily(Font(ClockFonts[w])) }
            Column(
                Modifier.clickable(interactionSource = null, indication = null) { onChange(st.copy(weight = w)) },
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(
                    Modifier
                        .size(70.dp, 54.dp)
                        .clip(RoundedRectangle(16.dp))
                        .background(Color.White.copy(alpha = 0.08f))
                        .border(2.dp, if (selected) accent else Color.Transparent, RoundedRectangle(16.dp)),
                    contentAlignment = Alignment.Center,
                ) { BasicText("12", style = TextStyle(color = Color.White, fontSize = 30.sp, fontFamily = family)) }
                Spacer(Modifier.height(5.dp))
                BasicText(LockWeightNames[w], style = vetroText(12.sp, if (selected) FontWeight.Bold else FontWeight.Medium))
            }
        }
    }
    Spacer(Modifier.height(16.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        PercentSlider("Dimensione", st.size, accent, Modifier.weight(1f)) { onChange(st.copy(size = it)) }
        PercentSlider("Altezza", st.stretch, accent, Modifier.weight(1f)) { onChange(st.copy(stretch = it)) }
    }
    SectionTitle("Colore")
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        LockClockColors.forEachIndexed { i, argb ->
            ColorSphere(Color(argb), st.color == i) { onChange(st.copy(color = i)) }
        }
    }
}

@Composable
private fun OptionRow(selected: Boolean, title: String, subtitle: String?, onClick: () -> Unit, icon: @Composable () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(interactionSource = null, indication = null, onClick = onClick)
            .padding(vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(44.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.13f)), contentAlignment = Alignment.Center) { icon() }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            BasicText(title, style = vetroText(16.sp))
            if (subtitle != null) BasicText(subtitle, style = vetroText(12.sp, color = Color.White.copy(alpha = 0.55f)))
        }
        Box(
            Modifier
                .size(24.dp)
                .clip(CircleShape)
                .then(if (selected) Modifier.background(LocalGlassConfig.current.accent) else Modifier.border(1.5.dp, Color.White.copy(alpha = 0.4f), CircleShape)),
            contentAlignment = Alignment.Center,
        ) { if (selected) GlyphIcon(Glyph.Check, Color.White, 14.dp) }
    }
}

@Composable
private fun WidgetOptions(model: LauncherModel, st: LockStyle, onChange: (LockStyle) -> Unit) {
    val full = st.widgets.size >= LockStyle.MAX_WIDGETS
    BasicText(
        if (full) "Hai già 3 widget: togline uno per sceglierne un altro." else "Fino a 3 widget sotto l'ora.",
        style = vetroText(12.sp, color = Color.White.copy(alpha = 0.6f)),
    )
    Spacer(Modifier.height(4.dp))
    for (w in LockWidget.entries) {
        val on = w.id in st.widgets
        OptionRow(on, w.title, widgetSubtitle(w), {
            if (on) onChange(st.copy(widgets = st.widgets - w.id))
            else if (!full) onChange(st.copy(widgets = st.widgets + w.id))
        }) {
            Box(Modifier.size(44.dp).graphicsLayer { scaleX = 0.76f; scaleY = 0.76f }, contentAlignment = Alignment.Center) { LockWidgetContent(model, w) }
        }
    }
}

private fun widgetSubtitle(w: LockWidget) = when (w) {
    LockWidget.Weather -> "Temperatura di dove sei"
    LockWidget.Battery -> "Carica del telefono"
    LockWidget.Alarm -> "Prossima sveglia"
    LockWidget.Calendar -> "Giorno della settimana"
    LockWidget.Storage -> "Memoria occupata"
}

@Composable
private fun ActionOptions(current: String, model: LauncherModel, onPick: (String) -> Unit) {
    for (a in LockAction.entries) {
        OptionRow(a.id == current, a.title, null, { onPick(a.id) }) {
            GlyphIcon(if (a == LockAction.None) Glyph.Minus else a.glyph(model.controls), Color.White, 20.dp)
        }
    }
}
