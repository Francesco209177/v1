package io.github.francesco209177.contabomboniere

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollToNodeAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import io.github.francesco209177.contabomboniere.data.LedgerStore
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.LocalDate

/** Usa l'app vera, dalla schermata iniziale, come farebbe una persona. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "it-rIT-w360dp-h760dp-xxhdpi")
class AppFlowTest {
    @get:Rule
    val compose = createAndroidComposeRule<MainActivity>()

    init {
        failFastWhenNotIdle()
    }

    private val ledgerFile: File
        get() = File(RuntimeEnvironment.getApplication().filesDir, BomboniereApplication.LEDGER_FILE_NAME)

    private fun scrollTo(text: String) {
        compose.onNode(hasScrollToNodeAction()).performScrollToNode(hasText(text))
    }

    private fun addDelivery(quantity: String) {
        compose.onNodeWithText("Quante bomboniere").performTextInput(quantity)
        compose.onNodeWithText("Salva").performClick()
    }

    @Test
    fun `all'inizio ci sono le cinque persone e il totale e zero`() {
        compose.onNodeWithText("Totale bomboniere").assertTextContains("0")
        compose.onNodeWithText("Totale bomboniere").assertTextContains("Ancora nessuna consegna")
        listOf("Bono", "Vecchia", "Brenna", "Eroide", "Paride").forEach { name ->
            scrollTo(name)
            compose.onNodeWithText(name).assertIsDisplayed()
        }
    }

    @Test
    fun `una consegna aggiunta compare nei totali, nello storico e nel file salvato`() {
        compose.onNodeWithContentDescription("Aggiungi consegna di Bono").performClick()
        addDelivery("12")

        compose.onNodeWithText("Aggiunte 12 bomboniere a Bono").assertIsDisplayed()
        compose.onNodeWithText("Totale bomboniere").assertTextContains("12")
        compose.onNodeWithText("Bono").assertTextContains("12")
        compose.onNodeWithText("Vecchia").assertTextContains("0")

        compose.onNodeWithText("Storico").performClick()
        compose.onNode(hasText("Bono") and hasText("Oggi")).assertTextContains("12")

        compose.waitUntil(5_000) { LedgerStore(ledgerFile).load().deliveries.size == 1 }
        val saved = LedgerStore(ledgerFile).load().deliveries.single()
        assertEquals(12, saved.quantity)
        assertEquals(LocalDate.now(), saved.date)
    }

    @Test
    fun `l'aggiunta appena fatta si puo annullare`() {
        compose.onNodeWithContentDescription("Aggiungi consegna di Brenna").performClick()
        addDelivery("7")
        compose.onNodeWithText("Totale bomboniere").assertTextContains("7")

        compose.onNodeWithText("Annulla").performClick()
        compose.onNodeWithText("Totale bomboniere").assertTextContains("0")
    }

    @Test
    fun `dalla scheda di una persona una consegna si corregge, si elimina e si ripristina`() {
        compose.onNodeWithText("Vecchia").performClick()
        compose.onNodeWithContentDescription("Aggiungi consegna").performClick()
        addDelivery("30")
        compose.onNodeWithText("Totale").assertTextContains("30")

        compose.onNode(hasText("Oggi") and hasClickAction()).performClick()
        compose.onNodeWithText("Quante bomboniere").performTextReplacement("25")
        compose.onNodeWithText("Salva").performClick()
        compose.onNodeWithText("Totale").assertTextContains("25")

        compose.onNode(hasText("Oggi") and hasClickAction()).performClick()
        compose.onNodeWithContentDescription("Elimina consegna").performClick()
        compose.onNodeWithText("Totale").assertTextContains("0")

        compose.onNodeWithText("Annulla").performClick()
        compose.onNodeWithText("Totale").assertTextContains("25")

        compose.onNodeWithContentDescription("Indietro").performClick()
        compose.onNodeWithText("Totale bomboniere").assertTextContains("25")
    }

    @Test
    fun `si puo aggiungere una persona nuova ma non un doppione`() {
        scrollTo("Aggiungi persona")
        compose.onNodeWithText("Aggiungi persona").performClick()

        compose.onNodeWithText("Nome").performTextInput("bono")
        compose.onNodeWithText("C'è già una persona con questo nome").assertIsDisplayed()
        compose.onNodeWithText("Aggiungi").assertIsNotEnabled()

        compose.onNodeWithText("Nome").performTextReplacement("Maria")
        compose.onNodeWithText("Aggiungi").performClick()
        scrollTo("Maria")
        compose.onNodeWithText("Maria").assertIsDisplayed()
    }
}
