package app.vetro.launcher.data

import android.content.ComponentName
import android.content.pm.LauncherActivityInfo
import android.os.UserHandle
import androidx.compose.runtime.Immutable

/** Un'app avviabile, come la vede il launcher. [key] identifica attività e profilo utente. */
@Immutable
class AppInfo(
    val key: String,
    val label: String,
    val component: ComponentName,
    val user: UserHandle,
    val category: Int,
    val firstInstall: Long,
    val isSystem: Boolean,
    val isWork: Boolean,
    internal val activity: LauncherActivityInfo,
) {
    val packageName: String get() = component.packageName
}
