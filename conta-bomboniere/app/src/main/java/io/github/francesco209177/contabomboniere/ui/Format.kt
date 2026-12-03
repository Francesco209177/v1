package io.github.francesco209177.contabomboniere.ui

import android.content.res.Resources
import io.github.francesco209177.contabomboniere.R
import io.github.francesco209177.contabomboniere.data.Ledger
import io.github.francesco209177.contabomboniere.data.Period
import java.text.NumberFormat
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

// L'app è in italiano: numeri e date seguono sempre le convenzioni italiane.
private val italian: Locale = Locale.ITALY
private val dayFormat = DateTimeFormatter.ofPattern("EEE d MMM", italian)
private val dayWithYearFormat = DateTimeFormatter.ofPattern("EEE d MMM yyyy", italian)
private val dateFormat = DateTimeFormatter.ofPattern("d MMM yyyy", italian)
private val monthFormat = DateTimeFormatter.ofPattern("MMMM", italian)
private val monthYearFormat = DateTimeFormatter.ofPattern("MMMM yyyy", italian)

fun String.capitalized(): String = replaceFirstChar { it.titlecase(italian) }

/** "1.250" */
fun formatCount(value: Int): String = NumberFormat.getIntegerInstance(italian).format(value)

/** "oggi", "ieri", "gio 3 dic"; con l'anno se non è quello corrente: "mer 24 dic 2025". */
fun formatDay(date: LocalDate, today: LocalDate): String = when {
    date == today -> "oggi"
    date == today.minusDays(1) -> "ieri"
    date.year == today.year -> date.format(dayFormat)
    else -> date.format(dayWithYearFormat)
}

/** Con l'anno sempre scritto: "Oggi, 3 dic 2026", "Ieri, 2 dic 2026", "Gio 26 nov 2026". */
fun formatDayWithYear(date: LocalDate, today: LocalDate): String = when (date) {
    today -> "Oggi, ${formatDate(date)}"
    today.minusDays(1) -> "Ieri, ${formatDate(date)}"
    else -> date.format(dayWithYearFormat).capitalized()
}

/** "3 dic 2026" */
fun formatDate(date: LocalDate): String = date.format(dateFormat)

/** "dicembre" */
fun formatMonth(date: LocalDate): String = date.format(monthFormat)

/** "dicembre 2026" */
fun formatMonthYear(month: YearMonth): String = month.format(monthYearFormat)

/** Il testo che si manda ad altri con "Condividi riepilogo": un totale per riga. */
fun summaryText(resources: Resources, ledger: Ledger, period: Period, today: LocalDate): String = buildString {
    appendLine(
        when (period) {
            Period.ALL -> resources.getString(R.string.share_title_all, formatDate(today))
            Period.YEAR -> resources.getString(R.string.share_title_period, today.year.toString())
            Period.MONTH -> resources.getString(R.string.share_title_period, formatMonthYear(YearMonth.from(today)))
        },
    )
    ledger.people.forEach { person ->
        appendLine("${person.name}: ${formatCount(ledger.total(period, today, person.id))}")
    }
    append(resources.getString(R.string.share_total, formatCount(ledger.total(period, today))))
}
