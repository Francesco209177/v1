package app.vetro.launcher.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import app.vetro.launcher.data.AppArt
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.em
import app.vetro.launcher.data.AppInfo
import app.vetro.launcher.data.ICON_CORNER_RATIO
import app.vetro.launcher.data.IconCache
import app.vetro.launcher.data.IconLook
import app.vetro.launcher.data.IconStyle
import com.kyant.backdrop.Backdrop
import com.kyant.backdrop.drawBackdrop
import com.kyant.backdrop.effects.blur
import com.kyant.backdrop.effects.lens
import com.kyant.backdrop.effects.vibrancy
import com.kyant.backdrop.highlight.Highlight
import com.kyant.backdrop.shadow.Shadow
import com.kyant.shapes.RoundedRectangle
import androidx.compose.ui.graphics.Shadow as TextShadow

val LocalIconCache = staticCompositionLocalOf<IconCache> { error("IconCache mancante") }
/** Lato in pixel delle bitmap delle icone (unica dimensione in cache). */
val LocalIconPx = staticCompositionLocalOf { 160 }

/** Squircle con angoli continui, proporzionato al lato. */
object IconShape : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline =
        RoundedRectangle(with(density) { (size.minDimension * ICON_CORNER_RATIO).toDp() })
            .createOutline(size, layoutDirection, density)
}

private val PressedFilter = ColorFilter.tint(Color.Black.copy(alpha = 0.32f), BlendMode.SrcAtop)

/** Stile icone corrente (Predefinito, Scuro, Vetro, Tonalità). */
val LocalIconLook = staticCompositionLocalOf { IconLook(IconStyle.Default) }
/** Cosa c'è dietro le icone (lo sfondo), per il vetro delle icone Vetro/Tonalità. null = vetro semplice. */
val LocalIconBackdrop = staticCompositionLocalOf<Backdrop?> { null }

/** Colore del simbolo per lo stile Tonalità. */
fun tintGlyphColor(hue: Float): Int = android.graphics.Color.HSVToColor(floatArrayOf(hue, 0.45f, 1f))
/** Colore del vetro per lo stile Tonalità. */
fun tintTileColor(hue: Float): Color = Color.hsv(hue, 0.75f, 0.45f, 0.55f)

/** Pacchetto dell'app Calendario: la sua icona mostra la data di oggi. */
val LocalCalendarPackage = staticCompositionLocalOf<String?> { null }

@Composable
fun AppIconImage(app: AppInfo, size: Dp, modifier: Modifier = Modifier, pressed: Boolean = false) {
    val look = LocalIconLook.current
    if (app.packageName == LocalCalendarPackage.current) {
        CalendarIcon(size, look, modifier, pressed)
        return
    }
    val cache = LocalIconCache.current
    val px = LocalIconPx.current
    var bmp by remember(app, px, look) { mutableStateOf(cache.peek(app.key, px, look)) }
    if (bmp == null) LaunchedEffect(app, px, look) { bmp = cache.get(app, px, look) }
    val b = bmp
    Box(modifier.size(size)) {
        if (look.style != IconStyle.Default) IconGlassTile(size, look)
        if (b != null) {
            Image(
                bitmap = b,
                contentDescription = app.label,
                modifier = Modifier.matchParentSize(),
                contentScale = ContentScale.Fit,
                filterQuality = FilterQuality.Medium,
                colorFilter = if (pressed) PressedFilter else null,
            )
        } else if (look.style == IconStyle.Default) {
            Box(Modifier.matchParentSize().clip(IconShape).background(Color.White.copy(alpha = 0.16f)))
        }
        if (b != null && look.style == IconStyle.Default) Box(Modifier.matchParentSize().iconRim())
        if (pressed && look.style != IconStyle.Default) {
            Box(Modifier.matchParentSize().clip(IconShape).background(Color.Black.copy(alpha = 0.25f)))
        }
    }
}

