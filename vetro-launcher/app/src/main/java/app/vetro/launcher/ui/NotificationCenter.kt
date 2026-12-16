package app.vetro.launcher.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.vetro.launcher.data.AppInfo
import app.vetro.launcher.data.NotifItem
import app.vetro.launcher.data.Notifs
import com.kyant.backdrop.Backdrop
import com.kyant.shapes.Capsule
import com.kyant.shapes.RoundedRectangle
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlinx.coroutines.launch

/**
 * Centro Notifiche: come la schermata di blocco (data e ora grandi) con le notifiche raggruppate per app.
 * Tocca per aprire, scorri di lato per togliere, tocca un gruppo per aprirlo.
 */
@Composable
fun NotificationCenter(c: HomeController, backdrop: Backdrop) {
    val ctx = LocalContext.current
    val appear = rememberAppear(Unit)
    val now by rememberNow()
    val expanded = remember { mutableStateListOf<String>() }
    val apps = c.model.apps
    val byPkg = remember(apps) { apps.filter { !it.isWork }.associateBy { it.packageName } }
    val groups = Notifs.items.groupBy { it.pkg }.toList()

    BlurScrim(backdrop, 30.dp, 0.28f) { c.closeOverlay() }
    Column(
        Modifier
            .fillMaxSize()
            .graphicsLayer {
                val a = appear.value
                alpha = a.coerceIn(0f, 1f)
                translationY = -(1f - a) * 120.dp.toPx()
            }
            .clickable(interactionSource = null, indication = null) { c.closeOverlay() }
            .verticalScroll(rememberScrollState())
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(bottom = 28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.height(36.dp))
        DateAndClock(now)
        Spacer(Modifier.height(26.dp))
        if (!Notifs.connected) {
            AccessCard(backdrop) { c.overlay = Overlay.NotifHelp }
        } else if (groups.isEmpty()) {
            BasicText(
                "Nessuna notifica",
                style = vetroText(17.sp, FontWeight.SemiBold, Color.White.copy(alpha = 0.75f), shadow = true),
            )
        } else {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 18.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                BasicText("Notifiche", Modifier.weight(1f), style = vetroText(22.sp, FontWeight.Bold, shadow = true))
                Pill("Cancella tutto", backdrop) { Notifs.dismissAll() }
            }
            Spacer(Modifier.height(12.dp))
            Column(Modifier.animateContentSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                for ((pkg, list) in groups) key(pkg) {
                    val app = byPkg[pkg]
                    val open = pkg in expanded || list.size == 1
                    if (open) {
                        if (list.size > 1) {
                            GroupHeader(appName(app, pkg), backdrop, onLess = { expanded.remove(pkg) }) {
                                Notifs.dismiss(list.map { it.key })
                            }
                        }
                        for (item in list) key(item.key) {
                            SwipeAway({ Notifs.dismiss(listOf(item.key)) }) {
                                NotifCard(app, item, 0, backdrop) {
                                    c.closeOverlay()
                                    Notifs.open(ctx, item)
                                }
                            }
                        }
                    } else {
                        SwipeAway({ Notifs.dismiss(list.map { it.key }) }) {
                            NotifCard(app, list.first(), list.size - 1, backdrop) { expanded.add(pkg) }
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(18.dp))
        BasicText(
            "Apri la tendina di sistema",
            Modifier
                .clip(Capsule())
                .clickable { c.closeOverlay(); c.expandSystemPanel() }
                .padding(horizontal = 16.dp, vertical = 12.dp),
            style = vetroText(13.sp, FontWeight.Medium, Color.White.copy(alpha = 0.6f), shadow = true),
        )
    }
}

@Composable
private fun appName(app: AppInfo?, pkg: String): String {
    val ctx = LocalContext.current
    return app?.label ?: remember(pkg) {
        runCatching {
            val pm = ctx.packageManager
            pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
        }.getOrDefault(pkg.substringAfterLast('.').replaceFirstChar { it.uppercase() })
    }
}

private val TimeFmt = DateTimeFormatter.ofPattern("H:mm", Locale.ITALIAN)
private val DayFmt = DateTimeFormatter.ofPattern("d MMM", Locale.ITALIAN)

/** "ora", "5 min fa", "2 h fa", poi l'ora o il giorno. */
private fun whenText(t: Long, now: Long = System.currentTimeMillis()): String {
    val min = (now - t) / 60_000
    if (min < 1) return "ora"
    if (min < 60) return "$min min fa"
    val zone = ZoneId.systemDefault()
    val at = Instant.ofEpochMilli(t).atZone(zone)
    val today = LocalDate.now(zone)
    return when {
        min < 6 * 60 -> "${min / 60} h fa"
        at.toLocalDate() == today -> at.format(TimeFmt)
        at.toLocalDate() == today.minusDays(1) -> "ieri"
        else -> at.format(DayFmt)
    }
}

/** Senza l'accesso alle notifiche: spiega cosa serve e lo attiva con un tocco. */
@Composable
private fun AccessCard(backdrop: Backdrop, onEnable: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp)
            .glass(backdrop, RoundedRectangle(22.dp), GlassStyle.Widget)
            .clickable(interactionSource = null, indication = null, onClick = onEnable)
            .padding(horizontal = 16.dp, vertical = 14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(30.dp).clip(RoundedRectangle(9.dp)).background(Color(0xFFFF453A)),
                contentAlignment = Alignment.Center,
            ) { GlyphIcon(Glyph.Bell, Color.White, 17.dp) }
            Spacer(Modifier.width(10.dp))
            BasicText("Le tue notifiche qui", Modifier.weight(1f), style = vetroText(16.sp, FontWeight.SemiBold))
        }
        Spacer(Modifier.height(8.dp))
        BasicText(
            "Consenti a Vetro di leggere le notifiche: le vedrai raggruppate per app, " +
                "potrai aprirle con un tocco e cancellarle scorrendo di lato.",
            style = vetroText(14.sp, color = Color.White.copy(alpha = 0.82f)),
        )
        Spacer(Modifier.height(12.dp))
        Box(
            Modifier.fillMaxWidth().height(40.dp).clip(Capsule()).background(Color.White.copy(alpha = 0.9f))
                .clickable(onClick = onEnable),
            contentAlignment = Alignment.Center,
        ) { BasicText("Attiva", style = vetroText(15.sp, FontWeight.SemiBold, Color(0xFF111114))) }
    }
}

