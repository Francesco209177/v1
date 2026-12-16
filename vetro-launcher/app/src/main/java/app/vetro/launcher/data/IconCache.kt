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

    /**
     * Stile scuro: il simbolo con i suoi colori sul vetro fumé che disegna la UI. Un simbolo bianco
     * prende il colore dell'app; le parti scure sul bordo del simbolo (che sul nero sparirebbero)
     * vengono schiarite, quelle scure interne (occhi, dettagli) restano. Le immagini restano immagini.
     */
    private fun drawDark(c: Canvas, d: Drawable, size: Int) {
        val n = size
        val fg = (d as? AdaptiveIconDrawable)?.foreground
        val layer = when {
            fg != null -> layerPixels(fg, n)
            d !is AdaptiveIconDrawable && !isFullBleed(d) -> legacyPixels(d, n)
            else -> null
        }
        val px: IntArray; val alpha: FloatArray; val bg: Int
        if (layer != null && solidShare(layer) < 0.5f) {
            px = layer
            alpha = FloatArray(n * n) { Color.alpha(px[it]) / 255f }
            bg = if (d is AdaptiveIconDrawable) layerColor(d.background) else meanOpaque(px)
        } else {
            val g = analyze(d, n)
            if (g.picture) { drawPicture(c, g.px, n); return }
            px = g.px; alpha = g.alpha; bg = g.bg
        }
        val out = darkGlyph(px, alpha, n, bg)
        if (visibleShare(out) < 0.012f) {
            // Non si vedrebbe quasi nulla: meglio l'icona originale che un riquadro vuoto.
            val full = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888)
            drawDefault(Canvas(full), d, n)
            val all = IntArray(n * n)
            full.getPixels(all, 0, n, 0, 0, n, n)
            full.recycle()
            drawPicture(c, all, n)
            return
        }
        val glyph = Bitmap.createBitmap(out, n, n, Bitmap.Config.ARGB_8888)
        c.drawBitmap(glyph, 0f, 0f, Paint(Paint.FILTER_BITMAP_FLAG))
        glyph.recycle()
    }

    /** Colora il simbolo per lo stile scuro (vedi [drawDark]). */
    private fun darkGlyph(px: IntArray, alpha: FloatArray, n: Int, bg: Int): IntArray {
        val acc = brightAccent(bg)
        val hsv = FloatArray(3)
        var total = 0; var white = 0; var colorful = 0
        for (i in px.indices) {
            if (alpha[i] < 0.5f) continue
            val p = px[i]
            Color.colorToHSV(p, hsv)
            val l = lumaOf(p)
            total++
            if (hsv[1] < 0.25f && l > 0.6f) white++
            if (hsv[1] > 0.3f && l > 0.2f) colorful++
        }
        // Simbolo tutto bianco (o quasi) su fondo colorato: prende il colore dell'app.
        val flat = total > 0 && white >= total * 0.55f && colorful < total * 0.08f
        val outside = if (flat) null else exterior(px, alpha, n)
        return IntArray(n * n) { i ->
            val a = alpha[i]
            if (a < 0.004f) return@IntArray 0
            val p = px[i]
            val col = when {
                flat -> acc
                outside!![i] -> {
                    val k = smooth(0.32f, 0.1f, lumaOf(p)) * smooth(0.45f, 0.8f, a)
                    if (k > 0f) mix(p, acc, k) else p
                }
                else -> p
            }
            ((a * 0.97f * 255f).toInt().coerceIn(0, 255) shl 24) or (col and 0x00FFFFFF)
        }
    }

    /**
     * Pixel "esterni": raggiungibili dal bordo passando solo per parti trasparenti o scure.
     * Una parte scura esterna è un contorno o un simbolo scuro; una interna è un dettaglio.
     */
    private fun exterior(px: IntArray, alpha: FloatArray, n: Int): BooleanArray {
        val pass = BooleanArray(n * n) { alpha[it] < 0.5f || lumaOf(px[it]) < 0.22f }
        val seen = BooleanArray(n * n)
        val queue = IntArray(n * n)
        var head = 0; var tail = 0
        fun visit(j: Int) { if (pass[j] && !seen[j]) { seen[j] = true; queue[tail++] = j } }
        for (k in 0 until n) { visit(k); visit((n - 1) * n + k); visit(k * n); visit(k * n + n - 1) }
        while (head < tail) {
            val i = queue[head++]
            val x = i % n; val y = i / n
            if (x > 0) visit(i - 1)
            if (x < n - 1) visit(i + 1)
            if (y > 0) visit(i - n)
            if (y < n - 1) visit(i + n)
        }
        return seen
    }

    /** Un'immagine piena (giochi, foto): resta com'è, appena attenuata se è molto chiara. */
    private fun drawPicture(c: Canvas, px: IntArray, n: Int) {
        var sum = 0f; var count = 0
        for (p in px) if (Color.alpha(p) > 128) { sum += lumaOf(p); count++ }
        val dim = if (count == 0) 0f else ((sum / count - 0.5f) * 0.6f).coerceIn(0f, 0.22f)
        val bmp = Bitmap.createBitmap(px, n, n, Bitmap.Config.ARGB_8888)
        c.drawBitmap(bmp, 0f, 0f, Paint(Paint.FILTER_BITMAP_FLAG).apply {
            if (dim > 0f) colorFilter = PorterDuffColorFilter(Color.argb((dim * 255).toInt(), 0, 0, 0), PorterDuff.Mode.SRC_ATOP)
        })
        bmp.recycle()
    }

    /** Il livello di un'icona adattiva, ritagliato alla parte visibile. */
    private fun layerPixels(layer: Drawable, n: Int): IntArray {
        val b = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888)
        layer.drawLayer(Canvas(b), n)
        val px = IntArray(n * n)
        b.getPixels(px, 0, n, 0, 0, n, n)
        b.recycle()
        return px
    }

    /** Un'icona vecchio stile con fondo trasparente, con il margine abituale. */
    private fun legacyPixels(d: Drawable, n: Int): IntArray {
        val b = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888)
        val pad = (n * 0.16f).toInt()
        d.setBounds(pad, pad, n - pad, n - pad)
        d.draw(Canvas(b))
        val px = IntArray(n * n)
        b.getPixels(px, 0, n, 0, 0, n, n)
        b.recycle()
        return px
    }

    /** Quota di pixel pieni: oltre metà il "simbolo" è in realtà un'immagine o una lastra. */
    private fun solidShare(px: IntArray): Float = px.count { Color.alpha(it) > 230 } / px.size.toFloat()

    /** Quota di pixel che si vedono davvero sul vetro scuro. */
    private fun visibleShare(px: IntArray): Float = px.count { Color.alpha(it) > 127 && lumaOf(it) > 0.18f } / px.size.toFloat()

    /** Colore medio dei pixel pieni. */
    private fun meanOpaque(px: IntArray): Int {
        var r = 0L; var g = 0L; var b = 0L; var k = 0L
        for (p in px) if (Color.alpha(p) > 200) { r += Color.red(p); g += Color.green(p); b += Color.blue(p); k++ }
        return if (k == 0L) Color.WHITE else Color.rgb((r / k).toInt(), (g / k).toInt(), (b / k).toInt())
    }

    private fun lumaOf(p: Int) = luma(Color.red(p) / 255f, Color.green(p) / 255f, Color.blue(p) / 255f)

    private fun mix(a: Int, b: Int, t: Float): Int = Color.rgb(
        (Color.red(a) + (Color.red(b) - Color.red(a)) * t).toInt(),
        (Color.green(a) + (Color.green(b) - Color.green(a)) * t).toInt(),
        (Color.blue(a) + (Color.blue(b) - Color.blue(a)) * t).toInt(),
    )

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

    private fun drawContrastGlyph(c: Canvas, d: Drawable, size: Int, color: Int) {
        val g = analyze(d, size)
        if (!g.picture) {
            // I dettagli scuri racchiusi nel simbolo (occhi, scritte) diventano trasparenti, così si leggono.
            val outside = exterior(g.px, g.alpha, size)
            for (i in g.alpha.indices) {
                if (!outside[i] && g.alpha[i] > 0.5f) {
                    g.alpha[i] *= 0.3f + 0.7f * smooth(0.1f, 0.3f, lumaOf(g.px[i]))
                }
            }
        }
        drawAlpha(c, g.alpha, size, color)
    }

    /** Colore medio di un livello dell'icona (lo sfondo, per le icone adattive). */
    private fun layerColor(bg: Drawable?): Int = when (bg) {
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

    /** Il colore dell'app, chiaro abbastanza da leggersi sul nero (quasi bianco se è grigio). */
    private fun brightAccent(raw: Int): Int {
        val hsv = FloatArray(3)
        Color.colorToHSV(raw, hsv)
        if (hsv[1] < 0.15f) return 0xFFF2F2F2.toInt()
        hsv[2] = 1f
        var col = Color.HSVToColor(hsv)
        while (lumaOf(col) < 0.5f && hsv[1] > 0.25f) {
            hsv[1] -= 0.05f
            col = Color.HSVToColor(hsv)
        }
        return col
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
