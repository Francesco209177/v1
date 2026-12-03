package io.github.francesco209177.contabomboniere.data

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import java.time.LocalDate
import java.time.YearMonth

@Serializable
data class Person(val id: Long, val name: String)

/** Una consegna: tante bomboniere portate da una persona in un certo giorno. */
@Serializable
data class Delivery(
    val id: Long,
    val personId: Long,
    @Serializable(with = IsoDateSerializer::class) val date: LocalDate,
    val quantity: Int,
    val note: String = "",
)

/** Periodo su cui si calcolano i totali, sempre riferito alla data di oggi. */
enum class Period {
    ALL, YEAR, MONTH;

    fun contains(date: LocalDate, today: LocalDate): Boolean = when (this) {
        ALL -> true
        YEAR -> date.year == today.year
        MONTH -> date.year == today.year && date.month == today.month
    }
}

/** Le consegne di un mese, dalla più recente, con il totale per persona. */
data class MonthSummary(
    val month: YearMonth,
    val deliveries: List<Delivery>,
    val totalsByPerson: Map<Long, Int>,
) {
    val total: Int get() = totalsByPerson.values.sum()
}

/**
 * Tutto ciò che l'app ricorda: le persone e le loro consegne.
 * È immutabile: ogni modifica restituisce un nuovo registro.
 */
@Serializable
data class Ledger(
    val people: List<Person> = emptyList(),
    val deliveries: List<Delivery> = emptyList(),
    /** Prossimo identificativo libero; gli id non vengono mai riusati. */
    val nextId: Long = 1,
) {
    fun person(id: Long): Person? = people.firstOrNull { it.id == id }

    fun delivery(id: Long): Delivery? = deliveries.firstOrNull { it.id == id }

    /** Nome ripulito, oppure null se è vuoto o già usato da un'altra persona. */
    fun validName(name: String, ignoringPersonId: Long? = null): String? {
        val clean = name.trim().replace(Regex("\\s+"), " ")
        if (clean.isEmpty() || clean.length > MAX_NAME_LENGTH) return null
        val taken = people.any { it.id != ignoringPersonId && it.name.equals(clean, ignoreCase = true) }
        return if (taken) null else clean
    }

    fun addPerson(name: String): Ledger {
        val clean = validName(name) ?: return this
        return copy(people = people + Person(nextId, clean), nextId = nextId + 1)
    }

    fun renamePerson(id: Long, name: String): Ledger {
        val clean = validName(name, ignoringPersonId = id) ?: return this
        return copy(people = people.map { if (it.id == id) it.copy(name = clean) else it })
    }

    /** Toglie la persona insieme a tutte le sue consegne. */
    fun removePerson(id: Long): Ledger = copy(
        people = people.filterNot { it.id == id },
        deliveries = deliveries.filterNot { it.personId == id },
    )

    fun addDelivery(personId: Long, date: LocalDate, quantity: Int, note: String = ""): Ledger {
        if (person(personId) == null || quantity !in 1..MAX_QUANTITY) return this
        val delivery = Delivery(nextId, personId, date, quantity, note.trim())
        return copy(deliveries = deliveries + delivery, nextId = nextId + 1)
    }

    fun updateDelivery(id: Long, date: LocalDate, quantity: Int, note: String): Ledger {
        if (quantity !in 1..MAX_QUANTITY) return this
        return copy(
            deliveries = deliveries.map {
                if (it.id == id) it.copy(date = date, quantity = quantity, note = note.trim()) else it
            },
        )
    }

    fun removeDelivery(id: Long): Ledger = copy(deliveries = deliveries.filterNot { it.id == id })

    /** Rimette una consegna appena eliminata (annullamento), se la persona esiste ancora. */
    fun restoreDelivery(delivery: Delivery): Ledger {
        if (person(delivery.personId) == null || delivery(delivery.id) != null) return this
        return copy(deliveries = deliveries + delivery, nextId = maxOf(nextId, delivery.id + 1))
    }

    /** Consegne dalla più recente; a parità di giorno, prima l'ultima inserita. */
    fun deliveriesNewestFirst(personId: Long? = null): List<Delivery> = deliveries
        .filter { personId == null || it.personId == personId }
        .sortedWith(compareByDescending<Delivery> { it.date }.thenByDescending { it.id })

    fun lastDelivery(personId: Long? = null): Delivery? = deliveriesNewestFirst(personId).firstOrNull()

    fun total(period: Period, today: LocalDate, personId: Long? = null): Int = deliveries
        .filter { (personId == null || it.personId == personId) && period.contains(it.date, today) }
        .sumOf { it.quantity }

    fun deliveryCount(period: Period, today: LocalDate, personId: Long? = null): Int = deliveries
        .count { (personId == null || it.personId == personId) && period.contains(it.date, today) }

    /** Riepilogo mese per mese, dal più recente; i mesi senza consegne non compaiono. */
    fun months(personId: Long? = null): List<MonthSummary> = deliveriesNewestFirst(personId)
        .groupBy { YearMonth.from(it.date) }
        .map { (month, list) ->
            MonthSummary(
                month = month,
                deliveries = list,
                totalsByPerson = list.groupBy { it.personId }.mapValues { (_, d) -> d.sumOf { it.quantity } },
            )
        }

    /**
     * Rende coerente un registro letto da file: scarta doppioni e consegne non valide o rimaste
     * senza persona, e rimette [nextId] oltre ogni id già usato.
     */
    fun sanitized(): Ledger {
        val cleanPeople = people
            .filter { it.name.isNotBlank() }
            .distinctBy { it.id }
        val knownIds = cleanPeople.map { it.id }.toSet()
        val cleanDeliveries = deliveries
            .filter { it.personId in knownIds && it.quantity in 1..MAX_QUANTITY }
            .distinctBy { it.id }
        val highestId = (cleanPeople.map { it.id } + cleanDeliveries.map { it.id }).maxOrNull() ?: 0
        return Ledger(cleanPeople, cleanDeliveries, maxOf(nextId, highestId + 1))
    }

    companion object {
        const val MAX_QUANTITY = 99_999
        const val MAX_NAME_LENGTH = 40

        /** Il registro di partenza, con le cinque persone e nessuna consegna. */
        fun initial(): Ledger = listOf("Bono", "Vecchia", "Brenna", "Eroide", "Paride")
            .fold(Ledger()) { ledger, name -> ledger.addPerson(name) }
    }
}

/** Salva le date come testo "2026-12-03", leggibile anche aprendo il file di backup. */
object IsoDateSerializer : KSerializer<LocalDate> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("IsoDate", PrimitiveKind.STRING)

    override fun serialize(encoder: Encoder, value: LocalDate) = encoder.encodeString(value.toString())

    override fun deserialize(decoder: Decoder): LocalDate = LocalDate.parse(decoder.decodeString())
}
