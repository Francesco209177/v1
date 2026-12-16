package app.vetro.launcher

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.vetro.launcher.ui.WallpaperPresets
import app.vetro.launcher.ui.drawPreset
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** I tre sfondi "a seta" affiancati. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "it-rIT-w900dp-h660dp-mdpi")
class WallpaperTest {
    @get:Rule
    val rule = createComposeRule()

    @Test
    fun silk() {
        rule.setContent {
            Row(
                Modifier.fillMaxSize().background(Color.Black).padding(10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                for (i in 0..2) Canvas(Modifier.aspectRatio(0.46f).clipToBounds()) { drawPreset(WallpaperPresets[i]) }
            }
        }
        rule.waitForIdle()
        rule.onRoot().captureRoboImage("build/shots/sfondi-seta.png")
    }
}
