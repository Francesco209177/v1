package app.vetro.launcher.ui

import android.os.Build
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
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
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
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlinx.coroutines.delay

private val CellGreen = Color(0xFF30D158)
private val PlaneOrange = Color(0xFFFF9F0A)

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

@Composable
fun ControlCenter(c: HomeController, backdrop: Backdrop) {
    val model = c.model
    val ctl = model.controls
    val settings = model.settings
    val appear = rememberAppear(Unit)
    var editing by remember { mutableStateOf(false) }
    var adding by remember { mutableStateOf(false) }
    val resumed = model.resumed.intValue
    LaunchedEffect(resumed) {
        ctl.refresh()
        model.media.start()
    }
    DisposableEffect(Unit) {
        ctl.startTorchWatch()
        onDispose { ctl.stopTorchWatch() }
    }
    val accent = LocalGlassConfig.current.accent

    BlurScrim(backdrop, 34.dp, 0.3f) { c.closeOverlay() }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val gap = 12.dp
        val unit = (maxWidth - 32.dp - gap * 3) / 4
        val big = unit * 2 + gap
        Column(
            Modifier
                .fillMaxSize()
                .graphicsLayer {
                    val a = appear.value
                    alpha = a.coerceIn(0f, 1f)
                    val sc = 0.9f + 0.1f * a
                    scaleX = sc; scaleY = sc
                    transformOrigin = TransformOrigin(0.85f, 0f)
                }
                .clickable(interactionSource = null, indication = null) {
                    if (adding) adding = false else c.closeOverlay()
                }
                .verticalScroll(rememberScrollState())
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(gap),
        ) {
            Header(ctl, editing, backdrop, onStyle = { c.overlay = Overlay.Settings(tab = 2) }) {
                editing = !editing
                adding = false
            }
            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                ConnectivityModule(ctl, backdrop, big, accent)
                MediaModule(model.media, backdrop, big)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                VerticalSlider(ctl.brightness, Glyph.Sun, backdrop, unit, big) { v ->
                    if (!ctl.applyBrightness(v)) {
                        ctl.requestWriteSettings()
                        false
                    } else true
                }
                VerticalSlider(ctl.volume, Glyph.Speaker, backdrop, unit, big) { v -> ctl.applyVolume(v); true }
                RingModeModule(ctl, backdrop, big, accent)
            }

            val list = settings.controls.mapNotNull { Control.from(it) }
            val cells: List<Control?> = list + if (editing) listOf(null) else emptyList()
            cells.chunked(4).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                    row.forEach { item ->
                        if (item == null) AddTile(unit) { adding = !adding }
                        else ToggleTile(item, ctl.isOn(item), editing, unit, backdrop, accent,
                            onRemove = { settings.updateControls(settings.controls - item.id) },
                        ) {
                            val ok = ctl.toggle(item)
                            if (ok && item in OpensApp) c.closeOverlay()
                        }
                    }
                }
            }
            if (editing && adding) {
                AddPicker(list, backdrop) { added ->
                    settings.updateControls(settings.controls + added.id)
                    adding = false
                }
            }
            AssistantBar(ctl, backdrop, accent) { c.closeOverlay() }
            Spacer(Modifier.height(4.dp))
        }
    }
}

@Composable
private fun Header(ctl: SystemControls, editing: Boolean, backdrop: Backdrop, onStyle: () -> Unit, onEdit: () -> Unit) {
    val now by produceState(LocalDateTime.now()) {
        while (true) {
            val t = LocalDateTime.now()
            delay(t.until(t.truncatedTo(ChronoUnit.MINUTES).plusMinutes(1), ChronoUnit.MILLIS) + 50)
            value = LocalDateTime.now()
        }
    }
    val locale = Locale.getDefault()
    val ctx = LocalContext.current
    val is24 = android.text.format.DateFormat.is24HourFormat(ctx)
    val time = now.format(DateTimeFormatter.ofPattern(if (is24) "HH:mm" else "h:mm", locale))
    val date = now.format(DateTimeFormatter.ofPattern("EEEE d MMMM", locale)).replaceFirstChar { it.titlecase(locale) }
    Row(Modifier.fillMaxWidth().padding(top = 10.dp), verticalAlignment = Alignment.Bottom) {
        Column(Modifier.weight(1f)) {
            BasicText(time, style = vetroText(54.sp, FontWeight.Light))
            BasicText(date, style = vetroText(16.sp, FontWeight.Medium, Color.White.copy(alpha = 0.85f)))
        }
        Column(horizontalAlignment = Alignment.End) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (ctl.charging) GlyphIcon(Glyph.Bolt, CellGreen, 14.dp)
                BasicText("${ctl.battery}%", style = vetroText(14.sp, FontWeight.SemiBold))
                Spacer(Modifier.width(4.dp))
                GlyphIcon(Glyph.Battery, Color.White, 22.dp)
            }
            Spacer(Modifier.height(8.dp))
            Row {
                if (editing) {
                    GlassButton("Stile", backdrop, onClick = onStyle)
                    Spacer(Modifier.width(8.dp))
                }
                GlassButton(if (editing) "Fine" else "Modifica", backdrop, bold = editing, onClick = onEdit)
            }
        }
    }
}

