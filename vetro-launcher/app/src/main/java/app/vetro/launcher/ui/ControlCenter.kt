package app.vetro.launcher.ui

import android.os.Build
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.vetro.launcher.data.Control
import app.vetro.launcher.data.MediaHub
import app.vetro.launcher.data.Notifs
import app.vetro.launcher.data.RingMode
import app.vetro.launcher.data.SystemControls
import com.kyant.backdrop.Backdrop
import com.kyant.shapes.Capsule
import com.kyant.shapes.RoundedRectangle

private val CellGreen = Color(0xFF30D158)
private val PlaneOrange = Color(0xFFFF9F0A)
private val SystemBlue = Color(0xFF0A84FF)
private val FocusPurple = Color(0xFF5E5CE6)
private val SilentRed = Color(0xFFFF453A)
private val SunYellow = Color(0xFFFFD60A)
private val OnFill = Color.White.copy(alpha = 0.94f)
private val OnGlyph = Color(0xFF1C1C1E)

fun controlGlyph(c: Control): Glyph = when (c) {
    Control.Torch -> Glyph.Torch
    Control.Rotation -> Glyph.Rotate
    Control.Dnd -> Glyph.Moon
    Control.Dark -> Glyph.Contrast
    Control.Nfc -> Glyph.Nfc
    Control.Saver -> Glyph.Battery
    Control.Record -> Glyph.Record
    Control.Qr -> Glyph.Qr
    Control.Camera -> Glyph.Camera
    Control.Alarm -> Glyph.Alarm
    Control.Timer -> Glyph.Timer
    Control.Calc -> Glyph.Calc
    Control.Location -> Glyph.Location
    Control.Hotspot -> Glyph.Hotspot
    Control.Cast -> Glyph.Cast
    Control.Settings -> Glyph.Gear
}

/** Comandi che aprono un'altra app: dopo il tocco il Centro di Controllo si chiude. */
private val OpensApp = setOf(
    Control.Record, Control.Qr, Control.Camera, Control.Alarm, Control.Timer, Control.Calc,
    Control.Settings, Control.Hotspot, Control.Cast, Control.Dark, Control.Saver, Control.Location,
)

/** Assorbe i tocchi, così toccare dentro un modulo non chiude il pannello. */
private fun Modifier.blockTaps() = pointerInput(Unit) { detectTapGestures { } }

/**
 * Centro di Controllo nello stile di iOS 26: colonna compatta al centro, moduli grandi
 * (connessioni, musica), cursori a capsula, pillola delle modalità e comandi tondi senza etichette.
 */
