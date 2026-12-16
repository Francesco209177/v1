package app.vetro.launcher.data

import android.app.ActivityManager
import android.app.AlarmManager
import android.app.NotificationManager
import android.bluetooth.BluetoothManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.content.res.Resources
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.location.LocationManager
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.wifi.WifiManager
import android.nfc.NfcAdapter
import android.os.BatteryManager
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.StatFs
import android.provider.AlarmClock
import android.provider.MediaStore
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlin.math.pow

/** Comandi rapidi disponibili nel Centro di Controllo. */
enum class Control(val id: String, val title: String) {
    Torch("torch", "Torcia"),
    Rotation("rotation", "Rotazione"),
    Dnd("dnd", "Non disturbare"),
    Dark("dark", "Modalità scura"),
    Nfc("nfc", "NFC"),
    Saver("saver", "Risparmio energetico"),
    Record("record", "Registra schermo"),
    Qr("qr", "Scanner QR"),
    Camera("camera", "Fotocamera"),
    Alarm("alarm", "Sveglia"),
    Timer("timer", "Timer"),
    Calc("calc", "Calcolatrice"),
    Location("location", "Posizione"),
    Hotspot("hotspot", "Hotspot"),
    Cast("cast", "Trasmetti schermo"),
    Settings("settings", "Impostazioni");

    companion object {
        fun from(id: String) = entries.firstOrNull { it.id == id }
    }
}

enum class RingMode { Ring, Vibrate, Silent, Dnd }

/**
 * Stato e azioni dei comandi di sistema. Dove Android non permette a un'app di cambiare
 * un'impostazione direttamente (Wi-Fi, Bluetooth, aereo…), si apre il pannello di sistema giusto.
 */
class SystemControls(private val ctx: Context) {
    var wifi by mutableStateOf(false); private set
    var bluetooth by mutableStateOf(false); private set
    var cellular by mutableStateOf(false); private set
    var airplane by mutableStateOf(false); private set
    var torch by mutableStateOf(false); private set
    var rotation by mutableStateOf(false); private set
    var dnd by mutableStateOf(false); private set
    var dark by mutableStateOf(false); private set
    var nfc by mutableStateOf(false); private set
    var saver by mutableStateOf(false); private set
    var location by mutableStateOf(false); private set
    var ringMode by mutableStateOf(RingMode.Ring); private set
    var brightness by mutableFloatStateOf(0.5f); private set
    var volume by mutableFloatStateOf(0.5f); private set
    var battery by mutableIntStateOf(100); private set
    var charging by mutableStateOf(false); private set
    var storageUsed by mutableFloatStateOf(0f); private set
    var ramUsed by mutableFloatStateOf(0f); private set
    var nextAlarm by mutableStateOf<Long?>(null); private set

    private val main = Handler(Looper.getMainLooper())
    private val cam = ctx.getSystemService(CameraManager::class.java)
    private val audio = ctx.getSystemService(AudioManager::class.java)
    private val nm = ctx.getSystemService(NotificationManager::class.java)
    private var torchId: String? = null
    private var torchRegistered = false

    private val torchCallback = object : CameraManager.TorchCallback() {
        override fun onTorchModeChanged(cameraId: String, enabled: Boolean) {
            if (cameraId == torchId) torch = enabled
        }
    }

    private val brightMax by lazy { sysInt("config_screenBrightnessSettingMaximum", 255).coerceAtLeast(1) }
    private val brightMin by lazy { sysInt("config_screenBrightnessSettingMinimum", 1).coerceIn(0, brightMax - 1) }

    private fun sysInt(name: String, def: Int): Int = runCatching {
        val id = Resources.getSystem().getIdentifier(name, "integer", "android")
        if (id != 0) Resources.getSystem().getInteger(id) else def
    }.getOrDefault(def)

