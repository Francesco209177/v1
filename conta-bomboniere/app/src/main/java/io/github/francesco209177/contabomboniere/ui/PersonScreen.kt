package io.github.francesco209177.contabomboniere.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.francesco209177.contabomboniere.R
import io.github.francesco209177.contabomboniere.data.Delivery
import io.github.francesco209177.contabomboniere.data.Ledger
import io.github.francesco209177.contabomboniere.data.Period
import io.github.francesco209177.contabomboniere.data.Person
import java.time.LocalDate

/** Scheda di una persona: i suoi totali e tutte le sue consegne, mese per mese. */
@Composable
fun PersonScreen(
    person: Person,
    ledger: Ledger,
    today: LocalDate,
    snackbar: SnackbarHostState,
    onBack: () -> Unit,
    onAddDelivery: () -> Unit,
    onEditDelivery: (Delivery) -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
) {
    val months = ledger.months(person.id)
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(person.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.back))
                    }
                },
                actions = {
                    IconButton(onClick = onRename) {
                        Icon(Icons.Filled.Edit, contentDescription = stringResource(R.string.rename))
                    }
                    IconButton(onClick = onDelete) {
                        Icon(Icons.Filled.Delete, contentDescription = stringResource(R.string.delete_person))
                    }
                },
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                text = { Text(stringResource(R.string.add_delivery)) },
                // Material toglie il testo del pulsante dalla lettura ad alta voce: l'etichetta
                // per chi usa TalkBack deve stare sull'icona.
                icon = { Icon(Icons.Filled.Add, contentDescription = stringResource(R.string.add_delivery)) },
                onClick = onAddDelivery,
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
            LazyColumn(
                modifier = Modifier.widthIn(max = ContentMaxWidth).fillMaxHeight(),
                // In fondo resta lo spazio per scorrere l'ultima riga sopra il pulsante.
                contentPadding = padding.withExtra(top = 8.dp, bottom = 88.dp),
            ) {
                item(key = "stats") { PersonStats(person, ledger, today) }
                if (months.isEmpty()) {
                    item(key = "empty") {
                        EmptyState(
                            title = stringResource(R.string.person_no_deliveries),
                            text = stringResource(R.string.person_empty_text),
                        )
                    }
                }
                months.forEach { month ->
                    item(key = "month-${month.month}") { MonthHeader(month) }
                    items(month.deliveries, key = { it.id }) { delivery ->
                        DeliveryRow(
                            title = formatDay(delivery.date, today).capitalized(),
                            subtitle = delivery.note,
                            quantity = delivery.quantity,
                            onClick = { onEditDelivery(delivery) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun PersonStats(person: Person, ledger: Ledger, today: LocalDate) {
    val count = ledger.deliveryCount(Period.ALL, today, person.id)
    Card(
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.primaryContainer,
            contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
        ),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
    ) {
        Column(Modifier.padding(horizontal = 20.dp, vertical = 16.dp)) {
            Row {
                Stat(stringResource(R.string.stat_total), ledger.total(Period.ALL, today, person.id))
                Stat(today.year.toString(), ledger.total(Period.YEAR, today, person.id))
                Stat(formatMonth(today).capitalized(), ledger.total(Period.MONTH, today, person.id))
            }
            Text(
                text = pluralStringResource(R.plurals.deliveries, count, formatCount(count)),
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(top = 8.dp),
            )
        }
    }
}

@Composable
private fun RowScope.Stat(label: String, value: Int) {
    Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
        Text(label, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(formatCount(value), style = MaterialTheme.typography.headlineMedium, maxLines = 1)
    }
}
