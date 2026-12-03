package io.github.francesco209177.contabomboniere

import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.window.Dialog
import androidx.test.espresso.IdlingPolicies
import io.github.francesco209177.contabomboniere.ui.BomboniereTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * Provvisorio: cerca che cosa impedisce alla schermata di fermarsi quando si apre una finestra di
 * dialogo. Ogni prova scrive in build/diagnosi che cosa stava eseguendo il thread principale.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "it-rIT-w360dp-h760dp-xxhdpi")
class DiagnosiTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    init {
        IdlingPolicies.setMasterPolicyTimeout(12, TimeUnit.SECONDS)
    }

    private fun show(content: @Composable () -> Unit) {
        compose.runOnUiThread { compose.activity.setContent { BomboniereTheme { content() } } }
    }

    private fun probe(name: String, action: () -> Unit) {
        val main = Thread.currentThread()
        val stacks = HashMap<String, Int>()
        val frames = HashMap<String, Int>()
        var samples = 0
        val stop = AtomicBoolean(false)
        val sampler = thread(isDaemon = true) {
            while (!stop.get()) {
                val stack = main.stackTrace.map { "${it.className.substringAfterLast('.')}.${it.methodName}:${it.lineNumber}" to it.className }
                val idle = stack.indexOfLast { it.first.startsWith("RobolectricIdlingStrategy.runUntilIdle") }
                if (idle > 0) {
                    samples++
                    val inner = stack.subList(0, idle).asReversed()
                        .filterNot { (_, cls) ->
                            cls.startsWith("java.") || cls.startsWith("jdk.") || cls.startsWith("kotlin.") ||
                                cls.startsWith("kotlinx.") || cls.startsWith("org.robolectric.internal") ||
                                cls.startsWith("org.robolectric.util")
                        }
                        .map { it.first }
                    inner.toSet().forEach { frames.merge(it, 1, Int::plus) }
                    stacks.merge(inner.take(45).joinToString("\n      "), 1, Int::plus)
                }
                Thread.sleep(2)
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

        val report = buildString {
            appendLine("== $name: $outcome ($elapsed ms, $samples campioni)")
            if (elapsed > 3000) {
                appendLine("-- funzioni più presenti")
                frames.entries.sortedByDescending { it.value }.take(90).forEach { appendLine("  ${it.value}  ${it.key}") }
                appendLine("-- pile più frequenti")
                stacks.entries.sortedByDescending { it.value }.take(10).forEach { appendLine("  ${it.value} x\n      ${it.key}") }
            }
        }
        File("build/diagnosi").mkdirs()
        File("build/diagnosi/$name.txt").appendText(report)
        println(report.lineSequence().first())
    }

    @Composable
    private fun SampleDialog(field: Boolean, autofocus: Boolean) {
        var text by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = {},
            title = { Text("Titolo") },
            text = {
                Column {
                    Text("Testo")
                    if (field) {
                        val focusRequester = remember { FocusRequester() }
                        OutlinedTextField(
                            value = text,
                            onValueChange = { text = it },
                            label = { Text("Campo") },
                            modifier = Modifier.focusRequester(focusRequester),
                        )
                        if (autofocus) LaunchedEffect(Unit) { focusRequester.requestFocus() }
                    }
                }
            },
            confirmButton = { TextButton(onClick = {}) { Text("Va bene") } },
        )
    }

    @Test
    fun a_app_nuova_consegna() {
        probe("a-app-nuova-consegna") {
            compose.onNodeWithContentDescription("Aggiungi consegna di Bono").performClick()
        }
    }

    @Test
    fun b_dialogo_senza_campo() {
        probe("b-dialogo-senza-campo") { show { SampleDialog(field = false, autofocus = false) } }
    }

    @Test
    fun c_dialogo_con_campo() {
        probe("c-dialogo-con-campo") { show { SampleDialog(field = true, autofocus = false) } }
        probe("c-dialogo-con-campo") { compose.onNodeWithText("Campo").performTextInput("12") }
    }

    @Test
    fun d_dialogo_con_autofocus() {
        probe("d-dialogo-con-autofocus") { show { SampleDialog(field = true, autofocus = true) } }
    }

    @Test
    fun e_campo_con_autofocus_senza_dialogo() {
        probe("e-campo-autofocus-senza-dialogo") {
            show {
                var text by remember { mutableStateOf("") }
                val focusRequester = remember { FocusRequester() }
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it },
                    label = { Text("Campo") },
                    modifier = Modifier.focusRequester(focusRequester),
                )
                LaunchedEffect(Unit) { focusRequester.requestFocus() }
            }
        }
    }

    @Test
    fun f_dialogo_base_con_autofocus() {
        probe("f-dialogo-base-con-autofocus") {
            show {
                var text by remember { mutableStateOf("") }
                val focusRequester = remember { FocusRequester() }
                Dialog(onDismissRequest = {}) {
                    BasicTextField(
                        value = text,
                        onValueChange = { text = it },
                        modifier = Modifier.focusRequester(focusRequester),
                    )
                    LaunchedEffect(Unit) { focusRequester.requestFocus() }
                }
            }
        }
    }

    @Test
    fun g_app_menu() {
        probe("g-app-persona") { compose.onNodeWithText("Vecchia").performClick() }
        probe("g-app-persona") { compose.onNodeWithContentDescription("Aggiungi consegna").performClick() }
    }
}
