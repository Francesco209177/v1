package io.github.francesco209177.contabomboniere.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import io.github.francesco209177.contabomboniere.R
import io.github.francesco209177.contabomboniere.data.Delivery
import io.github.francesco209177.contabomboniere.data.Ledger
import io.github.francesco209177.contabomboniere.data.Period
import io.github.francesco209177.contabomboniere.data.Person
import java.time.LocalDate

private const val MAX_NOTE_LENGTH = 80
private const val MILLIS_PER_DAY = 86_400_000L

// Le finestre con un campo di testo prendono tutta la larghezza e si danno da sole il margine.
// Con la larghezza scelta da Android, nelle prove con Robolectric un campo di testo dentro la
// finestra non smette mai di ridisporsi e la prova resta in attesa per sempre.
private val FormDialogProperties = DialogProperties(usePlatformDefaultWidth = false)
private val FormDialogModifier = Modifier.padding(horizontal = 24.dp)

/** Inserimento di una nuova consegna, oppure correzione di [existing]. */
@Composable
fun DeliveryDialog(
    person: Person,
    existing: Delivery?,
    today: LocalDate,
    onDismiss: () -> Unit,
    onSave: (date: LocalDate, quantity: Int, note: String) -> Unit,
    onDelete: () -> Unit,
) {
    var quantityText by rememberSaveable { mutableStateOf(existing?.quantity?.toString().orEmpty()) }
    var note by rememberSaveable { mutableStateOf(existing?.note.orEmpty()) }
    var epochDay by rememberSaveable { mutableLongStateOf((existing?.date ?: today).toEpochDay()) }
    var pickingDate by rememberSaveable { mutableStateOf(false) }

    val date = LocalDate.ofEpochDay(epochDay)
    val quantity = quantityText.toIntOrNull()?.takeIf { it in 1..Ledger.MAX_QUANTITY }
    val save = { if (quantity != null) onSave(date, quantity, note) }

    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = FormDialogModifier,
        properties = FormDialogProperties,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    text = stringResource(
                        if (existing == null) R.string.new_delivery_title else R.string.edit_delivery_title,
                        person.name,
                    ),
                    modifier = Modifier.weight(1f),
                )
                if (existing != null) {
                    IconButton(onClick = onDelete) {
                        Icon(Icons.Filled.Delete, contentDescription = stringResource(R.string.delete_delivery))
                    }
                }
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val focusRequester = remember { FocusRequester() }
                OutlinedTextField(
                    value = quantityText,
                    onValueChange = { text -> quantityText = text.filter(Char::isDigit).take(5) },
                    label = { Text(stringResource(R.string.quantity_label)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { save() }),
                    modifier = Modifier.fillMaxWidth().focusRequester(focusRequester),
                )
                DateField(date, today, onClick = { pickingDate = true })
                OutlinedTextField(
                    value = note,
                    onValueChange = { text -> note = text.take(MAX_NOTE_LENGTH) },
                    label = { Text(stringResource(R.string.note_label)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(
                        capitalization = KeyboardCapitalization.Sentences,
                        imeAction = ImeAction.Done,
                    ),
                    keyboardActions = KeyboardActions(onDone = { save() }),
                    modifier = Modifier.fillMaxWidth(),
                )
                // Per una consegna nuova si parte subito dal numero, con la tastiera aperta.
                if (existing == null) {
                    LaunchedEffect(Unit) { focusRequester.requestFocus() }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = save, enabled = quantity != null) { Text(stringResource(R.string.save)) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) }
        },
    )

    if (pickingDate) {
        // Il calendario di Material lavora in millisecondi UTC a mezzanotte.
        val pickerState = rememberDatePickerState(initialSelectedDateMillis = epochDay * MILLIS_PER_DAY)
        DatePickerDialog(
            onDismissRequest = { pickingDate = false },
            confirmButton = {
                TextButton(
                    onClick = {
                        pickerState.selectedDateMillis?.let { epochDay = Math.floorDiv(it, MILLIS_PER_DAY) }
                        pickingDate = false
                    },
                ) { Text(stringResource(R.string.ok)) }
            },
            dismissButton = {
                TextButton(onClick = { pickingDate = false }) { Text(stringResource(R.string.cancel)) }
            },
        ) {
            DatePicker(state = pickerState)
        }
    }
}

