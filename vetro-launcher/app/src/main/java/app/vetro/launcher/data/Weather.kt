package app.vetro.launcher.data

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Geocoder
import android.location.Location
import android.location.LocationManager
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import kotlin.coroutines.resume
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

@Immutable
data class WeatherInfo(
    val city: String,
    val temp: Int,
    val code: Int,
    val isDay: Boolean,
    val max: Int,
    val min: Int,
    val updated: Long,
)

enum class WeatherStatus { Ok, NeedsPermission, NoLocation, Error, Loading }

/** Meteo per il widget: posizione approssimativa + Open-Meteo (gratuito, senza account). */
class WeatherRepository(private val context: Context) {
    private val sp = context.getSharedPreferences("vetro_weather", Context.MODE_PRIVATE)

    var info by mutableStateOf(loadCached())
        private set
    var status by mutableStateOf(if (loadCached() != null) WeatherStatus.Ok else WeatherStatus.Loading)
        private set

    /** true dopo che il widget ha già chiesto la posizione una volta. */
    var askedPermission: Boolean
        get() = sp.getBoolean("asked_permission", false)
        set(v) { sp.edit().putBoolean("asked_permission", v).apply() }

    fun hasPermission() =
        context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    suspend fun refreshIfStale(maxAgeMs: Long = 30 * 60 * 1000L) {
        val i = info
        if (i != null && System.currentTimeMillis() - i.updated < maxAgeMs) return
        refresh()
    }

    suspend fun refresh() {
        if (!hasPermission()) { status = WeatherStatus.NeedsPermission; return }
        val loc = location()
        if (loc == null) { if (info == null) status = WeatherStatus.NoLocation; return }
        val result = withContext(Dispatchers.IO) { runCatching { fetch(loc) }.getOrNull() }
        if (result == null) { if (info == null) status = WeatherStatus.Error; return }
        info = result
        status = WeatherStatus.Ok
        save(result)
    }

    @Suppress("MissingPermission")
    private suspend fun location(): Location? {
        val lm = context.getSystemService(LocationManager::class.java) ?: return null
        val last = listOf(LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER, LocationManager.GPS_PROVIDER)
            .mapNotNull { p -> runCatching { lm.getLastKnownLocation(p) }.getOrNull() }
            .maxByOrNull { it.time }
        if (last != null && System.currentTimeMillis() - last.time < 3 * 60 * 60 * 1000L) return last
        val fresh = withTimeoutOrNull(10_000) {
            suspendCancellableCoroutine<Location?> { cont ->
                runCatching {
                    lm.getCurrentLocation(LocationManager.NETWORK_PROVIDER, null, context.mainExecutor) { cont.resume(it) }
                }.onFailure { cont.resume(null) }
            }
        }
        return fresh ?: last
    }

    private fun fetch(loc: Location): WeatherInfo {
        val lat = String.format(Locale.US, "%.3f", loc.latitude)
        val lon = String.format(Locale.US, "%.3f", loc.longitude)
        val url = URL(
            "https://api.open-meteo.com/v1/forecast?latitude=$lat&longitude=$lon" +
                "&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min" +
                "&forecast_days=1&timezone=auto"
        )
        val conn = (url.openConnection() as HttpURLConnection).apply {
            connectTimeout = 8000; readTimeout = 8000
        }
        val body = try { conn.inputStream.bufferedReader().use { it.readText() } } finally { conn.disconnect() }
        val o = JSONObject(body)
        val cur = o.getJSONObject("current")
        val daily = o.getJSONObject("daily")
        @Suppress("DEPRECATION")
        val city = runCatching {
            Geocoder(context, Locale.getDefault()).getFromLocation(loc.latitude, loc.longitude, 1)
                ?.firstOrNull()?.let { it.locality ?: it.subAdminArea ?: it.adminArea }
        }.getOrNull() ?: info?.city ?: "Qui"
        return WeatherInfo(
            city = city,
            temp = cur.getDouble("temperature_2m").roundToInt(),
            code = cur.getInt("weather_code"),
            isDay = cur.optInt("is_day", 1) == 1,
            max = daily.getJSONArray("temperature_2m_max").getDouble(0).roundToInt(),
            min = daily.getJSONArray("temperature_2m_min").getDouble(0).roundToInt(),
            updated = System.currentTimeMillis(),
        )
    }

    private fun loadCached(): WeatherInfo? {
        if (!sp.contains("temp")) return null
        return WeatherInfo(
            sp.getString("city", "")!!, sp.getInt("temp", 0), sp.getInt("code", 0), sp.getBoolean("day", true),
            sp.getInt("max", 0), sp.getInt("min", 0), sp.getLong("updated", 0L),
        )
    }

    private fun save(w: WeatherInfo) {
        sp.edit().putString("city", w.city).putInt("temp", w.temp).putInt("code", w.code).putBoolean("day", w.isDay)
            .putInt("max", w.max).putInt("min", w.min).putLong("updated", w.updated).apply()
    }

    companion object {
        fun describe(code: Int): String = when (code) {
            0 -> "Sereno"
            1, 2 -> "Poco nuvoloso"
            3 -> "Nuvoloso"
            45, 48 -> "Nebbia"
            in 51..57 -> "Pioviggine"
            in 61..67 -> "Pioggia"
            in 71..77 -> "Neve"
            in 80..82 -> "Rovesci"
            85, 86 -> "Rovesci di neve"
            in 95..99 -> "Temporale"
            else -> "—"
        }
    }
}
