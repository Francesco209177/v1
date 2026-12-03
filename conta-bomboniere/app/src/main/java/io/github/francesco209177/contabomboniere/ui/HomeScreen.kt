package io.github.francesco209177.contabomboniere.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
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

const val TAB_COUNT = 0
const val TAB_HISTORY = 1

/** Schermata principale: la scheda Conteggio con i totali e la scheda Storico con tutte le consegne. */
@Composable
fun HomeScreen(
    ledger: Ledger,
    today: LocalDate,
    tab: Int,
    onTabChange: (Int) -> Unit,
    period: Period,
    onPeriodChange: (Period) -> Unit,
    snackbar: SnackbarHostState,
    onOpenPerson: (Person) -> Unit,
    onAddDelivery: (Person) -> Unit,
    onEditDelivery: (Delivery) -> Unit,
    onAddPerson: () -> Unit,
    onShare: () -> Unit,
    onBackup: () -> Unit,
    onRestore: () -> Unit,
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.app_name)) },
                actions = { HomeMenu(onAddPerson, onShare, onBackup, onRestore) },
            )
        },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = tab == TAB_COUNT,
                    onClick = { onTabChange(TAB_COUNT) },
                    icon = { Icon(Icons.Filled.Home, contentDescription = null) },
                    label = { Text(stringResource(R.string.tab_count)) },
                )
                NavigationBarItem(
                    selected = tab == TAB_HISTORY,
                    onClick = { onTabChange(TAB_HISTORY) },
                    icon = { Icon(Icons.Filled.DateRange, contentDescription = null) },
                    label = { Text(stringResource(R.string.tab_history)) },
                )
            }
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
            if (tab == TAB_COUNT) {
                CountList(ledger, today, period, onPeriodChange, padding, onOpenPerson, onAddDelivery, onAddPerson)
            } else {
                HistoryList(ledger, today, padding, onEditDelivery)
            }
        }
    }
}

@Composable
private fun HomeMenu(onAddPerson: () -> Unit, onShare: () -> Unit, onBackup: () -> Unit, onRestore: () -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { expanded = true }) {
            Icon(Icons.Filled.MoreVert, contentDescription = stringResource(R.string.menu_more))
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            listOf(
                R.string.add_person to onAddPerson,
                R.string.menu_share to onShare,
                R.string.menu_backup to onBackup,
                R.string.menu_restore to onRestore,
            ).forEach { (label, action) ->
                DropdownMenuItem(
                    text = { Text(stringResource(label)) },
                    onClick = {
                        expanded = false
                        action()
                    },
                )
            }
        }
    }
}

@Composable
private fun CountList(
    ledger: Ledger,
    today: LocalDate,
    period: Period,
    onPeriodChange: (Period) -> Unit,
    padding: PaddingValues,
    onOpenPerson: (Person) -> Unit,
    onAddDelivery: (Person) -> Unit,
    onAddPerson: () -> Unit,
) {
    val totals = ledger.people.associate { it.id to ledger.total(period, today, it.id) }
    val highest = totals.values.maxOrNull() ?: 0
    LazyColumn(
        modifier = Modifier.widthIn(max = ContentMaxWidth).fillMaxHeight(),
        contentPadding = padding.withExtra(horizontal = 16.dp, top = 8.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "period") { PeriodSelector(period, today, onPeriodChange) }
        item(key = "total") { TotalCard(ledger, period, today) }
        items(ledger.people, key = { it.id }) { person ->
            val total = totals.getValue(person.id)
            PersonCard(
                person = person,
                total = total,
                // La barra è piena per chi ha portato di più: così le persone si confrontano a colpo d'occhio.
                share = if (highest == 0) 0f else total.toFloat() / highest,
                last = ledger.lastDelivery(person.id),
                today = today,
                onOpen = { onOpenPerson(person) },
                onAdd = { onAddDelivery(person) },
            )
        }
        item(key = "add-person") {
            TextButton(onClick = onAddPerson, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Filled.Add, contentDescription = null)
                Spacer(Modifier.width(8.dp))
                Text(stringResource(R.string.add_person))
            }
        }
    }
}

