package app.vetro.launcher

import android.app.Application
import app.vetro.launcher.data.LauncherModel

class VetroApplication : Application() {
    val model: LauncherModel by lazy { LauncherModel(this) }

    override fun onCreate() {
        super.onCreate()
        LockActivity.register(this)
    }
}