@Composable
fun ControlCenter(c: HomeController, backdrop: Backdrop) {
    val model = c.model
    val ctl = model.controls
    val settings = model.settings
    val appear = rememberAppear(Unit)
    var editing by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    var modes by remember { mutableStateOf(false) }
    val resumed = model.resumed.intValue
    LaunchedEffect(resumed) {
        ctl.refresh()
        ctl.refreshStats()
        model.media.start()
    }
    DisposableEffect(Unit) {
        ctl.startTorchWatch()
        onDispose { ctl.stopTorchWatch() }
    }

    BlurScrim(backdrop, 40.dp, 0.36f) { c.closeOverlay() }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val gap = 15.dp
        val unit = ((maxWidth - 84.dp - gap * 3) / 4).coerceIn(54.dp, 76.dp)
        val big = unit * 2 + gap
        val width = unit * 4 + gap * 3
        Column(
            Modifier
                .fillMaxSize()
                .graphicsLayer {
                    val a = appear.value
                    alpha = a.coerceIn(0f, 1f)
                    val sc = 0.92f + 0.08f * a
                    scaleX = sc; scaleY = sc
                    transformOrigin = TransformOrigin(0.85f, 0f)
                }
                .clickable(interactionSource = null, indication = null) {
                    when {
                        modes -> modes = false
                        adding -> adding = false
                        else -> c.closeOverlay()
                    }
                }
                .verticalScroll(rememberScrollState())
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(top = 6.dp, bottom = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(Modifier.width(width), verticalArrangement = Arrangement.spacedBy(gap)) {
                TopButtons(
                    editing, backdrop,
                    onEdit = { editing = !editing; adding = false; modes = false },
                    onRight = {
                        if (editing) c.overlay = Overlay.Settings(tab = 2)
                        else if (ctl.openAssistant(false)) c.closeOverlay()
                    },
                )
                StatusRow(ctl)
                Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                    ConnectivityModule(ctl, backdrop, big)
                    MediaModule(c, model.media, backdrop, big)
                }

                val list = settings.controls.mapNotNull { Control.from(it) }
                val first = list.take(2)
                val rest = list.drop(2)
                val remove: (Control) -> Unit = { item -> settings.updateControls(settings.controls - item.id) }
                val onToggle: (Control) -> Unit = { item ->
                    val ok = ctl.toggle(item)
                    if (ok && item in OpensApp) c.closeOverlay()
                }

                Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                    Column(verticalArrangement = Arrangement.spacedBy(gap)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                            for (i in 0 until 2) {
                                val item = first.getOrNull(i)
                                when {
                                    item != null -> RoundControl(item, ctl.isOn(item), editing, unit, backdrop, { remove(item) }) { onToggle(item) }
                                    editing && i == first.size -> AddCircle(unit) { adding = !adding }
                                    else -> Spacer(Modifier.size(unit))
                                }
                            }
                        }
                        FocusPill(ctl, backdrop, big, unit) { modes = !modes }
                    }
                    CapsuleSlider(ctl.brightness, Glyph.Sun, SunYellow, backdrop, unit, big) { v ->
                        if (!ctl.applyBrightness(v)) {
                            ctl.requestWriteSettings()
                            false
                        } else true
                    }
                    CapsuleSlider(ctl.volume, Glyph.Speaker, SystemBlue, backdrop, unit, big) { v -> ctl.applyVolume(v); true }
                }
                if (modes) ModePicker(ctl, backdrop) { modes = false }

                val cells: List<Control?> = rest + if (editing && first.size == 2) listOf(null) else emptyList()
                cells.chunked(4).forEach { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                        row.forEach { item ->
                            if (item == null) AddCircle(unit) { adding = !adding }
                            else RoundControl(item, ctl.isOn(item), editing, unit, backdrop, { remove(item) }) { onToggle(item) }
                        }
                    }
                }
                if (editing && adding) {
                    AddPicker(list, backdrop) { added ->
                        settings.updateControls(settings.controls + added.id)
                        adding = false
                    }
                }
            }
        }
    }
}

/** "+" per modificare i comandi (✓ per finire) e, a destra, l'assistente (in modifica: lo stile). */
@Composable
private fun TopButtons(editing: Boolean, backdrop: Backdrop, onEdit: () -> Unit, onRight: () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        SmallGlassCircle(if (editing) Glyph.Check else Glyph.Add, backdrop, onEdit)
        SmallGlassCircle(if (editing) Glyph.Gear else Glyph.Sparkle, backdrop, onRight)
    }
}

@Composable
private fun SmallGlassCircle(glyph: Glyph, backdrop: Backdrop, onClick: () -> Unit) {
    Box(
        Modifier
            .size(38.dp)
            .glass(backdrop, CircleShape, GlassStyle.ControlRound)
            .clickable(interactionSource = null, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { GlyphIcon(glyph, Color.White, 18.dp) }
}

/** Riga di stato: connessioni a sinistra, batteria a destra. */
@Composable
private fun StatusRow(ctl: SystemControls) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (ctl.cellular) {
            GlyphIcon(Glyph.Cellular, Color.White, 16.dp)
            Spacer(Modifier.width(8.dp))
        }
        if (ctl.wifi) GlyphIcon(Glyph.Wifi, Color.White, 17.dp)
        if (ctl.airplane) GlyphIcon(Glyph.Plane, PlaneOrange, 16.dp)
        Spacer(Modifier.weight(1f))
        if (ctl.charging) {
            GlyphIcon(Glyph.Bolt, CellGreen, 13.dp)
            Spacer(Modifier.width(2.dp))
        }
        BasicText("${ctl.battery}%", style = vetroText(15.sp, FontWeight.Medium))
        Spacer(Modifier.width(5.dp))
        BatteryGauge(ctl.battery / 100f, ctl.charging)
    }
}

