package app.vetro.launcher.ui

import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.em
import app.vetro.launcher.R
import kotlin.math.exp

/**
 * Carattere dell'interfaccia: Inter (SIL Open Font License), molto vicino al carattere di sistema di iPhone.
 * Come lì, sotto i 20 punti si usa il taglio "Text" (più aperto), sopra il taglio "Display" (più stretto).
 */
val InterText = FontFamily(
    Font(R.font.inter_light, FontWeight.Light),
    Font(R.font.inter_regular, FontWeight.Normal),
    Font(R.font.inter_medium, FontWeight.Medium),
    Font(R.font.inter_semibold, FontWeight.SemiBold),
    Font(R.font.inter_bold, FontWeight.Bold),
)

val InterDisplay = FontFamily(
    Font(R.font.inter_display_light, FontWeight.Light),
    Font(R.font.inter_display_regular, FontWeight.Normal),
    Font(R.font.inter_display_medium, FontWeight.Medium),
    Font(R.font.inter_display_semibold, FontWeight.SemiBold),
    Font(R.font.inter_display_bold, FontWeight.Bold),
)

fun familyFor(size: TextUnit): FontFamily = if (size.isSp && size.value >= 20f) InterDisplay else InterText

/**
 * Spaziatura dinamica: leggermente aperta nei testi piccoli, sempre più stretta salendo di corpo,
 * come fa il carattere di iPhone (curva consigliata dagli autori di Inter).
 */
fun trackingFor(size: TextUnit): TextUnit {
    if (!size.isSp) return 0.em
    val px = size.value
    return if (px >= 20f) (-0.0004f * (px - 20f)).coerceAtLeast(-0.014f).em
    else (-0.0223f + 0.185f * exp(-0.1745f * px)).em
}