    fun refresh() {
        val cr = ctx.contentResolver
        wifi = runCatching { ctx.getSystemService(WifiManager::class.java).isWifiEnabled }.getOrDefault(false)
        bluetooth = runCatching { ctx.getSystemService(BluetoothManager::class.java).adapter?.isEnabled == true }.getOrDefault(false)
        cellular = runCatching {
            val cm = ctx.getSystemService(ConnectivityManager::class.java)
            @Suppress("DEPRECATION")
            cm.allNetworks.any { cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) == true }
        }.getOrDefault(false)
        airplane = Settings.Global.getInt(cr, Settings.Global.AIRPLANE_MODE_ON, 0) == 1
        rotation = Settings.System.getInt(cr, Settings.System.ACCELEROMETER_ROTATION, 0) == 1
        dnd = nm.currentInterruptionFilter > NotificationManager.INTERRUPTION_FILTER_ALL
        dark = (ctx.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        nfc = runCatching { NfcAdapter.getDefaultAdapter(ctx)?.isEnabled == true }.getOrDefault(false)
        saver = ctx.getSystemService(PowerManager::class.java).isPowerSaveMode
        location = runCatching { ctx.getSystemService(LocationManager::class.java).isLocationEnabled }.getOrDefault(false)
        ringMode = when {
            dnd -> RingMode.Dnd
            audio.ringerMode == AudioManager.RINGER_MODE_SILENT -> RingMode.Silent
            audio.ringerMode == AudioManager.RINGER_MODE_VIBRATE -> RingMode.Vibrate
            else -> RingMode.Ring
        }
        val raw = Settings.System.getInt(cr, Settings.System.SCREEN_BRIGHTNESS, brightMax / 2)
        brightness = fromLinear(((raw - brightMin).toFloat() / (brightMax - brightMin)).coerceIn(0f, 1f))
        val vMax = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        volume = (audio.getStreamVolume(AudioManager.STREAM_MUSIC).toFloat() / vMax).safe()
        refreshStats()
    }

