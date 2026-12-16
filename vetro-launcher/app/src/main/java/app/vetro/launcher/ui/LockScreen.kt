package app.vetro.launcher.ui

import android.text.format.DateFormat
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.vetro.launcher.data.AccentColors
import app.vetro.launcher.data.Control
import app.vetro.launcher.data.IconLook
import app.vetro.launcher.data.LauncherModel
import app.vetro.launcher.data.LauncherSettings
import app.vetro.launcher.data.Notifs
import app.vetro.launcher.data.WeatherRepository
import com.kyant.backdrop.Backdrop
import com.kyant.backdrop.backdrops.layerBackdrop
import com.kyant.backdrop.backdrops.rememberLayerBackdrop
import com.kyant.shapes.RoundedRectangle
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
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

/**
 * Schermata di blocco di Vetro: data, orologio grande, meteo, musica, riepilogo delle notifiche
 * (solo quante e da quali app, mai il contenuto), torcia e fotocamera. Si sblocca scorrendo in alto.
 */
@Composable
fun LockRoot(model: LauncherModel, resetKey: Int, onUnlock: () -> Unit, onCamera: () -> Unit) {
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
        LockScreen(model, resetKey, onUnlock, onCamera)
    }
}

@Composable
private fun LockScreen(model: LauncherModel, resetKey: Int, onUnlock: () -> Unit, onCamera: () -> Unit) {
    val density = LocalDensity.current
    val ctl = model.controls
    val media = model.media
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

        Wallpaper(
            model.settings.wallpaper,
            Modifier
                .fillMaxSize()
                .graphicsLayer {
                    val s = 1f + 0.06f * progress
                    scaleX = s; scaleY = s
                }
                .layerBackdrop(backdrop),
        )
        // Leggera ombra in alto e in basso, per leggere bene ora e pulsanti su ogni sfondo.
        Box(
            Modifier.fillMaxSize().background(
                Brush.verticalGradient(
                    0f to Color.Black.copy(alpha = 0.28f),
                    0.4f to Color.Transparent,
                    0.75f to Color.Transparent,
                    1f to Color.Black.copy(alpha = 0.3f),
                )
            )
        )

        Box(
            Modifier
                .fillMaxSize()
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
                Spacer(Modifier.height(14.dp))
                GlyphIcon(if (progress > 0.25f) Glyph.Unlock else Glyph.Lock, Color.White, 22.dp)
                Spacer(Modifier.height(12.dp))
                DateAndClock(now)
                WeatherLine(model)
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
                    LockButton(Glyph.Torch, ctl.torch, backdrop) { ctl.toggle(Control.Torch) }
                    Spacer(Modifier.weight(1f))
                    BasicText(
                        "Scorri in alto per aprire",
                        Modifier.clickable(interactionSource = null, indication = null, onClick = onUnlock),
                        style = vetroText(13.sp, FontWeight.Medium, Color.White.copy(alpha = 0.72f), shadow = true),
                    )
                    Spacer(Modifier.weight(1f))
                    LockButton(Glyph.Camera, false, backdrop, onCamera)
                }
                Spacer(Modifier.height(22.dp))
            }
        }
    }
}

private val ClockBrush = Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.97f), Color.White.copy(alpha = 0.8f)))
private val ClockShadow = Shadow(Color.Black.copy(alpha = 0.22f), Offset(0f, 2f), 18f)

@Composable
internal fun DateAndClock(now: LocalDateTime) {
    val ctx = LocalContext.current
    val locale = Locale.ITALIAN
    val date = remember(now.toLocalDate()) {
        now.format(DateTimeFormatter.ofPattern("EEEE d MMMM", locale)).replaceFirstChar { it.titlecase(locale) }
    }
    val pattern = if (DateFormat.is24HourFormat(ctx)) "H:mm" else "h:mm"
    val time = now.format(DateTimeFormatter.ofPattern(pattern, locale))
    BasicText(date, style = vetroText(20.sp, FontWeight.SemiBold, Color.White.copy(alpha = 0.92f), shadow = true))
    BasicText(
        time,
        style = vetroText(104.sp, FontWeight.SemiBold, align = TextAlign.Center).copy(
            brush = ClockBrush,
            shadow = ClockShadow,
            letterSpacing = (-0.02).em,
            lineHeight = 112.sp,
        ),
    )
}

@Composable
private fun WeatherLine(model: LauncherModel) {
    val info = model.weather.info ?: return
    BasicText(
        "${WeatherRepository.describe(info.code)} · ${info.temp}°  ${info.city}",
        style = vetroText(15.sp, FontWeight.Medium, Color.White.copy(alpha = 0.85f), shadow = true),
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.padding(horizontal = 32.dp),
    )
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

/** Pulsante tondo in basso (torcia, fotocamera); acceso = bianco con simbolo scuro. */
@Composable
private fun LockButton(glyph: Glyph, on: Boolean, backdrop: Backdrop, onClick: () -> Unit) {
    Box(
        Modifier
            .size(52.dp)
            .then(
                if (on) Modifier.clip(CircleShape).background(Color.White.copy(alpha = 0.95f))
                else Modifier.glass(backdrop, CircleShape, GlassStyle.ControlRound)
            )
            .clickable(interactionSource = null, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { GlyphIcon(glyph, if (on) Color(0xFF1C1C1E) else Color.White, 22.dp) }
}
