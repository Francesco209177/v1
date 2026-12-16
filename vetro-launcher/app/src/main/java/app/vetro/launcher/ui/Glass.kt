package app.vetro.launcher.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.vetro.launcher.data.AccentColors
import app.vetro.launcher.data.PanelStyle
import com.kyant.backdrop.Backdrop
import com.kyant.backdrop.drawBackdrop
import com.kyant.backdrop.effects.blur
import com.kyant.backdrop.effects.lens
import com.kyant.backdrop.effects.vibrancy
import com.kyant.backdrop.highlight.Highlight
import com.kyant.backdrop.shadow.Shadow
import kotlin.math.min

/** true = vetro liquido completo (sfocatura + rifrazione); false = superfici semplici, più leggere. */
val LocalGlassFull = staticCompositionLocalOf { true }

/** Impostazioni globali del vetro scelte in "Personalizza". */
@Immutable
data class GlassConfig(
    val style: PanelStyle = PanelStyle.Liquid,
    /** 0..1, 1 = vetro molto trasparente. */
    val clarity: Float = 0.65f,
    /** 0..1, quanto sfoca. */
    val blur: Float = 0.4f,
    val accent: Color = Color(AccentColors[0]),
) {
    /** Moltiplicatore dell'opacità della tinta (1 con i valori predefiniti). */
    val tintFactor get() = (1f + (0.65f - clarity) * 2.2f).coerceIn(0.2f, 2.6f)
    val blurFactor get() = 0.25f + blur * 1.875f
}

val LocalGlassConfig = staticCompositionLocalOf { GlassConfig() }

@Immutable
data class GlassStyle(
    val blur: Dp,
    val refraction: Dp,
    val depth: Dp,
    val tint: Color,
    val fallback: Color,
    val shadow: Boolean = true,
) {
    companion object {
        val Dock = GlassStyle(3.dp, 22.dp, 40.dp, Color.White.copy(alpha = 0.10f), Color(0xB32C2C31))
        val Pill = GlassStyle(3.dp, 12.dp, 24.dp, Color.White.copy(alpha = 0.12f), Color(0xB32C2C31))
        val Button = GlassStyle(4.dp, 10.dp, 20.dp, Color.White.copy(alpha = 0.14f), Color(0xCC3A3A3C))
        val Card = GlassStyle(8.dp, 16.dp, 28.dp, Color.White.copy(alpha = 0.08f), Color(0x993A3A3C), shadow = false)
        val Widget = GlassStyle(10.dp, 18.dp, 32.dp, Color.White.copy(alpha = 0.10f), Color(0xB32C2C31))
        val Module = GlassStyle(6.dp, 16.dp, 30.dp, Color.White.copy(alpha = 0.10f), Color(0xCC2C2C31), shadow = false)
        /** Moduli del Centro di Controllo: vetro più smerigliato. */
        val Control = GlassStyle(20.dp, 14.dp, 26.dp, Color.White.copy(alpha = 0.12f), Color(0xCC2C2C31), shadow = false)
        /** Pulsanti tondi del Centro di Controllo: meno sfocati, i colori dietro si vedono rifratti. */
        val ControlRound = GlassStyle(9.dp, 20.dp, 30.dp, Color.White.copy(alpha = 0.10f), Color(0xCC2C2C31), shadow = false)
        val Menu = GlassStyle(24.dp, 14.dp, 26.dp, Color(0x731C1C1E), Color(0xF01C1C1E))
        val Panel = GlassStyle(30.dp, 18.dp, 34.dp, Color(0x8C1C1C1E), Color(0xF21C1C1E))
    }
}

private val GlassShadow = Shadow(radius = 20.dp, color = Color.Black.copy(alpha = 0.16f))

private fun Color.scaleAlpha(k: Float) = copy(alpha = (alpha * k).coerceIn(0f, 0.94f))

/** Superficie in vetro liquido: sfoca e rifrange ciò che sta dietro ([backdrop]). */
@Composable
fun Modifier.glass(backdrop: Backdrop, shape: Shape, style: GlassStyle): Modifier {
    val cfg = LocalGlassConfig.current
    if (cfg.style == PanelStyle.Outline) {
        return this
            .clip(shape)
            .background(Color.White.copy(alpha = 0.03f * cfg.tintFactor))
            .border(1.dp, Color.White.copy(alpha = 0.38f), shape)
    }
    if (!LocalGlassFull.current) {
        return this
            .then(if (style.shadow) Modifier.shadow(8.dp, shape) else Modifier)
            .clip(shape)
            .background(style.fallback)
            .border(0.5.dp, Color.White.copy(alpha = 0.18f), shape)
    }
    val tint = when (cfg.style) {
        PanelStyle.Frosted -> Color.White.copy(alpha = (style.tint.alpha + 0.10f).coerceAtMost(0.5f)).scaleAlpha(cfg.tintFactor)
        PanelStyle.Neo -> Color(0xFF101018).copy(alpha = (style.tint.alpha + 0.42f).coerceAtMost(0.9f)).scaleAlpha(cfg.tintFactor)
        else -> style.tint.scaleAlpha(cfg.tintFactor)
    }
    val neo = cfg.style == PanelStyle.Neo
    val accent = cfg.accent
    return this.drawBackdrop(
        backdrop = backdrop,
        shape = { shape },
        effects = {
            vibrancy()
            val extra = if (cfg.style == PanelStyle.Frosted) 2.2f else 1f
            blur(style.blur.toPx() * cfg.blurFactor * extra + if (cfg.style == PanelStyle.Frosted) 6.dp.toPx() else 0f)
            if (cfg.style != PanelStyle.Frosted) {
                val h = min(style.refraction.toPx(), size.minDimension / 2f)
                lens(h, style.depth.toPx(), depthEffect = true)
            }
        },
        highlight = { Highlight.Default },
        shadow = if (style.shadow) ({ GlassShadow }) else null,
        onDrawSurface = {
            drawRect(tint)
            if (neo) {
                drawRect(
                    Brush.linearGradient(listOf(accent.copy(alpha = 0.16f), Color.Transparent, accent.copy(alpha = 0.06f)))
                )
            }
        },
    )
}