/** Scheda di una notifica; con [more] > 0 è un gruppo chiuso (si vedono le schede dietro). */
@Composable
private fun NotifCard(app: AppInfo?, item: NotifItem, more: Int, backdrop: Backdrop, onClick: () -> Unit) {
    val name = appName(app, item.pkg)
    Box(Modifier.fillMaxWidth().padding(horizontal = 12.dp).padding(bottom = if (more > 0) 14.dp else 0.dp)) {
        if (more > 0) {
            if (more > 1) StackLayer(20.dp, 14.dp, 0.07f)
            StackLayer(10.dp, 7.dp, 0.11f)
        }
        Column(
            Modifier
                .fillMaxWidth()
                .glass(backdrop, RoundedRectangle(22.dp), GlassStyle.Widget)
                .clickable(interactionSource = null, indication = null, onClick = onClick)
                .padding(horizontal = 14.dp, vertical = 12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (app != null) AppIconImage(app, 22.dp)
                else Box(
                    Modifier.size(22.dp).clip(RoundedRectangle(6.dp)).background(Color.White.copy(alpha = 0.2f)),
                    contentAlignment = Alignment.Center,
                ) { GlyphIcon(Glyph.Bell, Color.White, 13.dp) }
                Spacer(Modifier.width(8.dp))
                BasicText(
                    name, Modifier.weight(1f),
                    style = vetroText(13.sp, FontWeight.SemiBold, Color.White.copy(alpha = 0.72f)),
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                BasicText(whenText(item.time), style = vetroText(12.sp, color = Color.White.copy(alpha = 0.55f)))
            }
            Spacer(Modifier.height(6.dp))
            if (item.title.isNotEmpty()) {
                BasicText(item.title, style = vetroText(15.sp, FontWeight.SemiBold), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (item.text.isNotEmpty()) {
                BasicText(
                    item.text,
                    style = vetroText(14.sp, color = Color.White.copy(alpha = 0.86f)),
                    maxLines = 3, overflow = TextOverflow.Ellipsis,
                )
            }
            if (more > 0) {
                Spacer(Modifier.height(4.dp))
                BasicText(
                    if (more == 1) "Un'altra notifica" else "Altre $more notifiche",
                    style = vetroText(12.sp, color = Color.White.copy(alpha = 0.55f)),
                )
            }
        }
    }
}

/** Le schede "dietro" di un gruppo chiuso: si vedono solo per il bordo in basso. */
@Composable
private fun androidx.compose.foundation.layout.BoxScope.StackLayer(inset: Dp, drop: Dp, alpha: Float) {
    Box(
        Modifier
            .matchParentSize()
            .padding(horizontal = inset)
            .offset(y = drop)
            .clip(RoundedRectangle(20.dp))
            .background(Color.White.copy(alpha = alpha))
    )
}

@Composable
private fun GroupHeader(name: String, backdrop: Backdrop, onLess: () -> Unit, onClear: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        BasicText(name, Modifier.weight(1f), style = vetroText(17.sp, FontWeight.Bold, shadow = true), maxLines = 1, overflow = TextOverflow.Ellipsis)
        Pill("Mostra meno", backdrop, onLess)
        Spacer(Modifier.width(8.dp))
        Box(
            Modifier.size(34.dp).glass(backdrop, Capsule(), GlassStyle.Pill).clickable(onClick = onClear),
            contentAlignment = Alignment.Center,
        ) { GlyphIcon(Glyph.Close, Color.White, 13.dp) }
    }
}

@Composable
private fun Pill(text: String, backdrop: Backdrop, onClick: () -> Unit) {
    BasicText(
        text,
        Modifier
            .glass(backdrop, Capsule(), GlassStyle.Pill)
            .clickable(interactionSource = null, indication = null, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        style = vetroText(13.sp, FontWeight.SemiBold),
    )
}

/** Scorri la scheda a destra o a sinistra per toglierla. */
@Composable
private fun SwipeAway(onDismiss: () -> Unit, content: @Composable () -> Unit) {
    val dx = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val w = constraints.maxWidth.toFloat()
        Box(
            Modifier
                .graphicsLayer {
                    translationX = dx.value
                    alpha = 1f - (abs(dx.value) / w).coerceIn(0f, 1f) * 0.8f
                }
                .pointerInput(Unit) {
                    detectHorizontalDragGestures(
                        onDragEnd = {
                            scope.launch {
                                if (abs(dx.value) > w * 0.33f) {
                                    dx.animateTo(if (dx.value > 0) w else -w, tween(160))
                                    onDismiss()
                                } else dx.animateTo(0f, spring(0.8f, 420f))
                            }
                        },
                        onDragCancel = { scope.launch { dx.animateTo(0f) } },
                    ) { ch, amount ->
                        ch.consume()
                        scope.launch { dx.snapTo(dx.value + amount) }
                    }
                },
        ) { content() }
    }
}
