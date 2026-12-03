package io.github.francesco209177.contabomboniere

import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.captureScreenRoboImage
import io.github.francesco209177.contabomboniere.data.Ledger
import io.github.francesco209177.contabomboniere.data.LedgerStore
import org.junit.Rule
import org.junit.Test
import org.junit.rules.ExternalResource
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.LocalDate

/**
 * Non verifica nulla: apre l'app con dati di esempio e salva le immagini delle schermate in
 * app/build/anteprime, per vedere com'è l'app senza installarla.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "it-rIT-w360dp-h760dp-xxhdpi")
class PreviewScreenshots {
    // I dati di esempio vanno scritti prima che parta l'app, quindi prima dell'altra regola.
    @get:Rule(order = 0)
    val sampleData = object : ExternalResource() {
        override fun before() {
            val file = File(RuntimeEnvironment.getApplication().filesDir, BomboniereApplication.LEDGER_FILE_NAME)
            LedgerStore(file).save(sampleLedger(LocalDate.now()))
        }
    }

    @get:Rule(order = 1)
    val compose = createAndroidComposeRule<MainActivity>()

    init {
        failFastWhenNotIdle()
    }

    @Test
    fun `schermate con il tema chiaro`() {
        capture("1-conteggio")

        compose.onNodeWithContentDescription("Aggiungi consegna di Bono").performClick()
        compose.onNodeWithText("Quante bomboniere").performTextInput("24")
        capture("2-nuova-consegna")
        compose.onNodeWithText("Annulla").performClick()

        compose.onNodeWithText("Storico").performClick()
        capture("3-storico")

        compose.onNodeWithText("Conteggio").performClick()
        compose.onNodeWithText("Vecchia").performClick()
        capture("4-persona")
    }

    @Test
    @Config(qualifiers = "+night")
    fun `conteggio con il tema scuro`() {
        capture("5-conteggio-scuro")
    }

    @OptIn(ExperimentalRoborazziApi::class)
    private fun capture(name: String) {
        compose.waitForIdle()
        captureScreenRoboImage("build/anteprime/$name.png")
    }

    private fun sampleLedger(today: LocalDate): Ledger {
        val start = Ledger.initial()
        val (bono, vecchia, brenna, eroide, paride) = start.people.map { it.id }
        return start
            .addDelivery(bono, today.minusDays(96), 40)
            .addDelivery(vecchia, today.minusDays(90), 25, "Tulle bianco")
            .addDelivery(eroide, today.minusDays(74), 30)
            .addDelivery(brenna, today.minusDays(66), 18)
            .addDelivery(bono, today.minusDays(61), 35, "Confetti alla mandorla")
            .addDelivery(paride, today.minusDays(47), 20)
            .addDelivery(vecchia, today.minusDays(40), 45)
            .addDelivery(brenna, today.minusDays(33), 22, "Nastro rosa")
            .addDelivery(eroide, today.minusDays(21), 16)
            .addDelivery(bono, today.minusDays(12), 28)
            .addDelivery(paride, today.minusDays(9), 15)
            .addDelivery(vecchia, today.minusDays(5), 32)
            .addDelivery(brenna, today.minusDays(1), 10)
            .addDelivery(bono, today, 12)
    }
}
