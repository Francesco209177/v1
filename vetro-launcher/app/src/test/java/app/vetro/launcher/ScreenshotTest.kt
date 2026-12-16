package app.vetro.launcher

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.pm.LauncherActivityInfo
import android.content.pm.LauncherApps
import android.content.pm.PackageInfo
import android.content.pm.ResolveInfo
import android.graphics.drawable.AdaptiveIconDrawable
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Process
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.inset
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import app.vetro.launcher.ui.Glyph
import app.vetro.launcher.ui.drawGlyph
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Screenshot della vera interfaccia, senza telefono (Robolectric + grafica nativa). */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "it-rIT-w411dp-h891dp-xxhdpi")
class ScreenshotTest {
    @get:Rule
    val rule = createEmptyComposeRule()

    private val ctx: Context get() = ApplicationProvider.getApplicationContext()

    private class Fake(val pkg: String, val label: String, val glyph: Glyph, val c1: Int, val c2: Int)

    private val fakes = listOf(
        Fake("com.google.android.dialer", "Telefono", Glyph.Bell, 0xFF34C759.toInt(), 0xFF1E9E45.toInt()),
        Fake("com.google.android.apps.messaging", "Messaggi", Glyph.Sparkle, 0xFF3BD16F.toInt(), 0xFF16A34A.toInt()),
        Fake("com.android.chrome", "Browser", Glyph.Globe, 0xFF2F80FF.toInt(), 0xFF5BC0FF.toInt()),
        Fake("com.android.camera", "Fotocamera", Glyph.Camera, 0xFF4A4A52.toInt(), 0xFF1C1C22.toInt()),
        Fake("com.google.android.gm", "Posta", Glyph.Info, 0xFF1E88FF.toInt(), 0xFF0A5BD6.toInt()),
        Fake("com.android.calendar", "Calendario", Glyph.Grid, 0xFFFFFFFF.toInt(), 0xFFECECEC.toInt()),
        Fake("com.miui.gallery", "Galleria", Glyph.Sun, 0xFFFF9F0A.toInt(), 0xFFFF375F.toInt()),
        Fake("com.android.deskclock", "Orologio", Glyph.Alarm, 0xFF1C1C1E.toInt(), 0xFF000000.toInt()),
        Fake("com.miui.weather2", "Meteo", Glyph.Sun, 0xFF3AA0FF.toInt(), 0xFF1D5FD6.toInt()),
        Fake("com.google.android.apps.maps", "Mappe", Glyph.Location, 0xFF34C759.toInt(), 0xFFFFD60A.toInt()),
        Fake("com.miui.notes", "Note", Glyph.Pencil, 0xFFFFD60A.toInt(), 0xFFFFB800.toInt()),
        Fake("com.android.vending", "Store", Glyph.Play, 0xFF5E5CE6.toInt(), 0xFF0A84FF.toInt()),
        Fake("com.google.android.youtube", "Video", Glyph.Play, 0xFFFF3B30.toInt(), 0xFFB3001B.toInt()),
        Fake("com.miui.calculator", "Calcolatrice", Glyph.Calc, 0xFFFF9500.toInt(), 0xFFFF6A00.toInt()),
        Fake("com.android.contacts", "Contatti", Glyph.Info, 0xFF8E8E93.toInt(), 0xFF5A5A60.toInt()),
        Fake("com.android.fileexplorer", "File", Glyph.Grid, 0xFF0A84FF.toInt(), 0xFF64D2FF.toInt()),
        Fake("com.miui.securitycenter", "Sicurezza", Glyph.Check, 0xFF30D158.toInt(), 0xFF0E8F3A.toInt()),
        Fake("com.whatsapp", "WhatsApp", Glyph.Mic, 0xFF25D366.toInt(), 0xFF128C7E.toInt()),
        Fake("com.instagram.android", "Instagram", Glyph.Camera, 0xFFFF2D92.toInt(), 0xFFFF9F0A.toInt()),
        Fake("com.spotify.music", "Musica", Glyph.Speaker, 0xFFBF5AF2.toInt(), 0xFF5E5CE6.toInt()),
        Fake("com.android.settings", "Impostazioni", Glyph.Gear, 0xFF8E8E93.toInt(), 0xFF3A3A3C.toInt()),
        Fake("com.android.soundrecorder", "Registratore", Glyph.Mic, 0xFF9B51E0.toInt(), 0xFF6A1B9A.toInt()),
        Fake("com.google.android.apps.books", "Libri", Glyph.Grid, 0xFFFF9F0A.toInt(), 0xFFFF6A00.toInt()),
        Fake("com.mi.health", "Salute", Glyph.Plus, 0xFFFF375F.toInt(), 0xFFFF2D55.toInt()),
    )

