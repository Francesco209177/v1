package app.vetro.launcher.data

import android.content.ComponentName
import android.graphics.Bitmap
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.cos
import kotlin.math.sin

/*
 * Icone ridisegnate per le app di sistema (Telefono, Messaggi, Fotocamera…), nello stile delle icone
 * di iPhone: fondo a gradiente, simbolo bianco semplice e pieno. Tutti i disegni sono originali.
 * Ogni icona sa disegnarsi in tre modi: a colori (Predefinito), per il fondo scuro (Scuro) e
 * monocromatica (Vetro e Tonalità), dove le parti "scavate" diventano trasparenti.
 */

enum class ArtMode { Full, Dark, Mono }

class Ink(val brush: Brush, val blend: BlendMode = BlendMode.SrcOver)

class AppArt(
    val name: String,
    val top: Color,
    val bottom: Color,
    /** Colore del simbolo principale nello stile Scuro. */
    val darkFg: Color,
    /** Icona già scura (es. Orologio): nello stile Scuro i colori restano quelli originali. */
    val keepDark: Boolean = false,
    val draw: ArtScope.() -> Unit,
)

private val DarkLift = Color(0xFFD1D1D6)

class ArtScope(
    d: DrawScope,
    val mode: ArtMode,
    private val mono: Color,
    private val art: AppArt,
) : DrawScope by d {
    val s: Float get() = size.minDimension
    fun o(x: Float, y: Float) = Offset(x * s, y * s)

    /** Il simbolo principale: bianco sul fondo colorato. */
    fun fg(tone: Float = 1f): Ink = when (mode) {
        ArtMode.Full -> Ink(SolidColor(Color.White.copy(alpha = if (tone < 1f) 0.55f + 0.45f * tone else 1f)))
        ArtMode.Dark -> Ink(SolidColor(art.darkFg.copy(alpha = if (tone < 1f) 0.55f + 0.45f * tone else 1f)))
        ArtMode.Mono -> Ink(SolidColor(mono.copy(alpha = mono.alpha * tone)))
    }

    /** Un colore del disegno; [dk] lo sostituisce nello stile Scuro, [tone] è l'intensità nel monocromatico. */
    fun ink(c: Color, tone: Float = 1f, dk: Color? = null): Ink = when (mode) {
        ArtMode.Full -> Ink(SolidColor(c))
        ArtMode.Dark -> Ink(SolidColor(dk ?: if (!art.keepDark && c.luminance() < 0.18f) DarkLift else c))
        ArtMode.Mono -> Ink(SolidColor(mono.copy(alpha = mono.alpha * tone)))
    }

    fun ink(c: Long, tone: Float = 1f, dk: Long? = null) = ink(Color(c), tone, dk?.let { Color(it) })

    /** Gradiente verticale tra [y1] e [y2] (frazioni del lato). */
    fun grad(c1: Long, c2: Long, y1: Float, y2: Float, tone: Float = 1f): Ink =
        if (mode == ArtMode.Mono) ink(Color(c1), tone)
        else Ink(Brush.verticalGradient(listOf(Color(c1), Color(c2)), y1 * s, y2 * s))

    /** Parte scavata: trasparente nel monocromatico, altrimenti del colore dato. */
    fun cut(c: Long, dk: Long? = null): Ink =
        if (mode == ArtMode.Mono) Ink(SolidColor(Color.Black), BlendMode.Clear) else ink(Color(c), 1f, dk?.let { Color(it) })

    fun circle(i: Ink, cx: Float, cy: Float, r: Float, stroke: Float = 0f) =
        drawCircle(i.brush, r * s, o(cx, cy), style = if (stroke > 0f) Stroke(stroke * s) else Fill, blendMode = i.blend)

    fun oval(i: Ink, cx: Float, cy: Float, rx: Float, ry: Float) =
        drawOval(i.brush, o(cx - rx, cy - ry), Size(2 * rx * s, 2 * ry * s), blendMode = i.blend)

    fun rect(i: Ink, l: Float, t: Float, r: Float, b: Float, rad: Float = 0f, stroke: Float = 0f) =
        drawRoundRect(
            i.brush, o(l, t), Size((r - l) * s, (b - t) * s), CornerRadius(rad * s),
            style = if (stroke > 0f) Stroke(stroke * s) else Fill, blendMode = i.blend,
        )

    fun line(i: Ink, x1: Float, y1: Float, x2: Float, y2: Float, w: Float, cap: StrokeCap = StrokeCap.Round) =
        drawLine(i.brush, o(x1, y1), o(x2, y2), strokeWidth = w * s, cap = cap, blendMode = i.blend)

    fun arc(i: Ink, cx: Float, cy: Float, r: Float, start: Float, sweep: Float, w: Float, cap: StrokeCap = StrokeCap.Round) =
        drawArc(
            i.brush, start, sweep, false, o(cx - r, cy - r), Size(2 * r * s, 2 * r * s),
            style = Stroke(w * s, cap = cap), blendMode = i.blend,
        )

    fun fill(i: Ink, p: Path) = drawPath(p, i.brush, style = Fill, blendMode = i.blend)

    fun stroke(i: Ink, p: Path, w: Float) =
        drawPath(p, i.brush, style = Stroke(w * s, cap = StrokeCap.Round, join = StrokeJoin.Round), blendMode = i.blend)

    /** Costruisce un tracciato in coordinate 0..1 dentro il riquadro ([x0],[y0],[w],[h]). */
    fun path(x0: Float = 0f, y0: Float = 0f, w: Float = 1f, h: Float = 1f, b: PathBuilder.() -> Unit): Path =
        PathBuilder(s, x0, y0, w, h).apply(b).path

    fun turn(deg: Float, cx: Float = 0.5f, cy: Float = 0.5f, block: () -> Unit) =
        rotate(deg, o(cx, cy)) { block() }
}

