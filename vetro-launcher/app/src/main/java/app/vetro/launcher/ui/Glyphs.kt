package app.vetro.launcher.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** Piccole icone disegnate a mano (niente risorse di terzi). */
enum class Glyph {
    Search, Info, Minus, Trash, Grid, Plus, Gear, Close, Check, Globe,
    Torch, Rotate, Moon, Contrast, Nfc, Battery, Record, Qr, Camera, Alarm, Timer, Calc, Location,
    Hotspot, Cast, Wifi, Bluetooth, Plane, Cellular, Sun, Speaker, Play, Pause, Next, Prev, Mic,
    Sparkle, Bell, Vibrate, BellOff, Pencil, Output, Chevron, Bolt, Add, UpDown, Lock, Unlock,
    Note, Phone, Storage, Memory, Arrow,
}

@Composable
fun GlyphIcon(glyph: Glyph, color: Color, size: Dp = 18.dp, modifier: Modifier = Modifier) {
    Canvas(modifier.size(size)) { drawGlyph(glyph, color) }
}

fun DrawScope.drawGlyph(g: Glyph, color: Color) {
    val s = size.minDimension
    val sw = s * 0.095f
    val stroke = Stroke(width = sw, cap = StrokeCap.Round, join = StrokeJoin.Round)
    fun p(x: Float, y: Float) = Offset(x * s, y * s)
    fun line(x1: Float, y1: Float, x2: Float, y2: Float) =
        drawLine(color, p(x1, y1), p(x2, y2), sw, StrokeCap.Round)
    when (g) {
        Glyph.Search -> {
            drawCircle(color, s * 0.30f, p(0.43f, 0.43f), style = stroke)
            line(0.65f, 0.65f, 0.9f, 0.9f)
        }
        Glyph.Info -> {
            drawCircle(color, s * 0.44f, p(0.5f, 0.5f), style = stroke)
            line(0.5f, 0.46f, 0.5f, 0.72f)
            drawCircle(color, sw * 0.75f, p(0.5f, 0.31f))
        }
        Glyph.Minus -> {
            drawCircle(color, s * 0.44f, p(0.5f, 0.5f), style = stroke)
            line(0.3f, 0.5f, 0.7f, 0.5f)
        }
        Glyph.Plus -> {
            drawCircle(color, s * 0.44f, p(0.5f, 0.5f), style = stroke)
            line(0.3f, 0.5f, 0.7f, 0.5f)
            line(0.5f, 0.3f, 0.5f, 0.7f)
        }
        Glyph.Trash -> {
            line(0.14f, 0.26f, 0.86f, 0.26f)
            line(0.38f, 0.12f, 0.62f, 0.12f)
            val body = Path().apply {
                moveTo(0.24f * s, 0.3f * s); lineTo(0.3f * s, 0.9f * s)
                lineTo(0.7f * s, 0.9f * s); lineTo(0.76f * s, 0.3f * s)
            }
            drawPath(body, color, style = stroke)
            line(0.43f, 0.42f, 0.44f, 0.76f)
            line(0.57f, 0.42f, 0.56f, 0.76f)
        }
        Glyph.Grid -> {
            val c = 0.36f * s
            for ((x, y) in listOf(0.1f to 0.1f, 0.54f to 0.1f, 0.1f to 0.54f, 0.54f to 0.54f)) {
                drawRoundRect(color, p(x, y), Size(c, c), CornerRadius(c * 0.3f), style = stroke)
            }
        }
        Glyph.Gear -> {
            drawCircle(color, s * 0.18f, p(0.5f, 0.5f), style = stroke)
            drawCircle(color, s * 0.33f, p(0.5f, 0.5f), style = stroke)
            for (i in 0 until 8) {
                val a = i * PI.toFloat() / 4f
                drawLine(color, p(0.5f + 0.33f * cos(a), 0.5f + 0.33f * sin(a)),
                    p(0.5f + 0.45f * cos(a), 0.5f + 0.45f * sin(a)), sw * 1.4f, StrokeCap.Round)
            }
        }
        Glyph.Close -> { line(0.25f, 0.25f, 0.75f, 0.75f); line(0.75f, 0.25f, 0.25f, 0.75f) }
        Glyph.Check -> {
            val path = Path().apply { moveTo(0.18f * s, 0.52f * s); lineTo(0.42f * s, 0.75f * s); lineTo(0.84f * s, 0.27f * s) }
            drawPath(path, color, style = stroke)
        }
        Glyph.Globe -> {
            drawCircle(color, s * 0.42f, p(0.5f, 0.5f), style = stroke)
            line(0.08f, 0.5f, 0.92f, 0.5f)
            drawOval(color, p(0.32f, 0.08f), Size(0.36f * s, 0.84f * s), style = stroke)
        }
        Glyph.Torch -> {
            val head = Path().apply {
                moveTo(0.3f * s, 0.08f * s); lineTo(0.7f * s, 0.08f * s); lineTo(0.7f * s, 0.24f * s)
                lineTo(0.6f * s, 0.38f * s); lineTo(0.6f * s, 0.92f * s); lineTo(0.4f * s, 0.92f * s)
                lineTo(0.4f * s, 0.38f * s); lineTo(0.3f * s, 0.24f * s); close()
            }
            drawPath(head, color, style = stroke)
            drawCircle(color, sw * 0.8f, p(0.5f, 0.56f))
        }
        Glyph.Rotate -> {
            drawArc(color, 200f, 280f, false, p(0.14f, 0.14f), Size(0.72f * s, 0.72f * s), style = stroke)
            val a = Path().apply { moveTo(0.1f * s, 0.24f * s); lineTo(0.2f * s, 0.42f * s); lineTo(0.36f * s, 0.3f * s) }
            drawPath(a, color, style = stroke)
            drawRoundRect(color, p(0.4f, 0.36f), Size(0.2f * s, 0.28f * s), CornerRadius(0.04f * s), style = stroke)
        }
        Glyph.Moon -> {
            val moon = Path().apply { addOval(Rect(p(0.12f, 0.12f), Size(0.76f * s, 0.76f * s))) }
            val cut = Path().apply { addOval(Rect(p(0.36f, 0.02f), Size(0.66f * s, 0.66f * s))) }
            drawPath(Path.combine(androidx.compose.ui.graphics.PathOperation.Difference, moon, cut), color)
        }
        Glyph.Contrast -> {
            drawCircle(color, s * 0.4f, p(0.5f, 0.5f), style = stroke)
            drawArc(color, 90f, 180f, true, p(0.1f, 0.1f), Size(0.8f * s, 0.8f * s))
        }
        Glyph.Nfc -> {
            drawRoundRect(color, p(0.14f, 0.1f), Size(0.72f * s, 0.8f * s), CornerRadius(0.12f * s), style = stroke)
            line(0.34f, 0.7f, 0.34f, 0.32f); line(0.34f, 0.32f, 0.66f, 0.68f); line(0.66f, 0.68f, 0.66f, 0.3f)
        }
        Glyph.Battery -> {
            drawRoundRect(color, p(0.08f, 0.3f), Size(0.74f * s, 0.4f * s), CornerRadius(0.1f * s), style = stroke)
            drawRoundRect(color, p(0.16f, 0.38f), Size(0.32f * s, 0.24f * s), CornerRadius(0.04f * s))
            line(0.9f, 0.43f, 0.9f, 0.57f)
        }
        Glyph.Record -> {
            drawCircle(color, s * 0.42f, p(0.5f, 0.5f), style = stroke)
            drawCircle(color, s * 0.22f, p(0.5f, 0.5f))
        }
        Glyph.Qr -> {
            for ((x, y) in listOf(0.1f to 0.1f, 0.58f to 0.1f, 0.1f to 0.58f)) {
                drawRoundRect(color, p(x, y), Size(0.32f * s, 0.32f * s), CornerRadius(0.06f * s), style = stroke)
                drawRect(color, p(x + 0.11f, y + 0.11f), Size(0.1f * s, 0.1f * s))
            }
            drawRect(color, p(0.6f, 0.6f), Size(0.12f * s, 0.12f * s))
            drawRect(color, p(0.78f, 0.78f), Size(0.12f * s, 0.12f * s))
        }
        Glyph.Camera -> {
            drawRoundRect(color, p(0.08f, 0.28f), Size(0.84f * s, 0.6f * s), CornerRadius(0.12f * s), style = stroke)
            line(0.36f, 0.2f, 0.64f, 0.2f)
            drawCircle(color, s * 0.15f, p(0.5f, 0.58f), style = stroke)
        }
        Glyph.Alarm -> {
            drawCircle(color, s * 0.34f, p(0.5f, 0.55f), style = stroke)
            line(0.5f, 0.55f, 0.5f, 0.36f); line(0.5f, 0.55f, 0.64f, 0.64f)
            line(0.14f, 0.2f, 0.26f, 0.1f); line(0.86f, 0.2f, 0.74f, 0.1f)
        }
        Glyph.Timer -> {
            drawCircle(color, s * 0.36f, p(0.5f, 0.56f), style = stroke)
            line(0.5f, 0.56f, 0.62f, 0.42f); line(0.4f, 0.08f, 0.6f, 0.08f); line(0.5f, 0.08f, 0.5f, 0.2f)
        }
        Glyph.Calc -> {
            drawRoundRect(color, p(0.18f, 0.08f), Size(0.64f * s, 0.84f * s), CornerRadius(0.1f * s), style = stroke)
            drawRect(color, p(0.3f, 0.2f), Size(0.4f * s, 0.14f * s))
            for (r in 0..1) for (cc in 0..2) drawCircle(color, sw * 0.7f, p(0.33f + cc * 0.17f, 0.52f + r * 0.18f))
        }
        Glyph.Location -> {
            val pin = Path().apply {
                moveTo(0.5f * s, 0.92f * s)
                cubicTo(0.2f * s, 0.6f * s, 0.16f * s, 0.46f * s, 0.16f * s, 0.38f * s)
                cubicTo(0.16f * s, 0.18f * s, 0.32f * s, 0.06f * s, 0.5f * s, 0.06f * s)
                cubicTo(0.68f * s, 0.06f * s, 0.84f * s, 0.18f * s, 0.84f * s, 0.38f * s)
                cubicTo(0.84f * s, 0.46f * s, 0.8f * s, 0.6f * s, 0.5f * s, 0.92f * s); close()
            }
            drawPath(pin, color, style = stroke)
            drawCircle(color, s * 0.1f, p(0.5f, 0.38f))
        }
        Glyph.Hotspot -> {
            drawCircle(color, sw, p(0.5f, 0.55f))
            drawArc(color, 210f, 120f, false, p(0.28f, 0.33f), Size(0.44f * s, 0.44f * s), style = stroke)
            drawArc(color, 210f, 120f, false, p(0.1f, 0.15f), Size(0.8f * s, 0.8f * s), style = stroke)
            drawArc(color, 30f, 120f, false, p(0.28f, 0.33f), Size(0.44f * s, 0.44f * s), style = stroke)
        }
        Glyph.Cast -> {
            drawRoundRect(color, p(0.08f, 0.16f), Size(0.84f * s, 0.6f * s), CornerRadius(0.08f * s), style = stroke)
            line(0.36f, 0.9f, 0.64f, 0.9f)
        }
        Glyph.Wifi -> {
            drawCircle(color, sw * 1.1f, p(0.5f, 0.8f))
            for (r in listOf(0.24f, 0.44f, 0.64f)) {
                drawArc(color, 225f, 90f, false, p(0.5f - r / 2f, 0.82f - r / 2f), Size(r * s, r * s), style = stroke)
            }
        }
        Glyph.Bluetooth -> {
            val b = Path().apply {
                moveTo(0.28f * s, 0.3f * s); lineTo(0.72f * s, 0.68f * s); lineTo(0.5f * s, 0.88f * s)
                lineTo(0.5f * s, 0.12f * s); lineTo(0.72f * s, 0.32f * s); lineTo(0.28f * s, 0.7f * s)
            }
            drawPath(b, color, style = stroke)
        }
        Glyph.Plane -> {
            val pl = Path().apply {
                moveTo(0.5f * s, 0.06f * s); cubicTo(0.56f * s, 0.06f * s, 0.57f * s, 0.14f * s, 0.57f * s, 0.2f * s)
                lineTo(0.57f * s, 0.4f * s); lineTo(0.94f * s, 0.6f * s); lineTo(0.94f * s, 0.68f * s)
                lineTo(0.57f * s, 0.57f * s); lineTo(0.57f * s, 0.8f * s); lineTo(0.68f * s, 0.88f * s)
                lineTo(0.68f * s, 0.94f * s); lineTo(0.5f * s, 0.9f * s); lineTo(0.32f * s, 0.94f * s)
                lineTo(0.32f * s, 0.88f * s); lineTo(0.43f * s, 0.8f * s); lineTo(0.43f * s, 0.57f * s)
                lineTo(0.06f * s, 0.68f * s); lineTo(0.06f * s, 0.6f * s); lineTo(0.43f * s, 0.4f * s)
                lineTo(0.43f * s, 0.2f * s); cubicTo(0.43f * s, 0.14f * s, 0.44f * s, 0.06f * s, 0.5f * s, 0.06f * s); close()
            }
            drawPath(pl, color)
        }
        Glyph.Cellular -> {
            for (i in 0..3) {
                val h = 0.2f + i * 0.2f
                drawRoundRect(color, p(0.1f + i * 0.22f, 0.9f - h), Size(0.14f * s, h * s), CornerRadius(0.04f * s))
            }
        }
        Glyph.Sun -> {
            drawCircle(color, s * 0.18f, p(0.5f, 0.5f))
            for (i in 0 until 8) {
                val a = i * PI.toFloat() / 4f
                drawLine(color, p(0.5f + 0.3f * cos(a), 0.5f + 0.3f * sin(a)), p(0.5f + 0.42f * cos(a), 0.5f + 0.42f * sin(a)), sw, StrokeCap.Round)
            }
        }
        Glyph.Speaker -> {
            val sp = roundedPolygon(
                listOf(p(0.1f, 0.38f), p(0.28f, 0.38f), p(0.5f, 0.18f), p(0.5f, 0.82f), p(0.28f, 0.62f), p(0.1f, 0.62f)),
                0.04f * s,
            )
            drawPath(sp, color)
            drawArc(color, -45f, 90f, false, p(0.42f, 0.32f), Size(0.36f * s, 0.36f * s), style = stroke)
            drawArc(color, -45f, 90f, false, p(0.34f, 0.18f), Size(0.64f * s, 0.64f * s), style = stroke)
        }
        Glyph.Play -> {
            // Triangolo con gli angoli smussati, leggermente spostato a destra (centro ottico).
            drawPath(roundedPolygon(listOf(p(0.24f, 0.1f), p(0.9f, 0.5f), p(0.24f, 0.9f)), 0.1f * s), color)
        }
        Glyph.Pause -> {
            drawRoundRect(color, p(0.2f, 0.12f), Size(0.22f * s, 0.76f * s), CornerRadius(0.08f * s))
            drawRoundRect(color, p(0.58f, 0.12f), Size(0.22f * s, 0.76f * s), CornerRadius(0.08f * s))
        }
        Glyph.Next, Glyph.Prev -> {
            // Due triangoli smussati che si toccano, come i comandi della musica su iPhone.
            val flip = g == Glyph.Prev
            fun q(x: Float, y: Float) = p(if (flip) 1f - x else x, y)
            drawPath(roundedPolygon(listOf(q(0.04f, 0.2f), q(0.52f, 0.5f), q(0.04f, 0.8f)), 0.07f * s), color)
            drawPath(roundedPolygon(listOf(q(0.48f, 0.2f), q(0.96f, 0.5f), q(0.48f, 0.8f)), 0.07f * s), color)
        }
        Glyph.Mic -> {
            drawRoundRect(color, p(0.36f, 0.08f), Size(0.28f * s, 0.5f * s), CornerRadius(0.14f * s))
            drawArc(color, 0f, 180f, false, p(0.22f, 0.26f), Size(0.56f * s, 0.46f * s), style = stroke)
            line(0.5f, 0.72f, 0.5f, 0.9f)
        }
        Glyph.Sparkle -> {
            fun star(cx: Float, cy: Float, r: Float) {
                val st = Path().apply {
                    moveTo(cx * s, (cy - r) * s)
                    quadraticTo(cx * s, cy * s, (cx + r) * s, cy * s)
                    quadraticTo(cx * s, cy * s, cx * s, (cy + r) * s)
                    quadraticTo(cx * s, cy * s, (cx - r) * s, cy * s)
                    quadraticTo(cx * s, cy * s, cx * s, (cy - r) * s); close()
                }
                drawPath(st, color)
            }
            star(0.42f, 0.56f, 0.38f); star(0.8f, 0.2f, 0.16f)
        }
        Glyph.Bell, Glyph.BellOff -> {
            val b = Path().apply {
                moveTo(0.16f * s, 0.74f * s); lineTo(0.84f * s, 0.74f * s)
                cubicTo(0.74f * s, 0.62f * s, 0.74f * s, 0.56f * s, 0.74f * s, 0.42f * s)
                cubicTo(0.74f * s, 0.26f * s, 0.64f * s, 0.14f * s, 0.5f * s, 0.14f * s)
                cubicTo(0.36f * s, 0.14f * s, 0.26f * s, 0.26f * s, 0.26f * s, 0.42f * s)
                cubicTo(0.26f * s, 0.56f * s, 0.26f * s, 0.62f * s, 0.16f * s, 0.74f * s); close()
            }
            drawPath(b, color, style = stroke)
            line(0.42f, 0.86f, 0.58f, 0.86f)
            if (g == Glyph.BellOff) line(0.12f, 0.1f, 0.88f, 0.9f)
        }
        Glyph.Vibrate -> {
            drawRoundRect(color, p(0.32f, 0.14f), Size(0.36f * s, 0.72f * s), CornerRadius(0.08f * s), style = stroke)
            line(0.16f, 0.36f, 0.16f, 0.64f); line(0.84f, 0.36f, 0.84f, 0.64f)
        }
        Glyph.Pencil -> {
            line(0.2f, 0.8f, 0.72f, 0.28f); line(0.66f, 0.2f, 0.8f, 0.34f); line(0.16f, 0.88f, 0.3f, 0.84f)
        }
        Glyph.Output -> {
            for (r in listOf(0.3f, 0.6f)) drawArc(color, 200f, 140f, false, p(0.5f - r / 2f, 0.5f - r / 2f), Size(r * s, r * s), style = stroke)
            val t = Path().apply { moveTo(0.5f * s, 0.6f * s); lineTo(0.76f * s, 0.92f * s); lineTo(0.24f * s, 0.92f * s); close() }
            drawPath(t, color)
        }
        Glyph.Chevron -> { line(0.38f, 0.2f, 0.66f, 0.5f); line(0.66f, 0.5f, 0.38f, 0.8f) }
        Glyph.Add -> { line(0.5f, 0.18f, 0.5f, 0.82f); line(0.18f, 0.5f, 0.82f, 0.5f) }
        Glyph.UpDown -> {
            line(0.3f, 0.36f, 0.5f, 0.18f); line(0.5f, 0.18f, 0.7f, 0.36f)
            line(0.3f, 0.64f, 0.5f, 0.82f); line(0.5f, 0.82f, 0.7f, 0.64f)
        }
        Glyph.Lock, Glyph.Unlock -> {
            // Lucchetto: corpo pieno e arco; aperto = arco spostato a destra.
            val open = g == Glyph.Unlock
            drawArc(
                color, 180f, if (open) 160f else 180f, false,
                p(if (open) 0.5f else 0.28f, 0.1f), Size(0.44f * s, 0.5f * s), style = stroke,
            )
            if (!open) {
                line(0.28f, 0.35f, 0.28f, 0.46f); line(0.72f, 0.35f, 0.72f, 0.46f)
            } else line(0.5f, 0.35f, 0.5f, 0.46f)
            drawRoundRect(color, p(0.18f, 0.44f), Size(0.64f * s, 0.48f * s), CornerRadius(0.1f * s))
        }
        Glyph.Note -> {
            // Due crome unite: teste piene, gambi e trave.
            drawOval(color, p(0.14f, 0.66f), Size(0.3f * s, 0.23f * s))
            drawOval(color, p(0.56f, 0.58f), Size(0.3f * s, 0.23f * s))
            line(0.41f, 0.77f, 0.41f, 0.22f)
            line(0.83f, 0.69f, 0.83f, 0.14f)
            val beam = Path().apply {
                moveTo(0.36f * s, 0.18f * s); lineTo(0.88f * s, 0.08f * s); lineTo(0.88f * s, 0.24f * s)
                lineTo(0.36f * s, 0.34f * s); close()
            }
            drawPath(beam, color)
        }
        Glyph.Phone -> {
            drawRoundRect(color, p(0.27f, 0.08f), Size(0.46f * s, 0.84f * s), CornerRadius(0.12f * s), style = stroke)
            line(0.43f, 0.19f, 0.57f, 0.19f)
        }
        Glyph.Storage -> {
            // Tre dischi impilati.
            for (k in 0..2) {
                drawRoundRect(color, p(0.14f, 0.12f + k * 0.27f), Size(0.72f * s, 0.2f * s), CornerRadius(0.07f * s), style = stroke)
                drawCircle(color, sw * 0.6f, p(0.72f, 0.22f + k * 0.27f))
            }
        }
        Glyph.Memory -> {
            drawRoundRect(color, p(0.24f, 0.24f), Size(0.52f * s, 0.52f * s), CornerRadius(0.08f * s), style = stroke)
            drawRoundRect(color, p(0.39f, 0.39f), Size(0.22f * s, 0.22f * s), CornerRadius(0.03f * s))
            for (k in 0..2) {
                val t = 0.36f + k * 0.14f
                line(t, 0.08f, t, 0.18f); line(t, 0.82f, t, 0.92f)
                line(0.08f, t, 0.18f, t); line(0.82f, t, 0.92f, t)
            }
        }
        Glyph.Arrow -> {
            // Freccia di navigazione piena, inclinata (posizione attuale).
            drawPath(roundedPolygon(listOf(p(0.88f, 0.12f), p(0.12f, 0.46f), p(0.48f, 0.52f), p(0.54f, 0.88f)), 0.06f * s), color)
        }
        Glyph.Bolt -> {
            val b = roundedPolygon(
                listOf(p(0.56f, 0.06f), p(0.2f, 0.56f), p(0.48f, 0.56f), p(0.42f, 0.94f), p(0.8f, 0.42f), p(0.52f, 0.42f)),
                0.04f * s,
            )
            drawPath(b, color)
        }
    }
}

/**
 * Poligono con gli angoli smussati: ogni vertice diventa una curva di raggio circa [radius]
 * (ridotto se i lati sono corti), come i simboli pieni di iPhone.
 */
fun roundedPolygon(points: List<Offset>, radius: Float): Path {
    val n = points.size
    val path = Path()
    for (i in 0 until n) {
        val prev = points[(i - 1 + n) % n]
        val cur = points[i]
        val next = points[(i + 1) % n]
        val a = cur - prev
        val b = next - cur
        val la = a.getDistance()
        val lb = b.getDistance()
        val d = minOf(radius, la * 0.45f, lb * 0.45f)
        val start = cur - a * (d / la)
        val end = cur + b * (d / lb)
        if (i == 0) path.moveTo(start.x, start.y) else path.lineTo(start.x, start.y)
        path.quadraticTo(cur.x, cur.y, end.x, end.y)
    }
    path.close()
    return path
}