@Composable
fun BatteryGauge(level: Float, charging: Boolean, modifier: Modifier = Modifier) {
    Canvas(modifier.size(27.dp, 13.dp)) {
        val body = Size(size.width - 3.dp.toPx(), size.height)
        drawRoundRect(Color.White.copy(alpha = 0.35f), size = body, cornerRadius = CornerRadius(4.dp.toPx()))
        val fill = (body.width - 4.dp.toPx()) * level.coerceIn(0.05f, 1f)
        drawRoundRect(
            if (charging) CellGreen else if (level < 0.2f) SilentRed else Color.White,
            topLeft = Offset(2.dp.toPx(), 2.dp.toPx()),
            size = Size(fill, body.height - 4.dp.toPx()),
            cornerRadius = CornerRadius(2.5.dp.toPx()),
        )
        drawRoundRect(
            Color.White.copy(alpha = 0.4f),
            topLeft = Offset(body.width + 1.dp.toPx(), size.height * 0.32f),
            size = Size(2.dp.toPx(), size.height * 0.36f),
            cornerRadius = CornerRadius(1.dp.toPx()),
        )
    }
}

/** Connessioni: tre cerchi grandi (aereo, Bluetooth, Wi-Fi) e quattro piccoli. */
@Composable
private fun ConnectivityModule(ctl: SystemControls, backdrop: Backdrop, size: Dp) {
    val pad = size * 0.085f
    val inner = (size - pad * 2 - 10.dp) / 2
    Box(
        Modifier.size(size).glass(backdrop, RoundedRectangle(size * 0.21f), GlassStyle.Control).blockTaps().padding(pad),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                ConnCircle(Glyph.Plane, ctl.airplane, PlaneOrange, inner) { ctl.openAirplane() }
                ConnCircle(Glyph.Bluetooth, ctl.bluetooth, SystemBlue, inner) { ctl.openBluetooth() }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                ConnCircle(Glyph.Wifi, ctl.wifi, SystemBlue, inner) { ctl.openWifi() }
                val small = (inner - 6.dp) / 2
                Column(Modifier.size(inner), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        ConnCircle(Glyph.Cellular, ctl.cellular, CellGreen, small) { ctl.openCellular() }
                        ConnCircle(Glyph.Nfc, ctl.nfc, SystemBlue, small) { ctl.toggle(Control.Nfc) }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        ConnCircle(Glyph.Location, ctl.location, SystemBlue, small) { ctl.toggle(Control.Location) }
                        ConnCircle(Glyph.Hotspot, false, CellGreen, small) { ctl.toggle(Control.Hotspot) }
                    }
                }
            }
        }
    }
}