class PathBuilder(private val s: Float, private val x0: Float, private val y0: Float, private val w: Float, private val h: Float) {
    val path = Path()
    private fun x(v: Float) = (x0 + v * w) * s
    private fun y(v: Float) = (y0 + v * h) * s
    fun m(a: Float, b: Float) = path.moveTo(x(a), y(b))
    fun l(a: Float, b: Float) = path.lineTo(x(a), y(b))
    fun q(a1: Float, b1: Float, a: Float, b: Float) = path.quadraticTo(x(a1), y(b1), x(a), y(b))
    fun c(a1: Float, b1: Float, a2: Float, b2: Float, a: Float, b: Float) =
        path.cubicTo(x(a1), y(b1), x(a2), y(b2), x(a), y(b))
    fun z() = path.close()
}

/** Disegna l'icona [art] in una bitmap quadrata (senza maschera). */
fun renderArt(art: AppArt, size: Int, style: IconStyle, tint: Int): Bitmap {
    val img = ImageBitmap(size, size)
    val mode = when (style) {
        IconStyle.Default -> ArtMode.Full
        IconStyle.Dark -> ArtMode.Dark
        IconStyle.Clear, IconStyle.Tinted -> ArtMode.Mono
    }
    val mono = if (style == IconStyle.Tinted) Color(tint) else Color.White.copy(alpha = 0.95f)
    CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, Canvas(img), Size(size.toFloat(), size.toFloat())) {
        if (mode == ArtMode.Full) drawRect(Brush.verticalGradient(listOf(art.top, art.bottom)))
        art.draw(ArtScope(this, mode, mono, art))
    }
    return img.asAndroidBitmap()
}

object IconArt {

    // ——— Comunicazione ———

    val Phone = AppArt("Telefono", Color(0xFF6CF283), Color(0xFF0FB52B), Color(0xFF4CD964)) {
        val i = fg()
        turn(-8f) {
            arc(i, 0.71f, 0.29f, 0.42f, 90f, 90f, 0.135f)
            rect(i, 0.222f, 0.215f, 0.425f, 0.36f, 0.065f)
            rect(i, 0.64f, 0.575f, 0.785f, 0.778f, 0.065f)
        }
    }

    val Messages = AppArt("Messaggi", Color(0xFF6CF283), Color(0xFF0FB52B), Color(0xFF4CD964)) {
        val i = fg()
        oval(i, 0.5f, 0.47f, 0.325f, 0.268f)
        fill(i, path { m(0.27f, 0.58f); q(0.28f, 0.72f, 0.18f, 0.78f); q(0.33f, 0.79f, 0.42f, 0.69f); z() })
    }

    val Contacts = AppArt("Contatti", Color(0xFFC9C9CF), Color(0xFF8E8E95), Color(0xFFC7C7CC)) {
        val i = fg()
        circle(i, 0.5f, 0.375f, 0.14f)
        fill(i, path { m(0.24f, 0.80f); c(0.24f, 0.62f, 0.355f, 0.545f, 0.5f, 0.545f); c(0.645f, 0.545f, 0.76f, 0.62f, 0.76f, 0.80f); z() })
    }

