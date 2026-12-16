package app.vetro.launcher.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.vetro.launcher.data.LauncherModel
import app.vetro.launcher.data.LockAction
import app.vetro.launcher.data.LockFilter
import app.vetro.launcher.data.LockStyle
import com.kyant.backdrop.backdrops.rememberLayerBackdrop
import com.kyant.shapes.Capsule
import com.kyant.shapes.RoundedRectangle
import kotlin.math.abs
import kotlinx.coroutines.launch

/**
 * Le schermate di blocco tra cui scegliere (tenendo premuto sulla schermata di blocco): si scorre di
 * lato, si tocca quella che piace; "Personalizza" apre l'editor, "+" ne crea una con una tua foto.
 */
@Composable
internal fun LockGallery(model: LauncherModel, onClose: () -> Unit, onCustomize: () -> Unit) {
    val s = model.settings
    val st = s.lockStyle
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val options = remember(st.wallpaper, s.wallpaper) {
        val current = lockWallpaperSpec(s, st)
        buildList {
            add(st.wallpaper)
            if (st.wallpaper.isNotEmpty()) add("")
            WallpaperPresets.indices.map { "preset:$it" }.filter { it != current && it != s.wallpaper }.forEach(::add)
        }
    }
    val pager = rememberPagerState { options.size }
    fun apply(spec: String) {
        if (spec != st.wallpaper) s.updateLockStyle(st.copy(wallpaper = spec))
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            val dm = ctx.resources.displayMetrics
            if (WallpaperStore.importPhoto(ctx, uri, dm.widthPixels, dm.heightPixels, lock = true)) {
                apply("lockphoto:${System.currentTimeMillis()}")
                onCustomize()
            }
        }
    }

    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
        val fullW = maxWidth
        val fullH = maxHeight
        val cardW = fullW * 0.66f
        val scale = cardW / fullW
        val cardH = fullH * scale
        val selected = options.getOrElse(pager.currentPage) { st.wallpaper }

        // Dietro: lo sfondo della scheda scelta, sfocato e scurito.
        Wallpaper(
            lockWallpaperSpec(s, st.copy(wallpaper = selected)),
            Modifier.fillMaxSize().graphicsLayer {
                val r = 40.dp.toPx()
                renderEffect = BlurEffect(r, r, TileMode.Clamp)
            },
        )
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.5f)))
        Box(Modifier.fillMaxSize().clickable(interactionSource = null, indication = null, onClick = onClose))

        Column(
            Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding(),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                BasicText("SCHERMATA DI BLOCCO", Modifier.weight(1f), style = vetroText(13.sp, FontWeight.SemiBold, Color.White.copy(alpha = 0.6f)))
                Box(
                    Modifier.clip(Capsule()).background(Color.White.copy(alpha = 0.16f)).clickable(onClick = onClose)
                        .padding(horizontal = 16.dp, vertical = 7.dp)
                ) { BasicText("Chiudi", style = vetroText(14.sp, FontWeight.SemiBold)) }
            }
            Spacer(Modifier.weight(1f))
            HorizontalPager(
                pager,
                Modifier.fillMaxWidth().height(cardH),
                contentPadding = PaddingValues(horizontal = (fullW - cardW) / 2),
                pageSpacing = 12.dp,
            ) { page ->
                val spec = options[page]
                Box(
                    Modifier
                        .size(cardW, cardH)
                        .graphicsLayer {
                            val off = abs(pager.currentPage - page + pager.currentPageOffsetFraction).coerceIn(0f, 1f)
                            val k = 1f - 0.08f * off
                            scaleX = k; scaleY = k
                            alpha = 1f - 0.35f * off
                        }
                        .clip(RoundedRectangle(30.dp))
                        .border(1.dp, Color.White.copy(alpha = 0.25f), RoundedRectangle(30.dp))
                ) {
                    LockPreview(model, st.copy(wallpaper = spec), fullW, fullH, scale)
                    Box(
                        Modifier
                            .fillMaxSize()
                            .testTag("lock-card-$page")
                            .clickable(interactionSource = null, indication = null) {
                                apply(spec)
                                onClose()
                            }
                    )
                }
            }
            Spacer(Modifier.height(16.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                options.indices.forEach { i ->
                    Box(Modifier.size(6.dp).background(Color.White.copy(alpha = if (i == pager.currentPage) 1f else 0.35f), CircleShape))
                }
            }
            Spacer(Modifier.height(18.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier
                        .clip(Capsule())
                        .background(Color.White.copy(alpha = 0.18f))
                        .testTag("lock-customize")
                        .clickable {
                            apply(selected)
                            onCustomize()
                        }
                        .padding(horizontal = 26.dp, vertical = 12.dp)
                ) { BasicText("Personalizza", style = vetroText(16.sp, FontWeight.SemiBold)) }
                Spacer(Modifier.width(12.dp))
                Box(
                    Modifier
                        .size(46.dp)
                        .clip(CircleShape)
                        .background(Color.White.copy(alpha = 0.18f))
                        .clickable { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    contentAlignment = Alignment.Center,
                ) { GlyphIcon(Glyph.Plus, Color.White, 20.dp) }
            }
            Spacer(Modifier.weight(1f))
        }
    }
}

/** La schermata di blocco in piccolo, con lo stile [st], disegnata a grandezza vera e poi rimpicciolita. */
@Composable
private fun LockPreview(model: LauncherModel, st: LockStyle, fullW: Dp, fullH: Dp, scale: Float) {
    val backdrop = rememberLayerBackdrop()
    val now by rememberNow()
    Box(
        Modifier
            .requiredSize(fullW, fullH)
            .graphicsLayer { scaleX = scale; scaleY = scale }
    ) {
        LockWallpaper(lockWallpaperSpec(model.settings, st), LockFilter.entries[st.filter], backdrop, Modifier.fillMaxSize())
        LockShade()
        Column(Modifier.fillMaxSize().padding(top = 40.dp, bottom = 34.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            GlyphIcon(Glyph.Lock, Color.White, 20.dp)
            Spacer(Modifier.height(10.dp))
            LockDateLine(model, now, st.dateWeather)
            LockClock(lockTime(now), st, backdrop)
            if (st.widgets.isNotEmpty()) {
                Spacer(Modifier.height(4.dp))
                LockWidgetsRow(model, st.widgets, backdrop)
            }
            Spacer(Modifier.weight(1f))
            Row(Modifier.fillMaxWidth().padding(horizontal = 44.dp)) {
                LockActionButton(LockAction.from(st.left), model.controls, backdrop, {})
                Spacer(Modifier.weight(1f))
                LockActionButton(LockAction.from(st.right), model.controls, backdrop, {})
            }
        }
    }
}
