package app.vetro.launcher.ui

import android.app.WallpaperManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import java.io.File
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Immutable
class Blob(val color: Color, val x: Float, val y: Float, val r: Float)

/** Sfondo originale disegnato al volo (nessuna immagine da scaricare). */
@Immutable
class WallpaperPreset(val name: String, val draw: DrawScope.() -> Unit)

val WallpaperPresets = listOf(
    WallpaperPreset("Orbite") { orbits() },
    WallpaperPreset("Onda") {
        waves(
            listOf(Color(0xFF041A3D), Color(0xFF06345E), Color(0xFF0A5A78)),
            listOf(Color(0xFF1C6FD1), Color(0xFF17A6C4), Color(0xFF2B8DE8), Color(0xFF39D0D8), Color(0xFF0E4FA8)),
        )
    },
    WallpaperPreset("Perla") {
        waves(
            listOf(Color(0xFFB9B3A8), Color(0xFFD8D2C6), Color(0xFFEDE8DF)),
            listOf(Color(0xFFCFC8BB), Color(0xFFF4F0E8), Color(0xFFBDB6AA), Color(0xFFE6E0D5), Color(0xFFA9A397)),
        )
    },
    WallpaperPreset("Viola") { violet() },
    WallpaperPreset("Alba") {
        blobs(Color(0xFF0B1A3A), listOf(
            Blob(Color(0xFF6A5CFF), 0.2f, 0.15f, 0.62f), Blob(Color(0xFFFF4FA3), 0.95f, 0.5f, 0.55f),
            Blob(Color(0xFFFF8A3D), 0.1f, 0.95f, 0.6f)))
    },
    WallpaperPreset("Laguna") {
        blobs(Color(0xFF02283A), listOf(
            Blob(Color(0xFF19D3C5), 0.85f, 0.12f, 0.6f), Blob(Color(0xFF2F6BFF), 0.1f, 0.55f, 0.62f),
            Blob(Color(0xFF7CF2B8), 0.8f, 0.95f, 0.5f)))
    },
    WallpaperPreset("Notte") {
        blobs(Color(0xFF06060C), listOf(
            Blob(Color(0xFF5B2BD9), 0.15f, 0.25f, 0.58f), Blob(Color(0xFFC02E84), 0.9f, 0.7f, 0.52f),
            Blob(Color(0xFF14265E), 0.4f, 1.0f, 0.6f)))
    },
)

fun presetFor(spec: String): WallpaperPreset =
    WallpaperPresets.getOrElse(spec.substringAfter(':').toIntOrNull() ?: 0) { WallpaperPresets[0] }

fun DrawScope.drawPreset(p: WallpaperPreset) = p.draw(this)

private fun DrawScope.glow(color: Color, x: Float, y: Float, r: Float, alpha: Float = 0.9f) {
    val c = Offset(x * size.width, y * size.height)
    val rr = r * max(size.width, size.height)
    drawCircle(
        Brush.radialGradient(
            0f to color.copy(alpha = alpha), 0.5f to color.copy(alpha = alpha * 0.45f), 1f to color.copy(alpha = 0f),
            center = c, radius = rr,
        ),
        radius = rr, center = c,
    )
}

private fun DrawScope.blobs(base: Color, list: List<Blob>) {
    drawRect(base)
    for (b in list) glow(b.color, b.x, b.y, b.r, 0.95f)
    drawRect(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.18f))))
}

/** Sfera di vetro: corpo quasi trasparente, bordo luminoso e un riflesso. */
private fun DrawScope.sphere(cx: Float, cy: Float, r: Float, tint: Color, rim: Color = Color(0xFFBFD7FF)) {
    val c = Offset(cx, cy)
    drawCircle(
        Brush.radialGradient(
            0f to tint.copy(alpha = 0.10f), 0.7f to tint.copy(alpha = 0.32f),
            0.94f to tint.copy(alpha = 0.62f), 1f to rim.copy(alpha = 0.35f),
            center = Offset(cx - r * 0.12f, cy - r * 0.12f), radius = r * 1.02f,
        ),
        radius = r, center = c,
    )
    drawCircle(
        Brush.sweepGradient(
            listOf(rim.copy(alpha = 0.55f), Color.Transparent, rim.copy(alpha = 0.18f), Color.Transparent, rim.copy(alpha = 0.55f)),
            center = c,
        ),
        radius = r, center = c, style = Stroke(width = r * 0.012f),
    )
    drawArc(
        Color.White.copy(alpha = 0.28f), startAngle = 195f, sweepAngle = 70f, useCenter = false,
        topLeft = Offset(cx - r * 0.9f, cy - r * 0.9f), size = Size(r * 1.8f, r * 1.8f),
        style = Stroke(width = r * 0.025f, cap = StrokeCap.Round),
    )
}

/** "Orbite": blu notte, un bagliore caldo al centro e grandi sfere di vetro. */
private fun DrawScope.orbits() {
    val w = size.width
    val h = size.height
    drawRect(Brush.verticalGradient(listOf(Color(0xFF0B1030), Color(0xFF15123A), Color(0xFF0A0F2A))))
    glow(Color(0xFF5B45D6), 0.05f, 0.22f, 0.55f, 0.8f)
    glow(Color(0xFF2E6BFF), 1.0f, 0.78f, 0.5f, 0.7f)
    val gc = Offset(w * 0.5f, h * 0.56f)
    withTransform({ scale(0.5f, 1.3f, gc) }) {
        drawCircle(
            Brush.radialGradient(
                0f to Color(0xFFFFD2A6), 0.3f to Color(0xFFF2A06A).copy(alpha = 0.85f),
                0.65f to Color(0xFFB0607A).copy(alpha = 0.35f), 1f to Color.Transparent,
                center = gc, radius = h * 0.42f,
            ),
            radius = h * 0.42f, center = gc,
        )
    }
    sphere(w * 1.1f, h * 0.36f, w * 0.64f, Color(0xFF1D3A8F))
    sphere(-w * 0.2f, h * 0.78f, w * 0.62f, Color(0xFF3A2A92), Color(0xFFD9C8FF))
    sphere(w * 0.92f, h * 1.04f, w * 0.4f, Color(0xFF1C4DA6))
    sphere(w * 0.12f, h * 0.06f, w * 0.3f, Color(0xFF2A2F80), Color(0xFFCBB8FF))
    drawRect(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.12f), Color.Transparent, Color.Black.copy(alpha = 0.25f))))
}

