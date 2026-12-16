package app.vetro.launcher

import android.app.Application
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.mutableIntStateOf
import androidx.core.content.ContextCompat
import app.vetro.launcher.ui.LockRoot

/**
 * Schermata di blocco di Vetro. Si apre quando lo schermo si spegne e resta sopra quella di sistema:
 * scorrendo in alto chiede al sistema di sbloccare (PIN, impronta o sequenza restano quelli del telefono).
 */
class LockActivity : ComponentActivity() {

    private val model get() = (application as VetroApplication).model
    private val keyguard by lazy { getSystemService(KeyguardManager::class.java) }
    private val reset = mutableIntStateOf(0)

    /** Il telefono è stato sbloccato (impronta, volto, PIN…): la schermata non serve più. */
    private val unlocked = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) = finish()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        setShowWhenLocked(true)
        window.isNavigationBarContrastEnforced = false
        ContextCompat.registerReceiver(
            this, unlocked, IntentFilter(Intent.ACTION_USER_PRESENT), ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            // Come su iPhone, "indietro" non fa nulla sulla schermata di blocco (se il telefono è sbloccato la chiude).
            override fun handleOnBackPressed() { if (!keyguard.isKeyguardLocked) finish() }
        })
        setContent { LockRoot(model, reset.intValue, onUnlock = ::unlock, onCamera = ::camera) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        reset.intValue++
    }

    override fun onResume() {
        super.onResume()
        model.onResume()
        reset.intValue++
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (!keyguard.isKeyguardLocked) finish()
    }

    override fun onDestroy() {
        runCatching { unregisterReceiver(unlocked) }
        super.onDestroy()
    }

    private fun unlock() {
        if (!keyguard.isKeyguardLocked) {
            finish()
            return
        }
        keyguard.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
            override fun onDismissSucceeded() = finish()
            override fun onDismissError() = finish()
        })
    }

    private fun camera() {
        val secure = keyguard.isKeyguardLocked
        val action = if (secure) MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA_SECURE else MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA
        runCatching { startActivity(Intent(action)) }
    }

    companion object {
        private var registered = false

        /** Ascolta lo spegnimento dello schermo (solo finché il processo di Vetro è vivo, cioè quasi sempre: è la Home). */
        fun register(app: Application) {
            if (registered) return
            registered = true
            val r = object : BroadcastReceiver() {
                override fun onReceive(c: Context, i: Intent) = show(c)
            }
            ContextCompat.registerReceiver(app, r, IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED)
        }

        private fun inCall(ctx: Context): Boolean {
            val mode = ctx.getSystemService(AudioManager::class.java)?.mode ?: return false
            return mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_IN_COMMUNICATION ||
                mode == AudioManager.MODE_RINGTONE || mode == AudioManager.MODE_CALL_SCREENING
        }

        fun show(ctx: Context) {
            val app = ctx.applicationContext as? VetroApplication ?: return
            if (!app.model.settings.lockScreen || inCall(ctx)) return
            runCatching {
                ctx.startActivity(
                    Intent(ctx, LockActivity::class.java).addFlags(
                        Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION or
                            Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS
                    )
                )
            }
        }

        /**
         * Su HyperOS/MIUI servono due permessi in più: "Mostra sulla schermata di blocco" e
         * "Apri nuove finestre in background". Apre la pagina giusta (o Info app se non esiste).
         */
        fun openExtraPermissions(ctx: Context) {
            val miui = Intent("miui.intent.action.APP_PERM_EDITOR")
                .setClassName("com.miui.securitycenter", "com.miui.permcenter.permissions.PermissionsEditorActivity")
                .putExtra("extra_pkgname", ctx.packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            val ok = runCatching { ctx.startActivity(miui) }.isSuccess
            if (!ok) runCatching {
                ctx.startActivity(
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.fromParts("package", ctx.packageName, null))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            }
        }

        val isXiaomi: Boolean get() = Build.MANUFACTURER.equals("Xiaomi", ignoreCase = true)
    }
}