@Composable
private fun ConnCircle(glyph: Glyph, on: Boolean, color: Color, size: Dp, onClick: () -> Unit) {
    Box(
        Modifier
            .size(size)
            .clip(CircleShape)
            .background(if (on) color else Color.White.copy(alpha = 0.14f))
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { GlyphIcon(glyph, Color.White, size * 0.44f) }
}

/** Musica: copertina, uscita audio, titolo ("Non in riproduzione") e comandi. */
@Composable
private fun MediaModule(c: HomeController, media: MediaHub, backdrop: Backdrop, size: Dp) {
    val ctx = LocalContext.current
    val granted = Notifs.connected || Notifs.hasAccess(ctx)
    Box(Modifier.size(size).glass(backdrop, RoundedRectangle(size * 0.21f), GlassStyle.Control).blockTaps()) {
        Column(Modifier.fillMaxSize().padding(size * 0.09f)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                val artMod = Modifier.size(size * 0.3f).clickable {
                    if (!granted) c.overlay = Overlay.NotifHelp else media.openPlayer()
                }
                if (media.art != null) AlbumArt(media.art, artMod)
                else Box(artMod.clip(RoundedRectangle(12.dp)).background(Color.White.copy(alpha = 0.12f)))
                Spacer(Modifier.weight(1f))
                if (Build.VERSION.SDK_INT >= 34) {
                    Box(
                        Modifier.size(34.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.12f)).clickable {
                            runCatching { android.media.MediaRouter2.getInstance(ctx).showSystemOutputSwitcher() }
                        },
                        contentAlignment = Alignment.Center,
                    ) { GlyphIcon(Glyph.Output, Color.White, 18.dp) }
                }
            }
            Spacer(Modifier.weight(1f))
            BasicText(
                media.title ?: "Non in riproduzione",
                style = vetroText(14.sp, FontWeight.SemiBold),
                maxLines = if (media.title == null) 2 else 1, overflow = TextOverflow.Ellipsis,
            )
            val artist = media.artist
            if (media.title != null && artist != null) {
                BasicText(artist, style = vetroText(13.sp, color = Color.White.copy(alpha = 0.6f)), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.height(4.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly, verticalAlignment = Alignment.CenterVertically) {
                val dim = if (media.title == null) 0.55f else 1f
                Box(Modifier.graphicsLayer { alpha = dim }) { MediaButton(Glyph.Prev, 20.dp) { media.previous() } }
                MediaButton(if (media.playing) Glyph.Pause else Glyph.Play, 28.dp) {
                    if (!granted) c.overlay = Overlay.NotifHelp else media.playPause()
                }
                Box(Modifier.graphicsLayer { alpha = dim }) { MediaButton(Glyph.Next, 20.dp) { media.next() } }
            }
        }
    }
}

/** Cursore verticale a capsula (luminosità, volume). [onChange] restituisce false se il valore non è stato applicato. */
@Composable
private fun CapsuleSlider(
    value: Float,
    glyph: Glyph,
    glyphOn: Color,
    backdrop: Backdrop,
    width: Dp,
    height: Dp,
    onChange: (Float) -> Boolean,
) {
    var local by remember { mutableStateOf<Float?>(null) }
    val v = (local ?: value).coerceIn(0f, 1f)
    Box(
        Modifier
            .size(width, height)
            .glass(backdrop, Capsule(), GlassStyle.Control)
            .clip(Capsule())
            .pointerInput(Unit) {
                detectTapGestures { p ->
                    val nv = (1f - p.y / size.height).coerceIn(0f, 1f)
                    if (onChange(nv)) local = null
                }
            }
            .pointerInput(Unit) {
                var cur = 0f
                var allowed = true
                detectVerticalDragGestures(
                    onDragStart = { p ->
                        cur = (1f - p.y / size.height).coerceIn(0f, 1f)
                        allowed = onChange(cur)
                        if (allowed) local = cur
                    },
                    onDragEnd = { local = null },
                    onDragCancel = { local = null },
                ) { ch, dy ->
                    if (!allowed) return@detectVerticalDragGestures
                    ch.consume()
                    cur = (cur - dy / size.height).coerceIn(0f, 1f)
                    local = cur
                    onChange(cur)
                }
            },
    ) {
        Box(
            Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .fillMaxHeight(v)
                .background(Color.White.copy(alpha = 0.88f))
        )
        GlyphIcon(
            glyph,
            if (v > 0.16f) glyphOn else Color.White,
            26.dp,
            Modifier.align(Alignment.BottomCenter).offset(y = -(width * 0.3f)),
        )
    }
}

private fun modeGlyph(m: RingMode) = when (m) {
    RingMode.Ring -> Glyph.Bell
    RingMode.Vibrate -> Glyph.Vibrate
    RingMode.Silent -> Glyph.BellOff
    RingMode.Dnd -> Glyph.Moon
}

private fun modeTitle(m: RingMode) = when (m) {
    RingMode.Ring -> "Suoneria"
    RingMode.Vibrate -> "Vibrazione"
    RingMode.Silent -> "Silenzioso"
    RingMode.Dnd -> "Non disturbare"
}

/** Colore della modalità (null = nessun colore speciale). */
private fun modeColor(m: RingMode): Color? = when (m) {
    RingMode.Ring, RingMode.Vibrate -> null
    RingMode.Silent -> SilentRed
    RingMode.Dnd -> FocusPurple
}

/** Pillola delle modalità (come la Full immersion di iPhone): suoneria, vibrazione, silenzioso, non disturbare. */
@Composable
private fun FocusPill(ctl: SystemControls, backdrop: Backdrop, width: Dp, height: Dp, onClick: () -> Unit) {
    val mode = ctl.ringMode
    val active = mode == RingMode.Dnd
    Row(
        Modifier
            .size(width, height)
            .then(
                if (active) Modifier.clip(Capsule()).background(FocusPurple.copy(alpha = 0.85f))
                else Modifier.glass(backdrop, Capsule(), GlassStyle.Control)
            )
            .clickable(interactionSource = null, indication = null, onClick = onClick)
            .padding(start = height * 0.18f, end = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(height * 0.56f).clip(CircleShape).background(Color.White.copy(alpha = 0.95f)),
            contentAlignment = Alignment.Center,
        ) { GlyphIcon(modeGlyph(mode), modeColor(mode) ?: OnGlyph, height * 0.3f) }
        Spacer(Modifier.width(10.dp))
        BasicText(
            modeTitle(mode),
            Modifier.weight(1f),
            style = vetroText(15.sp, FontWeight.SemiBold), maxLines = 2, overflow = TextOverflow.Ellipsis,
        )
        GlyphIcon(Glyph.UpDown, Color.White.copy(alpha = 0.75f), 15.dp)
    }
}

/** Scelta della modalità, sotto la pillola. */
@Composable
private fun ModePicker(ctl: SystemControls, backdrop: Backdrop, onDone: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .glass(backdrop, RoundedRectangle(26.dp), GlassStyle.Panel)
            .blockTaps()
            .padding(vertical = 6.dp),
    ) {
        for (m in RingMode.entries) {
            val on = ctl.ringMode == m
            Row(
                Modifier.fillMaxWidth().clickable { ctl.applyRingMode(m); onDone() }.padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier.size(30.dp).clip(CircleShape).background(if (on) modeColor(m) ?: SystemBlue else Color.White.copy(alpha = 0.14f)),
                    contentAlignment = Alignment.Center,
                ) { GlyphIcon(modeGlyph(m), Color.White, 16.dp) }
                Spacer(Modifier.width(12.dp))
                BasicText(modeTitle(m), Modifier.weight(1f), style = vetroText(16.sp, if (on) FontWeight.SemiBold else FontWeight.Normal))
                if (on) GlyphIcon(Glyph.Check, Color.White, 16.dp)
            }
        }
    }
}

