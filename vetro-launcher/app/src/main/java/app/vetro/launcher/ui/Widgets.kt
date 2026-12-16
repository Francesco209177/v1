package app.vetro.launcher.ui

import android.Manifest
import android.content.Intent
import android.text.format.DateFormat
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.State
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.TextUnit
import app.vetro.launcher.data.Notifs
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.FloatState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.vetro.launcher.data.IconStyle
import app.vetro.launcher.data.WeatherRepository
import app.vetro.launcher.data.WeatherStatus
import com.kyant.backdrop.Backdrop
import com.kyant.shapes.RoundedRectangle
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val Red = Color(0xFFFF453A)
private val Sun = Color(0xFFFFD60A)
val RingGreen = Color(0xFF30D158)
val RingOrange = Color(0xFFFF9F0A)
val RingPink = Color(0xFFFF375F)

/** Data di oggi, aggiornata a mezzanotte. */
@Composable
fun rememberToday(): State<LocalDate> = produceState(LocalDate.now()) {
    while (true) {
        val now = LocalDateTime.now()
        delay(now.until(now.toLocalDate().plusDays(1).atStartOfDay(), ChronoUnit.MILLIS) + 1000)
        value = LocalDate.now()
    }
}

/** I widget in cima alla prima pagina: "Oggi" (2×2), musica e anelli (2×1). */
@Composable
fun WidgetsRow(c: HomeController, m: HomeMetrics, backdrop: Backdrop, jiggle: FloatState) {
    val rects = remember(m) { listOf(m.bigWidgetRect(), m.smallWidgetRect(0), m.smallWidgetRect(1)) }
    rects.forEachIndexed { i, r ->
        Box(
            Modifier
                .offset { IntOffset(r.left.roundToInt(), r.top.roundToInt()) }
                .size(m.dp(r.width), m.dp(r.height))
                .graphicsLayer { if (c.editMode) rotationZ = jiggleAngle(jiggle.floatValue, 0.3f + i * 0.31f) * 0.45f }
        ) {
            when (i) {
                0 -> TodayWidget(c, backdrop, r)
                1 -> MediaWidget(c, backdrop)
                else -> RingsWidget(c, backdrop)
            }
        }
    }
}

@Composable
private fun BoxScope.WidgetSurface(
    c: HomeController,
    backdrop: Backdrop,
    corner: Dp = 26.dp,
    onClick: (() -> Unit)?,
    content: @Composable BoxScope.() -> Unit,
) {
    Box(
        Modifier
            .matchParentSize()
            .glass(backdrop, RoundedRectangle(corner), GlassStyle.Widget)
            .then(
                if (onClick != null) Modifier.clickable(interactionSource = null, indication = null, enabled = !c.editMode, onClick = onClick)
                else Modifier
            ),
        content = content,
    )
}

// ------------------------------------------------------------ Oggi (meteo + scorciatoie)

