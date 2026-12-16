package app.vetro.launcher.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PorterDuffColorFilter
import android.graphics.Shader
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.drawable.AdaptiveIconDrawable
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.util.LruCache
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.kyant.shapes.RoundedRectangle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Stile con cui disegnare le icone. [tint] è il colore ARGB per lo stile Tonalità. */
data class IconLook(val style: IconStyle, val tint: Int = 0, val themed: Boolean = true) {
    val id get() = (if (style == IconStyle.Tinted) "${style.id}$tint" else style.id) + if (themed) "+t" else ""
}

/** Rapporto raggio/lato della maschera "squircle" delle icone. */
const val ICON_CORNER_RATIO = 0.29f

/** Disegna le icone delle app ritagliate a squircle (angoli continui) e le tiene in cache. */
class IconCache(private val context: Context) {

    private val dpi = context.resources.displayMetrics.densityDpi
    private val lru = object : LruCache<String, ImageBitmap>(32 * 1024 * 1024) {
        override fun sizeOf(key: String, value: ImageBitmap) = value.width * value.height * 4
    }
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    private val dispatcher = Dispatchers.Default.limitedParallelism(2)
    private val masks = HashMap<Int, Bitmap>()
    /** Carattere per i numeri dentro le icone (Orologio, Bussola). */
    private val artFont by lazy { runCatching { context.resources.getFont(app.vetro.launcher.R.font.inter_medium) }.getOrNull() }

    fun peek(key: String, size: Int, look: IconLook): ImageBitmap? = lru.get("$key@$size#${look.id}")

    suspend fun get(app: AppInfo, size: Int, look: IconLook): ImageBitmap {
        peek(app.key, size, look)?.let { return it }
        return withContext(dispatcher) {
            val art = if (look.themed) IconArt.find(app.component) else null
            if (art != null) {
                val bmp = applyMask(renderArt(art, size, look.style, look.tint, artFont)).asImageBitmap()
                lru.put("${app.key}@$size#${look.id}", bmp)
                return@withContext bmp
            }
            val drawable = runCatching {
                if (app.isWork) app.activity.getBadgedIcon(dpi) else app.activity.getIcon(dpi)
            }.getOrNull() ?: context.packageManager.defaultActivityIcon
            val bmp = render(drawable, size, look).asImageBitmap()
            lru.put("${app.key}@$size#${look.id}", bmp)
            bmp
        }
    }

    /** Disegna un Drawable qualsiasi (es. icona di una scorciatoia) con la stessa maschera. */
    suspend fun renderDrawable(d: Drawable, size: Int, look: IconLook = IconLook(IconStyle.Default)): ImageBitmap =
        withContext(dispatcher) { render(d, size, look).asImageBitmap() }

    fun evictPackage(pkg: String) {
        lru.snapshot().keys.filter { it.startsWith("$pkg/") }.forEach { lru.remove(it) }
    }

    private fun render(d: Drawable, size: Int, look: IconLook): Bitmap {
        val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val c = Canvas(out)
        when (look.style) {
            IconStyle.Default -> drawDefault(c, d, size)
            IconStyle.Dark -> drawDark(c, d, size)
            IconStyle.Clear -> drawGlyph(c, d, size, Color.WHITE)
            IconStyle.Tinted -> drawGlyph(c, d, size, look.tint)
        }
        return applyMask(out)
    }

