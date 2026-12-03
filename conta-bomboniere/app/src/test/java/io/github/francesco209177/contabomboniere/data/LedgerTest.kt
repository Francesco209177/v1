package io.github.francesco209177.contabomboniere.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test
import java.time.LocalDate
import java.time.YearMonth

class LedgerTest {
    private val today = LocalDate.of(2026, 12, 3)
    private val start = Ledger.initial()
    private val bono = start.people[0].id
    private val vecchia = start.people[1].id

    @Test
    fun `il registro iniziale contiene le cinque persone e nessuna consegna`() {
        assertEquals(listOf("Bono", "Vecchia", "Brenna", "Eroide", "Paride"), start.people.map { it.name })
        assertEquals(0, start.total(Period.ALL, today))
    }

    @Test
    fun `i totali sommano le consegne per persona e per periodo`() {
        val ledger = start
            .addDelivery(bono, LocalDate.of(2026, 12, 1), 12)
            .addDelivery(bono, LocalDate.of(2026, 11, 20), 30)
            .addDelivery(bono, LocalDate.of(2025, 12, 24), 100)
            .addDelivery(vecchia, LocalDate.of(2026, 12, 2), 8)

        assertEquals(142, ledger.total(Period.ALL, today, bono))
        assertEquals(42, ledger.total(Period.YEAR, today, bono))
        assertEquals(12, ledger.total(Period.MONTH, today, bono))
        assertEquals(150, ledger.total(Period.ALL, today))
        assertEquals(20, ledger.total(Period.MONTH, today))
        assertEquals(3, ledger.deliveryCount(Period.YEAR, today))
    }

    @Test
    fun `dicembre di un altro anno non conta nel mese corrente`() {
        val ledger = start.addDelivery(bono, LocalDate.of(2025, 12, 3), 5)
        assertEquals(0, ledger.total(Period.MONTH, today))
    }

    @Test
    fun `una quantita non valida o una persona inesistente non cambiano nulla`() {
        assertSame(start, start.addDelivery(bono, today, 0))
        assertSame(start, start.addDelivery(bono, today, -3))
        assertSame(start, start.addDelivery(999, today, 5))
    }

    @Test
    fun `le consegne si possono correggere ed eliminare`() {
        val added = start.addDelivery(bono, today, 12, " confetti rosa ")
        val delivery = added.deliveries.single()
        assertEquals("confetti rosa", delivery.note)

        val edited = added.updateDelivery(delivery.id, today.minusDays(1), 15, "")
        assertEquals(15, edited.total(Period.ALL, today, bono))
        assertEquals(today.minusDays(1), edited.deliveries.single().date)

        val removed = edited.removeDelivery(delivery.id)
        assertEquals(0, removed.total(Period.ALL, today))
    }

    @Test
    fun `una consegna eliminata si puo ripristinare una volta sola`() {
        val added = start.addDelivery(bono, today, 12)
        val delivery = added.deliveries.single()
        val restored = added.removeDelivery(delivery.id).restoreDelivery(delivery)
        assertEquals(added, restored)
        assertSame(restored, restored.restoreDelivery(delivery))
    }

    @Test
    fun `l'ordine e dalla piu recente e a parita di giorno dall'ultima inserita`() {
        val ledger = start
            .addDelivery(bono, LocalDate.of(2026, 11, 5), 1)
            .addDelivery(bono, LocalDate.of(2026, 12, 1), 2)
            .addDelivery(vecchia, LocalDate.of(2026, 12, 1), 3)

        assertEquals(listOf(3, 2, 1), ledger.deliveriesNewestFirst().map { it.quantity })
        assertEquals(2, ledger.lastDelivery(bono)?.quantity)
        assertNull(ledger.lastDelivery(start.people[4].id))
    }

    @Test
    fun `il riepilogo raggruppa per mese con i totali di ogni persona`() {
        val ledger = start
            .addDelivery(bono, LocalDate.of(2026, 12, 1), 12)
            .addDelivery(vecchia, LocalDate.of(2026, 12, 2), 8)
            .addDelivery(bono, LocalDate.of(2026, 12, 3), 5)
            .addDelivery(bono, LocalDate.of(2026, 10, 9), 40)

        val months = ledger.months()
        assertEquals(listOf(YearMonth.of(2026, 12), YearMonth.of(2026, 10)), months.map { it.month })
        assertEquals(mapOf(bono to 17, vecchia to 8), months[0].totalsByPerson)
        assertEquals(25, months[0].total)
        assertEquals(40, months[1].total)
        assertEquals(listOf(YearMonth.of(2026, 12)), ledger.months(vecchia).map { it.month })
    }

    @Test
    fun `i nomi vengono ripuliti e non possono essere vuoti o doppi`() {
        assertEquals("Maria Rossi", start.validName("  Maria   Rossi "))
        assertNull(start.validName("   "))
        assertNull(start.validName("bono"))
        assertEquals("Bono", start.validName("bono ", ignoringPersonId = bono)?.replaceFirstChar { it.uppercase() })

        val added = start.addPerson("Maria")
        assertEquals(6, added.people.size)
        assertSame(added, added.addPerson("MARIA"))
        assertEquals("Bono Sr.", added.renamePerson(bono, "Bono Sr.").person(bono)?.name)
    }

    @Test
    fun `eliminare una persona elimina anche le sue consegne e non riusa il suo id`() {
        val ledger = start
            .addDelivery(bono, today, 12)
            .addDelivery(vecchia, today, 8)
            .removePerson(bono)

        assertNull(ledger.person(bono))
        assertEquals(8, ledger.total(Period.ALL, today))
        val maria = ledger.addPerson("Maria").people.last()
        assertEquals(false, start.people.any { it.id == maria.id })
    }

    @Test
    fun `un registro letto da file viene reso coerente`() {
        val messy = Ledger(
            people = listOf(Person(1, "Bono"), Person(1, "Doppione"), Person(2, " ")),
            deliveries = listOf(
                Delivery(10, 1, today, 5),
                Delivery(10, 1, today, 7),
                Delivery(11, 2, today, 3),
                Delivery(12, 1, today, 0),
            ),
            nextId = 3,
        )
        val clean = messy.sanitized()
        assertEquals(listOf(Person(1, "Bono")), clean.people)
        assertEquals(listOf(Delivery(10, 1, today, 5)), clean.deliveries)
        assertEquals(11, clean.nextId)
    }
}
