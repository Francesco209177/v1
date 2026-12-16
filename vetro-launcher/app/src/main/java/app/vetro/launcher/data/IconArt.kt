package app.vetro.launcher.data

import android.content.ComponentName
import android.graphics.Bitmap
import android.graphics.PorterDuffColorFilter
import android.graphics.RectF
import android.graphics.LinearGradient
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Shader
import android.graphics.Typeface
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import android.graphics.Canvas as AndroidCanvas
import android.graphics.Paint as AndroidPaint
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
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
import androidx.compose.ui.graphics.drawscope.withTransform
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
    /** Fondo speciale (es. gradiente radiale) al posto di quello verticale [top]→[bottom]; riceve il lato in pixel. */
    val bg: ((Float) -> Brush)? = null,
    val draw: ArtScope.() -> Unit,
)

private val DarkLift = Color(0xFFD1D1D6)

class ArtScope(
    d: DrawScope,
    val mode: ArtMode,
    private val mono: Color,
    private val art: AppArt,
    private val typeface: Typeface? = null,
) : DrawScope by d {
    val s: Float get() = size.minDimension
    fun o(x: Float, y: Float) = Offset(x * s, y * s)

    /** Nel monocromatico la parte [i] diventa un "buco" (per simboli sopra altri simboli). */
    fun knock(i: Ink): Ink = if (mode == ArtMode.Mono) Ink(SolidColor(Color.Black), BlendMode.Clear) else i

    /** Testo centrato in ([cx],[cy]); [sz] è l'altezza del carattere in frazioni del lato. */
    fun text(t: String, cx: Float, cy: Float, sz: Float, i: Ink) {
        val color = (i.brush as? SolidColor)?.value ?: Color.White
        val paint = AndroidPaint(AndroidPaint.ANTI_ALIAS_FLAG or AndroidPaint.SUBPIXEL_TEXT_FLAG).apply {
            typeface = this@ArtScope.typeface
            textSize = sz * s
            textAlign = AndroidPaint.Align.CENTER
            this.color = color.toArgb()
            if (i.blend == BlendMode.Clear) xfermode = PorterDuffXfermode(PorterDuff.Mode.CLEAR)
        }
        val fm = paint.fontMetrics
        drawIntoCanvas { it.nativeCanvas.drawText(t, cx * s, cy * s - (fm.ascent + fm.descent) / 2f, paint) }
    }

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

    /** Disegna [block] rimpicciolito di [k] attorno a ([cx],[cy]) e spostato in ([tx],[ty]). */
    fun zoom(k: Float, cx: Float = 0.5f, cy: Float = 0.5f, tx: Float = cx, ty: Float = cy, block: () -> Unit) {
        val dx = (tx - cx) * s
        val dy = (ty - cy) * s
        val pivot = o(cx, cy)
        withTransform({
            translate(dx, dy)
            scale(k, k, pivot)
        }) { block() }
    }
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
    /** Arco di cerchio (gradi, 0 = destra, in senso orario) collegato al punto corrente. */
    fun a(cx: Float, cy: Float, r: Float, start: Float, sweep: Float) =
        path.arcTo(Rect(x(cx - r), y(cy - r), x(cx + r), y(cy + r)), start, sweep, false)
}

/**
 * Disegna l'icona [art] in una bitmap quadrata (senza maschera), con la profondità delle icone "di vetro":
 * fondo illuminato dall'alto, simbolo in rilievo (bordo superiore lucido, inferiore in ombra)
 * e un'ombra morbida sotto il simbolo.
 */