    /** Ritaglia la bitmap con la maschera squircle. */
    private fun applyMask(out: Bitmap): Bitmap {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
            xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN)
        }
        Canvas(out).drawBitmap(mask(out.width), 0f, 0f, paint)
        return out
    }

    /** Anteprima di un'icona ridisegnata (per le impostazioni). */
    suspend fun renderArtPreview(art: AppArt, size: Int, look: IconLook): ImageBitmap =
        withContext(dispatcher) { applyMask(renderArt(art, size, look.style, look.tint, artFont)).asImageBitmap() }

    private fun Drawable.drawLayer(c: Canvas, size: Int, filter: ColorFilter? = null) {
        val inset = size / 4
        val d = if (filter != null) mutate() else this
        d.colorFilter = filter
        d.setBounds(-inset, -inset, size + inset, size + inset)
        d.draw(c)
        if (filter != null) d.colorFilter = null
    }

    /** Stile scuro: solo il simbolo a colori; la UI ci mette dietro un vetro fumé. */
    private fun drawDark(c: Canvas, d: Drawable, size: Int) {
        if ((d is AdaptiveIconDrawable && opaqueForeground(d)) || (d !is AdaptiveIconDrawable && isFullBleed(d))) {
            // Icona "piena" (immagine fino ai bordi): simbolo colorato sul vetro scuro, oppure l'immagine scurita.
            val g = analyze(d, size)
            if (g.picture) {
                val bmp = Bitmap.createBitmap(g.px, size, size, Bitmap.Config.ARGB_8888)
                c.drawBitmap(bmp, 0f, 0f, Paint(Paint.FILTER_BITMAP_FLAG).apply {
                    colorFilter = PorterDuffColorFilter(0x38000000, PorterDuff.Mode.SRC_ATOP)
                })
                bmp.recycle()
            } else drawAlpha(c, g.alpha, size, accentOf(g.bg))
            return
        }
        if (d is AdaptiveIconDrawable) {
            val fg = d.foreground ?: return
            val filter = if (isLightGlyph(fg)) PorterDuffColorFilter(accent(d.background), PorterDuff.Mode.SRC_IN) else null
            fg.drawLayer(c, size, filter)
        } else {
            val pad = (size * 0.16f).toInt()
            d.setBounds(pad, pad, size - pad, size - pad)
            d.draw(c)
        }
    }

    /** Stili Vetro/Tonalità: solo il simbolo (bianco o colorato); il vetro lo disegna la UI. */
    private fun drawGlyph(c: Canvas, d: Drawable, size: Int, color: Int) {
        val mono = if (Build.VERSION.SDK_INT >= 33 && d is AdaptiveIconDrawable) d.monochrome else null
        if (mono != null) mono.drawLayer(c, size, PorterDuffColorFilter(color, PorterDuff.Mode.SRC_IN))
        else drawContrastGlyph(c, d, size, color)
    }

    /** Pixel dell'icona intera, quanto ogni punto si stacca dallo sfondo, e colore medio dello sfondo. */
    private class Glyph(val px: IntArray, val alpha: FloatArray, val picture: Boolean, val bg: Int)

    /**
     * Ricava il simbolo di un'icona qualsiasi: è ciò che si stacca dallo sfondo. Lo sfondo si stima
     * dai bordi (anche se è sfumato) e ciò che gli somiglia diventa trasparente, così non restano
     * riquadri pieni e slavati. Se quasi tutto si stacca, l'icona è un'immagine (giochi, foto).
     */
    private fun analyze(d: Drawable, n: Int): Glyph {
        val full = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888)
        drawDefault(Canvas(full), d, n)
        val px = IntArray(n * n)
        full.getPixels(px, 0, n, 0, 0, n, n)
        full.recycle()

        // Colore dello sfondo nei quattro angoli (mediana di due strisce lungo i bordi), poi interpolato.
        val m = maxOf(1, (n * 0.08f).toInt())
        val half = n / 2
        fun corner(left: Boolean, top: Boolean): FloatArray {
            val rs = ArrayList<Float>(); val gs = ArrayList<Float>(); val bs = ArrayList<Float>()
            val x0 = if (left) m else n - 1 - m
            val y0 = if (top) m else n - 1 - m
            fun add(x: Int, y: Int) {
                val p = px[y * n + x]
                rs += Color.red(p) / 255f; gs += Color.green(p) / 255f; bs += Color.blue(p) / 255f
            }
            for (k in 0 until maxOf(1, half - m)) {
                add(if (left) m + k else n - 1 - m - k, y0)
                add(x0, if (top) m + k else n - 1 - m - k)
            }
            rs.sort(); gs.sort(); bs.sort()
            return floatArrayOf(rs[rs.size / 2], gs[gs.size / 2], bs[bs.size / 2])
        }
        val tl = corner(true, true); val tr = corner(false, true)
        val bl = corner(true, false); val br = corner(false, false)

        val alpha = FloatArray(n * n)
        val bgc = FloatArray(3)
        var covered = 0
        for (y in 0 until n) {
            val v = y / (n - 1f)
            for (x in 0 until n) {
                val u = x / (n - 1f)
                val p = px[y * n + x]
                val r = Color.red(p) / 255f; val g = Color.green(p) / 255f; val b = Color.blue(p) / 255f
                for (ch in 0..2) {
                    val top = tl[ch] + (tr[ch] - tl[ch]) * u
                    val bot = bl[ch] + (br[ch] - bl[ch]) * u
                    bgc[ch] = top + (bot - top) * v
                }
                val dl = kotlin.math.abs(luma(r, g, b) - luma(bgc[0], bgc[1], bgc[2]))
                val dr = r - bgc[0]; val dg = g - bgc[1]; val db = b - bgc[2]
                val dist = kotlin.math.sqrt((dr * dr + dg * dg + db * db) / 3f)
                val a = smooth(0.07f, 0.28f, maxOf(dl, 0.7f * dist)) * (Color.alpha(p) / 255f)
                alpha[y * n + x] = a
                if (a > 0.5f) covered++
            }
        }
        val picture = covered > n * n * 0.5f
        if (picture) {
            // Immagine: si usa la luminosità (le parti chiare restano, quelle scure spariscono).
            for (i in 0 until n * n) {
                val p = px[i]
                val l = luma(Color.red(p) / 255f, Color.green(p) / 255f, Color.blue(p) / 255f)
                alpha[i] = smooth(0.18f, 0.9f, l) * 0.9f * (Color.alpha(p) / 255f)
            }
        }
        fun avg(ch: Int) = ((tl[ch] + tr[ch] + bl[ch] + br[ch]) / 4f * 255f).toInt()
        return Glyph(px, alpha, picture, Color.rgb(avg(0), avg(1), avg(2)))
    }

    private fun luma(r: Float, g: Float, b: Float) = 0.2126f * r + 0.7152f * g + 0.0722f * b

    private fun smooth(e0: Float, e1: Float, x: Float): Float {
        val t = ((x - e0) / (e1 - e0)).coerceIn(0f, 1f)
        return t * t * (3f - 2f * t)
    }

    /** Disegna il simbolo [alpha] in tinta unita [color]. */
    private fun drawAlpha(c: Canvas, alpha: FloatArray, n: Int, color: Int) {
        val rgb = color and 0x00FFFFFF
        val out = IntArray(n * n) { i -> ((alpha[i] * 0.95f * 255f).toInt().coerceIn(0, 255) shl 24) or rgb }
        val glyph = Bitmap.createBitmap(out, n, n, Bitmap.Config.ARGB_8888)
        c.drawBitmap(glyph, 0f, 0f, Paint(Paint.FILTER_BITMAP_FLAG))
        glyph.recycle()
    }

    private fun drawContrastGlyph(c: Canvas, d: Drawable, size: Int, color: Int) =
        drawAlpha(c, analyze(d, size).alpha, size, color)

    /** true se il primo piano dell'icona adattiva copre tutto (è un'immagine, non un simbolo). */
    private fun opaqueForeground(d: AdaptiveIconDrawable): Boolean {
        val fg = d.foreground ?: return false
        val n = 24
        val b = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888)
        fg.drawLayer(Canvas(b), n)
        var solid = 0
        for (y in 0 until n) for (x in 0 until n) if (Color.alpha(b.getPixel(x, y)) > 230) solid++
        b.recycle()
        return solid > n * n * 0.9f
    }

    /** true se il simbolo è chiaro e poco saturo (es. bianco su fondo colorato). */
    private fun isLightGlyph(fg: Drawable): Boolean {
        val n = 32
        val b = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888)
        fg.drawLayer(Canvas(b), n)
        val hsv = FloatArray(3)
        var count = 0; var sat = 0f; var v = 0f
        for (y in 0 until n) for (x in 0 until n) {
            val p = b.getPixel(x, y)
            if (Color.alpha(p) < 120) continue
            Color.colorToHSV(p, hsv)
            sat += hsv[1]; v += hsv[2]; count++
        }
        b.recycle()
        if (count < 20) return false
        return sat / count < 0.22f && v / count > 0.6f
    }

    /** Colore medio dello sfondo dell'icona, schiarito per stare bene sul nero. */
    private fun accent(bg: Drawable?): Int {
        val raw = when (bg) {
            null -> Color.WHITE
            is ColorDrawable -> bg.color
            else -> {
                val n = 8
                val b = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888)
                bg.drawLayer(Canvas(b), n)
                var r = 0; var g = 0; var bl = 0
                for (y in 0 until n) for (x in 0 until n) {
                    val p = b.getPixel(x, y); r += Color.red(p); g += Color.green(p); bl += Color.blue(p)
                }
                b.recycle()
                Color.rgb(r / (n * n), g / (n * n), bl / (n * n))
            }
        }
        return accentOf(raw)
    }

    /** Un colore schiarito per stare bene sul nero (bianco se è quasi grigio). */
    private fun accentOf(raw: Int): Int {
        val hsv = FloatArray(3)
        Color.colorToHSV(raw, hsv)
        if (hsv[1] < 0.15f) return Color.WHITE
        hsv[2] = hsv[2].coerceAtLeast(0.9f)
        return Color.HSVToColor(hsv)
    }

    private fun drawDefault(c: Canvas, d: Drawable, size: Int) {
        if (d is AdaptiveIconDrawable) {
            // I livelli adattivi sono il 150% della parte visibile: li allarghiamo del 25% per lato.
            val inset = size / 4
            d.background?.apply { setBounds(-inset, -inset, size + inset, size + inset); draw(c) }
            d.foreground?.apply { setBounds(-inset, -inset, size + inset, size + inset); draw(c) }
        } else if (isFullBleed(d)) {
            d.setBounds(0, 0, size, size)
            d.draw(c)
        } else {
            c.drawColor(Color.WHITE)
            val pad = (size * 0.14f).toInt()
            d.setBounds(pad, pad, size - pad, size - pad)
            d.draw(c)
        }
    }

    /** Icona bitmap già quadrata e piena fino ai bordi: non serve lo sfondo bianco. */
    private fun isFullBleed(d: Drawable): Boolean {
        val b = (d as? BitmapDrawable)?.bitmap ?: return false
        if (b.width < 8 || b.height < 8 || b.width != b.height) return false
        val m = b.width / 16
        val pts = listOf(m to m, b.width - 1 - m to m, m to b.height - 1 - m, b.width - 1 - m to b.height - 1 - m)
        return pts.all { (x, y) -> (b.getPixel(x, y) ushr 24) > 240 }
    }

    private fun mask(size: Int): Bitmap = synchronized(masks) {
        masks.getOrPut(size) {
            // ARGB e non ALPHA_8: una maschera ALPHA_8 con DST_IN non ritaglia (gli angoli restavano squadrati).
            val b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            Canvas(b).drawPath(squirclePath(size.toFloat()), Paint(Paint.ANTI_ALIAS_FLAG))
            b
        }
    }

    companion object {
        fun squirclePath(size: Float): Path {
            val outline = RoundedRectangle((size * ICON_CORNER_RATIO).dp)
                .createOutline(Size(size, size), LayoutDirection.Ltr, Density(1f))
            return when (outline) {
                is Outline.Generic -> outline.path.asAndroidPath()
                is Outline.Rounded -> Path().apply {
                    val r = size * ICON_CORNER_RATIO
                    addRoundRect(0f, 0f, size, size, r, r, Path.Direction.CW)
                }
                is Outline.Rectangle -> Path().apply { addRect(0f, 0f, size, size, Path.Direction.CW) }
            }
        }
    }
}