/** Anteprima di un'icona ridisegnata, nello stile corrente. */
@Composable
fun ArtIconImage(art: AppArt, size: Dp, modifier: Modifier = Modifier) {
    val look = LocalIconLook.current
    val cache = LocalIconCache.current
    val px = LocalIconPx.current
    var bmp by remember(art, px, look) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(art, px, look) { bmp = cache.renderArtPreview(art, px, look) }
    Box(modifier.size(size)) {
        if (look.style != IconStyle.Default) IconGlassTile(size, look)
        bmp?.let {
            Image(it, art.name, Modifier.matchParentSize(), contentScale = ContentScale.Fit, filterQuality = FilterQuality.Medium)
            if (look.style == IconStyle.Default) Box(Modifier.matchParentSize().iconRim())
        }
    }
}

/**
 * Bordo luminoso e leggero riflesso in alto, come le icone "di vetro" più recenti:
 * più chiaro in alto a sinistra, più tenue in basso a destra.
 */
fun Modifier.iconRim(): Modifier = drawWithCache {
    val outline = IconShape.createOutline(size, layoutDirection, this)
    val path = (outline as? Outline.Generic)?.path ?: Path().apply { addOutline(outline) }
    val w = 1.4.dp.toPx()
    val rim = Brush.linearGradient(
        0f to Color.White.copy(alpha = 0.6f),
        0.32f to Color.White.copy(alpha = 0.08f),
        0.68f to Color.White.copy(alpha = 0.05f),
        1f to Color.White.copy(alpha = 0.32f),
        start = Offset.Zero,
        end = Offset(size.width, size.height),
    )
    val gloss = Brush.verticalGradient(0f to Color.White.copy(alpha = 0.12f), 0.5f to Color.Transparent)
    onDrawWithContent {
        drawContent()
        drawPath(path, gloss)
        clipPath(path) { drawPath(path, rim, style = Stroke(w * 2f)) }
    }
}

/** Icona del Calendario con il giorno di oggi, come su iPhone. */
@Composable
private fun CalendarIcon(size: Dp, look: IconLook, modifier: Modifier, pressed: Boolean) {
    val today by rememberToday()
    val locale = java.util.Locale.getDefault()
    val dow = remember(today) {
        today.dayOfWeek.getDisplayName(java.time.format.TextStyle.SHORT, locale).trimEnd('.')
            .replaceFirstChar { it.titlecase(locale) }
    }
    val density = LocalDensity.current
    val small = with(density) { (size * 0.2f).toSp() }
    val big = with(density) { (size * 0.5f).toSp() }
    val (dowColor, dayColor) = when (look.style) {
        IconStyle.Default -> Color(0xFFFF3B30) to Color(0xFF1C1C1E)
        IconStyle.Dark -> Color(0xFFFF453A) to Color.White
        IconStyle.Clear -> Color.White.copy(alpha = 0.85f) to Color.White
        IconStyle.Tinted -> Color(look.tint) to Color(look.tint)
    }
    Box(modifier.size(size)) {
        if (look.style == IconStyle.Default) Box(Modifier.matchParentSize().clip(IconShape).background(Color.White).iconRim())
        else IconGlassTile(size, look)
        Column(Modifier.matchParentSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            Spacer(Modifier.height(size * 0.07f))
            BasicText(dow, style = vetroText(small, FontWeight.Medium, dowColor).copy(fontFamily = InterText))
            BasicText(
                "${today.dayOfMonth}",
                style = vetroText(big, FontWeight.Light, dayColor).copy(fontFamily = InterDisplay, letterSpacing = (-0.03).em),
            )
        }
        if (pressed) Box(Modifier.matchParentSize().clip(IconShape).background(Color.Black.copy(alpha = 0.3f)))
    }
}

