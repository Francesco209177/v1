package io.github.francesco209177.contabomboniere.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.time.LocalDate

class LedgerStoreTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val file get() = File(folder.root, "dati/bomboniere.json")

    private val sample = Ledger.initial().let { start ->
        start
            .addDelivery(start.people[0].id, LocalDate.of(2026, 12, 3), 12, "confetti rosa")
            .addDelivery(start.people[3].id, LocalDate.of(2026, 11, 28), 40)
    }

    @Test
    fun `senza file si parte dal registro iniziale`() {
        assertEquals(Ledger.initial(), LedgerStore(file).load())
    }

    @Test
    fun `cio che si salva si rilegge identico anche dopo salvataggi ripetuti`() {
        val store = LedgerStore(file)
        store.save(Ledger.initial())
        store.save(sample)

        assertEquals(sample, LedgerStore(file).load())
        assertFalse(File(file.path + ".tmp").exists())
    }

    @Test
    fun `le date nel file sono leggibili`() {
        assertTrue(LedgerStore.encode(sample).contains("\"2026-12-03\""))
    }

    @Test
    fun `un file danneggiato viene messo da parte e non sovrascritto`() {
        file.parentFile!!.mkdirs()
        file.writeText("{ non è json")

        assertEquals(Ledger.initial(), LedgerStore(file).load())
        assertEquals("{ non è json", File(file.path + ".danneggiato").readText())
    }

    @Test
    fun `un backup con campi sconosciuti si legge lo stesso`() {
        val text = """{"people":[{"id":1,"name":"Bono","colore":"rosa"}],"deliveries":[],"nextId":2,"versione":7}"""
        assertEquals(listOf(Person(1, "Bono")), LedgerStore.decode(text).people)
    }

    @Test
    fun `un testo che non e un backup viene rifiutato`() {
        assertThrows(Exception::class.java) { LedgerStore.decode("ciao") }
        assertThrows(Exception::class.java) { LedgerStore.decode("""{"people":"nessuno"}""") }
    }
}