/** Campo con la data, che al tocco apre il calendario invece della tastiera. */
@Composable
private fun DateField(date: LocalDate, today: LocalDate, onClick: () -> Unit) {
    Box {
        OutlinedTextField(
            value = formatDayWithYear(date, today),
            onValueChange = {},
            readOnly = true,
            singleLine = true,
            label = { Text(stringResource(R.string.date_label)) },
            trailingIcon = { Icon(Icons.Filled.DateRange, contentDescription = null) },
            modifier = Modifier.fillMaxWidth(),
        )
        // Uno strato trasparente sopra il campo raccoglie il tocco.
        Box(
            Modifier
                .matchParentSize()
                .padding(top = 8.dp)
                .clip(OutlinedTextFieldDefaults.shape)
                .clickable(
                    onClickLabel = stringResource(R.string.change_date),
                    role = Role.Button,
                    onClick = onClick,
                ),
        )
    }
}

/** Nome di una nuova persona, oppure nuovo nome per [person]. */
@Composable
fun PersonNameDialog(
    ledger: Ledger,
    person: Person?,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var name by rememberSaveable { mutableStateOf(person?.name.orEmpty()) }
    val validName = ledger.validName(name, ignoringPersonId = person?.id)
    val taken = validName == null && name.isNotBlank()
    val confirm = { if (validName != null) onConfirm(validName) }

    AlertDialog(
        onDismissRequest = onDismiss,
        modifier = FormDialogModifier,
        properties = FormDialogProperties,
        title = {
            Text(
                if (person == null) {
                    stringResource(R.string.new_person_title)
                } else {
                    stringResource(R.string.rename_person_title, person.name)
                },
            )
        },
        text = {
            val focusRequester = remember { FocusRequester() }
            OutlinedTextField(
                value = name,
                onValueChange = { text -> name = text.take(Ledger.MAX_NAME_LENGTH) },
                label = { Text(stringResource(R.string.person_name_label)) },
                singleLine = true,
                isError = taken,
                supportingText = if (taken) {
                    { Text(stringResource(R.string.person_name_taken)) }
                } else {
                    null
                },
                keyboardOptions = KeyboardOptions(
                    capitalization = KeyboardCapitalization.Words,
                    imeAction = ImeAction.Done,
                ),
                keyboardActions = KeyboardActions(onDone = { confirm() }),
                modifier = Modifier.fillMaxWidth().focusRequester(focusRequester),
            )
            LaunchedEffect(Unit) { focusRequester.requestFocus() }
        },
        confirmButton = {
            TextButton(onClick = confirm, enabled = validName != null) {
                Text(stringResource(if (person == null) R.string.add else R.string.save))
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) }
        },
    )
}

@Composable
fun DeletePersonDialog(
    person: Person,
    ledger: Ledger,
    today: LocalDate,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    val count = ledger.deliveryCount(Period.ALL, today, person.id)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.delete_person_title, person.name)) },
        text = {
            Text(
                if (count == 0) {
                    stringResource(R.string.delete_person_empty)
                } else {
                    stringResource(
                        R.string.delete_person_warning,
                        pluralStringResource(R.plurals.deliveries, count, formatCount(count)),
                        formatCount(ledger.total(Period.ALL, today, person.id)),
                    )
                },
            )
        },
        confirmButton = {
            TextButton(
                onClick = onConfirm,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
            ) { Text(stringResource(R.string.delete)) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) }
        },
    )
}

/** Conferma prima di sostituire i dati attuali con quelli di [backup]. */
@Composable
fun RestoreDialog(
    current: Ledger,
    backup: Ledger,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.restore_title)) },
        text = {
            Text(
                stringResource(
                    R.string.restore_text,
                    pluralStringResource(
                        R.plurals.deliveries,
                        current.deliveries.size,
                        formatCount(current.deliveries.size),
                    ),
                    pluralStringResource(R.plurals.people, backup.people.size, formatCount(backup.people.size)),
                    pluralStringResource(
                        R.plurals.deliveries,
                        backup.deliveries.size,
                        formatCount(backup.deliveries.size),
                    ),
                ),
            )
        },
        confirmButton = {
            TextButton(onClick = onConfirm) { Text(stringResource(R.string.restore_confirm)) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) }
        },
    )
}