    val VideoCall = AppArt("Videochiamata", Color(0xFF6CF283), Color(0xFF0FB52B), Color(0xFF4CD964)) {
        val i = fg()
        rect(i, 0.17f, 0.32f, 0.62f, 0.68f, 0.08f)
        fill(i, path { m(0.60f, 0.45f); l(0.80f, 0.33f); q(0.84f, 0.31f, 0.84f, 0.36f); l(0.84f, 0.64f); q(0.84f, 0.69f, 0.80f, 0.67f); l(0.60f, 0.55f); z() })
    }

    val Mail = AppArt("Mail", Color(0xFF45BBFF), Color(0xFF1270F0), Color(0xFF64B5FF)) {
        rect(fg(), 0.165f, 0.285f, 0.835f, 0.715f, 0.065f)
        stroke(cut(0xFF2A8BF2, 0xFF1C1C1E), path { m(0.19f, 0.31f); l(0.5f, 0.545f); l(0.81f, 0.31f) }, 0.036f)
    }

    // ——— Foto e media ———

    val Camera = AppArt("Fotocamera", Color(0xFFEDEDF1), Color(0xFFAEAEB5), Color(0xFFD1D1D6)) {
        val body = ink(0xFF1C1C1E, 1f, 0xFFD1D1D6)
        rect(body, 0.37f, 0.235f, 0.63f, 0.36f, 0.045f)
        rect(body, 0.155f, 0.305f, 0.845f, 0.755f, 0.09f)
        circle(cut(0xFFE5E5EA, 0xFF3A3A3C), 0.5f, 0.535f, 0.168f)
        circle(ink(0xFF2C2C2E, 0.75f, 0xFFAEAEB2), 0.5f, 0.535f, 0.118f)
        circle(ink(0xFF8E8E93, 0.35f, 0xFF636366), 0.463f, 0.497f, 0.036f)
        circle(ink(0xFFFFD60A, 0.9f), 0.745f, 0.395f, 0.03f)
    }

    val Photos = AppArt("Foto", Color(0xFFFFFFFF), Color(0xFFF1F1F5), Color.White) {
        val cols = longArrayOf(0xFFFF9F0A, 0xFFFFD60A, 0xFF34C759, 0xFF32ADE6, 0xFF5E5CE6, 0xFFFF375F)
        for (k in 0 until 6) {
            val a = Math.toRadians(-90.0 + k * 60.0)
            val cx = 0.5f + 0.155f * cos(a).toFloat()
            val cy = 0.5f + 0.155f * sin(a).toFloat()
            if (mode == ArtMode.Mono) circle(ink(cols[k], 0.36f), cx, cy, 0.13f)
            else drawCircle(Color(cols[k]).copy(alpha = 0.92f), 0.13f * s, o(cx, cy), blendMode = BlendMode.Multiply)
        }
    }

    val Music = AppArt("Musica", Color(0xFFFF6A86), Color(0xFFF7203C), Color(0xFFFF5A72)) {
        val i = fg()
        turn(-22f, 0.35f, 0.685f) { oval(i, 0.35f, 0.685f, 0.098f, 0.074f) }
        turn(-22f, 0.65f, 0.625f) { oval(i, 0.65f, 0.625f, 0.098f, 0.074f) }
        line(i, 0.425f, 0.67f, 0.425f, 0.31f, 0.046f, StrokeCap.Butt)
        line(i, 0.725f, 0.61f, 0.725f, 0.25f, 0.046f, StrokeCap.Butt)
        fill(i, path { m(0.402f, 0.285f); l(0.748f, 0.205f); l(0.748f, 0.315f); l(0.402f, 0.395f); z() })
    }

    val Video = AppArt("Video", Color(0xFF3A3A3E), Color(0xFF0B0B0D), Color.White, keepDark = true) {
        rect(fg(), 0.18f, 0.285f, 0.82f, 0.715f, 0.085f, stroke = 0.045f)
        fill(fg(), path { m(0.44f, 0.40f); l(0.615f, 0.5f); l(0.44f, 0.60f); z() })
        stroke(fg(), path { m(0.44f, 0.40f); l(0.615f, 0.5f); l(0.44f, 0.60f); z() }, 0.03f)
    }

    val Recorder = AppArt("Registratore", Color(0xFF2E2E32), Color(0xFF000000), Color(0xFFFF453A), keepDark = true) {
        val hs = floatArrayOf(0.10f, 0.22f, 0.36f, 0.20f, 0.48f, 0.30f, 0.40f, 0.18f, 0.08f)
        for (k in hs.indices) {
            val x = 0.22f + k * 0.07f
            line(grad(0xFFFF7A70, 0xFFFF2D20, 0.26f, 0.74f), x, 0.5f - hs[k] / 2, x, 0.5f + hs[k] / 2, 0.042f)
        }
    }

