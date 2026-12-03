package io.github.francesco209177.contabomboniere

import androidx.activity.compose.setContent
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.InterceptPlatformTextInput
import androidx.compose.ui.platform.PlatformTextInputInterceptor
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.test.espresso.IdlingPolicies
import io.github.francesco209177.contabomboniere.ui.BomboniereApp
import io.github.francesco209177.contabomboniere.ui.BomboniereTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlinx.coroutines.awaitCancellation
import java.io.File
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * Provvisorio: cerca che cosa impedisce alla schermata di fermarsi quando in una finestra di
 * dialogo c'è un campo di testo. Ogni prova scrive in build/diagnosi che cosa stava eseguendo il
 * thread principale.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "it-rIT-w360dp-h760dp-xxhdpi")
class DiagnosiTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    init {
        IdlingPolicies.setMasterPolicyTimeout(10, TimeUnit.SECONDS)
    }

    private fun show(content: @Composable () -> Unit) {
        compose.runOnUiThread { compose.activity.setContent { BomboniereTheme { content() } } }
    }

    private val noise = listOf(
        "java.", "jdk.", "kotlin.", "kotlinx.", "org.robolectric.", "org.junit.", "androidx.test.",
        "sun.", "com.android.internal.os", "android.os.",
    )
    private val triggers = listOf(
        "requestLayout", "scheduleTraversals", "requestRemeasure", "requestRelayout", "invalidateMeasure",
        "onApplyWindowInsets", "dispatchApplyWindowInsets", "showSoftInput", "hideSoftInput",
        "requestRectangleOnScreen", "requestChildRectangleOnScreen", "onSizeChanged",
    )

    private fun probe(name: String, action: () -> Unit) {
        val main = Thread.currentThread()
        val leaves = HashMap<String, Int>()
        val frames = HashMap<String, Int>()
        val triggered = HashMap<String, Int>()
        var samples = 0
        val stop = AtomicBoolean(false)
        val sampler = thread(isDaemon = true) {
            while (!stop.get()) {
                val raw = main.stackTrace
                val idle = raw.indexOfLast { it.methodName.startsWith("runUntilIdle") }
                if (idle > 0) {
                    samples++
                    // Dal più interno al più esterno, senza il rumore e senza i doppioni di Robolectric.
                    val inner = raw.take(idle)
                        .filterNot { f -> noise.any { f.className.startsWith(it) } || f.methodName.contains("\$\$robo\$\$") }
                        .map { "${it.className.substringAfterLast('.')}.${it.methodName}:${it.lineNumber}" }
                    inner.toSet().forEach { frames.merge(it, 1, Int::plus) }
                    leaves.merge(inner.take(28).joinToString("\n      "), 1, Int::plus)
                    if (inner.any { f -> triggers.any { f.contains(it) } }) {
                        triggered.merge(inner.take(70).joinToString("\n      "), 1, Int::plus)
                    }
                }
                Thread.sleep(1)
            }
        }
        val start = System.currentTimeMillis()
        val outcome = try {
            action()
            compose.waitForIdle()
            "OK"
        } catch (e: Throwable) {
            "BLOCCATO ${e.javaClass.simpleName}: ${e.message?.lineSequence()?.firstOrNull()}"
        }
        val elapsed = System.currentTimeMillis() - start
        stop.set(true)
        sampler.join()

        File("build/diagnosi").mkdirs()
        File("build/diagnosi/0-esiti.txt").appendText("$name: $outcome ($elapsed ms)\n")
        if (elapsed > 3000) {
            File("build/diagnosi/$name.txt").writeText(
                buildString {
                    appendLine("== $name: $outcome ($elapsed ms, $samples campioni)")
                    appendLine("-- funzioni più presenti")
                    frames.entries.sortedByDescending { it.value }.take(400).forEach { appendLine("  ${it.value}  ${it.key}") }
                    appendLine("-- pile con richieste di nuova disposizione")
                    triggered.entries.sortedByDescending { it.value }.take(25).forEach { appendLine("  ${it.value} x\n      ${it.key}") }
                    appendLine("-- pile più frequenti (dalla funzione più interna)")
                    leaves.entries.sortedByDescending { it.value }.take(25).forEach { appendLine("  ${it.value} x\n      ${it.key}") }
                },
            )
        }
    }

    @Composable
    private fun FieldDialog(properties: DialogProperties = DialogProperties(), stateBased: Boolean = false) {
        val focusRequester = remember { FocusRequester() }
        Dialog(onDismissRequest = {}, properties = properties) {
            if (stateBased) {
                BasicTextField(state = rememberTextFieldState(), modifier = Modifier.focusRequester(focusRequester))
            } else {
                var text by remember { mutableStateOf("") }
                BasicTextField(
                    value = text,
                    onValueChange = { text = it },
                    modifier = Modifier.focusRequester(focusRequester),
                )
            }
            LaunchedEffect(Unit) { focusRequester.requestFocus() }
        }
    }

    /** La richiesta di aprire la tastiera non arriva mai ad Android. */
    @OptIn(ExperimentalComposeUiApi::class)
    @Composable
    private fun WithoutKeyboard(content: @Composable () -> Unit) {
        InterceptPlatformTextInput(
            interceptor = PlatformTextInputInterceptor { _, _ -> awaitCancellation() },
            content = content,
        )
    }

    @Test
    fun f_dialogo_base() {
        probe("f-dialogo-base") { show { FieldDialog() } }
    }

    @Test
    @Config(sdk = [35])
    fun f35_dialogo_base_android_15() {
        probe("f35-dialogo-base-android-15") { show { FieldDialog() } }
    }

    @Test
    @Config(sdk = [34])
    fun f34_dialogo_base_android_14() {
        probe("f34-dialogo-base-android-14") { show { FieldDialog() } }
    }

    @Test
    fun h_campo_con_stato() {
        probe("h-campo-con-stato") { show { FieldDialog(stateBased = true) } }
    }

    @Test
    fun i_dialogo_sotto_le_barre() {
        probe("i-dialogo-sotto-le-barre") { show { FieldDialog(DialogProperties(decorFitsSystemWindows = false)) } }
    }

    @Test
    fun j_dialogo_largo() {
        probe("j-dialogo-largo") { show { FieldDialog(DialogProperties(usePlatformDefaultWidth = false)) } }
    }

    @Test
    fun k_senza_tastiera() {
        probe("k-senza-tastiera") {
            show { WithoutKeyboard { FieldDialog() } }
        }
    }

    @Test
    fun l_app_senza_tastiera() {
        show { WithoutKeyboard { BomboniereApp() } }
        probe("l-app-senza-tastiera") {
            compose.onNodeWithContentDescription("Aggiungi consegna di Bono").performClick()
        }
        probe("l-app-senza-tastiera-scrittura") {
            compose.onNodeWithText("Quante bomboniere").performTextInput("12")
            compose.onNodeWithText("Salva").performClick()
            compose.onNodeWithText("Aggiunte 12 bomboniere a Bono").assertExists()
        }
    }
}