/** "Viola": sfere di vetro su un viola profondo. */
private fun DrawScope.violet() {
    val w = size.width
    val h = size.height
    drawRect(Brush.verticalGradient(listOf(Color(0xFF1B1546), Color(0xFF120E33), Color(0xFF0B0A22))))
    glow(Color(0xFF8A6CFF), 0.85f, 0.1f, 0.45f, 0.55f)
    glow(Color(0xFF4A3BC9), 0.1f, 0.6f, 0.5f, 0.6f)
    sphere(w * 0.05f, h * 0.2f, w * 0.55f, Color(0xFF4B3FB0), Color(0xFFD9CCFF))
    sphere(w * 1.0f, h * 0.55f, w * 0.6f, Color(0xFF3B3399), Color(0xFFD9CCFF))
    sphere(w * 0.3f, h * 1.05f, w * 0.5f, Color(0xFF3F35A8), Color(0xFFD9CCFF))
    drawRect(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.22f))))
}

/** Onde morbide sovrapposte, con un filo di luce sulla cresta. */
private fun DrawScope.waves(base: List<Color>, bands: List<Color>) {
    val w = size.width
    val h = size.height
    drawRect(Brush.verticalGradient(base))
    bands.forEachIndexed { i, col ->
        val y0 = h * (0.18f + i * 0.17f)
        val amp = h * (0.07f + (i % 2) * 0.03f)
        val path = Path().apply {
            moveTo(-w * 0.1f, y0 + amp)
            cubicTo(w * 0.25f, y0 - amp * 1.6f, w * 0.55f, y0 + amp * 1.8f, w * 1.1f, y0 - amp * 0.6f)
            lineTo(w * 1.1f, h * 1.1f)
            lineTo(-w * 0.1f, h * 1.1f)
            close()
        }
        drawPath(path, Brush.verticalGradient(listOf(col.copy(alpha = 0.85f), col.copy(alpha = 0.35f)), startY = y0 - amp, endY = h))
        val crest = Path().apply {
            moveTo(-w * 0.1f, y0 + amp)
            cubicTo(w * 0.25f, y0 - amp * 1.6f, w * 0.55f, y0 + amp * 1.8f, w * 1.1f, y0 - amp * 0.6f)
        }
        drawPath(crest, Color.White.copy(alpha = 0.22f), style = Stroke(width = w * 0.006f))
    }
    drawRect(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.15f))))
}

@Composable
fun Wallpaper(spec: String, modifier: Modifier = Modifier) {
    if (spec.startsWith("photo")) {
        val ctx = LocalContext.current
        val img by produceState<ImageBitmap?>(null, spec) { value = WallpaperStore.loadPhoto(ctx) }
        Box(modifier.background(Color.Black)) {
            img?.let { Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
        }
    } else {
        val preset = presetFor(spec)
        Canvas(modifier) { drawPreset(preset) }
    }
}

object WallpaperStore {
    private fun file(ctx: Context) = File(ctx.filesDir, "wallpaper.jpg")

    suspend fun importPhoto(ctx: Context, uri: Uri, maxW: Int, maxH: Int): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val src = ImageDecoder.createSource(ctx.contentResolver, uri)
            val bmp = ImageDecoder.decodeBitmap(src) { dec, info, _ ->
                val s = max(maxW.toFloat() / info.size.width, maxH.toFloat() / info.size.height).coerceAtMost(1f)
                dec.setTargetSize(
                    (info.size.width * s).roundToInt().coerceAtLeast(1),
                    (info.size.height * s).roundToInt().coerceAtLeast(1),
                )
                dec.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
            file(ctx).outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 92, it) }
            true
        }.getOrDefault(false)
    }

    suspend fun loadPhoto(ctx: Context): ImageBitmap? = withContext(Dispatchers.IO) {
        runCatching { BitmapFactory.decodeFile(file(ctx).path)?.asImageBitmap() }.getOrNull()
    }

    /** Applica lo stesso sfondo anche al sistema (schermata di blocco e Home di sistema). */
    suspend fun applyToSystem(ctx: Context, spec: String, w: Int, h: Int): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val bmp = if (spec.startsWith("photo")) BitmapFactory.decodeFile(file(ctx).path)
            else renderPreset(presetFor(spec), w, h)
            WallpaperManager.getInstance(ctx).setBitmap(
                bmp, null, true, WallpaperManager.FLAG_SYSTEM or WallpaperManager.FLAG_LOCK,
            )
            true
        }.getOrDefault(false)
    }

    private fun renderPreset(p: WallpaperPreset, w: Int, h: Int): Bitmap {
        val img = ImageBitmap(w, h)
        val canvas = androidx.compose.ui.graphics.Canvas(img)
        CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, canvas, Size(w.toFloat(), h.toFloat())) {
            drawPreset(p)
        }
        return img.asAndroidBitmap()
    }
}
