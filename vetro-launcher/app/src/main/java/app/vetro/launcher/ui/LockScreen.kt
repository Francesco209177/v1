package app.vetro.launcher.ui

import android.graphics.ColorMatrixColorFilter
import android.text.format.DateFormat
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RenderEffect
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.vetro.launcher.data.AccentColors
import app.vetro.launcher.data.Control
import app.vetro.launcher.data.IconLook
import app.vetro.launcher.data.LauncherModel
import app.vetro.launcher.data.LauncherSettings
import app.vetro.launcher.data.LockAction
import app.vetro.launcher.data.LockFilter
import app.vetro.launcher.data.LockStyle
import app.vetro.launcher.data.LockWidget
import app.vetro.launcher.data.Notifs
import app.vetro.launcher.data.RingMode
import app.vetro.launcher.data.SystemControls
import app.vetro.launcher.data.WeatherRepository
import com.kyant.backdrop.Backdrop
import com.kyant.backdrop.backdrops.LayerBackdrop
import com.kyant.backdrop.backdrops.layerBackdrop
import com.kyant.backdrop.backdrops.rememberLayerBackdrop
import com.kyant.shapes.RoundedRectangle
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Impostazioni del vetro scelte in "Personalizza" (uguali per Home e schermata di blocco). */
fun glassConfigFor(s: LauncherSettings): GlassConfig {
    val argb = AccentColors.getOrElse(s.accent) { AccentColors[0] }
    return GlassConfig(
        style = s.panelStyle,
        clarity = s.glassClarity,
        blur = s.glassBlur,
        accent = if (s.accent >= AccentColors.size) Color.hsv(s.tintHue, 0.6f, 1f) else Color(argb),
    )
}

/** Ora e data correnti, aggiornate allo scoccare di ogni minuto. */
@Composable
internal fun rememberNow() = produceState(LocalDateTime.now()) {
    while (true) {
        val now = LocalDateTime.now()
        delay(now.until(now.truncatedTo(ChronoUnit.MINUTES).plusMinutes(1), ChronoUnit.MILLIS) + 50)
        value = LocalDateTime.now()
    }
}

/** Cosa mostra la schermata di blocco: se stessa, la galleria degli sfondi o l'editor. */
enum class LockMode { Normal, Gallery, Edit }

/** Lo sfondo della schermata di blocco: il suo, oppure lo stesso della Home. */
fun lockWallpaperSpec(s: LauncherSettings, st: LockStyle = s.lockStyle) = st.wallpaper.ifEmpty { s.wallpaper }

/**
 * Schermata di blocco di Vetro: data, orologio di vetro, widget, musica, riepilogo delle notifiche
 * (solo quante e da quali app, mai il contenuto) e due pulsanti in basso. Si sblocca scorrendo in alto;
 * tenendo premuto si cambia sfondo o si personalizza.
 */
@Composable
fun LockRoot(
    model: LauncherModel,
    resetKey: Int,
    mode: LockMode,
    onUnlock: () -> Unit,
    onCamera: () -> Unit,
    onCustomize: () -> Unit,
    onMode: (LockMode) -> Unit,
) {
    val settings = model.settings
    val density = LocalDensity.current
    val iconPx = with(density) { 34.dp.roundToPx() }
    val look = remember(settings.iconStyle, settings.tintHue) {
        IconLook(settings.iconStyle, tintGlyphColor(settings.tintHue), settings.themedIcons)
    }
    val glassConfig = remember(settings.panelStyle, settings.glassClarity, settings.glassBlur, settings.accent, settings.tintHue) {
        glassConfigFor(settings)
    }
    CompositionLocalProvider(
        LocalIconCache provides model.icons,
        LocalIconPx provides iconPx,
        LocalGlassFull provides settings.glassFull,
        LocalIconLook provides look,
        LocalGlassConfig provides glassConfig,
    ) {
        when (mode) {
            LockMode.Normal -> LockScreen(model, resetKey, onUnlock, onCamera, onCustomize)
            LockMode.Gallery -> LockGallery(model, onClose = { onMode(LockMode.Normal) }, onCustomize = { onMode(LockMode.Edit) })
            LockMode.Edit -> LockEditor(model, onClose = { onMode(LockMode.Normal) })
        }
    }
}

