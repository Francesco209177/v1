package app.vetro.launcher.ui

import android.Manifest
import android.content.Intent
import android.text.format.DateFormat
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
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
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import com.kyant.shapes.Capsule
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
import app.vetro.launcher.data.WeatherInfo
import app.vetro.launcher.data.WidgetSet
import app.vetro.launcher.data.CalEvent
import app.vetro.launcher.data.CalendarEvents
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

/** I widget in cima alla prima pagina: Meteo (2×2), Musica e Batterie (2×1). */
@Composable
fun WidgetsRow(c: HomeController, m: HomeMetrics, backdrop: Backdrop, jiggle: FloatState) {
    if (c.model.settings.widgetSet == WidgetSet.WeatherCalendar) {
        SquareWidgets(c, m, backdrop, jiggle)
        return
    }
    val rects = remember(m) { listOf(m.bigWidgetRect(), m.smallWidgetRect(0), m.smallWidgetRect(1)) }
    rects.forEachIndexed { i, r ->
        Box(
            Modifier
                .offset { IntOffset(r.left.roundToInt(), r.top.roundToInt()) }
                .size(m.dp(r.width), m.dp(r.height))
                .graphicsLayer { if (c.editMode) rotationZ = jiggleAngle(jiggle.floatValue, 0.3f + i * 0.31f) * 0.45f }
        ) {
            when (i) {
                0 -> WeatherWidget(c, backdrop, r)
                1 -> MediaWidget(c, backdrop)
                else -> BatteryWidget(c, backdrop)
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

// ------------------------------------------------------------ Meteo (come su iPhone)

/** Il cielo dietro il widget Meteo: cambia con il tempo e tra giorno e notte. */
private fun skyColors(info: WeatherInfo?): List<Color> {
    if (info == null) return listOf(Color(0xFF2F74D6), Color(0xFF5FA2EC))
    val c = info.code
    return when {
        !info.isDay -> listOf(Color(0xFF0A1734), Color(0xFF25386B))
        c in 51..67 || c in 80..82 || c in 95..99 -> listOf(Color(0xFF34435A), Color(0xFF627489))
        c in 71..77 || c == 85 || c == 86 -> listOf(Color(0xFF627FA3), Color(0xFFA2B8D0))
        c == 3 || c == 45 || c == 48 -> listOf(Color(0xFF4F6A88), Color(0xFF8299B3))
        else -> listOf(Color(0xFF2873DC), Color(0xFF5AA6F2))
    }
}

/**
 * Widget Meteo 2×2: città, temperatura grande, condizione e massima/minima su un cielo colorato.
 * Senza dati mostra cosa fare (attivare la posizione, la rete…) invece di "--°".
 */
@Composable
private fun BoxScope.WeatherWidget(c: HomeController, backdrop: Backdrop, rect: Rect) {
    val repo = c.model.weather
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
    AskLocationOnce(c, perm)
    val info = repo.info
    val status = repo.status
    val shape = RoundedRectangle(26.dp)
    WidgetSurface(c, backdrop, onClick = {
        if (status == WeatherStatus.NeedsPermission) perm.launch(Manifest.permission.ACCESS_COARSE_LOCATION)
        else {
            val app = c.model.apps.firstOrNull { it.packageName.contains("weather", ignoreCase = true) }
            if (app != null && info != null) c.launch(app, rect) else scope.launch { repo.refresh() }
        }
    }) {
        val sky = skyColors(info)
        Box(
            Modifier.matchParentSize().clip(shape)
                .background(Brush.verticalGradient(listOf(sky[0].copy(alpha = 0.86f), sky[1].copy(alpha = 0.74f))))
        )
        if (info == null || (info.isDay && info.code <= 2)) {
            // Un alone di sole in alto a destra.
            Canvas(Modifier.matchParentSize().clip(shape)) {
                drawCircle(
                    Brush.radialGradient(
                        listOf(Color(0x55FFF3C4), Color.Transparent),
                        center = Offset(size.width * 0.92f, size.height * 0.02f), radius = size.width * 0.75f,
                    ),
                    radius = size.width * 0.75f, center = Offset(size.width * 0.92f, size.height * 0.02f),
                )
            }
        }
        Column(Modifier.fillMaxSize().padding(start = 14.dp, end = 12.dp, top = 12.dp, bottom = 13.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                BasicText(
                    info?.city?.takeIf { it.isNotBlank() } ?: "Meteo",
                    Modifier.weight(1f, fill = false),
                    style = vetroText(15.sp, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                if (info != null) {
                    Spacer(Modifier.width(4.dp))
                    GlyphIcon(Glyph.Arrow, Color.White, 9.dp)
                }
            }
            if (info != null) {
                BasicText("${info.temp}°", style = vetroText(44.sp, FontWeight.Light).copy(lineHeight = 48.sp))
                Spacer(Modifier.weight(1f))
                WeatherIcon(info.code, info.isDay, Modifier.size(20.dp))
                Spacer(Modifier.height(3.dp))
                BasicText(
                    WeatherRepository.describe(info.code),
                    style = vetroText(13.sp, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                BasicText("Max ${info.max}°  Min ${info.min}°", style = vetroText(12.5.sp, FontWeight.Medium), maxLines = 1)
            } else {
                Spacer(Modifier.height(8.dp))
                WeatherIcon(1, true, Modifier.size(46.dp))
                Spacer(Modifier.weight(1f))
                val (title, hint) = when (status) {
                    WeatherStatus.NeedsPermission -> "Attiva la posizione" to "Tocca per il meteo di dove sei"
                    WeatherStatus.NoLocation -> "Posizione spenta" to "Accendila dalle impostazioni rapide"
                    WeatherStatus.Error -> "Nessuna connessione" to "Tocca per riprovare"
                    else -> "Aggiornamento…" to "Un attimo"
                }
                BasicText(title, style = vetroText(14.sp, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
                BasicText(
                    hint,
                    style = vetroText(12.sp, FontWeight.Medium, Color.White.copy(alpha = 0.82f)).copy(lineHeight = 14.sp),
                    maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** Al primo avvio (dopo il benvenuto) chiede una volta la posizione per il meteo, come fa iPhone. */
@Composable
private fun AskLocationOnce(c: HomeController, perm: androidx.activity.compose.ManagedActivityResultLauncher<String, Boolean>) {
    val repo = c.model.weather
    val status = repo.status
    val welcomed = c.model.settings.welcomed
    LaunchedEffect(status, welcomed) {
        if (welcomed && status == WeatherStatus.NeedsPermission && !repo.askedPermission) {
            repo.askedPermission = true
            runCatching { perm.launch(Manifest.permission.ACCESS_COARSE_LOCATION) }
        }
    }
}

// ------------------------------------------------------------ Musica

@Composable
private fun BoxScope.MediaWidget(c: HomeController, backdrop: Backdrop) {
    val ctx = LocalContext.current
    val media = c.model.media
    val granted = Notifs.connected || Notifs.hasAccess(ctx)
    val active = granted && media.hasSession
    WidgetSurface(c, backdrop, onClick = {
        if (!granted) c.overlay = Overlay.NotifHelp
        else if (!media.openPlayer()) c.model.controls.open(
            Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_MUSIC)
        )
    }) {
        Row(Modifier.fillMaxSize().padding(9.dp), verticalAlignment = Alignment.CenterVertically) {
            AlbumArt(media.art, Modifier.fillMaxHeight().aspectRatio(1f))
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f).fillMaxHeight().padding(vertical = 1.dp), verticalArrangement = Arrangement.SpaceBetween) {
                val title = media.title
                Column {
                    BasicText(
                        if (granted && title != null) title else "Musica",
                        style = vetroText(13.5.sp, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    BasicText(
                        when {
                            !granted -> "Non collegata"
                            title == null -> "Nessun brano"
                            else -> media.artist ?: " "
                        },
                        style = vetroText(11.5.sp, FontWeight.Medium, Color.White.copy(alpha = 0.62f)),
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
                Row(
                    Modifier.fillMaxWidth().graphicsLayer { alpha = if (active) 1f else 0.55f },
                    horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically,
                ) {
                    MediaButton(Glyph.Prev, 15.dp, !c.editMode, pad = 5.dp) { media.previous() }
                    MediaButton(if (media.playing) Glyph.Pause else Glyph.Play, 19.dp, !c.editMode, pad = 5.dp) { media.playPause() }
                    MediaButton(Glyph.Next, 15.dp, !c.editMode, pad = 5.dp) { media.next() }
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
            BoxWithConstraints(
                Modifier.fillMaxSize().background(
                    Brush.linearGradient(listOf(Color(0xFF6E5BFF), Color(0xFFB44DF0), Color(0xFFFF6D9A)))
                ),
                contentAlignment = Alignment.Center,
            ) { GlyphIcon(Glyph.Note, Color.White.copy(alpha = 0.95f), maxWidth * 0.46f) }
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

// ------------------------------------------------------------ Batterie (batteria, spazio, RAM)

@Composable
private fun BoxScope.BatteryWidget(c: HomeController, backdrop: Backdrop) {
    val ctl = c.model.controls
    LaunchedEffect(Unit) {
        while (true) {
            ctl.refreshStats()
            delay(30_000)
        }
    }
    val low = ctl.battery <= 20 && !ctl.charging
    WidgetSurface(c, backdrop, onClick = { ctl.openBattery() }) {
        Row(
            Modifier.fillMaxSize().padding(horizontal = 6.dp, vertical = 7.dp),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            StatRing(
                ctl.battery / 100f, if (low) Red else RingGreen,
                if (ctl.charging) Glyph.Bolt else Glyph.Phone, "${ctl.battery}%",
            )
            StatRing(ctl.storageUsed, RingOrange, Glyph.Storage, "${(ctl.storageUsed * 100).roundToInt()}%")
            StatRing(ctl.ramUsed, RingPink, Glyph.Memory, "${(ctl.ramUsed * 100).roundToInt()}%")
        }
    }
}

/** Un anello con il simbolo dentro e la percentuale sotto, come il widget Batterie di iPhone. */
@Composable
private fun StatRing(value: Float, color: Color, glyph: Glyph, label: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) {
            Canvas(Modifier.fillMaxSize()) {
                val sw = 4.2.dp.toPx()
                val inset = sw / 2f
                val tl = Offset(inset, inset)
                val sz = Size(size.width - sw, size.height - sw)
                drawArc(Color.White.copy(alpha = 0.16f), 0f, 360f, false, tl, sz, style = Stroke(sw))
                drawArc(color, -90f, 360f * value.coerceIn(0.01f, 1f), false, tl, sz, style = Stroke(sw, cap = StrokeCap.Round))
            }
            GlyphIcon(glyph, Color.White.copy(alpha = 0.92f), 17.dp)
        }
        Spacer(Modifier.height(3.dp))
        BasicText(label, style = vetroText(12.sp, FontWeight.SemiBold), maxLines = 1)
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

// ------------------------------------------------------------ Meteo e Calendario (2×2 ciascuno)

/** Due widget quadrati con il nome sotto, come le icone: Meteo a sinistra, Calendario a destra. */
@Composable
private fun SquareWidgets(c: HomeController, m: HomeMetrics, backdrop: Backdrop, jiggle: FloatState) {
    val rects = remember(m) {
        val l = m.bigWidgetRect()
        val r0 = m.smallWidgetRect(0)
        listOf(l, Rect(r0.left, l.top, r0.right, l.bottom))
    }
    rects.forEachIndexed { i, r ->
        Column(
            Modifier
                .offset { IntOffset(r.left.roundToInt(), r.top.roundToInt()) }
                .width(m.dp(r.width))
                .graphicsLayer { if (c.editMode) rotationZ = jiggleAngle(jiggle.floatValue, 0.3f + i * 0.31f) * 0.45f },
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(Modifier.size(m.dp(r.width), m.dp(r.height))) {
                if (i == 0) WeatherWidget(c, backdrop, r) else CalendarSquare(c, backdrop, r)
            }
            if (c.model.settings.showLabels) {
                Spacer(Modifier.height(5.dp))
                IconLabel(if (i == 0) "Meteo" else "Calendario")
            }
        }
    }
}

@Composable
private fun BoxScope.CalendarSquare(c: HomeController, backdrop: Backdrop, rect: Rect) {
    val ctx = LocalContext.current
    val today by rememberToday()
    val locale = Locale.getDefault()
    var access by remember { mutableStateOf(CalendarEvents.hasAccess(ctx)) }
    var events by remember { mutableStateOf(emptyList<CalEvent>()) }
    val perm = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { access = it }
    val resumed = c.model.resumed.intValue
    LaunchedEffect(today, access, resumed) {
        access = CalendarEvents.hasAccess(ctx)
        events = CalendarEvents.today(ctx)
    }
    val weekday = remember(today) {
        today.dayOfWeek.getDisplayName(java.time.format.TextStyle.FULL, locale).uppercase(locale)
    }
    val timeFmt = remember(ctx) { DateFormat.getTimeFormat(ctx) }
    val shape = RoundedRectangle(26.dp)
    WidgetSurface(c, backdrop, onClick = {
        if (!access) perm.launch(Manifest.permission.READ_CALENDAR)
        else {
            val pkg = c.model.calendarPackage
            val app = c.model.apps.firstOrNull { it.packageName == pkg }
            if (app != null) c.launch(app, rect)
        }
    }) {
        Box(Modifier.matchParentSize().clip(shape).background(Color(0xFF0B0B0F).copy(alpha = 0.72f)))
        Column(Modifier.fillMaxSize().padding(14.dp)) {
            BasicText(weekday, style = vetroText(12.5.sp, FontWeight.SemiBold, Color(0xFFFF453A)), maxLines = 1)
            BasicText("${today.dayOfMonth}", style = vetroText(40.sp, FontWeight.Normal))
            Spacer(Modifier.height(4.dp))
            if (events.isEmpty()) {
                BasicText(
                    if (access) "Nessun evento oggi" else "Tocca per vedere gli eventi",
                    style = vetroText(15.sp, FontWeight.Medium, Color.White.copy(alpha = 0.55f)),
                    maxLines = 2,
                )
            } else {
                events.take(2).forEach { e ->
                    Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            Modifier.width(3.5.dp).height(30.dp).clip(Capsule())
                                .background(if (e.color != 0) Color(e.color) else Color(0xFFFF453A))
                        )
                        Spacer(Modifier.width(7.dp))
                        Column {
                            BasicText(e.title, style = vetroText(13.sp, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            BasicText(
                                if (e.allDay) "Tutto il giorno" else timeFmt.format(java.util.Date(e.begin)),
                                style = vetroText(12.sp, FontWeight.Medium, Color.White.copy(alpha = 0.55f)), maxLines = 1,
                            )
                        }
                    }
                }
            }
        }
    }
}
