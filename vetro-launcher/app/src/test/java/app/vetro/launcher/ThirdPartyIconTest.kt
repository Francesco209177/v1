package app.vetro.launcher

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.AdaptiveIconDrawable
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import androidx.compose.foundation.Canvas as ComposeCanvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicText
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.vetro.launcher.data.IconCache
import app.vetro.launcher.data.IconLook
import app.vetro.launcher.data.IconStyle
import app.vetro.launcher.ui.WallpaperPresets
import app.vetro.launcher.ui.drawPreset
import app.vetro.launcher.ui.tintGlyphColor
import app.vetro.launcher.ui.vetroText
import com.github.takahirom.roborazzi.captureRoboImage
import com.kyant.shapes.RoundedRectangle
import kotlinx.coroutines.runBlocking
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Icone di app qualsiasi (senza versione monocromatica) nei quattro stili. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "it-rIT-w411dp-h891dp-xxhdpi")
class ThirdPartyIconTest {
    @get:Rule
    val rule = createComposeRule()

    private val ctx get() = ApplicationProvider.getApplicationContext<Context>()

    private fun bmp(size: Int = 192, draw: Canvas.(Float) -> Unit): Bitmap =
        Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888).also { Canvas(it).draw(size.toFloat()) }

    private fun layer(draw: Canvas.(Float) -> Unit): Drawable = BitmapDrawable(ctx.resources, bmp(288, draw))

    private fun paint(color: Int) = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color }

    /** Icone di prova che imitano i casi difficili. */
    private fun samples(): List<Pair<String, Drawable>> = listOf(
        // Fondo arancione pieno con una borsa bianca (icona bitmap quadrata).
        "Borsa" to BitmapDrawable(ctx.resources, bmp { s ->
            drawPaint(Paint().apply { shader = LinearGradient(0f, 0f, 0f, s, 0xFFFF7A1A.toInt(), 0xFFFF4300.toInt(), Shader.TileMode.CLAMP) })
            val w = paint(0xFFFFFFFF.toInt())
            drawRoundRect(s * 0.25f, s * 0.36f, s * 0.75f, s * 0.78f, s * 0.06f, s * 0.06f, w)
            drawArc(s * 0.36f, s * 0.2f, s * 0.64f, s * 0.5f, 180f, 180f, false, w.apply { style = Paint.Style.STROKE; strokeWidth = s * 0.05f })
            drawCircle(s * 0.5f, s * 0.57f, s * 0.08f, paint(0xFFFF4300.toInt()))
        }),
        // Gioco: immagine piena in primo piano.
        "Gioco" to AdaptiveIconDrawable(
            ColorDrawable(0xFF20305A.toInt()),
            layer { s ->
                drawPaint(Paint().apply { shader = RadialGradient(s * 0.5f, s * 0.4f, s * 0.6f, 0xFFE0A050.toInt(), 0xFF402010.toInt(), Shader.TileMode.CLAMP) })
                drawCircle(s * 0.5f, s * 0.45f, s * 0.16f, paint(0xFFF5D0A0.toInt()))
                drawRect(s * 0.3f, s * 0.6f, s * 0.7f, s * 0.8f, paint(0xFF5A6A30.toInt()))
                drawText("GAME", s * 0.36f, s * 0.72f, paint(0xFFFFFFFF.toInt()).apply { textSize = s * 0.08f; typeface = Typeface.DEFAULT_BOLD })
            },
        ),
        // Testo bianco su blu.
        "Testo" to AdaptiveIconDrawable(
            ColorDrawable(0xFF003B95.toInt()),
            layer { s -> drawText("Bk", s * 0.34f, s * 0.58f, paint(0xFFFFFFFF.toInt()).apply { textSize = s * 0.22f; typeface = Typeface.DEFAULT_BOLD }) },
        ),
        // Icona vecchio stile con fondo trasparente.
        "Vecchia" to BitmapDrawable(ctx.resources, bmp { s ->
            drawCircle(s * 0.5f, s * 0.5f, s * 0.4f, paint(0xFF2E7D32.toInt()))
            drawCircle(s * 0.5f, s * 0.5f, s * 0.18f, paint(0xFFFFFFFF.toInt()))
        }),
        // Fondo chiaro con un marchio scuro piccolo.
        "Chiara" to AdaptiveIconDrawable(
            ColorDrawable(0xFFF1EFEA.toInt()),
            layer { s ->
                drawRoundRect(s * 0.32f, s * 0.44f, s * 0.68f, s * 0.56f, s * 0.02f, s * 0.02f, paint(0xFFD32F2F.toInt()))
                drawText("ATX", s * 0.4f, s * 0.53f, paint(0xFFFFFFFF.toInt()).apply { textSize = s * 0.07f })
            },
        ),
        // Puntini bianchi su fondo scuro sfumato.
        "Puntini" to AdaptiveIconDrawable(
            layer { s -> drawPaint(Paint().apply { shader = LinearGradient(0f, 0f, s, s, 0xFF2A2A2E.toInt(), 0xFF101012.toInt(), Shader.TileMode.CLAMP) }) },
            layer { s ->
                for (i in 0 until 5) for (j in 0 until 5) {
                    drawCircle(s * (0.36f + i * 0.07f), s * (0.36f + j * 0.07f), s * (0.012f + 0.004f * ((i + j) % 3)), paint(0xFFFFFFFF.toInt()))
                }
            },
        ),
        // Simbolo colorato su fondo sfumato viola (stile Bluetooth).
        "Sfumata" to AdaptiveIconDrawable(
            layer { s -> drawPaint(Paint().apply { shader = LinearGradient(0f, 0f, 0f, s, 0xFF7B4DFF.toInt(), 0xFF3A1A9E.toInt(), Shader.TileMode.CLAMP) }) },
            layer { s ->
                val p = paint(0xFFFFFFFF.toInt()).apply { style = Paint.Style.STROKE; strokeWidth = s * 0.03f; strokeJoin = Paint.Join.ROUND }
                val path = android.graphics.Path().apply {
                    moveTo(s * 0.42f, s * 0.4f); lineTo(s * 0.58f, s * 0.56f); lineTo(s * 0.5f, s * 0.64f)
                    lineTo(s * 0.5f, s * 0.36f); lineTo(s * 0.58f, s * 0.44f); lineTo(s * 0.42f, s * 0.6f)
                }
                drawPath(path, p)
            },
        ),
        // Marchio scuro e sottile su fondo chiaro (stile negozio online): nello stile Scuro spariva.
        "Pacco" to AdaptiveIconDrawable(
            ColorDrawable(0xFFF3E3C8.toInt()),
            layer { s ->
                drawRect(s * 0.34f, s * 0.36f, s * 0.66f, s * 0.42f, paint(0xFF1A98FF.toInt()))
                val p = paint(0xFF232F3E.toInt()).apply { style = Paint.Style.STROKE; strokeWidth = s * 0.03f; strokeCap = Paint.Cap.ROUND }
                drawArc(s * 0.36f, s * 0.44f, s * 0.64f, s * 0.6f, 20f, 140f, false, p)
            },
        ),
        // Immagine scura con scritta azzurra (stile app musicale): nello stile Scuro era sbiadita.
        "Musica" to BitmapDrawable(ctx.resources, bmp { s ->
            drawPaint(Paint().apply { shader = RadialGradient(s * 0.5f, s * 0.5f, s * 0.7f, 0xFF1C3A6E.toInt(), 0xFF0B1426.toInt(), Shader.TileMode.CLAMP) })
            drawText("mu", s * 0.26f, s * 0.58f, paint(0xFF25D1DA.toInt()).apply { textSize = s * 0.3f; typeface = Typeface.DEFAULT_BOLD })
        }),
        // Personaggio colorato su fondo arancione (stile gioco): nello stile Scuro diventava un cerchio pieno.
        "Eroe" to AdaptiveIconDrawable(
            ColorDrawable(0xFFFFA215.toInt()),
            layer { s ->
                drawPaint(Paint().apply { shader = LinearGradient(0f, 0f, 0f, s, 0xFFFFC21A.toInt(), 0xFFFF8A00.toInt(), Shader.TileMode.CLAMP) })
                drawCircle(s * 0.5f, s * 0.5f, s * 0.17f, paint(0xFFF4ECDA.toInt()))
                drawCircle(s * 0.5f, s * 0.5f, s * 0.17f, paint(0xFF141414.toInt()).apply { style = Paint.Style.STROKE; strokeWidth = s * 0.022f })
                drawCircle(s * 0.44f, s * 0.47f, s * 0.035f, paint(0xFF141414.toInt()))
                drawCircle(s * 0.56f, s * 0.47f, s * 0.035f, paint(0xFF141414.toInt()))
                drawRect(s * 0.33f, s * 0.36f, s * 0.67f, s * 0.41f, paint(0xFFE53935.toInt()))
                drawRoundRect(s * 0.45f, s * 0.56f, s * 0.55f, s * 0.6f, s * 0.01f, s * 0.01f, paint(0xFF141414.toInt()))
            },
        ),
        // Icona con versione monocromatica (deve restare com'è).
        "Mono" to AdaptiveIconDrawable(
            ColorDrawable(0xFF1DB954.toInt()),
            layer { s -> drawCircle(s * 0.5f, s * 0.5f, s * 0.15f, paint(0xFF000000.toInt())) },
            layer { s -> drawCircle(s * 0.5f, s * 0.5f, s * 0.15f, paint(0xFFFFFFFF.toInt()).apply { style = Paint.Style.STROKE; strokeWidth = s * 0.03f }) },
        ),
    )

    @Test
    fun thirdPartyIcons() {
        val cache = IconCache(ctx)
        val looks = listOf(
            IconLook(IconStyle.Default),
            IconLook(IconStyle.Dark),
            IconLook(IconStyle.Clear),
            IconLook(IconStyle.Tinted, tintGlyphColor(280f)),
        )
        val list = samples()
        val grid: List<List<ImageBitmap>> = runBlocking {
            looks.map { look -> list.map { cache.renderDrawable(it.second, 144, look) } }
        }
        rule.setContent {
            Box(Modifier.fillMaxSize()) {
                ComposeCanvas(Modifier.fillMaxSize()) { drawPreset(WallpaperPresets[0]) }
                Column(Modifier.padding(top = 36.dp, start = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    looks.forEachIndexed { r, look ->
                        BasicText(look.style.title, style = vetroText(14.sp, FontWeight.SemiBold))
                        grid[r].indices.chunked(6).forEach { idx ->
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                idx.forEach { i ->
                                    val tile = look.style != IconStyle.Default
                                    Column {
                                        Box(
                                            Modifier.size(52.dp).clip(RoundedRectangle(15.dp))
                                                .background(if (tile) Color(0xFF1C1C1E).copy(alpha = if (look.style == IconStyle.Dark) 0.72f else 0f).compositeOver(Color.White.copy(alpha = 0.16f)) else Color.Transparent)
                                        ) { Image(grid[r][i], null, Modifier.size(52.dp)) }
                                        BasicText(list[i].first, Modifier.size(52.dp, 12.dp), style = vetroText(8.sp))
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        rule.onRoot().captureRoboImage("build/shots/icone-terze-parti.png")
    }
}