/** Effetto del filtro scelto sullo sfondo (come gli stili che si scorrono in basso su iPhone). */
internal fun lockFilterEffect(f: LockFilter, blurPx: Float): RenderEffect? {
    fun matrix(m: android.graphics.ColorMatrix) =
        android.graphics.RenderEffect.createColorFilterEffect(ColorMatrixColorFilter(m))
    fun scale(k: Float) = android.graphics.ColorMatrix().apply { setScale(k, k, k, 1f) }
    val e = when (f) {
        LockFilter.Natural -> return null
        LockFilter.Dark -> matrix(scale(0.55f))
        LockFilter.Blur -> android.graphics.RenderEffect.createChainEffect(
            matrix(scale(0.88f)),
            android.graphics.RenderEffect.createBlurEffect(blurPx, blurPx, android.graphics.Shader.TileMode.CLAMP),
        )
        LockFilter.Mono -> matrix(
            android.graphics.ColorMatrix().apply {
                setSaturation(0f)
                postConcat(contrast(1.12f))
            }
        )
        LockFilter.Vivid -> matrix(
            android.graphics.ColorMatrix().apply {
                setSaturation(1.55f)
                postConcat(contrast(1.06f))
            }
        )
    }
    return e.asComposeRenderEffect()
}

private fun contrast(c: Float): android.graphics.ColorMatrix {
    val t = (1f - c) * 128f
    return android.graphics.ColorMatrix(
        floatArrayOf(c, 0f, 0f, 0f, t, 0f, c, 0f, 0f, t, 0f, 0f, c, 0f, t, 0f, 0f, 0f, 1f, 0f)
    )
}

/** Sfondo con il filtro, registrato in [backdrop] così il vetro (orologio, pulsanti) lo vede già filtrato. */
@Composable
internal fun LockWallpaper(spec: String, filter: LockFilter, backdrop: LayerBackdrop, modifier: Modifier = Modifier) {
    val blurPx = with(LocalDensity.current) { 26.dp.toPx() }
    val effect = remember(filter, blurPx) { lockFilterEffect(filter, blurPx) }
    Box(modifier.layerBackdrop(backdrop)) {
        Wallpaper(spec, Modifier.fillMaxSize().graphicsLayer { renderEffect = effect; clip = true })
    }
}

/** Velo scuro in alto e in basso, per leggere bene ora e pulsanti su ogni sfondo. */
@Composable
internal fun LockShade() {
    Box(
        Modifier.fillMaxSize().background(
            Brush.verticalGradient(
                0f to Color.Black.copy(alpha = 0.26f),
                0.4f to Color.Transparent,
                0.75f to Color.Transparent,
                1f to Color.Black.copy(alpha = 0.3f),
            )
        )
    )
}