@Composable
private fun ConnectivityModule(ctl: SystemControls, backdrop: Backdrop, size: Dp, accent: Color) {
    Box(
        Modifier.size(size).glass(backdrop, RoundedRectangle(30.dp), GlassStyle.Control).blockTaps(),
        contentAlignment = Alignment.Center,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                RoundToggle(Glyph.Plane, ctl.airplane, PlaneOrange) { ctl.openAirplane() }
                RoundToggle(Glyph.Cellular, ctl.cellular, CellGreen) { ctl.openCellular() }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                RoundToggle(Glyph.Wifi, ctl.wifi, accent) { ctl.openWifi() }
                RoundToggle(Glyph.Bluetooth, ctl.bluetooth, accent) { ctl.openBluetooth() }
            }
        }
    }
}

@Composable
private fun RoundToggle(glyph: Glyph, on: Boolean, color: Color, onClick: () -> Unit) {
    Box(
        Modifier
            .size(54.dp)
            .clip(CircleShape)
            .background(if (on) color else Color.White.copy(alpha = 0.16f))
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { GlyphIcon(glyph, Color.White, 24.dp) }
}

@Composable
private fun MediaModule(media: MediaHub, backdrop: Backdrop, size: Dp) {
    val ctx = LocalContext.current
    val granted = Notifs.connected || Notifs.hasAccess(ctx)
    Box(Modifier.size(size).glass(backdrop, RoundedRectangle(30.dp), GlassStyle.Control).blockTaps()) {
        Column(Modifier.fillMaxSize().padding(14.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                AlbumArt(
                    media.art,
                    Modifier.size(52.dp).clickable {
                        if (!granted) Notifs.requestAccess(ctx) else media.openPlayer()
                    },
                )
                Spacer(Modifier.weight(1f))
                if (Build.VERSION.SDK_INT >= 34) {
                    Box(
                        Modifier.size(32.dp).clip(CircleShape).clickable {
                            runCatching { android.media.MediaRouter2.getInstance(ctx).showSystemOutputSwitcher() }
                        },
                        contentAlignment = Alignment.Center,
                    ) { GlyphIcon(Glyph.Output, Color.White, 22.dp) }
                }
            }
            Spacer(Modifier.weight(1f))
            BasicText(
                media.title ?: if (granted) "Niente in riproduzione" else "Collega la musica",
                style = vetroText(14.sp, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            BasicText(
                if (granted) media.artist ?: " " else "Tocca la copertina",
                style = vetroText(12.sp, color = Color.White.copy(alpha = 0.6f)), maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(6.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                MediaButton(Glyph.Prev, 20.dp) { media.previous() }
                MediaButton(if (media.playing) Glyph.Pause else Glyph.Play, 24.dp) { media.playPause() }
                MediaButton(Glyph.Next, 20.dp) { media.next() }
            }
        }
    }
}

/** Cursore verticale grande (luminosità, volume). [onChange] restituisce false se il valore non è stato applicato. */
@Composable
private fun VerticalSlider(value: Float, glyph: Glyph, backdrop: Backdrop, width: Dp, height: Dp, onChange: (Float) -> Boolean) {
    var local by remember { mutableStateOf<Float?>(null) }
    val v = local ?: value
    Box(
        Modifier
            .size(width, height)
            .glass(backdrop, RoundedRectangle(28.dp), GlassStyle.Control)
            .clip(RoundedRectangle(28.dp))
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
                .fillMaxHeight(v.coerceIn(0f, 1f))
                .background(Color.White.copy(alpha = 0.92f))
        )
        GlyphIcon(
            glyph,
            if (v > 0.12f) Color(0xFF3A3A40) else Color.White,
            24.dp,
            Modifier.align(Alignment.BottomCenter).offset(y = (-16).dp),
        )
    }
}

@Composable
private fun RingModeModule(ctl: SystemControls, backdrop: Backdrop, size: Dp, accent: Color) {
    Column(
        Modifier
            .size(size)
            .glass(backdrop, RoundedRectangle(30.dp), GlassStyle.Control)
            .blockTaps()
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.SpaceBetween,
    ) {
        BasicText("Modalità", style = vetroText(15.sp, FontWeight.Bold))
        for ((mode, pair) in listOf(
            RingMode.Ring to (Glyph.Bell to "Suoneria"),
            RingMode.Vibrate to (Glyph.Vibrate to "Vibrazione"),
            RingMode.Silent to (Glyph.BellOff to "Silenzioso"),
            RingMode.Dnd to (Glyph.Moon to "Non disturbare"),
        )) {
            val on = ctl.ringMode == mode
            Row(
                Modifier.fillMaxWidth().clip(RoundedRectangle(10.dp)).clickable { ctl.applyRingMode(mode) }.padding(vertical = 3.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier.size(24.dp).clip(CircleShape).background(if (on) accent else Color.White.copy(alpha = 0.14f)),
                    contentAlignment = Alignment.Center,
                ) { GlyphIcon(pair.first, Color.White, 14.dp) }
                Spacer(Modifier.width(8.dp))
                BasicText(
                    pair.second,
                    style = vetroText(13.sp, if (on) FontWeight.SemiBold else FontWeight.Normal, if (on) Color.White else Color.White.copy(alpha = 0.75f)),
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun ToggleTile(
    item: Control,
    on: Boolean,
    editing: Boolean,
    size: Dp,
    backdrop: Backdrop,
    accent: Color,
    onRemove: () -> Unit,
    onClick: () -> Unit,
) {
    Box(Modifier.size(size)) {
        Column(
            Modifier
                .matchParentSize()
                .then(
                    if (on) Modifier.clip(RoundedRectangle(24.dp)).background(accent)
                    else Modifier.glass(backdrop, RoundedRectangle(24.dp), GlassStyle.Control)
                )
                .clickable(interactionSource = null, indication = null) { if (editing) onRemove() else onClick() }
                .padding(6.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            GlyphIcon(controlGlyph(item), Color.White, 24.dp)
            Spacer(Modifier.height(5.dp))
            BasicText(
                item.title,
                style = vetroText(10.5.sp, FontWeight.Medium, align = TextAlign.Center),
                maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
        }
        if (editing) MinusBadge(Modifier.align(Alignment.TopEnd).offset(6.dp, (-6).dp).size(22.dp))
    }
}

@Composable
private fun AddTile(size: Dp, onClick: () -> Unit) {
    Column(
        Modifier
            .size(size)
            .clip(RoundedRectangle(24.dp))
            .border(1.dp, Color.White.copy(alpha = 0.4f), RoundedRectangle(24.dp))
            .clickable(onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        GlyphIcon(Glyph.Plus, Color.White, 24.dp)
        Spacer(Modifier.height(5.dp))
        BasicText("Aggiungi", style = vetroText(10.5.sp, FontWeight.Medium))
    }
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
        BasicText("Aggiungi un comando", style = vetroText(15.sp, FontWeight.Bold), modifier = Modifier.padding(16.dp, 8.dp))
        if (missing.isEmpty()) {
            BasicText("Hai già tutti i comandi.", style = vetroText(13.sp, color = Color.White.copy(alpha = 0.7f)), modifier = Modifier.padding(16.dp, 8.dp))
        }
        missing.forEach { item ->
            Row(
                Modifier.fillMaxWidth().clickable { onAdd(item) }.padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                GlyphIcon(controlGlyph(item), Color.White, 20.dp)
                Spacer(Modifier.width(14.dp))
                BasicText(item.title, Modifier.weight(1f), style = vetroText(15.sp))
                GlyphIcon(Glyph.Plus, Color(0xFF30D158), 20.dp)
            }
        }
    }
}

@Composable
private fun AssistantBar(ctl: SystemControls, backdrop: Backdrop, accent: Color, onLaunched: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(54.dp)
            .glass(backdrop, Capsule(), GlassStyle.Control)
            .clickable(interactionSource = null, indication = null) { if (ctl.openAssistant(false)) onLaunched() }
            .padding(start = 18.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        GlyphIcon(Glyph.Sparkle, accent, 20.dp)
        Spacer(Modifier.width(10.dp))
        BasicText("Chiedi all'assistente…", Modifier.weight(1f), style = vetroText(16.sp, color = Color.White.copy(alpha = 0.7f)))
        Box(
            Modifier.size(40.dp).clip(CircleShape).clickable { if (ctl.openAssistant(true)) onLaunched() },
            contentAlignment = Alignment.Center,
        ) { GlyphIcon(Glyph.Mic, Color.White, 20.dp) }
    }
}
