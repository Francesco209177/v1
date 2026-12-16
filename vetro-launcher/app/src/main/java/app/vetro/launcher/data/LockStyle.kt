package app.vetro.launcher.data

import android.content.SharedPreferences
import androidx.compose.runtime.Immutable

/**
 * Come è fatta la schermata di blocco di Vetro: orologio (vetro o pieno, peso, colore, dimensione,
 * altezza), riga della data, widget sotto l'ora, i due pulsanti in basso, filtro e sfondo.
 */
@Immutable
data class LockStyle(
    val glass: Boolean = true,
    /** 0 Sottile, 1 Normale, 2 Medio, 3 Pieno. */
    val weight: Int = 3,
    /** Indice in [LockClockColors]. */
    val color: Int = 0,
    /** Dimensione dei numeri, 0..1 (0.5 = normale). */
    val size: Float = 0.5f,
    /** Altezza dei numeri, 0..1 (0 = proporzioni normali, 1 = molto alti). */
    val stretch: Float = 0f,
    /** Il meteo accanto alla data. */
    val dateWeather: Boolean = true,
    /** Widget sotto l'ora (id di [LockWidget]), al massimo [MAX_WIDGETS]. */
    val widgets: List<String> = listOf(LockWidget.Battery.id, LockWidget.Alarm.id, LockWidget.Calendar.id),
    /** Pulsanti in basso a sinistra e a destra (id di [LockAction]). */
    val left: String = LockAction.Torch.id,
    val right: String = LockAction.Camera.id,
    /** Indice in [LockFilter]. */
    val filter: Int = 0,
    /** Sfondo solo per la schermata di blocco: "" = lo stesso della Home, "preset:N" o "lockphoto:<ora>". */
    val wallpaper: String = "",
) {
    /** Grandezza del carattere in sp. */
    val clockSp get() = 76f + size * 56f
    /** Allungamento verticale dei numeri. */
    val clockStretch get() = 1f + stretch * 0.85f

    fun save(e: SharedPreferences.Editor) {
        e.putBoolean("lock_glass", glass)
            .putInt("lock_weight", weight)
            .putInt("lock_color", color)
            .putFloat("lock_size", size)
            .putFloat("lock_stretch", stretch)
            .putBoolean("lock_date_weather", dateWeather)
            .putString("lock_widgets", widgets.joinToString(","))
            .putString("lock_left", left)
            .putString("lock_right", right)
            .putInt("lock_filter", filter)
            .putString("lock_wallpaper", wallpaper)
    }

    companion object {
        const val MAX_WIDGETS = 3

        fun load(sp: SharedPreferences): LockStyle {
            val d = LockStyle()
            return LockStyle(
                glass = sp.getBoolean("lock_glass", d.glass),
                weight = sp.getInt("lock_weight", d.weight).coerceIn(0, 3),
                color = sp.getInt("lock_color", d.color).coerceIn(0, LockClockColors.size - 1),
                size = sp.getFloat("lock_size", d.size).coerceIn(0f, 1f),
                stretch = sp.getFloat("lock_stretch", d.stretch).coerceIn(0f, 1f),
                dateWeather = sp.getBoolean("lock_date_weather", d.dateWeather),
                widgets = sp.getString("lock_widgets", null)?.split(',')?.filter { id -> LockWidget.entries.any { it.id == id } }
                    ?: d.widgets,
                left = sp.getString("lock_left", null) ?: d.left,
                right = sp.getString("lock_right", null) ?: d.right,
                filter = sp.getInt("lock_filter", d.filter).coerceIn(0, LockFilter.entries.size - 1),
                wallpaper = sp.getString("lock_wallpaper", null) ?: d.wallpaper,
            )
        }
    }
}

/** Colori dell'orologio (ARGB): bianco, ghiaccio, sabbia, rosa, menta, lavanda, oro. */
val LockClockColors = longArrayOf(0xFFFFFFFF, 0xFFBFD9FF, 0xFFFFE2B8, 0xFFFFC2D4, 0xFFC4F2DA, 0xFFD3C6FF, 0xFFFFD66B)

val LockWeightNames = listOf("Sottile", "Normale", "Medio", "Pieno")

enum class LockWidget(val id: String, val title: String) {
    Weather("weather", "Meteo"),
    Battery("battery", "Batteria"),
    Alarm("alarm", "Sveglia"),
    Calendar("calendar", "Calendario"),
    Storage("storage", "Spazio");

    companion object {
        fun from(id: String) = entries.firstOrNull { it.id == id }
    }
}

enum class LockAction(val id: String, val title: String) {
    Torch("torch", "Torcia"),
    Camera("camera", "Fotocamera"),
    Silent("silent", "Silenzioso"),
    Dnd("dnd", "Non disturbare"),
    None("none", "Nessuno");

    companion object {
        fun from(id: String) = entries.firstOrNull { it.id == id } ?: None
    }
}

/** Filtri dello sfondo della schermata di blocco, come gli stili che si scorrono in basso su iPhone. */
enum class LockFilter(val title: String) {
    Natural("Naturale"),
    Dark("Scuro"),
    Blur("Sfocato"),
    Mono("Bianco e nero"),
    Vivid("Vivace"),
}