@Composable
private fun LockScreen(model: LauncherModel, resetKey: Int, onUnlock: () -> Unit, onCamera: () -> Unit, onCustomize: () -> Unit) {
    val density = LocalDensity.current
    val ctl = model.controls
    val media = model.media
    val st = model.settings.lockStyle
    val backdrop = rememberLayerBackdrop()
    val scope = rememberCoroutineScope()
    val drag = remember { Animatable(0f) }
    val now by rememberNow()

    LaunchedEffect(resetKey) {
        drag.snapTo(0f)
        ctl.refreshStats()
        media.start()
    }
    DisposableEffect(Unit) {
        ctl.startTorchWatch()
        onDispose { ctl.stopTorchWatch() }
    }

    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
        val h = constraints.maxHeight.toFloat()
        val threshold = with(density) { 120.dp.toPx() }
        val progress = (-drag.value / (h * 0.35f)).coerceIn(0f, 1f)

        LockWallpaper(
            lockWallpaperSpec(model.settings),
            LockFilter.entries[st.filter],
            backdrop,
            Modifier.fillMaxSize().graphicsLayer {
                val s = 1f + 0.06f * progress
                scaleX = s; scaleY = s
            },
        )
        LockShade()

        Box(
            Modifier
                .fillMaxSize()
                .pointerInput(Unit) { detectTapGestures(onLongPress = { onCustomize() }) }
                .pointerInput(Unit) {
                    val tracker = VelocityTracker()
                    detectVerticalDragGestures(
                        onDragStart = { tracker.resetTracking() },
                        onDragEnd = {
                            val v = tracker.calculateVelocity().y
                            scope.launch {
                                if (drag.value < -threshold || v < -1600f) {
                                    drag.animateTo(-h * 0.35f, tween(140))
                                    onUnlock()
                                }
                                drag.animateTo(0f, spring(0.82f, 320f))
                            }
                        },
                        onDragCancel = { scope.launch { drag.animateTo(0f, spring(0.82f, 320f)) } },
                    ) { change, dy ->
                        change.consume()
                        tracker.addPosition(change.uptimeMillis, change.position)
                        scope.launch { drag.snapTo((drag.value + dy).coerceIn(-h, 0f)) }
                    }
                }
                .graphicsLayer {
                    translationY = drag.value * 0.55f
                    alpha = 1f - progress * 0.9f
                },
        ) {
            Column(
                Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding(),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Spacer(Modifier.height(10.dp))
                GlyphIcon(if (progress > 0.25f) Glyph.Unlock else Glyph.Lock, Color.White, 20.dp)
                Spacer(Modifier.height(10.dp))
                LockDateLine(model, now, st.dateWeather)
                LockClock(lockTime(now), st, backdrop)
                if (st.widgets.isNotEmpty()) {
                    Spacer(Modifier.height(4.dp))
                    LockWidgetsRow(model, st.widgets, backdrop)
                }
                Spacer(Modifier.weight(1f))
                if (media.title != null) {
                    LockMedia(model, backdrop)
                    Spacer(Modifier.height(10.dp))
                }
                LockNotifications(model, backdrop, onUnlock)
                Spacer(Modifier.height(18.dp))
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 44.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    LockActionButton(LockAction.from(st.left), ctl, backdrop, onCamera)
                    Spacer(Modifier.weight(1f))
                    BasicText(
                        "Scorri in alto per aprire",
                        Modifier.clickable(interactionSource = null, indication = null, onClick = onUnlock),
                        style = vetroText(13.sp, FontWeight.Medium, Color.White.copy(alpha = 0.72f), shadow = true),
                    )
                    Spacer(Modifier.weight(1f))
                    LockActionButton(LockAction.from(st.right), ctl, backdrop, onCamera)
                }
                Spacer(Modifier.height(22.dp))
            }
        }
    }
}

@Composable
internal fun lockTime(now: LocalDateTime): String {
    val ctx = LocalContext.current
    val pattern = if (DateFormat.is24HourFormat(ctx)) "H:mm" else "h:mm"
    return now.format(DateTimeFormatter.ofPattern(pattern, Locale.ITALIAN))
}

internal fun lockDate(now: LocalDateTime): String {
    val locale = Locale.ITALIAN
    return now.format(DateTimeFormatter.ofPattern("EEEE d MMMM", locale)).replaceFirstChar { it.titlecase(locale) }
}

/** La riga sopra l'ora: data e, se scelto, il meteo. */
@Composable
internal fun LockDateLine(model: LauncherModel, now: LocalDateTime, weather: Boolean) {
    val info = model.weather.info
    Row(verticalAlignment = Alignment.CenterVertically) {
        BasicText(lockDate(now), style = vetroText(19.sp, FontWeight.SemiBold, Color.White.copy(alpha = 0.94f), shadow = true))
        if (weather && info != null) {
            Spacer(Modifier.width(10.dp))
            WeatherIcon(info.code, info.isDay, Modifier.size(19.dp))
            Spacer(Modifier.width(4.dp))
            BasicText("${info.temp}°", style = vetroText(19.sp, FontWeight.SemiBold, Color.White.copy(alpha = 0.94f), shadow = true))
        }
    }
}

private val ClockBrush = Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.97f), Color.White.copy(alpha = 0.8f)))
private val ClockShadow = Shadow(Color.Black.copy(alpha = 0.22f), Offset(0f, 2f), 18f)

/** Data e ora grandi in testo (Centro Notifiche). */
@Composable
internal fun DateAndClock(now: LocalDateTime) {
    BasicText(lockDate(now), style = vetroText(20.sp, FontWeight.SemiBold, Color.White.copy(alpha = 0.92f), shadow = true))
    BasicText(
        lockTime(now),
        style = vetroText(104.sp, FontWeight.SemiBold, align = TextAlign.Center).copy(
            brush = ClockBrush,
            shadow = ClockShadow,
            letterSpacing = (-0.02).em,
            lineHeight = 112.sp,
        ),
    )
}