/** Pallino con il numero di notifiche, in vetro scuro. */
@Composable
fun NotificationBadge(count: Int, modifier: Modifier = Modifier) {
    if (count <= 0) return
    Box(
        modifier
            .height(22.dp)
            .widthIn(min = 22.dp)
            .clip(CircleShape)
            .background(Brush.verticalGradient(listOf(Color(0xFFFF5147), Color(0xFFF2271C))))
            .border(0.6.dp, Color.White.copy(alpha = 0.28f), CircleShape)
            .padding(horizontal = 6.dp),
        contentAlignment = Alignment.Center,
    ) {
        BasicText(if (count > 99) "99+" else "$count", style = vetroText(13.sp, FontWeight.Medium))
    }
}

/** La "piastrella" di vetro dietro il simbolo per gli stili Scuro, Vetro e Tonalità. */
@Composable
private fun BoxScope.IconGlassTile(size: Dp, look: IconLook) {
    val backdrop = LocalIconBackdrop.current
    val full = LocalGlassFull.current
    val tint = when (look.style) {
        IconStyle.Tinted -> {
            val hsv = FloatArray(3).also { android.graphics.Color.colorToHSV(look.tint, it) }
            tintTileColor(hsv[0])
        }
        IconStyle.Dark -> Color(0xFF14141B).copy(alpha = 0.6f)
        else -> Color.White.copy(alpha = 0.14f)
    }
    val shape = remember(size) { RoundedRectangle(size * ICON_CORNER_RATIO) }
    if (backdrop != null && full) {
        Box(
            Modifier.matchParentSize().drawBackdrop(
                backdrop = backdrop,
                shape = { shape },
                effects = {
                    vibrancy()
                    blur(if (look.style == IconStyle.Dark) 8.dp.toPx() else 5.dp.toPx())
                    lens(minOf(10.dp.toPx(), this.size.minDimension / 2f), 18.dp.toPx(), depthEffect = true)
                },
                highlight = { Highlight.Default },
                shadow = { IconTileShadow },
                onDrawSurface = { drawRect(tint) },
            )
        )
    } else {
        Box(
            Modifier.matchParentSize().clip(shape)
                .background(
                    when (look.style) {
                        IconStyle.Tinted -> tint
                        IconStyle.Dark -> Color(0xF01C1C22)
                        else -> Color.White.copy(alpha = 0.22f)
                    }
                )
                .border(0.6.dp, Color.White.copy(alpha = if (look.style == IconStyle.Dark) 0.16f else 0.35f), shape)
        )
    }
}

private val IconTileShadow = Shadow(radius = 8.dp, color = Color.Black.copy(alpha = 0.12f))

val LabelShadow = TextShadow(Color.Black.copy(alpha = 0.55f), Offset(0f, 1f), 5f)

fun vetroText(
    size: TextUnit,
    weight: FontWeight = FontWeight.Normal,
    color: Color = Color.White,
    align: TextAlign = TextAlign.Start,
    shadow: Boolean = false,
) = TextStyle(
    color = color,
    fontSize = size,
    fontWeight = weight,
    textAlign = align,
    shadow = if (shadow) LabelShadow else null,
    fontFamily = familyFor(size),
    letterSpacing = trackingFor(size),
)

@Composable
fun IconLabel(text: String, modifier: Modifier = Modifier, color: Color = Color.White) {
    BasicText(
        text = text,
        modifier = modifier,
        style = vetroText(12.sp, FontWeight.Normal, color, TextAlign.Center, shadow = true),
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

/** Il "−" grigio che compare sulle icone in modalità modifica. */
@Composable
fun MinusBadge(modifier: Modifier = Modifier) {
    Canvas(modifier) {
        drawCircle(Color(0xE65A5A5E))
        drawCircle(Color.White.copy(alpha = 0.25f), style = androidx.compose.ui.graphics.drawscope.Stroke(1f))
        val r = size.minDimension
        drawLine(Color.White, Offset(r * 0.3f, r * 0.5f), Offset(r * 0.7f, r * 0.5f), r * 0.11f, StrokeCap.Round)
    }
}
