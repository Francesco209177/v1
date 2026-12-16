package app.vetro.launcher.data

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** Preferenze dell'utente, osservabili da Compose. */
class LauncherSettings(context: Context) {
    private val sp = context.getSharedPreferences("vetro", Context.MODE_PRIVATE)

    /** "preset:N" oppure "photo:<timestamp>". */
    var wallpaper by mutableStateOf(sp.getString("wallpaper", "preset:0")!!)
        private set
    /** Stile icone: default, dark, clear, tinted. */
    var iconStyle by mutableStateOf(IconStyle.from(sp.getString("icon_style", null)))
        private set
    /** Tonalità (0..360) per lo stile "Tonalità". */
    var tintHue by mutableStateOf(sp.getFloat("tint_hue", 210f))
        private set
    var glassFull by mutableStateOf(sp.getBoolean("glass_full", true))
        private set
    var showLabels by mutableStateOf(sp.getBoolean("labels", true))
        private set
    /** Quali widget mostrare in cima alla prima pagina. */
    var widgetSet by mutableStateOf(WidgetSet.from(sp.getString("widget_set", null)))
        private set
    /** Usa le icone ridisegnate per le app di sistema (Telefono, Messaggi, Fotocamera…). */
    var themedIcons by mutableStateOf(sp.getBoolean("themed_icons", true))
        private set
    var welcomed by mutableStateOf(sp.getBoolean("welcomed", false))
        private set
    /** Stile dei pannelli e dei moduli (dock, widget, Centro di Controllo). */
    var panelStyle by mutableStateOf(PanelStyle.from(sp.getString("panel_style", null)))
        private set
    /** Trasparenza del vetro 0..1 (1 = vetro chiarissimo). */
    var glassClarity by mutableStateOf(sp.getFloat("glass_clarity", 0.65f))
        private set
    /** "Sfumatura liquida" 0..1: quanto il vetro sfoca ciò che c'è dietro. */
    var glassBlur by mutableStateOf(sp.getFloat("glass_blur", 0.4f))
        private set
    /** Colore d'accento (indice in [AccentColors]). */
    var accent by mutableStateOf(sp.getInt("accent", 0))
        private set
    /** Schermata di blocco di Vetro sopra quella di sistema (si attiva a schermo spento). */
    var lockScreen by mutableStateOf(sp.getBoolean("lock_screen", true))
        private set
    /** Aspetto della schermata di blocco (orologio, widget, pulsanti, filtro, sfondo). */
    var lockStyle by mutableStateOf(LockStyle.load(sp))
        private set
    /** Comandi rapidi del Centro di Controllo, in ordine. */
    var controls by mutableStateOf(
        sp.getString("controls", null)?.split(',')?.filter { it.isNotBlank() } ?: DEFAULT_CONTROLS
    )
        private set

    fun updateWallpaper(v: String) { wallpaper = v; sp.edit().putString("wallpaper", v).apply() }
    fun updateWidgetSet(v: WidgetSet) { widgetSet = v; sp.edit().putString("widget_set", v.id).apply() }
    fun updateThemedIcons(v: Boolean) { themedIcons = v; sp.edit().putBoolean("themed_icons", v).apply() }
    fun updateIconStyle(v: IconStyle) { iconStyle = v; sp.edit().putString("icon_style", v.id).apply() }
    fun updateTintHue(v: Float) { tintHue = v; sp.edit().putFloat("tint_hue", v).apply() }
    fun updateGlassFull(v: Boolean) { glassFull = v; sp.edit().putBoolean("glass_full", v).apply() }
    fun updateShowLabels(v: Boolean) { showLabels = v; sp.edit().putBoolean("labels", v).apply() }
    fun markWelcomed() { welcomed = true; sp.edit().putBoolean("welcomed", true).apply() }
    fun updatePanelStyle(v: PanelStyle) { panelStyle = v; sp.edit().putString("panel_style", v.id).apply() }
    fun updateGlassClarity(v: Float) { glassClarity = v; sp.edit().putFloat("glass_clarity", v).apply() }
    fun updateGlassBlur(v: Float) { glassBlur = v; sp.edit().putFloat("glass_blur", v).apply() }
    fun updateAccent(v: Int) { accent = v; sp.edit().putInt("accent", v).apply() }
    fun updateLockScreen(v: Boolean) { lockScreen = v; sp.edit().putBoolean("lock_screen", v).apply() }
    fun updateLockStyle(v: LockStyle) { lockStyle = v; sp.edit().also { v.save(it) }.apply() }
    fun updateControls(v: List<String>) { controls = v; sp.edit().putString("controls", v.joinToString(",")).apply() }

    companion object {
        /** Come nel Centro di Controllo di iPhone: rotazione e duplica schermo, poi torcia, timer, calcolatrice, fotocamera, QR. */
        val DEFAULT_CONTROLS = listOf("rotation", "cast", "torch", "timer", "calc", "camera", "qr", "record")
    }
}

enum class IconStyle(val id: String, val title: String) {
    Default("default", "Predefinito"),
    Dark("dark", "Scuro"),
    Clear("clear", "Vetro"),
    Tinted("tinted", "Tonalità");

    companion object {
        fun from(id: String?) = entries.firstOrNull { it.id == id } ?: Dark
    }
}

enum class PanelStyle(val id: String, val title: String) {
    Liquid("liquid", "Vetro liquido"),
    Frosted("frosted", "Smerigliato"),
    Neo("neo", "Neo scuro"),
    Outline("outline", "Contorno");

    companion object {
        fun from(id: String?) = entries.firstOrNull { it.id == id } ?: Liquid
    }
}

/** Tavolozza degli accenti (ARGB). L'ultimo valore è l'arcobaleno: usa la tonalità scelta. */
val AccentColors = longArrayOf(0xFF3EC6F0, 0xFF0A84FF, 0xFFA35CFF, 0xFFFF9F0A, 0xFFFF5A5F, 0xFFFF8FB8, 0xFFF2F2F7)

enum class WidgetSet(val id: String, val title: String) {
    Today("today", "Meteo, Musica e Batterie"),
    WeatherCalendar("weather_calendar", "Meteo e Calendario");

    companion object {
        fun from(id: String?) = entries.firstOrNull { it.id == id } ?: Today
    }
}