    private fun icon(f: Fake): AdaptiveIconDrawable {
        val bg = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(f.c1, f.c2))
        val img = ImageBitmap(216, 216)
        val glyphColor = if (f.c1 == 0xFFFFFFFF.toInt()) Color(0xFFFF3B30) else Color.White
        CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, androidx.compose.ui.graphics.Canvas(img), Size(216f, 216f)) {
            inset(74f) { drawGlyph(f.glyph, glyphColor) }
        }
        return AdaptiveIconDrawable(bg, BitmapDrawable(ctx.resources, img.asAndroidBitmap()))
    }

    private fun installFakeApps() {
        val pm = shadowOf(ctx.packageManager)
        val la = shadowOf(ctx.getSystemService(LauncherApps::class.java))
        val internalCls = Class.forName("android.content.pm.LauncherActivityInfoInternal")
        val incCls = Class.forName("android.content.pm.IncrementalStatesInfo")
        val ctor = LauncherActivityInfo::class.java.getDeclaredConstructor(Context::class.java, internalCls).apply { isAccessible = true }
        for (f in fakes) {
            val app = ApplicationInfo().apply { packageName = f.pkg; flags = ApplicationInfo.FLAG_INSTALLED; enabled = true }
            val act = ActivityInfo().apply {
                packageName = f.pkg; name = "${f.pkg}.Main"; applicationInfo = app
                nonLocalizedLabel = f.label; enabled = true; exported = true
            }
            pm.installPackage(PackageInfo().apply { packageName = f.pkg; applicationInfo = app; activities = arrayOf(act) })
            val d = icon(f)
            pm.setApplicationIcon(f.pkg, d)
            pm.setUnbadgedApplicationIcon(f.pkg, d)
            pm.addActivityIcon(ComponentName(f.pkg, act.name), d)
            val inc = incCls.getConstructor(Boolean::class.java, Float::class.java, Long::class.java).newInstance(false, 1f, 0L)
            val internal = internalCls.getConstructor(ActivityInfo::class.java, incCls, android.os.UserHandle::class.java)
                .newInstance(act, inc, Process.myUserHandle())
            la.addActivity(Process.myUserHandle(), ctor.newInstance(ctx, internal))
        }
        // Il Calendario predefinito (la sua icona mostra la data di oggi).
        val cal = ResolveInfo().apply {
            activityInfo = ActivityInfo().apply { packageName = "com.android.calendar"; name = "com.android.calendar.Main" }
        }
        pm.addResolveInfoForIntent(Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_CALENDAR), cal)
    }

    private fun prepare(
        welcomed: Boolean = true,
        iconStyle: String? = null,
        widgetSet: String? = null,
        activity: Class<out android.app.Activity> = MainActivity::class.java,
        weather: Boolean = true,
        intent: Intent? = null,
        prefs: android.content.SharedPreferences.Editor.() -> Unit = {},
    ) {
        ctx.getSharedPreferences("vetro", Context.MODE_PRIVATE).edit().apply {
            putBoolean("welcomed", welcomed)
            if (iconStyle != null) putString("icon_style", iconStyle)
            if (widgetSet != null) putString("widget_set", widgetSet)
            prefs()
        }.commit()
        if (!weather) ctx.getSharedPreferences("vetro_weather", Context.MODE_PRIVATE).edit().clear().commit()
        else ctx.getSharedPreferences("vetro_weather", Context.MODE_PRIVATE).edit()
            .putString("city", "Milano").putInt("temp", 21).putInt("code", 1).putBoolean("day", true)
            .putInt("max", 24).putInt("min", 14).putLong("updated", System.currentTimeMillis()).commit()
        installFakeApps()
        if (intent != null) ActivityScenario.launch<android.app.Activity>(intent) else ActivityScenario.launch(activity)
        // Le icone "tremano" all'infinito in modifica: il tempo avanza solo a mano.
        rule.mainClock.autoAdvance = false
        val model = (ctx as VetroApplication).model
        repeat(100) {
            if (model.apps.isEmpty()) {
                org.robolectric.shadows.ShadowLooper.idleMainLooper(50, java.util.concurrent.TimeUnit.MILLISECONDS)
                Thread.sleep(50)
            }
        }
        repeat(3) {
            Thread.sleep(400)
            settle(500)
        }
    }

    private fun settle(ms: Long = 1500) {
        rule.mainClock.advanceTimeBy(ms)
        rule.waitForIdle()
    }

    private fun shot(name: String) = rule.onRoot().captureRoboImage("build/shots/$name.png")

    @Test
    fun home() {
        prepare()
        shot("1-home")
    }

    @Test
    fun homeGlassIcons() {
        prepare(iconStyle = "clear")
        shot("2-home-vetro")
    }

    @Test
    fun controlCenter() {
        prepare()
        rule.onRoot().performTouchInput {
            swipe(Offset(width * 0.8f, height * 0.12f), Offset(width * 0.8f, height * 0.5f), 250)
        }
        settle()
        shot("3-centro-controllo")

    }

    @Test
    fun customize() {
        prepare()
        rule.onRoot().performTouchInput { longClick(Offset(width * 0.25f, height * 0.15f)) }
        settle()
        shot("4-modifica")
        rule.onNodeWithText("Personalizza").performClick()
        settle()
        settle()
        shot("5-personalizza-icone")
        rule.mainClock.autoAdvance = true
        rule.onNodeWithTag("tab-2").performClick()
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        settle()
        shot("6-personalizza-vetro")
    }

    @Test
    fun squareWidgets() {
        prepare(widgetSet = "weather_calendar", iconStyle = "default")
        shot("8-home-meteo-calendario")
    }

    @Test
    fun library() {
        prepare()
        repeat(3) {
            rule.onRoot().performTouchInput { swipe(Offset(width * 0.85f, height * 0.6f), Offset(width * 0.1f, height * 0.6f), 200) }
            settle()
        }
        settle()
        shot("9-libreria")
        rule.mainClock.autoAdvance = true
        rule.onNodeWithText("Libreria app").performClick()
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        settle()
        settle()
        shot("10-libreria-elenco")
    }

    @Test
    fun lockScreen() {
        androidx.compose.runtime.snapshots.Snapshot.withMutableSnapshot {
            app.vetro.launcher.data.Notifs.counts.putAll(mapOf("com.whatsapp" to 3, "com.google.android.gm" to 2, "com.instagram.android" to 1))
        }
        prepare(activity = LockActivity::class.java)
        shot("11-schermata-blocco")
        app.vetro.launcher.data.Notifs.counts.clear()
    }

    private fun tap(tag: String) {
        rule.mainClock.autoAdvance = true
        rule.onNodeWithTag(tag).performClick()
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        settle()
    }

    @Test
    fun lockTall() {
        prepare(activity = LockActivity::class.java) {
            putFloat("lock_stretch", 1f)
            putFloat("lock_size", 0.62f)
            putInt("lock_weight", 3)
            putString("lock_widgets", "weather,battery,alarm")
            putString("lock_wallpaper", "preset:7")
        }
        shot("15-blocco-numeri-alti")
    }

    @Test
    fun lockEditor() {
        val i = Intent(ctx, LockActivity::class.java).putExtra(LockActivity.EXTRA_EDIT, true)
        prepare(intent = i)
        shot("16-blocco-editor")
        tap("lock-clock")
        settle()
        shot("17-blocco-carattere")
        tap("lockglass-1")
        settle()
        shot("18-blocco-carattere-pieno")
    }

    @Test
    fun lockGallery() {
        prepare(activity = LockActivity::class.java)
        rule.onRoot().performTouchInput { longClick(Offset(width * 0.5f, height * 0.6f)) }
        settle()
        settle()
        shot("19-blocco-galleria")
    }

    @Test
    fun notificationCenter() {
        val now = System.currentTimeMillis()
        fun n(k: String, pkg: String, t: String, x: String, min: Int) =
            app.vetro.launcher.data.NotifItem(k, pkg, t, x, now - min * 60_000L, null, true)
        prepare()
        androidx.compose.runtime.snapshots.Snapshot.withMutableSnapshot {
            app.vetro.launcher.data.Notifs.connected = true
            app.vetro.launcher.data.Notifs.items.addAll(
                listOf(
                    n("1", "com.whatsapp", "Mamma", "Stasera ceni a casa? Ho fatto le lasagne", 2),
                    n("2", "com.google.android.gm", "Corriere", "Il tuo pacco arriva oggi tra le 14 e le 18", 18),
                    n("3", "com.whatsapp", "Luca", "Partita alle 21, ci sei?", 25),
                    n("4", "com.instagram.android", "Instagram", "a giulia_r piace la tua foto", 70),
                    n("5", "com.whatsapp", "Calcetto", "Marco: porto io il pallone", 95),
                )
            )
        }
        settle()
        rule.onRoot().performTouchInput {
            swipe(Offset(width * 0.2f, height * 0.12f), Offset(width * 0.2f, height * 0.5f), 250)
        }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        settle()
        shot("12-centro-notifiche")
        androidx.compose.runtime.snapshots.Snapshot.withMutableSnapshot {
            app.vetro.launcher.data.Notifs.items.clear()
            app.vetro.launcher.data.Notifs.connected = false
        }
    }

    /** Primo avvio senza posizione né accesso alle notifiche: niente "--°", e il Centro Notifiche spiega cosa fare. */
    @Test
    fun firstRun() {
        prepare(weather = false)
        shot("13-home-senza-permessi")
        rule.onRoot().performTouchInput {
            swipe(Offset(width * 0.2f, height * 0.12f), Offset(width * 0.2f, height * 0.5f), 250)
        }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        settle()
        shot("14-notifiche-senza-accesso")
    }

    @Test
    fun welcome() {
        prepare(welcomed = false)
        settle(1500)
        shot("7-benvenuto")
    }
}