/** Comando tondo senza etichetta; acceso = cerchio bianco con il simbolo scuro. */
@Composable
private fun RoundControl(
    item: Control,
    on: Boolean,
    editing: Boolean,
    size: Dp,
    backdrop: Backdrop,
    onRemove: () -> Unit,
    onClick: () -> Unit,
) {
    Box(Modifier.size(size)) {
        Box(
            Modifier
                .matchParentSize()
                .then(
                    if (on) Modifier.clip(CircleShape).background(if (item == Control.Dnd) FocusPurple else OnFill)
                    else Modifier.glass(backdrop, CircleShape, GlassStyle.ControlRound)
                )
                .clickable(interactionSource = null, indication = null) { if (editing) onRemove() else onClick() },
            contentAlignment = Alignment.Center,
        ) {
            GlyphIcon(controlGlyph(item), if (on && item != Control.Dnd) OnGlyph else Color.White, size * 0.38f)
        }
        if (editing) MinusBadge(Modifier.align(Alignment.TopStart).offset((-4).dp, (-4).dp).size(22.dp))
    }
}

@Composable
private fun AddCircle(size: Dp, onClick: () -> Unit) {
    Box(
        Modifier
            .size(size)
            .clip(CircleShape)
            .border(1.5.dp, Color.White.copy(alpha = 0.45f), CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { GlyphIcon(Glyph.Add, Color.White, size * 0.34f) }
}

@Composable
private fun AddPicker(present: List<Control>, backdrop: Backdrop, onAdd: (Control) -> Unit) {
    val missing = Control.entries.filter { it !in present }
    Column(
        Modifier
            .fillMaxWidth()
            .glass(backdrop, RoundedRectangle(26.dp), GlassStyle.Panel)
            .blockTaps()
            .padding(vertical = 6.dp)
    ) {
        BasicText("Aggiungi un controllo", style = vetroText(15.sp, FontWeight.Bold), modifier = Modifier.padding(16.dp, 8.dp))
        if (missing.isEmpty()) {
            BasicText("Hai già tutti i controlli.", style = vetroText(13.sp, color = Color.White.copy(alpha = 0.7f)), modifier = Modifier.padding(16.dp, 8.dp))
        }
        missing.forEach { item ->
            Row(
                Modifier.fillMaxWidth().clickable { onAdd(item) }.padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                GlyphIcon(controlGlyph(item), Color.White, 20.dp)
                Spacer(Modifier.width(14.dp))
                BasicText(item.title, Modifier.weight(1f), style = vetroText(15.sp))
                GlyphIcon(Glyph.Plus, CellGreen, 20.dp)
            }
        }
    }
}