    val Radio = AppArt("Radio", Color(0xFFFF7A9A), Color(0xFFE0245E), Color(0xFFFF6F91)) {
        val i = fg()
        circle(i, 0.5f, 0.5f, 0.07f)
        arc(i, 0.5f, 0.5f, 0.17f, -45f, 90f, 0.05f); arc(i, 0.5f, 0.5f, 0.17f, 135f, 90f, 0.05f)
        arc(fg(0.7f), 0.5f, 0.5f, 0.29f, -45f, 90f, 0.05f); arc(fg(0.7f), 0.5f, 0.5f, 0.29f, 135f, 90f, 0.05f)
    }

    // ——— Strumenti ———

    val Settings = AppArt("Impostazioni", Color(0xFFD5D5DA), Color(0xFF8E8E95), Color(0xFFAEAEB2)) {
        val gear = ink(0xFF3A3A3F, 1f, 0xFFAEAEB2)
        for (k in 0 until 12) turn(k * 30f) { rect(gear, 0.452f, 0.165f, 0.548f, 0.26f, 0.018f) }
        circle(gear, 0.5f, 0.5f, 0.27f)
        circle(cut(0xFFB5B5BB, 0xFF1C1C1E), 0.5f, 0.5f, 0.175f)
        for (k in 0 until 6) turn(k * 60f + 30f) { line(gear, 0.5f, 0.5f, 0.5f, 0.33f, 0.03f, StrokeCap.Butt) }
        circle(gear, 0.5f, 0.5f, 0.07f)
        circle(cut(0xFFB5B5BB, 0xFF1C1C1E), 0.5f, 0.5f, 0.028f)
    }

    val Clock = AppArt("Orologio", Color(0xFF2E2E32), Color(0xFF000000), Color.White, keepDark = true) {
        circle(ink(Color.White, 0.95f), 0.5f, 0.5f, 0.375f)
        val dark = cut(0xFF1C1C1E)
        for (k in 0 until 12) turn(k * 30f) { line(dark, 0.5f, 0.16f, 0.5f, if (k % 3 == 0) 0.215f else 0.19f, 0.022f, StrokeCap.Butt) }
        turn(304.5f) { line(dark, 0.5f, 0.5f, 0.5f, 0.325f, 0.042f) }
        turn(54f) { line(dark, 0.5f, 0.5f, 0.5f, 0.205f, 0.032f) }
        val orange = cut(0xFFFF9500)
        turn(186f) { line(orange, 0.5f, 0.575f, 0.5f, 0.19f, 0.014f) }
        circle(orange, 0.5f, 0.5f, 0.03f)
        circle(ink(Color.White, 0.95f), 0.5f, 0.5f, 0.011f)
    }

    val Weather = AppArt("Meteo", Color(0xFF52B6FA), Color(0xFF1A6CDB), Color.White) {
        circle(grad(0xFFFFE45C, 0xFFFFB300, 0.24f, 0.54f, 0.6f), 0.37f, 0.39f, 0.145f)
        val c = fg()
        circle(c, 0.39f, 0.62f, 0.125f)
        circle(c, 0.545f, 0.545f, 0.16f)
        circle(c, 0.68f, 0.645f, 0.105f)
        rect(c, 0.265f, 0.62f, 0.785f, 0.75f, 0.065f)
    }

    val Notes = AppArt("Note", Color(0xFFFFFFFF), Color(0xFFF2F2F2), Color(0xFFFFD60A)) {
        rect(grad(0xFFFFDB52, 0xFFFFC107, 0f, 0.3f, 0.95f), 0f, 0f, 1f, 0.30f)
        for (k in 0..13) circle(ink(0xFFC7C7CC, 0.45f, 0xFF48484A), 0.045f + k * 0.07f, 0.345f, 0.011f)
        for (y in floatArrayOf(0.50f, 0.645f, 0.79f)) line(ink(0xFFD5D5DA, 0.45f, 0xFF48484A), 0.09f, y, 0.91f, y, 0.017f, StrokeCap.Butt)
    }

