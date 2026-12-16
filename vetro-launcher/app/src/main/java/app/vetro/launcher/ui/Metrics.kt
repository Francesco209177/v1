package app.vetro.launcher.ui

import androidx.compose.runtime.Immutable
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import app.vetro.launcher.data.HomeLayout
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Geometria della Home in pixel (coordinate della finestra). Usata sia per disegnare
 * sia per capire quale icona c'è sotto il dito, così le due cose coincidono sempre.
 */
@Immutable
class HomeMetrics(
    val w: Float,
    val h: Float,
    val density: Float,
    val top: Float,
    val bottom: Float,
) {
    fun px(dp: Float) = dp * density
    fun dp(px: Float): Dp = (px / density).dp

    val cols = HomeLayout.COLS
    val rows = HomeLayout.ROWS

    val iconPx = (w * 0.155f).coerceIn(px(52f), px(70f))
    val iconSizePx = iconPx.roundToInt()
    val iconDp = dp(iconPx)
    val hPad = w * 0.035f
    val cellW = (w - 2 * hPad) / cols
    val cellWDp = dp(cellW)

    val gridTop = top + px(16f)

    val dockH = iconPx + px(28f)
    val dockBottom = h - max(bottom + px(6f), px(14f))
    val dockTop = dockBottom - dockH
    val dockLeft = px(10f)
    val dockRight = w - px(10f)
    val dockCornerDp = dp(dockH * 0.42f)

    val pillH = px(32f)
    val pillBottom = dockTop - px(12f)
    val pillTop = pillBottom - pillH

    val gridBottom = pillTop - px(8f)
    val cellH = (gridBottom - gridTop) / rows
    val labelGap = px(5f)
    val labelH = px(15f)
    val iconTopInCell = ((cellH - (iconPx + labelGap + labelH)) / 2f).coerceAtLeast(0f)

    /** Lato dei widget grandi (occupano 2×2 celle, un po' più larghi delle icone). */
    val widgetSize = minOf(cellW + iconPx + px(12f), 2 * cellH - labelH)
    val widgetGap = px(12f)
    /** I widget stanno al centro delle due righe che occupano. */
    private val widgetTop = gridTop + maxOf(iconTopInCell, (2 * cellH - labelH - widgetSize) / 2f)

    /** Widget grande a sinistra (2×2). */
    fun bigWidgetRect(): Rect {
        val l = hPad + (2 * cellW - widgetSize) / 2f
        return Rect(l, widgetTop, l + widgetSize, widgetTop + widgetSize)
    }

    /** I due widget bassi impilati a destra (2×1 ciascuno). */
    fun smallWidgetRect(i: Int): Rect {
        val l = hPad + 2 * cellW + (2 * cellW - widgetSize) / 2f
        val h = (widgetSize - widgetGap) / 2f
        val t = widgetTop + i * (h + widgetGap)
        return Rect(l, t, l + widgetSize, t + h)
    }

    val edge = px(26f)
    private val badgeTouch = px(17f)

    fun cellLeft(i: Int) = hPad + (i % cols) * cellW
    fun cellTop(i: Int) = gridTop + (i / cols) * cellH
    fun cellOrigin(i: Int) = IntOffset(cellLeft(i).roundToInt(), cellTop(i).roundToInt())

    fun iconRect(i: Int): Rect {
        val l = cellLeft(i) + (cellW - iconPx) / 2f
        val t = cellTop(i) + iconTopInCell
        return Rect(l, t, l + iconPx, t + iconPx)
    }

    fun gridIndexAt(p: Offset): Int? {
        if (p.y < gridTop || p.y >= gridBottom) return null
        val c = floor((p.x - hPad) / cellW).toInt().coerceIn(0, cols - 1)
        val r = floor((p.y - gridTop) / cellH).toInt().coerceIn(0, rows - 1)
        return r * cols + c
    }

    fun dockStart(n: Int) = (w - n * cellW) / 2f

    fun dockIconRect(i: Int, n: Int): Rect {
        val l = dockStart(n) + i * cellW + (cellW - iconPx) / 2f
        val t = dockTop + (dockH - iconPx) / 2f
        return Rect(l, t, l + iconPx, t + iconPx)
    }

    fun dockSlotAt(x: Float, n: Int): Int =
        floor((x - dockStart(n)) / cellW).toInt().coerceIn(0, (n - 1).coerceAtLeast(0))

    fun isInDock(p: Offset) =
        p.y >= dockTop - px(6f) && p.y <= dockBottom + px(6f) && p.x >= dockLeft && p.x <= dockRight

    /** Centro del "−" in modalità modifica (angolo in alto a sinistra dell'icona). */
    fun badgeCenter(icon: Rect) = Offset(icon.left + px(4f), icon.top + px(4f))
    fun isOnBadge(p: Offset, icon: Rect) = (p - badgeCenter(icon)).getDistance() < badgeTouch
}
