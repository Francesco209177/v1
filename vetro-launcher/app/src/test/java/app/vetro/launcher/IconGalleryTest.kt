package app.vetro.launcher

import android.content.Context
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.vetro.launcher.data.IconArt
import app.vetro.launcher.data.IconCache
import app.vetro.launcher.data.IconLook
import app.vetro.launcher.data.IconStyle
import app.vetro.launcher.ui.ArtIconImage
import app.vetro.launcher.ui.LocalIconCache
import app.vetro.launcher.ui.LocalIconLook
import app.vetro.launcher.ui.LocalIconPx
import app.vetro.launcher.ui.WallpaperPresets
import app.vetro.launcher.ui.drawPreset
import app.vetro.launcher.ui.tintGlyphColor
import app.vetro.launcher.ui.vetroText
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Tutte le icone ridisegnate, nei quattro stili. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "it-rIT-w411dp-h891dp-xxhdpi")
class IconGalleryTest {
    @get:Rule
    val rule = createComposeRule()

    private fun gallery(style: IconStyle, name: String) {
        val ctx = ApplicationProvider.getApplicationContext<Context>()
        val cache = IconCache(ctx)
        rule.setContent {
            CompositionLocalProvider(
                LocalIconCache provides cache,
                LocalIconPx provides 192,
                LocalIconLook provides IconLook(style, tintGlyphColor(28f), true),
            ) {
                Box(Modifier.fillMaxSize()) {
                    Canvas(Modifier.fillMaxSize()) { drawPreset(WallpaperPresets[0]) }
                    Column(Modifier.padding(top = 48.dp, start = 14.dp, end = 14.dp)) {
                        IconArt.all.chunked(5).forEach { row ->
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Start) {
                                row.forEach { art ->
                                    Column(Modifier.width(76.6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                        ArtIconImage(art, 62.dp)
                                        Spacer(Modifier.height(5.dp))
                                        BasicText(art.name, style = vetroText(12.sp, FontWeight.Normal, Color.White, TextAlign.Center, shadow = true), maxLines = 1)
                                    }
                                }
                            }
                            Spacer(Modifier.height(14.dp))
                        }
                    }
                }
            }
        }
        rule.waitForIdle()
        Thread.sleep(300)
        rule.waitForIdle()
        rule.onRoot().captureRoboImage("build/shots/icone-$name.png")
    }

    @Test fun default() = gallery(IconStyle.Default, "1-predefinito")
    @Test fun dark() = gallery(IconStyle.Dark, "2-scuro")
    @Test fun clear() = gallery(IconStyle.Clear, "3-vetro")
    @Test fun tinted() = gallery(IconStyle.Tinted, "4-tonalita")
}