    val Calculator = AppArt("Calcolatrice", Color(0xFF3E3E42), Color(0xFF141416), Color.White, keepDark = true) {
        val btn = ink(0xFF6E6E73, 0.55f)
        circle(btn, 0.335f, 0.335f, 0.132f)
        circle(btn, 0.665f, 0.335f, 0.132f)
        circle(btn, 0.335f, 0.665f, 0.132f)
        circle(ink(0xFFFF9F0A), 0.665f, 0.665f, 0.132f)
        val sym = cut(0xFFFFFFFF)
        val h = 0.055f; val w = 0.03f
        line(sym, 0.335f - h, 0.335f, 0.335f + h, 0.335f, w); line(sym, 0.335f, 0.335f - h, 0.335f, 0.335f + h, w)
        line(sym, 0.665f - h, 0.335f, 0.665f + h, 0.335f, w)
        turn(45f, 0.335f, 0.665f) {
            line(sym, 0.335f - h, 0.665f, 0.335f + h, 0.665f, w); line(sym, 0.335f, 0.665f - h, 0.335f, 0.665f + h, w)
        }
        line(sym, 0.665f - h, 0.638f, 0.665f + h, 0.638f, w); line(sym, 0.665f - h, 0.692f, 0.665f + h, 0.692f, w)
    }

    val Files = AppArt("File", Color(0xFFFFFFFF), Color(0xFFF1F1F5), Color(0xFF64B5FF)) {
        val back = ink(0xFF0A6AD8, 0.5f)
        rect(back, 0.17f, 0.265f, 0.46f, 0.40f, 0.045f)
        rect(back, 0.17f, 0.31f, 0.83f, 0.70f, 0.06f)
        rect(grad(0xFF5CCBFF, 0xFF0A84FF, 0.40f, 0.76f), 0.17f, 0.395f, 0.83f, 0.755f, 0.06f)
    }

    val Compass = AppArt("Bussola", Color(0xFF2E2E32), Color(0xFF000000), Color.White, keepDark = true) {
        circle(ink(Color.White, 0.9f), 0.5f, 0.5f, 0.345f, stroke = 0.022f)
        for (k in 0 until 36) turn(k * 10f) {
            line(ink(Color.White, 0.6f), 0.5f, 0.19f, 0.5f, if (k % 9 == 0) 0.25f else 0.215f, if (k % 9 == 0) 0.016f else 0.008f, StrokeCap.Butt)
        }
        fill(ink(0xFFFF3B30), path { m(0.5f, 0.24f); l(0.55f, 0.5f); l(0.45f, 0.5f); z() })
        fill(ink(Color.White, 0.55f), path { m(0.5f, 0.76f); l(0.55f, 0.5f); l(0.45f, 0.5f); z() })
        circle(cut(0xFF1C1C1E), 0.5f, 0.5f, 0.022f)
    }

    val Browser = AppArt("Browser", Color(0xFF4FC0FF), Color(0xFF0A62F0), Color(0xFF64B5FF)) {
        circle(fg(), 0.5f, 0.5f, 0.335f, stroke = 0.032f)
        for (k in 0 until 48) turn(k * 7.5f) {
            line(fg(0.6f), 0.5f, 0.205f, 0.5f, if (k % 12 == 0) 0.26f else 0.232f, if (k % 12 == 0) 0.016f else 0.008f, StrokeCap.Butt)
        }
        turn(45f) {
            fill(ink(0xFFFF3B30), path { m(0.5f, 0.235f); l(0.56f, 0.5f); l(0.44f, 0.5f); z() })
            fill(fg(0.5f), path { m(0.5f, 0.765f); l(0.56f, 0.5f); l(0.44f, 0.5f); z() })
        }
    }

    val Maps = AppArt("Mappe", Color(0xFFF4F0E4), Color(0xFFEAE3D2), Color.White) {
        fill(ink(0xFF9ADB8A, 0.3f), path { m(0f, 0f); l(0.58f, 0f); l(0.40f, 0.36f); l(0f, 0.52f); z() })
        fill(ink(0xFF86C8F5, 0.45f), path { m(0.58f, 1f); l(1f, 0.50f); l(1f, 1f); z() })
        line(cut(0xFFFFFFFF, 0xFF636366), -0.1f, 0.68f, 1.1f, 0.27f, 0.085f, StrokeCap.Butt)
        line(ink(0xFFFFC83D, 0.75f), 0.28f, 1.1f, 0.74f, -0.1f, 0.10f, StrokeCap.Butt)
        stroke(ink(0xFF0A84FF), path { m(0.15f, 0.82f); l(0.46f, 0.66f); l(0.58f, 0.37f) }, 0.05f)
        circle(ink(0xFFFF3B30), 0.58f, 0.31f, 0.068f)
        circle(cut(0xFFFFFFFF), 0.58f, 0.31f, 0.026f)
    }