    /** Batteria, memoria e prossima sveglia (per il widget ad anelli). */
    fun refreshStats() {
        val b = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        if (b != null) {
            val level = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
            val scale = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100).coerceAtLeast(1)
            if (level >= 0) battery = level * 100 / scale
            val st = b.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
            charging = st == BatteryManager.BATTERY_STATUS_CHARGING || st == BatteryManager.BATTERY_STATUS_FULL
        }
        storageUsed = runCatching {
            val fs = StatFs(Environment.getDataDirectory().path)
            if (fs.totalBytes > 0) 1f - fs.availableBytes.toFloat() / fs.totalBytes else 0f
        }.getOrDefault(0f).safe()
        ramUsed = runCatching {
            val mi = ActivityManager.MemoryInfo()
            ctx.getSystemService(ActivityManager::class.java).getMemoryInfo(mi)
            if (mi.totalMem > 0) 1f - mi.availMem.toFloat() / mi.totalMem else 0f
        }.getOrDefault(0f).safe()
        nextAlarm = runCatching { ctx.getSystemService(AlarmManager::class.java).nextAlarmClock?.triggerTime }.getOrNull()
    }

    fun startTorchWatch() {
        if (torchRegistered) return
        torchId = runCatching {
            cam.cameraIdList.firstOrNull { cam.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true }
        }.getOrNull()
        runCatching { cam.registerTorchCallback(torchCallback, main) }
        torchRegistered = true
    }

    fun stopTorchWatch() {
        if (!torchRegistered) return
        runCatching { cam.unregisterTorchCallback(torchCallback) }
        torchRegistered = false
    }

    // ------------------------------------------------------------ azioni

    fun canWriteSettings() = Settings.System.canWrite(ctx)
    fun hasPolicyAccess() = nm.isNotificationPolicyAccessGranted

    fun requestWriteSettings() = open(
        Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:${ctx.packageName}"))
    )

    fun requestPolicyAccess() = open(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS))

    /** Luminosità 0..1 (scala percettiva). */
    fun applyBrightness(v: Float): Boolean {
        brightness = v.coerceIn(0f, 1f)
        if (!canWriteSettings()) return false
        val cr = ctx.contentResolver
        runCatching {
            Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
            val raw = brightMin + (toLinear(brightness) * (brightMax - brightMin)).toInt()
            Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS, raw)
        }
        return true
    }

    fun applyVolume(v: Float) {
        volume = v.coerceIn(0f, 1f)
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        runCatching { audio.setStreamVolume(AudioManager.STREAM_MUSIC, (volume * max + 0.5f).toInt(), 0) }
    }

    fun applyRingMode(mode: RingMode) {
        if (!hasPolicyAccess()) { requestPolicyAccess(); return }
        runCatching {
            if (mode == RingMode.Dnd) {
                nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_PRIORITY)
            } else {
                if (dnd) nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALL)
                audio.ringerMode = when (mode) {
                    RingMode.Silent -> AudioManager.RINGER_MODE_SILENT
                    RingMode.Vibrate -> AudioManager.RINGER_MODE_VIBRATE
                    else -> AudioManager.RINGER_MODE_NORMAL
                }
            }
        }
        refresh()
    }

    fun isOn(c: Control): Boolean = when (c) {
        Control.Torch -> torch
        Control.Rotation -> rotation
        Control.Dnd -> dnd
        Control.Dark -> dark
        Control.Nfc -> nfc
        Control.Saver -> saver
        Control.Location -> location
        else -> false
    }

    /** Esegue il comando. Restituisce false se non è disponibile sul telefono. */
    fun toggle(c: Control): Boolean = when (c) {
        Control.Torch -> {
            val id = torchId
            if (id == null) false else runCatching { cam.setTorchMode(id, !torch); torch = !torch }.isSuccess
        }
        Control.Rotation -> {
            if (!canWriteSettings()) requestWriteSettings()
            else {
                runCatching {
                    Settings.System.putInt(ctx.contentResolver, Settings.System.ACCELEROMETER_ROTATION, if (rotation) 0 else 1)
                }
                rotation = !rotation
                true
            }
        }
        Control.Dnd -> {
            if (!hasPolicyAccess()) requestPolicyAccess()
            else {
                runCatching {
                    nm.setInterruptionFilter(
                        if (dnd) NotificationManager.INTERRUPTION_FILTER_ALL else NotificationManager.INTERRUPTION_FILTER_PRIORITY
                    )
                }
                refresh()
                true
            }
        }
        Control.Dark -> open(Intent(Settings.ACTION_DISPLAY_SETTINGS))
        Control.Nfc -> open(Intent(Settings.Panel.ACTION_NFC)) || open(Intent(Settings.ACTION_NFC_SETTINGS))
        Control.Saver -> open(Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS))
        Control.Record -> launchPackage("com.miui.screenrecorder") || open(Intent(Settings.ACTION_SETTINGS))
        Control.Qr -> launchPackage("com.xiaomi.scanner") || open(Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA))
        Control.Camera -> open(Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA))
        Control.Alarm -> open(Intent(AlarmClock.ACTION_SHOW_ALARMS))
        Control.Timer -> open(Intent(AlarmClock.ACTION_SHOW_TIMERS)) || open(Intent(AlarmClock.ACTION_SHOW_ALARMS))
        Control.Calc -> open(Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_CALCULATOR)) ||
            launchPackage("com.miui.calculator")
        Control.Location -> open(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
        Control.Hotspot -> open(Intent().setClassName("com.android.settings", "com.android.settings.TetherSettings")) ||
            open(Intent(Settings.ACTION_WIRELESS_SETTINGS))
        Control.Cast -> open(Intent(Settings.ACTION_CAST_SETTINGS))
        Control.Settings -> open(Intent(Settings.ACTION_SETTINGS))
    }

    fun openWifi() = open(Intent(Settings.Panel.ACTION_WIFI)) || open(Intent(Settings.ACTION_WIFI_SETTINGS))
    fun openCellular() = open(Intent(Settings.Panel.ACTION_INTERNET_CONNECTIVITY)) || open(Intent(Settings.ACTION_DATA_ROAMING_SETTINGS))
    fun openBluetooth() = open(Intent(Settings.ACTION_BLUETOOTH_SETTINGS))
    fun openAirplane() = open(Intent(Settings.ACTION_AIRPLANE_MODE_SETTINGS))
    fun openBattery() = open(Intent(Intent.ACTION_POWER_USAGE_SUMMARY)) || open(Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS))
    fun openAlarms() = open(Intent(AlarmClock.ACTION_SHOW_ALARMS))

    /** L'assistente del telefono (es. Gemini o Google Assistant). */
    fun openAssistant(voice: Boolean): Boolean =
        (voice && open(Intent(Intent.ACTION_VOICE_COMMAND))) ||
            open(Intent(Intent.ACTION_ASSIST)) ||
            open(Intent("android.intent.action.VOICE_ASSIST"))

    fun open(i: Intent): Boolean = try {
        ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    } catch (_: ActivityNotFoundException) {
        false
    } catch (_: SecurityException) {
        false
    }

    private fun launchPackage(pkg: String): Boolean {
        val i = ctx.packageManager.getLaunchIntentForPackage(pkg) ?: return false
        return open(i)
    }

    private fun Float.safe() = if (isNaN() || isInfinite()) 0f else coerceIn(0f, 1f)

    private fun toLinear(v: Float) = v.pow(2.2f)
    private fun fromLinear(v: Float) = v.pow(1f / 2.2f)
}