@Composable
private fun PeriodSelector(selected: Period, today: LocalDate, onSelect: (Period) -> Unit) {
    val options = listOf(
        Period.ALL to stringResource(R.string.period_all),
        Period.YEAR to today.year.toString(),
        Period.MONTH to formatMonth(today).capitalized(),
    )
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
        options.forEachIndexed { index, (period, label) ->
            SegmentedButton(
                selected = period == selected,
                onClick = { onSelect(period) },
                shape = SegmentedButtonDefaults.itemShape(index = index, count = options.size),
                icon = {},
            ) {
                Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun TotalCard(ledger: Ledger, period: Period, today: LocalDate) {
    val count = ledger.deliveryCount(period, today)
    val last = ledger.deliveriesNewestFirst().firstOrNull { period.contains(it.date, today) }
    Card(
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.primaryContainer,
            contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
        ),
        // Un solo elemento per i lettori di schermo: "Totale bomboniere, 150, 4 consegne…".
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
    ) {
        Column(Modifier.padding(horizontal = 20.dp, vertical = 16.dp)) {
            Text(
                text = when (period) {
                    Period.ALL -> stringResource(R.string.total_all)
                    Period.YEAR -> stringResource(R.string.total_year, today.year.toString())
                    Period.MONTH -> stringResource(R.string.total_month, formatMonth(today))
                },
                style = MaterialTheme.typography.titleSmall,
            )
            Text(formatCount(ledger.total(period, today)), style = MaterialTheme.typography.displayMedium)
            Text(
                text = when {
                    last != null -> stringResource(
                        R.string.total_details,
                        pluralStringResource(R.plurals.deliveries, count, formatCount(count)),
                        formatDay(last.date, today),
                    )
                    period == Period.ALL -> stringResource(R.string.no_deliveries_yet)
                    else -> stringResource(R.string.no_deliveries_in_period)
                },
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
}

@Composable
private fun PersonCard(
    person: Person,
    total: Int,
    share: Float,
    last: Delivery?,
    today: LocalDate,
    onOpen: () -> Unit,
    onAdd: () -> Unit,
) {
    OutlinedCard(onClick = onOpen, modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.padding(start = 16.dp, top = 12.dp, end = 12.dp, bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            PersonAvatar(person)
            Column(Modifier.weight(1f).padding(horizontal = 16.dp)) {
                Text(
                    text = person.name,
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = if (last == null) {
                        stringResource(R.string.person_no_deliveries)
                    } else {
                        stringResource(
                            R.string.person_last_delivery,
                            formatDay(last.date, today),
                            formatCount(last.quantity),
                        )
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    // Accanto a un totale di tre o più cifre la data non sta su una riga sola.
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                text = formatCount(total),
                style = MaterialTheme.typography.headlineMedium,
                modifier = Modifier.padding(end = 12.dp),
            )
            FilledTonalIconButton(onClick = onAdd) {
                Icon(
                    Icons.Filled.Add,
                    contentDescription = stringResource(R.string.add_delivery_for, person.name),
                )
            }
        }
        ShareBar(
            fraction = share,
            color = personColor(person.id),
            modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 14.dp),
        )
    }
}

@Composable
private fun HistoryList(
    ledger: Ledger,
    today: LocalDate,
    padding: PaddingValues,
    onEditDelivery: (Delivery) -> Unit,
) {
    val months = ledger.months()
    if (months.isEmpty()) {
        EmptyState(
            title = stringResource(R.string.history_empty_title),
            text = stringResource(R.string.history_empty_text),
            modifier = Modifier.padding(padding),
        )
        return
    }
    LazyColumn(
        modifier = Modifier.widthIn(max = ContentMaxWidth).fillMaxHeight(),
        contentPadding = padding.withExtra(bottom = 16.dp),
    ) {
        months.forEach { month ->
            item(key = "month-${month.month}") { MonthHeader(month, ledger.people) }
            items(month.deliveries, key = { it.id }) { delivery ->
                val person = ledger.person(delivery.personId)
                if (person != null) {
                    val day = formatDay(delivery.date, today).capitalized()
                    DeliveryRow(
                        title = person.name,
                        subtitle = if (delivery.note.isEmpty()) day else "$day · ${delivery.note}",
                        quantity = delivery.quantity,
                        onClick = { onEditDelivery(delivery) },
                        leading = { PersonAvatar(person, size = 36.dp) },
                    )
                }
            }
        }
    }
}