    val Store = AppArt("Store", Color(0xFF2FD0FF), Color(0xFF1666F0), Color(0xFF64B5FF)) {
        val i = fg()
        arc(i, 0.5f, 0.38f, 0.12f, 180f, 180f, 0.042f)
        rect(i, 0.255f, 0.35f, 0.745f, 0.76f, 0.075f)
        val a = cut(0xFF1E86F6, 0xFF1C1C1E)
        line(a, 0.5f, 0.455f, 0.5f, 0.645f, 0.042f)
        stroke(a, path { m(0.415f, 0.565f); l(0.5f, 0.65f); l(0.585f, 0.565f) }, 0.042f)
    }

    val Downloads = AppArt("Download", Color(0xFF5CCBFF), Color(0xFF0A7CF5), Color(0xFF64B5FF)) {
        val i = fg()
        line(i, 0.5f, 0.22f, 0.5f, 0.60f, 0.07f)
        stroke(i, path { m(0.335f, 0.45f); l(0.5f, 0.615f); l(0.665f, 0.45f) }, 0.07f)
        line(i, 0.25f, 0.76f, 0.75f, 0.76f, 0.06f)
    }

    val Security = AppArt("Sicurezza", Color(0xFF52DEC8), Color(0xFF0A968C), Color(0xFF5AD8C4)) {
        fill(fg(), path { m(0.5f, 0.185f); l(0.765f, 0.28f); c(0.765f, 0.56f, 0.665f, 0.725f, 0.5f, 0.815f); c(0.335f, 0.725f, 0.235f, 0.56f, 0.235f, 0.28f); z() })
        stroke(cut(0xFF16A898, 0xFF1C1C1E), path { m(0.385f, 0.505f); l(0.47f, 0.59f); l(0.625f, 0.42f) }, 0.055f)
    }

    val Scanner = AppArt("Scanner", Color(0xFF55555A), Color(0xFF1C1C1F), Color.White, keepDark = true) {
        val i = fg()
        val a = 0.22f; val b = 0.78f; val k = 0.15f; val w = 0.05f
        stroke(i, path { m(a, a + k); l(a, a); l(a + k, a) }, w)
        stroke(i, path { m(b - k, a); l(b, a); l(b, a + k) }, w)
        stroke(i, path { m(a, b - k); l(a, b); l(a + k, b) }, w)
        stroke(i, path { m(b - k, b); l(b, b); l(b, b - k) }, w)
        line(ink(0xFFFFD60A), 0.31f, 0.5f, 0.69f, 0.5f, 0.04f)
    }

    val ScreenRecorder = AppArt("Registra schermo", Color(0xFFFF7068), Color(0xFFDE1F1A), Color(0xFFFF453A)) {
        circle(fg(), 0.5f, 0.5f, 0.25f, stroke = 0.045f)
        circle(fg(), 0.5f, 0.5f, 0.14f)
    }

    val Themes = AppArt("Temi", Color(0xFFFF7AC0), Color(0xFF9B4DFF), Color(0xFFDA8FFF)) {
        fill(fg(), path { m(0.5f, 0.19f); c(0.70f, 0.19f, 0.83f, 0.32f, 0.83f, 0.48f); c(0.83f, 0.60f, 0.74f, 0.64f, 0.66f, 0.61f); c(0.58f, 0.58f, 0.53f, 0.63f, 0.56f, 0.70f); c(0.60f, 0.78f, 0.54f, 0.81f, 0.48f, 0.81f); c(0.30f, 0.81f, 0.17f, 0.67f, 0.17f, 0.50f); c(0.17f, 0.32f, 0.31f, 0.19f, 0.5f, 0.19f); z() })
        circle(cut(0xFFFF3B30), 0.36f, 0.41f, 0.052f)
        circle(cut(0xFFFFCC00), 0.51f, 0.32f, 0.052f)
        circle(cut(0xFF34C759), 0.66f, 0.41f, 0.052f)
        circle(cut(0xFF0A84FF), 0.33f, 0.58f, 0.052f)
    }

    val Remote = AppArt("Telecomando", Color(0xFF9A9AA0), Color(0xFF4A4A50), Color(0xFFC7C7CC)) {
        rect(fg(), 0.37f, 0.17f, 0.63f, 0.83f, 0.13f)
        val h = cut(0xFF6A6A70, 0xFF1C1C1E)
        circle(h, 0.5f, 0.33f, 0.07f)
        circle(h, 0.5f, 0.52f, 0.028f); circle(h, 0.5f, 0.62f, 0.028f); circle(h, 0.5f, 0.72f, 0.028f)
    }

