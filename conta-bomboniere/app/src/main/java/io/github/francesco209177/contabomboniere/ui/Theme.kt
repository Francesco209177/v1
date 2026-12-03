package io.github.francesco209177.contabomboniere.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

// Tavolozza rosa confetto, uguale su ogni telefono (non segue i colori dello sfondo di sistema).
private val LightColors = lightColorScheme(
    primary = Color(0xFF8E4A5B),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFFFD9E0),
    onPrimaryContainer = Color(0xFF723344),
    inversePrimary = Color(0xFFFFB1C1),
    secondary = Color(0xFF75565C),
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFFFD9DF),
    onSecondaryContainer = Color(0xFF5B3F45),
    tertiary = Color(0xFF7A5732),
    onTertiary = Color(0xFFFFFFFF),
    tertiaryContainer = Color(0xFFFFDCBB),
    onTertiaryContainer = Color(0xFF5F401D),
    background = Color(0xFFFFF8F7),
    onBackground = Color(0xFF22191B),
    surface = Color(0xFFFFF8F7),
    onSurface = Color(0xFF22191B),
    surfaceVariant = Color(0xFFF3DDE0),
    onSurfaceVariant = Color(0xFF524345),
    surfaceTint = Color(0xFF8E4A5B),
    inverseSurface = Color(0xFF382E2F),
    inverseOnSurface = Color(0xFFFEEDEE),
    error = Color(0xFFBA1A1A),
    onError = Color(0xFFFFFFFF),
    errorContainer = Color(0xFFFFDAD6),
    onErrorContainer = Color(0xFF93000A),
    outline = Color(0xFF847375),
    outlineVariant = Color(0xFFD6C2C4),
    scrim = Color(0xFF000000),
    surfaceBright = Color(0xFFFFF8F7),
    surfaceContainer = Color(0xFFFBEAEB),
    surfaceContainerHigh = Color(0xFFF5E4E6),
    surfaceContainerHighest = Color(0xFFF0DEE0),
    surfaceContainerLow = Color(0xFFFFF0F1),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceDim = Color(0xFFE7D6D8),
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFFFFB1C1),
    onPrimary = Color(0xFF561D2E),
    primaryContainer = Color(0xFF723344),
    onPrimaryContainer = Color(0xFFFFD9E0),
    inversePrimary = Color(0xFF8E4A5B),
    secondary = Color(0xFFE4BDC3),
    onSecondary = Color(0xFF43292F),
    secondaryContainer = Color(0xFF5B3F45),
    onSecondaryContainer = Color(0xFFFFD9DF),
    tertiary = Color(0xFFECBE90),
    onTertiary = Color(0xFF452B08),
    tertiaryContainer = Color(0xFF5F401D),
    onTertiaryContainer = Color(0xFFFFDCBB),
    background = Color(0xFF1A1112),
    onBackground = Color(0xFFF0DEE0),
    surface = Color(0xFF1A1112),
    onSurface = Color(0xFFF0DEE0),
    surfaceVariant = Color(0xFF524345),
    onSurfaceVariant = Color(0xFFD6C2C4),
    surfaceTint = Color(0xFFFFB1C1),
    inverseSurface = Color(0xFFF0DEE0),
    inverseOnSurface = Color(0xFF382E2F),
    error = Color(0xFFFFB4AB),
    onError = Color(0xFF690005),
    errorContainer = Color(0xFF93000A),
    onErrorContainer = Color(0xFFFFDAD6),
    outline = Color(0xFF9F8C8F),
    outlineVariant = Color(0xFF524345),
    scrim = Color(0xFF000000),
    surfaceBright = Color(0xFF423738),
    surfaceContainer = Color(0xFF271D1F),
    surfaceContainerHigh = Color(0xFF312829),
    surfaceContainerHighest = Color(0xFF3D3234),
    surfaceContainerLow = Color(0xFF22191B),
    surfaceContainerLowest = Color(0xFF140C0D),
    surfaceDim = Color(0xFF1A1112),
)

// Un colore per persona, per riconoscerla a colpo d'occhio. Sono toni medi: il bianco ci si legge
// sopra e restano visibili sia sul tema chiaro sia su quello scuro.
private val PersonPalette = listOf(
    Color(0xFFA63D5F),
    Color(0xFF9A5B00),
    Color(0xFF00766C),
    Color(0xFF4A5AB5),
    Color(0xFF7A4BA3),
    Color(0xFF3F7A34),
    Color(0xFF8A5A3C),
    Color(0xFF4C6878),
)

/** Colore stabile per persona: dipende solo dal suo id, che non cambia mai. */
fun personColor(personId: Long): Color = PersonPalette[(personId - 1).mod(PersonPalette.size)]

@Composable
fun BomboniereTheme(darkTheme: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (darkTheme) DarkColors else LightColors, content = content)
}