/** I widget rotondi sotto l'ora (batteria, meteo, sveglia, calendario, spazio). */
@Composable
internal fun LockWidgetsRow(model: LauncherModel, widgets: List<String>, backdrop: Backdrop) {
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        for (id in widgets) {
            val w = LockWidget.from(id) ?: continue
            Box(
                Modifier.size(58.dp).glass(backdrop, CircleShape, GlassStyle.ControlRound),
                contentAlignment = Alignment.Center,
            ) { LockWidgetContent(model, w) }
        }
    }
}

@Composable
internal fun LockWidgetContent(model: LauncherModel, w: LockWidget) {
    val ctl = model.controls
    val dim = Color.White.copy(alpha = 0.7f)
    when (w) {
        LockWidget.Battery -> {
            val low = ctl.battery <= 20 && !ctl.charging
            LockRing(ctl.battery / 100f, if (low) Color(0xFFFF453A) else Color.White)
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                GlyphIcon(if (ctl.charging) Glyph.Bolt else Glyph.Battery, dim, 12.dp)
                BasicText("${ctl.battery}", style = vetroText(15.sp, FontWeight.Bold))
            }
        }
        LockWidget.Storage -> {
            LockRing(ctl.storageUsed, Color.White)
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                GlyphIcon(Glyph.Storage, dim, 12.dp)
                BasicText("${(ctl.storageUsed * 100).roundToInt()}%", style = vetroText(13.sp, FontWeight.Bold))
            }
        }
        LockWidget.Weather -> {
            val info = model.weather.info
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                if (info != null) {
                    WeatherIcon(info.code, info.isDay, Modifier.size(20.dp))
                    BasicText("${info.temp}°", style = vetroText(14.sp, FontWeight.Bold))
                } else {
                    WeatherIcon(1, true, Modifier.size(20.dp))
                    BasicText("--°", style = vetroText(14.sp, FontWeight.Bold))
                }
            }
        }
        LockWidget.Alarm -> {
            val t = ctl.nextAlarm
            val text = if (t == null) "Nessuna" else java.time.Instant.ofEpochMilli(t).atZone(java.time.ZoneId.systemDefault())
                .toLocalTime().format(DateTimeFormatter.ofPattern("H:mm"))
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                GlyphIcon(Glyph.Alarm, Color.White, 18.dp)
                Spacer(Modifier.height(1.dp))
                BasicText(text, style = vetroText(if (t == null) 10.sp else 13.sp, FontWeight.Bold), maxLines = 1)
            }
        }
        LockWidget.Calendar -> {
            val today = rememberToday().value
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                BasicText(
                    today.format(DateTimeFormatter.ofPattern("EEE", Locale.ITALIAN)).uppercase(Locale.ITALIAN).trimEnd('.'),
                    style = vetroText(10.sp, FontWeight.Bold, Color(0xFFFF6B5E)),
                )
                BasicText("${today.dayOfMonth}", style = vetroText(21.sp, FontWeight.SemiBold))
            }
        }
    }
}

@Composable
private fun LockRing(value: Float, color: Color) {
    Canvas(Modifier.size(50.dp)) {
        val sw = 3.6.dp.toPx()
        val tl = Offset(sw / 2f, sw / 2f)
        val sz = Size(size.width - sw, size.height - sw)
        drawArc(Color.White.copy(alpha = 0.2f), 0f, 360f, false, tl, sz, style = Stroke(sw))
        drawArc(color, -90f, 360f * value.coerceIn(0.01f, 1f), false, tl, sz, style = Stroke(sw, cap = StrokeCap.Round))
    }
}