    val Feedback = AppArt("Feedback", Color(0xFFC77DFF), Color(0xFF7A2AE8), Color(0xFFBF8CFF)) {
        oval(fg(), 0.5f, 0.47f, 0.32f, 0.26f)
        fill(fg(), path { m(0.30f, 0.60f); q(0.31f, 0.72f, 0.21f, 0.78f); q(0.36f, 0.78f, 0.43f, 0.69f); z() })
        val c = cut(0xFF9C4DF5, 0xFF1C1C1E)
        line(c, 0.5f, 0.35f, 0.5f, 0.50f, 0.05f)
        circle(c, 0.5f, 0.585f, 0.03f)
    }

    val Cleaner = AppArt("Pulizia", Color(0xFF5EE7DF), Color(0xFF1C8CF0), Color(0xFF64D2FF)) {
        fun star(cx: Float, cy: Float, r: Float, i: Ink) =
            fill(i, path { m(cx, cy - r); q(cx, cy, cx + r, cy); q(cx, cy, cx, cy + r); q(cx, cy, cx - r, cy); q(cx, cy, cx, cy - r); z() })
        star(0.44f, 0.55f, 0.26f, fg())
        star(0.70f, 0.30f, 0.12f, fg(0.8f))
        star(0.72f, 0.70f, 0.08f, fg(0.6f))
    }

    // ——— Vita e casa ———

    val Health = AppArt("Salute", Color(0xFFFFFFFF), Color(0xFFF2F2F6), Color(0xFFFF375F)) {
        fill(
            grad(0xFFFF6E8E, 0xFFFF2D55, 0.28f, 0.74f),
            path(0.25f, 0.29f, 0.50f, 0.46f) {
                m(0.5f, 0.98f); c(0.2f, 0.76f, 0f, 0.54f, 0f, 0.3f); c(0f, 0.12f, 0.14f, 0f, 0.29f, 0f)
                c(0.39f, 0f, 0.46f, 0.05f, 0.5f, 0.14f); c(0.54f, 0.05f, 0.61f, 0f, 0.71f, 0f)
                c(0.86f, 0f, 1f, 0.12f, 1f, 0.3f); c(1f, 0.54f, 0.8f, 0.76f, 0.5f, 0.98f); z()
            },
        )
    }

    val SmartHome = AppArt("Casa", Color(0xFFFFB84A), Color(0xFFFF7A00), Color(0xFFFF9F0A)) {
        val i = fg()
        val roof = path { m(0.5f, 0.22f); l(0.80f, 0.49f); l(0.20f, 0.49f); z() }
        fill(i, roof); stroke(i, roof, 0.05f)
        rect(i, 0.28f, 0.44f, 0.72f, 0.77f, 0.045f)
        rect(cut(0xFFFF8C1A, 0xFF1C1C1E), 0.44f, 0.58f, 0.56f, 0.77f, 0.025f)
    }

    val Wallet = AppArt("Portafoglio", Color(0xFF2E2E32), Color(0xFF000000), Color.White, keepDark = true) {
        val cards = longArrayOf(0xFF0A84FF, 0xFF30D158, 0xFFFF9F0A, 0xFFFF453A)
        val tones = floatArrayOf(0.35f, 0.5f, 0.65f, 0.8f)
        for (k in cards.indices) {
            val t = 0.20f + k * 0.075f
            rect(ink(cards[k], tones[k]), 0.19f, t, 0.81f, t + 0.22f, 0.04f)
        }
        val pocket = ink(0xFF48484A, 1f)
        fill(pocket, path { m(0.17f, 0.53f); l(0.40f, 0.53f); c(0.42f, 0.60f, 0.58f, 0.60f, 0.60f, 0.53f); l(0.83f, 0.53f); l(0.83f, 0.74f); q(0.83f, 0.79f, 0.78f, 0.79f); l(0.22f, 0.79f); q(0.17f, 0.79f, 0.17f, 0.74f); z() })
    }

    val Reminders = AppArt("Promemoria", Color(0xFFFFFFFF), Color(0xFFF2F2F6), Color.White) {
        val dots = longArrayOf(0xFF0A84FF, 0xFFFF3B30, 0xFFFF9500)
        for (k in 0 until 3) {
            val y = 0.30f + k * 0.20f
            circle(ink(dots[k]), 0.27f, y, 0.065f)
            circle(cut(0xFFFFFFFF, 0xFF1C1C1E), 0.27f, y, 0.035f)
            line(ink(0xFFC7C7CC, 0.5f, 0xFF636366), 0.40f, y, 0.80f, y, 0.034f)
        }
    }