@Composable
private fun BoxScope.TodayWidget(c: HomeController, backdrop: Backdrop, rect: Rect) {
    val ctx = LocalContext.current
    val repo = c.model.weather
    val ctl = c.model.controls
    val scope = rememberCoroutineScope()
    val perm = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        scope.launch { repo.refresh() }
    }
    LaunchedEffect(Unit) {
        while (true) {
            repo.refreshIfStale()
            delay(15 * 60_000L)
        }
    }
    val today by rememberToday()
    val locale = Locale.getDefault()
    val dateText = remember(today) {
        today.format(java.time.format.DateTimeFormatter.ofPattern("EEE d MMM", locale))
    }
    val info = repo.info
    val status = repo.status
    val accent = LocalGlassConfig.current.accent
    WidgetSurface(c, backdrop, onClick = {
        when {
            status == WeatherStatus.NeedsPermission -> perm.launch(Manifest.permission.ACCESS_COARSE_LOCATION)
            else -> {
                val app = c.model.apps.firstOrNull { it.packageName.contains("weather", ignoreCase = true) }
                if (app != null) c.launch(app, rect) else scope.launch { repo.refresh() }
            }
        }
    }) {
        Column(Modifier.fillMaxSize().padding(horizontal = 12.dp, vertical = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                GlyphIcon(Glyph.Sparkle, Color.White, 14.dp)
                Spacer(Modifier.width(5.dp))
                BasicText("Oggi", style = vetroText(13.sp, FontWeight.SemiBold))
                BasicText(" · $dateText", style = vetroText(13.sp, FontWeight.Medium, Color.White.copy(alpha = 0.6f)), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.weight(1f))
            Row(verticalAlignment = Alignment.CenterVertically) {
                WeatherIcon(info?.code ?: 1, info?.isDay ?: true, Modifier.size(34.dp))
                Spacer(Modifier.width(8.dp))
                Column {
                    BasicText(if (info != null) "${info.temp}°" else "--°", style = vetroText(28.sp, FontWeight.Medium))
                    BasicText(
                        when {
                            info != null -> "${WeatherRepository.describe(info.code)}, ${info.city}"
                            status == WeatherStatus.NeedsPermission -> "Tocca per il meteo"
                            status == WeatherStatus.NoLocation -> "Posizione non disponibile"
                            status == WeatherStatus.Error -> "Nessuna connessione"
                            else -> "Caricamento…"
                        },
                        style = vetroText(11.5.sp, FontWeight.Medium, Color.White.copy(alpha = 0.75f)),
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Spacer(Modifier.weight(1f))
            val alarm = ctl.nextAlarm
            val alarmText = remember(alarm) {
                if (alarm == null) "Nessuna sveglia"
                else "Sveglia " + DateFormat.getTimeFormat(ctx).format(java.util.Date(alarm))
            }
            WidgetChip(Glyph.Alarm, alarmText, enabled = !c.editMode) { ctl.openAlarms() }
            Spacer(Modifier.height(6.dp))
            WidgetChip(Glyph.Sparkle, "Chiedi all'assistente", accent, enabled = !c.editMode) { ctl.openAssistant(false) }
        }
    }
}

@Composable
private fun WidgetChip(glyph: Glyph, text: String, glyphColor: Color = Color.White, enabled: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(30.dp)
            .clip(RoundedRectangle(10.dp))
            .background(Color.White.copy(alpha = 0.12f))
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        GlyphIcon(glyph, glyphColor, 13.dp)
        Spacer(Modifier.width(7.dp))
        BasicText(text, style = vetroText(12.sp, FontWeight.Medium), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

// ------------------------------------------------------------ Musica

@Composable
private fun BoxScope.MediaWidget(c: HomeController, backdrop: Backdrop) {
    val ctx = LocalContext.current
    val media = c.model.media
    val granted = Notifs.connected || Notifs.hasAccess(ctx)
    WidgetSurface(c, backdrop, onClick = {
        if (!granted) Notifs.requestAccess(ctx)
        else if (!media.openPlayer()) c.model.controls.open(
            Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_MUSIC)
        )
    }) {
        Row(Modifier.fillMaxSize().padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
            AlbumArt(media.art, Modifier.fillMaxHeight().aspectRatio(1f))
            Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.Center) {
                BasicText(
                    media.title ?: if (granted) "Niente in riproduzione" else "Musica",
                    style = vetroText(12.sp, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                BasicText(
                    if (!granted) "Tocca per collegare" else media.artist ?: " ",
                    style = vetroText(10.5.sp, color = Color.White.copy(alpha = 0.6f)), maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(4.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    MediaButton(Glyph.Prev, 16.dp, !c.editMode, pad = 6.dp) { media.previous() }
                    MediaButton(if (media.playing) Glyph.Pause else Glyph.Play, 19.dp, !c.editMode, pad = 6.dp) { media.playPause() }
                    MediaButton(Glyph.Next, 16.dp, !c.editMode, pad = 6.dp) { media.next() }
                }
            }
        }
    }
}

@Composable
fun AlbumArt(art: androidx.compose.ui.graphics.ImageBitmap?, modifier: Modifier) {
    Box(modifier.clip(RoundedRectangle(12.dp))) {
        if (art != null) {
            Image(art, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        } else {
            Box(
                Modifier.fillMaxSize().background(
                    Brush.linearGradient(listOf(Color(0xFF5E5CE6), Color(0xFFBF5AF2), Color(0xFFFF6482)))
                ),
                contentAlignment = Alignment.Center,
            ) { GlyphIcon(Glyph.Speaker, Color.White.copy(alpha = 0.9f), 22.dp) }
        }
    }
}

@Composable
fun MediaButton(glyph: Glyph, size: Dp, enabled: Boolean = true, pad: Dp = 7.dp, onClick: () -> Unit) {
    Box(
        Modifier.size(size + pad * 2).clip(CircleShape).clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { GlyphIcon(glyph, Color.White, size) }
}

// ------------------------------------------------------------ Anelli (batteria, spazio, RAM)

@Composable
private fun BoxScope.RingsWidget(c: HomeController, backdrop: Backdrop) {
    val ctl = c.model.controls
    LaunchedEffect(Unit) {
        while (true) {
            ctl.refreshStats()
            delay(30_000)
        }
    }
    val battery = ctl.battery / 100f
    WidgetSurface(c, backdrop, onClick = { ctl.openBattery() }) {
        Row(
            Modifier.fillMaxSize().padding(horizontal = 10.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Ring(listOf(battery to RingGreen, ctl.storageUsed to RingOrange, ctl.ramUsed to RingPink), null, Modifier.weight(1f))
            Ring(listOf(battery to RingGreen), if (ctl.charging) "⚡${ctl.battery}" else "${ctl.battery}", Modifier.weight(1f))
            Ring(listOf(ctl.storageUsed to RingOrange), "${(ctl.storageUsed * 100).roundToInt()}", Modifier.weight(1f))
            Ring(listOf(ctl.ramUsed to RingPink), "${(ctl.ramUsed * 100).roundToInt()}", Modifier.weight(1f))
        }
    }
}

@Composable
private fun Ring(values: List<Pair<Float, Color>>, label: String?, modifier: Modifier) {
    Box(modifier.aspectRatio(1f), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize().padding(2.dp)) {
            val n = values.size
            val sw = if (n == 1) size.minDimension * 0.13f else size.minDimension * 0.1f
            values.forEachIndexed { i, (v, col) ->
                val inset = sw / 2f + i * sw * 1.25f
                val sz = Size(size.width - inset * 2, size.height - inset * 2)
                val tl = Offset(inset, inset)
                drawArc(col.copy(alpha = 0.22f), 0f, 360f, false, tl, sz, style = Stroke(sw))
                drawArc(col, -90f, 360f * v.coerceIn(0.005f, 1f), false, tl, sz, style = Stroke(sw, cap = StrokeCap.Round))
            }
        }
        if (label != null) BasicText(label, style = vetroText(10.sp, FontWeight.Bold), maxLines = 1)
    }
}

/** Icone meteo disegnate a mano. */
@Composable
fun WeatherIcon(code: Int, isDay: Boolean, modifier: Modifier = Modifier) {
    Canvas(modifier) { drawWeather(code, isDay) }
}

private fun DrawScope.drawWeather(code: Int, isDay: Boolean) {
    val s = size.minDimension
    fun sun(cx: Float, cy: Float, r: Float) {
        drawCircle(Sun, r, Offset(cx, cy))
        for (i in 0 until 8) {
            val a = i * PI.toFloat() / 4f
            drawLine(Sun, Offset(cx + cos(a) * r * 1.45f, cy + sin(a) * r * 1.45f),
                Offset(cx + cos(a) * r * 1.95f, cy + sin(a) * r * 1.95f), s * 0.07f, StrokeCap.Round)
        }
    }
    fun moon(cx: Float, cy: Float, r: Float) {
        val p = Path().apply {
            addOval(Rect(Offset(cx, cy), r))
        }
        val cut = Path().apply { addOval(Rect(Offset(cx + r * 0.55f, cy - r * 0.35f), r * 0.85f)) }
        drawPath(Path.combine(androidx.compose.ui.graphics.PathOperation.Difference, p, cut), Color(0xFFFFF4C2))
    }
    fun cloud(ox: Float, oy: Float, k: Float, color: Color = Color.White) {
        drawCircle(color, s * 0.18f * k, Offset(ox + s * 0.36f * k, oy + s * 0.5f * k))
        drawCircle(color, s * 0.24f * k, Offset(ox + s * 0.58f * k, oy + s * 0.42f * k))
        drawRoundRect(color, Offset(ox + s * 0.2f * k, oy + s * 0.5f * k), Size(s * 0.62f * k, s * 0.22f * k),
            androidx.compose.ui.geometry.CornerRadius(s * 0.11f * k))
    }
    when (code) {
        0 -> if (isDay) sun(s / 2, s / 2, s * 0.22f) else moon(s / 2, s / 2, s * 0.34f)
        1, 2 -> {
            if (isDay) sun(s * 0.36f, s * 0.34f, s * 0.16f) else moon(s * 0.38f, s * 0.36f, s * 0.24f)
            cloud(s * 0.06f, s * 0.12f, 0.95f)
        }
        3, 45, 48 -> cloud(0f, 0f, 1f)
        in 51..67, in 80..82 -> {
            cloud(0f, -s * 0.1f, 1f)
            for (i in 0..2) drawLine(Color(0xFF64D2FF), Offset(s * (0.3f + i * 0.18f), s * 0.72f),
                Offset(s * (0.26f + i * 0.18f), s * 0.92f), s * 0.07f, StrokeCap.Round)
        }
        in 71..77, 85, 86 -> {
            cloud(0f, -s * 0.1f, 1f)
            for (i in 0..2) drawCircle(Color.White, s * 0.05f, Offset(s * (0.3f + i * 0.2f), s * 0.84f))
        }
        in 95..99 -> {
            cloud(0f, -s * 0.12f, 1f)
            val bolt = Path().apply {
                moveTo(s * 0.52f, s * 0.62f); lineTo(s * 0.4f, s * 0.82f); lineTo(s * 0.5f, s * 0.82f)
                lineTo(s * 0.44f, s * 0.98f); lineTo(s * 0.62f, s * 0.74f); lineTo(s * 0.52f, s * 0.74f); close()
            }
            drawPath(bolt, Sun)
        }
        else -> cloud(0f, 0f, 1f)
    }
}
