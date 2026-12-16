package app.vetro.launcher.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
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
    suspend fun renderDrawable(d: Drawable, size: Int): ImageBitmap =
        withContext(dispatcher) { render(d, size, IconLook(IconStyle.Default)).asImageBitmap() }

    fun evictPackage(pkg: String) {
        lru.snapshot().keys.filter { it.startsWith("$pkg/") }.forEach { lru.remove(it) }
    }

    private fun render(d: Drawable, size: Int, look: IconLook): Bitmap {
        val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val c = Canvas(out)
        when (look.style) {
            IconStyle.Default -> drawDefault(c, d, size)
            IconStyle.Dark -> drawDark(c, d, size)
            IconStyle.Clear -> drawGlyph(c, d, size, Color.WHITE, whiten(Color.WHITE))
            IconStyle.Tinted -> drawGlyph(c, d, size, look.tint, whiten(look.tint))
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
    private fun drawGlyph(c: Canvas, d: Drawable, size: Int, color: Int, matrix: ColorFilter) {
        if (d is AdaptiveIconDrawable) {
            val mono = if (Build.VERSION.SDK_INT >= 33) d.monochrome else null
            if (mono != null) {
                mono.drawLayer(c, size, PorterDuffColorFilter(color, PorterDuff.Mode.SRC_IN))
            } else {
                d.foreground?.drawLayer(c, size, matrix)
            }
        } else {
            val pad = (size * 0.18f).toInt()
            val m = d.mutate()
            m.colorFilter = matrix
            m.setBounds(pad, pad, size - pad, size - pad)
            m.draw(c)
            m.colorFilter = null
        }
    }

    /** Porta i colori verso il bianco (o verso [tint]) mantenendo le sfumature. */
    private fun whiten(tint: Int): ColorFilter {
        val r = Color.red(tint) / 255f
        val g = Color.green(tint) / 255f
        val b = Color.blue(tint) / 255f
        val k = 0.45f
        fun row(t: Float) = floatArrayOf(t * k * 0.299f, t * k * 0.587f, t * k * 0.114f, 0f, t * 140f)
        return ColorMatrixColorFilter(
            ColorMatrix(row(r) + row(g) + row(b) + floatArrayOf(0f, 0f, 0f, 0.95f, 0f))
        )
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