/** Riepilogo delle notifiche: quante e da quali app (il contenuto resta nascosto). */
@Composable
private fun LockNotifications(model: LauncherModel, backdrop: Backdrop, onUnlock: () -> Unit) {
    val counts = Notifs.counts
    if (counts.isEmpty()) return
    val byPkg = model.apps.filter { !it.isWork }.associateBy { it.packageName }
    val sorted = counts.entries.sortedByDescending { it.value }.filter { it.key in byPkg }
    if (sorted.isEmpty()) return
    val total = sorted.sumOf { it.value }
    val names = sorted.map { byPkg.getValue(it.key).label }
    val from = when (names.size) {
        1 -> names[0]
        2 -> "${names[0]} e ${names[1]}"
        3 -> "${names[0]}, ${names[1]} e ${names[2]}"
        else -> "${names[0]}, ${names[1]} e altre ${names.size - 2}"
    }
    Row(
        Modifier
            .padding(horizontal = 12.dp)
            .fillMaxWidth()
            .glass(backdrop, RoundedRectangle(24.dp), GlassStyle.Widget)
            .clickable(interactionSource = null, indication = null, onClick = onUnlock)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val shown = sorted.take(3)
        Box(Modifier.width(34.dp + 14.dp * (shown.size - 1)).height(34.dp)) {
            shown.asReversed().forEachIndexed { i, e ->
                val idx = shown.size - 1 - i
                AppIconImage(byPkg.getValue(e.key), 34.dp, Modifier.offset(x = 14.dp * idx))
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            BasicText(
                if (total == 1) "1 notifica" else "$total notifiche",
                style = vetroText(15.sp, FontWeight.SemiBold),
            )
            BasicText(
                from,
                style = vetroText(13.sp, color = Color.White.copy(alpha = 0.7f)),
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        BasicText("Sblocca per leggere", style = vetroText(12.sp, color = Color.White.copy(alpha = 0.55f)))
    }
}

@Composable
private fun LockMedia(model: LauncherModel, backdrop: Backdrop) {
    val media = model.media
    Row(
        Modifier
            .padding(horizontal = 12.dp)
            .fillMaxWidth()
            .glass(backdrop, RoundedRectangle(24.dp), GlassStyle.Widget)
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AlbumArt(media.art, Modifier.size(48.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            BasicText(media.title ?: "", style = vetroText(15.sp, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
            media.artist?.let {
                BasicText(it, style = vetroText(13.sp, color = Color.White.copy(alpha = 0.65f)), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.CenterVertically) {
            MediaButton(Glyph.Prev, 18.dp) { media.previous() }
            MediaButton(if (media.playing) Glyph.Pause else Glyph.Play, 24.dp) { media.playPause() }
            MediaButton(Glyph.Next, 18.dp) { media.next() }
        }
    }
}

internal fun LockAction.glyph(ctl: SystemControls): Glyph = when (this) {
    LockAction.Torch -> Glyph.Torch
    LockAction.Camera -> Glyph.Camera
    LockAction.Silent -> if (ctl.ringMode == RingMode.Silent) Glyph.BellOff else Glyph.Bell
    LockAction.Dnd -> Glyph.Moon
    LockAction.None -> Glyph.Plus
}

private fun LockAction.isOn(ctl: SystemControls) = when (this) {
    LockAction.Torch -> ctl.torch
    LockAction.Silent -> ctl.ringMode == RingMode.Silent
    LockAction.Dnd -> ctl.dnd
    else -> false
}

private fun LockAction.run(ctl: SystemControls, onCamera: () -> Unit) {
    when (this) {
        LockAction.Torch -> ctl.toggle(Control.Torch)
        LockAction.Camera -> onCamera()
        LockAction.Silent -> ctl.applyRingMode(if (ctl.ringMode == RingMode.Silent) RingMode.Ring else RingMode.Silent)
        LockAction.Dnd -> ctl.toggle(Control.Dnd)
        LockAction.None -> Unit
    }
}

/** Pulsante tondo in basso (torcia, fotocamera, silenzioso…); acceso = bianco con simbolo scuro. */
@Composable
internal fun LockActionButton(
    action: LockAction,
    ctl: SystemControls,
    backdrop: Backdrop,
    onCamera: () -> Unit,
    size: Dp = 52.dp,
    onClick: (() -> Unit)? = null,
) {
    if (action == LockAction.None && onClick == null) {
        Spacer(Modifier.size(size))
        return
    }
    val on = action.isOn(ctl)
    Box(
        Modifier
            .size(size)
            .then(
                if (on) Modifier.clip(CircleShape).background(Color.White.copy(alpha = 0.95f))
                else Modifier.glass(backdrop, CircleShape, GlassStyle.ControlRound)
            )
            .clickable(interactionSource = null, indication = null) { onClick?.invoke() ?: action.run(ctl, onCamera) },
        contentAlignment = Alignment.Center,
    ) { GlyphIcon(action.glyph(ctl), if (on) Color(0xFF1C1C1E) else Color.White, size * 0.42f) }
}
