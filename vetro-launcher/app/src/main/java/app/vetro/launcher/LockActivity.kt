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
import androidx.compose.runtime.mutableStateOf
import androidx.core.content.ContextCompat
import app.vetro.launcher.ui.LockMode
import app.vetro.launcher.ui.LockRoot

/**
 * Schermata di blocco di Vetro. Si apre quando lo schermo si spegne e resta sopra quella di sistema:
 * scorrendo in alto chiede al sistema di sbloccare (PIN, impronta o sequenza restano quelli del telefono).
 * Tenendo premuto (dopo lo sblocco) si sceglie lo sfondo o si personalizza; da Personalizza della Home
 * si apre direttamente l'editor.
 */
class LockActivity : ComponentActivity() {

    private val model get() = (application as VetroApplication).model
    private val keyguard by lazy { getSystemService(KeyguardManager::class.java) }
    private val reset = mutableIntStateOf(0)
    private val mode = mutableStateOf(LockMode.Normal)

    /** Aperta da Personalizza della Home: chiudendo l'editor si torna lì. */
    private var fromHome = false

    /** Sblocco chiesto per personalizzare: allo sblocco non bisogna chiudere. */
    private var customizing = false

    /** Il telefono è stato sbloccato (impronta, volto, PIN…): la schermata non serve più. */
    private val unlocked = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            if (!customizing && mode.value == LockMode.Normal) finish()
        }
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
            override fun handleOnBackPressed() {
                if (mode.value != LockMode.Normal) setMode(LockMode.Normal)
                else if (!keyguard.isKeyguardLocked) finish()
            }
        })
        readIntent(intent)
        setContent {
            LockRoot(
                model, reset.intValue, mode.value,
                onUnlock = ::unlock, onCamera = ::camera, onCustomize = ::customize, onMode = ::setMode,
            )
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        readIntent(intent)
        reset.intValue++
    }

    private fun readIntent(i: Intent?) {
        fromHome = i?.getBooleanExtra(EXTRA_EDIT, false) == true
        customizing = false
        mode.value = if (fromHome) LockMode.Edit else LockMode.Normal
    }

    private fun setMode(m: LockMode) {
        if (m == LockMode.Normal) {
            customizing = false
            if (fromHome) {
                finish()
                return
            }
        }
        mode.value = m
    }

    /** Tenendo premuto: prima si sblocca (come su iPhone), poi si aprono gli sfondi. */
    private fun customize() {
        if (!keyguard.isKeyguardLocked) {
            mode.value = LockMode.Gallery
            return
        }
        customizing = true
        keyguard.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
            override fun onDismissSucceeded() { mode.value = LockMode.Gallery }
            override fun onDismissCancelled() { customizing = false }
            override fun onDismissError() { customizing = false }
        })
    }

    override fun onResume() {
        super.onResume()
        model.onResume()
        reset.intValue++
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // Mentre si personalizza (per esempio scegliendo una foto) la schermata deve restare.
        if (!keyguard.isKeyguardLocked && mode.value == LockMode.Normal && !customizing) finish()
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
        internal const val EXTRA_EDIT = "app.vetro.launcher.EDIT_LOCK"
        private var registered = false

        /** Apre l'editor della schermata di blocco (da Personalizza della Home). */
        fun edit(ctx: Context) {
            runCatching {
                ctx.startActivity(
                    Intent(ctx, LockActivity::class.java).putExtra(EXTRA_EDIT, true).addFlags(
                        Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS
                    )
                )
            }
        }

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