    val Books = AppArt("Libri", Color(0xFFFFB340), Color(0xFFFF7F00), Color(0xFFFF9F0A)) {
        val i = fg()
        fill(i, path { m(0.485f, 0.32f); c(0.40f, 0.26f, 0.28f, 0.255f, 0.19f, 0.285f); l(0.19f, 0.735f); c(0.28f, 0.705f, 0.40f, 0.71f, 0.485f, 0.77f); z() })
        fill(i, path { m(0.515f, 0.32f); c(0.60f, 0.26f, 0.72f, 0.255f, 0.81f, 0.285f); l(0.81f, 0.735f); c(0.72f, 0.705f, 0.60f, 0.71f, 0.515f, 0.77f); z() })
    }

    /** Tutte le icone, per l'anteprima nelle impostazioni. */
    val all: List<AppArt> by lazy {
        listOf(
            Phone, Messages, Contacts, VideoCall, Mail, Camera, Photos, Music, Video, Recorder, Radio,
            Settings, Clock, Weather, Notes, Calculator, Files, Compass, Browser, Maps, Store, Downloads,
            Security, Scanner, ScreenRecorder, Themes, Remote, Feedback, Cleaner, Health, SmartHome, Wallet,
            Reminders, Books,
        )
    }

    private val byPackage: Map<String, AppArt> by lazy {
        buildMap {
            fun add(art: AppArt, vararg pkgs: String) = pkgs.forEach { put(it, art) }
            add(Phone, "com.google.android.dialer", "com.android.dialer", "com.android.incallui")
            add(Messages, "com.google.android.apps.messaging", "com.android.mms", "com.android.messaging")
            add(Contacts, "com.google.android.contacts", "com.android.contacts")
            add(VideoCall, "com.google.android.apps.tachyon")
            add(Mail, "com.google.android.gm", "com.android.email", "com.google.android.email")
            add(Camera, "com.android.camera", "com.google.android.GoogleCamera", "com.android.camera2")
            add(Photos, "com.miui.gallery", "com.google.android.apps.photos", "com.android.gallery3d")
            add(Music, "com.miui.player", "com.android.music", "com.google.android.music")
            add(Video, "com.miui.videoplayer", "com.android.videoplayer")
            add(Recorder, "com.android.soundrecorder", "com.miui.soundrecorder", "com.google.android.apps.recorder")
            add(Radio, "com.miui.fm", "com.android.fmradio", "com.caf.fmradio")
            add(Settings, "com.android.settings")
            add(Clock, "com.android.deskclock", "com.google.android.deskclock")
            add(Weather, "com.miui.weather2", "com.google.android.apps.weather")
            add(Notes, "com.miui.notes", "com.google.android.keep")
            add(Calculator, "com.miui.calculator", "com.google.android.calculator", "com.android.calculator2")
            add(Files, "com.mi.android.globalFileexplorer", "com.android.fileexplorer", "com.google.android.apps.nbu.files",
                "com.google.android.documentsui", "com.android.documentsui")
            add(Compass, "com.miui.compass")
            add(Browser, "com.android.chrome", "com.mi.globalbrowser", "com.android.browser")
            add(Maps, "com.google.android.apps.maps")
            add(Store, "com.android.vending")
            add(Downloads, "com.android.providers.downloads.ui")
            add(Security, "com.miui.securitycenter")
            add(Scanner, "com.xiaomi.scanner")
            add(ScreenRecorder, "com.miui.screenrecorder")
            add(Themes, "com.android.thememanager")
            add(Remote, "com.duokan.phone.remotecontroller")
            add(Feedback, "com.miui.bugreport")
            add(Cleaner, "com.miui.cleaner")
            add(Health, "com.mi.health", "com.xiaomi.wearable", "com.google.android.apps.fitness")
            add(SmartHome, "com.xiaomi.smarthome", "com.google.android.apps.chromecast.app")
            add(Wallet, "com.google.android.apps.walletnfcrel", "com.mipay.wallet")
            add(Reminders, "com.google.android.apps.tasks")
            add(Books, "com.google.android.apps.books")
        }
    }

    /** L'icona ridisegnata per questa attività, se c'è. */
    fun find(component: ComponentName): AppArt? {
        val pkg = component.packageName
        if (pkg == "com.android.contacts" || pkg == "com.google.android.contacts") {
            val cls = component.className
            if (cls.contains("Dialer", ignoreCase = true) || cls.contains("TwelveKey", ignoreCase = true) ||
                cls.contains("Dialtacts", ignoreCase = true)
            ) return Phone
        }
        return byPackage[pkg]
    }
}
