@file:OptIn(ExperimentalFoundationApi::class)

package app.vetro.launcher.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.vetro.launcher.data.AppInfo
import app.vetro.launcher.data.LauncherModel
import app.vetro.launcher.data.LibraryGroup
import app.vetro.launcher.data.libraryGroup
import com.kyant.backdrop.Backdrop
import com.kyant.shapes.Capsule
import com.kyant.shapes.RoundedRectangle

/** Icona toccabile fuori dalla griglia (Libreria, ricerca, cartelle). */
@Composable
fun LaunchableIcon(
    app: AppInfo,
    c: HomeController,
    size: Dp,
    modifier: Modifier = Modifier,
    label: Boolean = true,
    source: MenuSource = MenuSource.Library,
) {
    val bounds = remember { arrayOf(Rect.Zero) }
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    Column(
        modifier.combinedClickable(
            interactionSource = interaction,
            indication = null,
            onLongClick = { c.openMenu(app, bounds[0], source) },
            onClick = { c.launch(app, bounds[0]) },
        ),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        AppIconImage(
            app,
            size,
            Modifier.onGloballyPositioned { bounds[0] = it.boundsInWindow() },
            pressed = pressed,
        )
        if (label) {
            Spacer(Modifier.height(5.dp))
            IconLabel(app.label, Modifier.width(size + 18.dp))
        }
    }
}

private class LibrarySection(val title: String, val apps: List<AppInfo>)

private fun buildLibrary(model: LauncherModel): List<LibrarySection> {
    val apps = model.apps
    if (apps.isEmpty()) return emptyList()
    val byKey = model.appsByKey
    val out = ArrayList<LibrarySection>()
    val suggested = (model.recents.mapNotNull { byKey[it] } + model.layout.dock.mapNotNull { byKey[it] }).distinct()
    if (suggested.isNotEmpty()) out += LibrarySection("Suggerimenti", suggested.take(8))
    out += LibrarySection("Aggiunte di recente", apps.sortedByDescending { it.firstInstall }.take(12))
    val groups = apps.groupBy { it.libraryGroup() }
    for (g in LibraryGroup.entries) {
        val list = groups[g].orEmpty()
        if (list.isNotEmpty()) out += LibrarySection(g.title, list)
    }
    return out
}

@Composable
fun AppLibrary(c: HomeController, m: HomeMetrics, backdrop: Backdrop) {
    val model = c.model
    val sections = remember(model.apps, model.recents, model.layout.dock) { buildLibrary(model) }
    LazyVerticalGrid(
        columns = GridCells.Fixed(2),
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(
            start = 20.dp, end = 20.dp,
            top = m.dp(m.top) + 8.dp,
            bottom = m.dp(m.bottom) + 24.dp,
        ),
        horizontalArrangement = Arrangement.spacedBy(18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(bottom = 4.dp)
                    .height(40.dp)
                    .glass(backdrop, Capsule(), GlassStyle.Pill)
                    .clickable(interactionSource = null, indication = null) { c.openSearch(library = true) }
                    .padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                GlyphIcon(Glyph.Search, Color.White.copy(alpha = 0.75f), 16.dp)
                Spacer(Modifier.width(8.dp))
                BasicText("Libreria app", style = vetroText(16.sp, color = Color.White.copy(alpha = 0.75f)))
            }
        }
        items(sections, key = { it.title }) { s -> LibraryCard(s, c, backdrop) }
    }
}

@Composable
private fun LibraryCard(s: LibrarySection, c: HomeController, backdrop: Backdrop) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        BoxWithConstraints(
            Modifier
                .fillMaxWidth()
                .aspectRatio(1f)
                .glass(backdrop, RoundedRectangle(26.dp), GlassStyle.Card)
                .padding(12.dp)
        ) {
            val gap = 10.dp
            val cell = (maxWidth - gap) / 2
            Column(verticalArrangement = Arrangement.spacedBy(gap)) {
                for (r in 0..1) Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                    for (col in 0..1) {
                        val i = r * 2 + col
                        when {
                            i == 3 && s.apps.size > 4 -> MiniCluster(s.apps.drop(3).take(4), cell) {
                                c.overlay = Overlay.Category(s.title, s.apps)
                            }
                            i < s.apps.size -> LaunchableIcon(s.apps[i], c, cell, label = false)
                            else -> Spacer(Modifier.size(cell))
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(6.dp))
        BasicText(
            s.title,
            style = vetroText(12.5.sp, FontWeight.SemiBold, align = TextAlign.Center, shadow = true),
            maxLines = 1,
        )
    }
}

@Composable
private fun MiniCluster(apps: List<AppInfo>, size: Dp, onClick: () -> Unit) {
    val gap = 4.dp
    val small = (size - gap) / 2
    Box(Modifier.size(size).clickable(interactionSource = null, indication = null, onClick = onClick)) {
        Column(verticalArrangement = Arrangement.spacedBy(gap)) {
            for (r in 0..1) Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                for (col in 0..1) {
                    val a = apps.getOrNull(r * 2 + col)
                    if (a != null) AppIconImage(a, small) else Spacer(Modifier.size(small))
                }
            }
        }
    }
}