fun renderArt(art: AppArt, size: Int, style: IconStyle, tint: Int, typeface: Typeface? = null): Bitmap {
    val mode = when (style) {
        IconStyle.Default -> ArtMode.Full
        IconStyle.Dark -> ArtMode.Dark
        IconStyle.Clear, IconStyle.Tinted -> ArtMode.Mono
    }
    val mono = if (style == IconStyle.Tinted) Color(tint) else Color.White.copy(alpha = 0.95f)
    val sz = Size(size.toFloat(), size.toFloat())

    // Simbolo su un livello a parte.
    val glyphImg = ImageBitmap(size, size)
    CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, Canvas(glyphImg), sz) {
        art.draw(ArtScope(this, mode, mono, art, typeface))
    }
    val glyph = glyphImg.asAndroidBitmap()
    val gc = AndroidCanvas(glyph)
    // Copia della forma del simbolo, prima di ritoccarlo (tutto in ARGB: più affidabile di ALPHA_8).
    val base = glyph.copy(Bitmap.Config.ARGB_8888, false)
    val k = size * 0.012f

    // Volume: leggermente più scuro in basso.
    if (mode != ArtMode.Mono) {
        gc.drawRect(0f, 0f, size.toFloat(), size.toFloat(), AndroidPaint().apply {
            shader = LinearGradient(0f, size * 0.25f, 0f, size.toFloat(), 0x00000000, 0x1F000000, Shader.TileMode.CLAMP)
            xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_ATOP)
        })
    }
    // Bordo superiore lucido e bordo inferiore in ombra.
    fun edge(dy: Float, color: Int) {
        val e = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val ec = AndroidCanvas(e)
        ec.drawBitmap(base, 0f, 0f, null)
        ec.drawBitmap(base, 0f, dy, AndroidPaint().apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_OUT) })
        gc.drawBitmap(e, 0f, 0f, AndroidPaint(AndroidPaint.ANTI_ALIAS_FLAG).apply {
            colorFilter = PorterDuffColorFilter(color, PorterDuff.Mode.SRC_IN)
            xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_ATOP)
        })
        e.recycle()
    }
    edge(k, if (mode == ArtMode.Mono) 0x99FFFFFF.toInt() else 0x8CFFFFFF.toInt())
    edge(-k, if (mode == ArtMode.Mono) 0x24000000 else 0x2E000000)

    val out = if (mode == ArtMode.Full) {
        val bgImg = ImageBitmap(size, size)
        CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, Canvas(bgImg), sz) {
            drawRect(art.bg?.invoke(size.toFloat()) ?: Brush.verticalGradient(listOf(art.top, art.bottom)))
            // Luce dall'alto a sinistra e leggera vignettatura in basso.
            drawRect(Brush.radialGradient(listOf(Color.White.copy(alpha = 0.26f), Color.Transparent), Offset(size * 0.28f, -size * 0.08f), size * 0.95f))
            drawRect(Brush.verticalGradient(0.55f to Color.Transparent, 1f to Color.Black.copy(alpha = 0.07f)))
        }
        bgImg.asAndroidBitmap()
    } else {
        Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    }
    val oc = AndroidCanvas(out)
    // Ombra morbida sotto il simbolo (non nel monocromatico, dove il vetro fa già da sé):
    // sfocatura ottenuta rimpicciolendo e ringrandendo la forma, che funziona ovunque.
    if (mode != ArtMode.Mono) {
        var small = base
        var n = size
        repeat(3) {
            n = maxOf(1, n / 2)
            val next = Bitmap.createScaledBitmap(small, n, n, true)
            if (small !== base) small.recycle()
            small = next
        }
        val dy = size * 0.022f
        oc.drawBitmap(
            small, null, RectF(0f, dy, size.toFloat(), size + dy),
            AndroidPaint(AndroidPaint.FILTER_BITMAP_FLAG).apply {
                colorFilter = PorterDuffColorFilter(if (mode == ArtMode.Full) 0x38000000 else 0x5E000000, PorterDuff.Mode.SRC_IN)
            },
        )
        small.recycle()
    }
    oc.drawBitmap(glyph, 0f, 0f, AndroidPaint(AndroidPaint.FILTER_BITMAP_FLAG))
    base.recycle()
    if (out !== glyph) glyph.recycle()
    return out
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

    val Contacts = AppArt("Contatti", Color(0xFFEDEBE6), Color(0xFFC9C5BD), Color(0xFFC7C7CC)) {
        // Rubrica: tondo grigio con la persona e le linguette colorate sul bordo destro.
        rect(ink(0xFFFF9F0A, 0.45f), 0.86f, 0.16f, 1.02f, 0.37f, 0.03f)
        rect(ink(0xFF34C759, 0.6f), 0.86f, 0.395f, 1.02f, 0.605f, 0.03f)
        rect(ink(0xFF0A84FF, 0.75f), 0.86f, 0.63f, 1.02f, 0.84f, 0.03f)
        circle(grad(0xFFB4B4BA, 0xFF8A8A90, 0.2f, 0.8f, 0.9f), 0.45f, 0.5f, 0.3f)
        val person = knock(ink(Color.White, 1f, Color(0xFFE5E5EA)))
        circle(person, 0.45f, 0.41f, 0.105f)
        val shoulders = Path().apply { addOval(androidx.compose.ui.geometry.Rect(o(0.245f, 0.62f), Size(0.41f * s, 0.34f * s))) }
        val disc = Path().apply { addOval(androidx.compose.ui.geometry.Rect(o(0.15f, 0.2f), Size(0.6f * s, 0.6f * s))) }
        fill(person, Path.combine(androidx.compose.ui.graphics.PathOperation.Intersect, shoulders, disc))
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

    val Camera = AppArt("Fotocamera", Color(0xFFF4F4F7), Color(0xFFB6B6BE), Color(0xFFD1D1D6)) {
        // Un grande obiettivo, come le fotocamere di oggi.
        circle(grad(0xFFE3E3E8, 0xFF85858D, 0.16f, 0.84f, 0.55f), 0.5f, 0.5f, 0.345f)
        circle(cut(0xFF1A1A1E, 0xFF2C2C2E), 0.5f, 0.5f, 0.29f)
        circle(Ink(Brush.radialGradient(listOf(Color(0xFF3A4270), Color(0xFF15172A), Color(0xFF050507)), o(0.46f, 0.45f), 0.25f * s)).let { if (mode == ArtMode.Mono) fg(0.75f) else it }, 0.5f, 0.5f, 0.235f)
        circle(cut(0xFF0C0C10), 0.5f, 0.5f, 0.1f)
        if (mode != ArtMode.Mono) {
            drawCircle(Brush.radialGradient(listOf(Color(0xFFA8C0FF).copy(alpha = 0.95f), Color(0xFF6E7BFF).copy(alpha = 0.35f), Color.Transparent), o(0.42f, 0.41f), 0.12f * s), 0.12f * s, o(0.42f, 0.41f))
            drawCircle(Brush.radialGradient(listOf(Color(0xFFB07CFF).copy(alpha = 0.55f), Color.Transparent), o(0.6f, 0.61f), 0.07f * s), 0.07f * s, o(0.6f, 0.61f))
        }
        circle(ink(Color.White, 0.9f), 0.405f, 0.395f, 0.03f)
        circle(ink(Color.White, 0.5f), 0.61f, 0.62f, 0.014f)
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

    /** Album fotografico (es. Google Foto): paesaggio in una cornice, diverso dal fiore di Galleria. */
    val Album = AppArt("Album", Color(0xFF6CCBFF), Color(0xFF1677F2), Color(0xFF64B5FF)) {
        val i = fg()
        rect(i, 0.2f, 0.22f, 0.8f, 0.78f, 0.12f, stroke = 0.055f)
        circle(ink(0xFFFFE680, 0.7f, 0xFFFFD60A), 0.625f, 0.385f, 0.058f)
        fill(i, path { m(0.27f, 0.69f); l(0.43f, 0.47f); l(0.53f, 0.6f); l(0.6f, 0.52f); l(0.73f, 0.69f); z() })
    }

    val Music = AppArt("Musica", Color(0xFFFFFFFF), Color(0xFFEFEFF2), Color(0xFFFF4F6B)) {
        val i = ink(0xFF1C1C1E, 1f, 0xFFFF4F6B)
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

    val Settings = AppArt("Impostazioni", Color(0xFFDCDCE0), Color(0xFF94949B), Color(0xFFAEAEB2)) {
        // Ingranaggio doppio: corona esterna a denti fitti e ruota interna.
        val gear = grad(0xFF56565C, 0xFF2E2E33, 0.15f, 0.85f).let { if (mode == ArtMode.Dark) ink(0xFFAEAEB2) else it }
        for (k in 0 until 36) turn(k * 10f) { rect(gear, 0.483f, 0.145f, 0.517f, 0.2f, 0.006f) }
        circle(gear, 0.5f, 0.5f, 0.31f)
        val hole = cut(0xFFC4C4CA, 0xFF1C1C1E)
        circle(hole, 0.5f, 0.5f, 0.245f)
        for (k in 0 until 12) turn(k * 30f + 15f) { rect(gear, 0.477f, 0.29f, 0.523f, 0.34f, 0.008f) }
        circle(gear, 0.5f, 0.5f, 0.17f)
        circle(hole, 0.5f, 0.5f, 0.105f)
        for (k in 0 until 3) turn(k * 120f) { line(gear, 0.5f, 0.5f, 0.5f, 0.38f, 0.04f, StrokeCap.Butt) }
        circle(gear, 0.5f, 0.5f, 0.05f)
    }

    val Clock = AppArt("Orologio", Color(0xFF2E2E32), Color(0xFF000000), Color.White, keepDark = true) {
        circle(ink(Color.White, 0.95f), 0.5f, 0.5f, 0.4f)
        val dark = cut(0xFF1C1C1E)
        for (k in 0 until 60) turn(k * 6f) {
            line(dark, 0.5f, 0.115f, 0.5f, if (k % 5 == 0) 0.155f else 0.135f, if (k % 5 == 0) 0.014f else 0.006f, StrokeCap.Butt)
        }
        for (n in 1..12) {
            val a = Math.toRadians(n * 30.0 - 90.0)
            text("$n", 0.5f + 0.285f * cos(a).toFloat(), 0.5f + 0.285f * sin(a).toFloat(), 0.088f, dark)
        }
        turn(304.5f) { line(dark, 0.5f, 0.5f, 0.5f, 0.33f, 0.038f) }
        turn(54f) { line(dark, 0.5f, 0.5f, 0.5f, 0.17f, 0.028f) }
        val orange = cut(0xFFFF9500)
        turn(186f) { line(orange, 0.5f, 0.58f, 0.5f, 0.16f, 0.012f) }
        circle(orange, 0.5f, 0.5f, 0.026f)
        circle(ink(Color.White, 0.95f), 0.5f, 0.5f, 0.009f)
    }

    val Weather = AppArt("Meteo", Color(0xFF5DBDFB), Color(0xFF1A66D6), Color.White) {
        // Sole in alto a destra, nuvola davanti.
        circle(grad(0xFFFFE860, 0xFFFFAE00, 0.22f, 0.5f, 0.6f), 0.645f, 0.36f, 0.14f)
        val c = fg()
        circle(c, 0.36f, 0.615f, 0.12f)
        circle(c, 0.505f, 0.535f, 0.158f)
        circle(c, 0.645f, 0.635f, 0.1f)
        rect(c, 0.24f, 0.615f, 0.745f, 0.735f, 0.06f)
    }

    val Notes = AppArt("Note", Color(0xFFFFFFFF), Color(0xFFF2F2F2), Color(0xFFFFD60A)) {
        rect(grad(0xFFFFDB52, 0xFFFFC107, 0f, 0.3f, 0.95f), 0f, 0f, 1f, 0.30f)
        for (k in 0..13) circle(ink(0xFFC7C7CC, 0.45f, 0xFF48484A), 0.045f + k * 0.07f, 0.345f, 0.011f)
        for (y in floatArrayOf(0.50f, 0.645f, 0.79f)) line(ink(0xFFD5D5DA, 0.45f, 0xFF48484A), 0.09f, y, 0.91f, y, 0.017f, StrokeCap.Butt)
    }

    val Calculator = AppArt("Calcolatrice", Color(0xFFEAEAEE), Color(0xFFADADB4), Color.White) {
        // Il dispositivo: schermo in alto e tastierino con la colonna delle operazioni arancione.
        rect(grad(0xFF3A3A3F, 0xFF1C1C1F, 0.15f, 0.85f).let { if (mode == ArtMode.Dark) ink(0xFF48484A, 1f, 0xFF48484A) else it }, 0.245f, 0.14f, 0.755f, 0.86f, 0.085f)
        rect(cut(0xFF9A9AA0, 0xFF8E8E93), 0.305f, 0.2f, 0.695f, 0.33f, 0.03f)
        val xs = floatArrayOf(0.335f, 0.445f, 0.555f, 0.665f)
        val ys = floatArrayOf(0.43f, 0.53f, 0.63f, 0.74f)
        for (r in ys.indices) for (cc in xs.indices) {
            circle(cut(if (cc == 3) 0xFFFF9F0A else if (r == 0 && cc < 3) 0xFF8E8E93 else 0xFFD1D1D6), xs[cc], ys[r], 0.037f)
        }
    }

    val Files = AppArt("File", Color(0xFFFFFFFF), Color(0xFFF1F1F5), Color(0xFF64B5FF)) {
        val back = ink(0xFF0A6AD8, 0.5f)
        rect(back, 0.17f, 0.265f, 0.46f, 0.40f, 0.045f)
        rect(back, 0.17f, 0.31f, 0.83f, 0.70f, 0.06f)
        rect(grad(0xFF5CCBFF, 0xFF0A84FF, 0.40f, 0.76f), 0.17f, 0.395f, 0.83f, 0.755f, 0.06f)
    }

    val Compass = AppArt("Bussola", Color(0xFF3A3A3F), Color(0xFF0A0A0C), Color.White, keepDark = true) {
        circle(ink(0xFF1C1C1E, 0.25f), 0.5f, 0.5f, 0.4f)
        for (k in 0 until 72) turn(k * 5f) {
            line(ink(Color.White, 0.7f), 0.5f, 0.115f, 0.5f, if (k % 6 == 0) 0.175f else 0.15f, if (k % 6 == 0) 0.014f else 0.006f, StrokeCap.Butt)
        }
        val t = ink(Color.White, 0.95f)
        line(ink(Color.White, 0.35f), 0.5f, 0.37f, 0.5f, 0.63f, 0.006f)
        line(ink(Color.White, 0.35f), 0.37f, 0.5f, 0.63f, 0.5f, 0.006f)
        text("N", 0.5f, 0.265f, 0.085f, t)
        text("E", 0.735f, 0.5f, 0.085f, t)
        text("S", 0.5f, 0.735f, 0.085f, t)
        text("O", 0.265f, 0.5f, 0.085f, t)
        turn(40f) {
            fill(ink(0xFFFF3B30), path { m(0.5f, 0.355f); l(0.528f, 0.5f); l(0.472f, 0.5f); z() })
            fill(ink(Color.White, 0.85f), path { m(0.5f, 0.645f); l(0.528f, 0.5f); l(0.472f, 0.5f); z() })
        }
        circle(ink(0xFF1C1C1E, 0.25f), 0.5f, 0.5f, 0.014f)
        fill(ink(0xFFFF3B30), path { m(0.5f, 0.07f); l(0.535f, 0.125f); l(0.465f, 0.125f); z() })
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

    val Maps = AppArt("Mappe", Color(0xFFF8F4EA), Color(0xFFEAE3D1), Color(0xFF8FD3FF)) {
        // Parco in alto a sinistra e acqua in basso a destra.
        fill(ink(0xFF9ED987, 0.3f), path { m(0f, 0f); l(0.5f, 0f); c(0.44f, 0.19f, 0.27f, 0.33f, 0f, 0.4f); z() })
        fill(ink(0xFF86CAF6, 0.3f), path { m(1f, 0.6f); c(0.8f, 0.64f, 0.67f, 0.79f, 0.63f, 1f); l(1f, 1f); z() })
        // Strade bianche.
        val road = ink(Color.White, 0.5f, Color(0xFF6E6E74))
        stroke(road, path { m(-0.05f, 0.74f); q(0.42f, 0.6f, 1.05f, 0.52f) }, 0.05f)
        stroke(road, path { m(0.3f, -0.05f); q(0.37f, 0.45f, 0.18f, 1.05f) }, 0.045f)
        // Superstrada gialla con il bordo più scuro.
        val hw = path { m(0.4f, 1.06f); c(0.52f, 0.66f, 0.7f, 0.42f, 1.06f, 0.17f) }
        stroke(ink(0xFFE2A925, 0.75f, 0xFFB8861C), hw, 0.105f)
        stroke(ink(0xFFFFD660, 0.75f, 0xFFF2C14E), hw, 0.075f)
        // Posizione attuale: disco blu con la freccia di navigazione.
        val cx = 0.655f; val cy = 0.355f
        circle(cut(0xFFFFFFFF), cx, cy, 0.16f)
        circle(grad(0xFF3D9BFF, 0xFF0A63E8, cy - 0.13f, cy + 0.13f), cx, cy, 0.13f)
        val k = 0.075f
        turn(45f, cx, cy) {
            fill(cut(0xFFFFFFFF), path { m(cx, cy - k); l(cx + 0.74f * k, cy + 0.86f * k); l(cx, cy + 0.42f * k); l(cx - 0.74f * k, cy + 0.86f * k); z() })
        }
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
            grad(0xFFFF7193, 0xFFFF2D55, 0.17f, 0.53f),
            path(0.44f, 0.17f, 0.42f, 0.37f) {
                m(0.5f, 0.98f); c(0.2f, 0.76f, 0f, 0.54f, 0f, 0.3f); c(0f, 0.12f, 0.14f, 0f, 0.29f, 0f)
                c(0.39f, 0f, 0.46f, 0.05f, 0.5f, 0.14f); c(0.54f, 0.05f, 0.61f, 0f, 0.71f, 0f)
                c(0.86f, 0f, 1f, 0.12f, 1f, 0.3f); c(1f, 0.54f, 0.8f, 0.76f, 0.5f, 0.98f); z()
            },
        )
    }

    val SmartHome = AppArt("Casa", Color(0xFFFFFFFF), Color(0xFFF1F1F4), Color(0xFFFF9F0A)) {
        val i = grad(0xFFFFB640, 0xFFFF7A00, 0.2f, 0.8f)
        val house = path { m(0.5f, 0.2f); l(0.82f, 0.47f); l(0.74f, 0.47f); l(0.74f, 0.78f); l(0.26f, 0.78f); l(0.26f, 0.47f); l(0.18f, 0.47f); z() }
        fill(i, house); stroke(i, house, 0.05f)
        rect(cut(0xFFFFE07A, 0xFF1C1C1E), 0.43f, 0.55f, 0.57f, 0.70f, 0.03f)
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
    // App di terze parti più usate: simbolo semplice nello stesso stile delle altre icone.
    val WhatsApp = AppArt("WhatsApp", Color(0xFF62F088), Color(0xFF1DB64C), Color(0xFF3BE07A)) {
        val i = fg()
        // Fumetto tondo con la punta in basso a sinistra.
        val cx = 0.505f; val cy = 0.485f; val r = 0.262f
        val a0 = Math.toRadians(162.0)
        stroke(i, path {
            m(cx + r * cos(a0).toFloat(), cy + r * sin(a0).toFloat())
            a(cx, cy, r, 162f, 316f)
            l(0.212f, 0.792f)
            z()
        }, 0.05f)
        // Cornetta al centro del fumetto.
        zoom(0.5f, 0.503f, 0.497f, cx, cy) {
            turn(-6f) {
                arc(i, 0.71f, 0.29f, 0.42f, 90f, 90f, 0.175f)
                rect(i, 0.2f, 0.19f, 0.44f, 0.385f, 0.08f)
                rect(i, 0.615f, 0.56f, 0.81f, 0.8f, 0.08f)
            }
        }
    }

    private fun sunsetBrush(s: Float) = Brush.radialGradient(
        0f to Color(0xFFFDF497), 0.05f to Color(0xFFFDF497), 0.45f to Color(0xFFFD5949),
        0.6f to Color(0xFFD6249F), 0.9f to Color(0xFF285AEB),
        center = Offset(0.3f * s, 1.07f * s), radius = 1.28f * s,
    )

    val Instagram = AppArt(
        "Instagram", Color(0xFF8A3AB9), Color(0xFFFD8D32), Color(0xFFE1306C), bg = { sunsetBrush(it) },
    ) {
        // Nello stile Scuro il simbolo prende i colori del tramonto.
        val i = if (mode == ArtMode.Dark) Ink(sunsetBrush(s)) else fg()
        rect(i, 0.235f, 0.235f, 0.765f, 0.765f, 0.155f, stroke = 0.062f)
        circle(i, 0.5f, 0.5f, 0.127f, stroke = 0.062f)
        circle(i, 0.652f, 0.348f, 0.038f)
    }

    val all: List<AppArt> by lazy {
        listOf(
            Phone, Messages, Contacts, VideoCall, Mail, Camera, Photos, Album, Music, Video, Recorder, Radio,
            Settings, Clock, Weather, Notes, Calculator, Files, Compass, Browser, Maps, Store, Downloads,
            Security, Scanner, ScreenRecorder, Themes, Remote, Feedback, Cleaner, Health, SmartHome, Wallet,
            Reminders, Books, WhatsApp, Instagram,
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
            add(Photos, "com.miui.gallery", "com.android.gallery3d")
            add(Album, "com.google.android.apps.photos")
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
            add(WhatsApp, "com.whatsapp")
            add(Instagram, "com.instagram.android")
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
