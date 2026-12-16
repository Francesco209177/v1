package app.vetro.launcher

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import app.vetro.launcher.ui.VetroRoot

class MainActivity : ComponentActivity() {

    private val model get() = (application as VetroApplication).model

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        window.isNavigationBarContrastEnforced = false
        setContent { VetroRoot(model) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // Premuto "Home" mentre si è già nella Home: chiude i pannelli o torna alla prima pagina.
        val alreadyOnHome = hasWindowFocus() &&
            (intent.flags and Intent.FLAG_ACTIVITY_BROUGHT_TO_FRONT) == 0
        if (Intent.ACTION_MAIN == intent.action && alreadyOnHome) model.homePressed.intValue++
    }

    override fun onResume() {
        super.onResume()
        model.onResume()
        if (model.pendingReturn) {
            model.pendingReturn = false
            model.returnedHome.intValue++
        }
    }
}
