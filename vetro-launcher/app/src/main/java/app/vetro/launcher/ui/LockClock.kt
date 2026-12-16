package app.vetro.launcher.ui

import android.graphics.Matrix
import android.graphics.RectF
import android.graphics.Typeface
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.GenericShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.asComposePath
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.res.ResourcesCompat
import app.vetro.launcher.R
import app.vetro.launcher.data.LockClockColors
import app.vetro.launcher.data.LockStyle
import com.kyant.backdrop.Backdrop
import com.kyant.backdrop.drawBackdrop
import com.kyant.backdrop.effects.blur
import com.kyant.backdrop.effects.exposureAdjustment
import com.kyant.backdrop.effects.vibrancy

internal val ClockFonts = intArrayOf(
    R.font.inter_display_light, R.font.inter_display_regular, R.font.inter_display_semibold, R.font.inter_display_bold,
)

/** Il contorno dei numeri dell'ora, allungato in verticale e spostato dentro un riquadro con margine. */
private class ClockGlyphs(val path: Path, val width: Float, val height: Float)

private fun buildClock(text: String, tf: Typeface?, px: Float, stretch: Float, pad: Float): ClockGlyphs {
    val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
        typeface = tf
        textSize = px
        fontFeatureSettings = "tnum"
        letterSpacing = -0.025f
    }
    val p = android.graphics.Path()
    paint.getTextPath(text, 0, text.length, 0f, 0f, p)
    val b = RectF()
    p.computeBounds(b, true)
    val m = Matrix()
    m.setTranslate(-b.left, -b.top)
    m.postScale(1f, stretch)
    m.postTranslate(pad, pad)
    p.transform(m)
    return ClockGlyphs(p.asComposePath(), b.width() + pad * 2, b.height() * stretch + pad * 2)
}

/**
 * L'ora della schermata di blocco. In stile vetro i numeri mostrano lo sfondo che c'è dietro,
 * ingrandito, schiarito e un po' sfocato, con un bordo luminoso e un'ombra morbida, come vetro
 * spesso; in stile pieno sono colorati. [backdrop] è lo sfondo da "guardare attraverso".
 */
@Composable
fun LockClock(time: String, st: LockStyle, backdrop: Backdrop?, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    val density = LocalDensity.current
    val tf = remember(st.weight) { runCatching { ResourcesCompat.getFont(ctx, ClockFonts[st.weight.coerceIn(0, 3)]) }.getOrNull() }
    val px = with(density) { st.clockSp.sp.toPx() }
    val pad = with(density) { 12.dp.toPx() }
    val color = Color(LockClockColors[st.color.coerceIn(0, LockClockColors.size - 1)])
    val glass = st.glass && backdrop != null
    BoxWithConstraints(modifier, contentAlignment = Alignment.Center) {
        val maxW = constraints.maxWidth.toFloat()
        // Se i numeri sono troppo larghi per lo schermo, li rimpicciolisce quanto basta.
        val g = remember(time, tf, px, st.clockStretch, pad, maxW) {
            val first = buildClock(time, tf, px, st.clockStretch, pad)
            if (first.width <= maxW || maxW <= pad * 2) first
            else buildClock(time, tf, px * (maxW - pad * 2) / (first.width - pad * 2), st.clockStretch, pad)
        }
        Box(Modifier.size(with(density) { g.width.toDp() }, with(density) { g.height.toDp() })) {
            // Ombra morbida sotto i numeri: li stacca da qualsiasi sfondo.
            Canvas(
                Modifier.matchParentSize().graphicsLayer {
                    val r = 10.dp.toPx()
                    renderEffect = BlurEffect(r, r, TileMode.Decal)
                }
            ) {
                translate(0f, 3.dp.toPx()) { drawPath(g.path, Color.Black.copy(alpha = if (glass) 0.3f else 0.22f)) }
            }
            if (glass) {
                val shape = remember(g) { GenericShape { _, _ -> addPath(g.path) } }
                Box(
                    Modifier.matchParentSize().drawBackdrop(
                        backdrop = backdrop!!,
                        shape = { shape },
                        effects = {
                            vibrancy()
                            exposureAdjustment(0.8f)
                            blur(2.dp.toPx())
                        },
                        highlight = null,
                        shadow = null,
                        // Lo sfondo dentro i numeri è un po' ingrandito: sembra rifratto da un vetro spesso.
                        onDrawBackdrop = { draw -> scale(1.15f, pivot = center) { draw() } },
                        // Vetro smerigliato chiaro: più luce in alto, un velo del colore scelto in basso.
                        onDrawSurface = {
                            drawRect(
                                Brush.verticalGradient(
                                    listOf(Color.White.copy(alpha = 0.42f), color.copy(alpha = 0.22f), color.copy(alpha = 0.3f))
                                )
                            )
                        },
                    )
                )
                Canvas(Modifier.matchParentSize()) { glassEdges(g.path, color) }
            } else {
                Canvas(Modifier.matchParentSize()) {
                    drawPath(g.path, Brush.verticalGradient(listOf(color, color.copy(alpha = 0.86f))))
                }
            }
        }
    }
}

/** Bordi del vetro: luce dall'alto a sinistra, ombra interna in basso, riflesso nella parte alta. */
private fun DrawScope.glassEdges(path: Path, color: Color) {
    val w = size.width
    val h = size.height
    clipPath(path) {
        drawPath(
            path,
            Brush.linearGradient(
                listOf(Color.White, color.copy(alpha = 0.55f), Color.White.copy(alpha = 0.8f)),
                start = Offset.Zero, end = Offset(w, h),
            ),
            style = Stroke(3.8.dp.toPx()),
        )
        drawPath(
            path,
            Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.1f)), startY = h * 0.45f, endY = h),
            style = Stroke(9.dp.toPx()),
        )
        drawRect(Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.2f), Color.Transparent), startY = 0f, endY = h * 0.5f))
    }
}
