package io.github.francesco209177.contabomboniere.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import io.github.francesco209177.contabomboniere.LedgerViewModel
import io.github.francesco209177.contabomboniere.R
import io.github.francesco209177.contabomboniere.data.Period
import kotlinx.coroutines.launch
import java.io.Serializable
import java.time.LocalDate

/** Valore di "persona a cui dare un nome" quando la persona è ancora da creare (gli id veri partono da 1). */
private const val NEW_PERSON = 0L

/** La consegna aperta nel dialogo: nuova se [deliveryId] è nullo, altrimenti quella da correggere. */
private data class EditorTarget(val personId: Long, val deliveryId: Long?) : Serializable

/** Radice dell'interfaccia: decide quale schermata e quali dialoghi mostrare. */
@Composable
fun BomboniereApp(viewModel: LedgerViewModel = viewModel(factory = LedgerViewModel.Factory)) {
    val ledger by viewModel.ledger.collectAsStateWithLifecycle()
    val pendingRestore by viewModel.pendingRestore.collectAsStateWithLifecycle()

    // "Oggi" si aggiorna quando si torna sull'app, anche se è rimasta aperta oltre la mezzanotte.
    var today by remember { mutableStateOf(LocalDate.now()) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { today = LocalDate.now() }

    var tab by rememberSaveable { mutableIntStateOf(TAB_COUNT) }
    var period by rememberSaveable { mutableStateOf(Period.ALL) }
    var openPersonId by rememberSaveable { mutableStateOf<Long?>(null) }
    var editor by rememberSaveable { mutableStateOf<EditorTarget?>(null) }
    var namingPersonId by rememberSaveable { mutableStateOf<Long?>(null) }
    var deletingPersonId by rememberSaveable { mutableStateOf<Long?>(null) }

    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val resources = LocalResources.current
    val context = LocalContext.current
    val undoLabel = resources.getString(R.string.undo)

    fun showMessage(message: String, onUndo: (() -> Unit)? = null) {
        scope.launch {
            snackbar.currentSnackbarData?.dismiss()
            val result = snackbar.showSnackbar(
                message = message,
                actionLabel = if (onUndo != null) undoLabel else null,
                duration = if (onUndo != null) SnackbarDuration.Long else SnackbarDuration.Short,
            )
            if (result == SnackbarResult.ActionPerformed) onUndo?.invoke()
        }
    }

    LaunchedEffect(viewModel) {
        viewModel.messages.collect { message ->
            showMessage(
                resources.getString(
                    when (message) {
                        LedgerViewModel.Message.BACKUP_SAVED -> R.string.backup_saved
                        LedgerViewModel.Message.BACKUP_FAILED -> R.string.backup_failed
                        LedgerViewModel.Message.RESTORE_INVALID -> R.string.restore_invalid
                        LedgerViewModel.Message.RESTORE_DONE -> R.string.restore_done
                    },
                ),
            )
        }
    }

    val backupSaver = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) viewModel.saveBackup(uri)
    }
    val backupPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) viewModel.readBackup(uri)
    }

    fun launchFilePicker(launch: () -> Unit) {
        try {
            launch()
        } catch (e: ActivityNotFoundException) {
            showMessage(resources.getString(R.string.no_file_picker))
        }
    }

    val openPerson = openPersonId?.let(ledger::person)
    BackHandler(enabled = openPerson != null) { openPersonId = null }

    if (openPerson == null) {
        HomeScreen(
            ledger = ledger,
            today = today,
            tab = tab,
            onTabChange = { tab = it },
            period = period,
            onPeriodChange = { period = it },
            snackbar = snackbar,
            onOpenPerson = { openPersonId = it.id },
            onAddDelivery = { editor = EditorTarget(it.id, null) },
            onEditDelivery = { editor = EditorTarget(it.personId, it.id) },
            onAddPerson = { namingPersonId = NEW_PERSON },
            onShare = {
                val send = Intent(Intent.ACTION_SEND)
                    .setType("text/plain")
                    .putExtra(Intent.EXTRA_TEXT, summaryText(resources, ledger, period, today))
                context.startActivity(Intent.createChooser(send, null))
            },
            onBackup = { launchFilePicker { backupSaver.launch("bomboniere-backup-$today.json") } },
            // Qualsiasi tipo di file: non tutti i gestori riconoscono un .json come tale.
            onRestore = { launchFilePicker { backupPicker.launch(arrayOf("*/*")) } },
        )
    } else {
        PersonScreen(
            person = openPerson,
            ledger = ledger,
            today = today,
            snackbar = snackbar,
            onBack = { openPersonId = null },
            onAddDelivery = { editor = EditorTarget(openPerson.id, null) },
            onEditDelivery = { editor = EditorTarget(it.personId, it.id) },
            onRename = { namingPersonId = openPerson.id },
            onDelete = { deletingPersonId = openPerson.id },
        )
    }

    val target = editor
    val editorPerson = target?.let { ledger.person(it.personId) }
    val editorDelivery = target?.deliveryId?.let(ledger::delivery)
    // Niente dialogo se nel frattempo la persona o la consegna non esistono più.
    if (target != null && editorPerson != null && (target.deliveryId == null || editorDelivery != null)) {
        key(target) {
            DeliveryDialog(
                person = editorPerson,
                existing = editorDelivery,
                today = today,
                onDismiss = { editor = null },
                onSave = { date, quantity, note ->
                    editor = null
                    if (editorDelivery == null) {
                        val created = viewModel.addDelivery(editorPerson.id, date, quantity, note)
                        if (created != null) {
                            showMessage(
                                resources.getQuantityString(
                                    R.plurals.delivery_added,
                                    quantity,
                                    formatCount(quantity),
                                    editorPerson.name,
                                ),
                                onUndo = { viewModel.removeDelivery(created.id) },
                            )
                        }
                    } else {
                        viewModel.updateDelivery(editorDelivery.id, date, quantity, note)
                        showMessage(resources.getString(R.string.delivery_updated))
                    }
                },
                onDelete = {
                    editor = null
                    if (editorDelivery != null) {
                        viewModel.removeDelivery(editorDelivery.id)
                        showMessage(
                            resources.getString(R.string.delivery_deleted),
                            onUndo = { viewModel.restoreDelivery(editorDelivery) },
                        )
                    }
                },
            )
        }
    }

    val namingId = namingPersonId
    val namingPerson = namingId?.let(ledger::person)
    if (namingId != null && (namingId == NEW_PERSON || namingPerson != null)) {
        key(namingId) {
            PersonNameDialog(
                ledger = ledger,
                person = namingPerson,
                onDismiss = { namingPersonId = null },
                onConfirm = { name ->
                    namingPersonId = null
                    if (namingPerson == null) viewModel.addPerson(name) else viewModel.renamePerson(namingPerson.id, name)
                },
            )
        }
    }

    deletingPersonId?.let(ledger::person)?.let { person ->
        DeletePersonDialog(
            person = person,
            ledger = ledger,
            today = today,
            onDismiss = { deletingPersonId = null },
            onConfirm = {
                deletingPersonId = null
                openPersonId = null
                viewModel.removePerson(person.id)
            },
        )
    }

    pendingRestore?.let { backup ->
        RestoreDialog(
            current = ledger,
            backup = backup,
            onDismiss = viewModel::cancelRestore,
            onConfirm = {
                openPersonId = null
                viewModel.confirmRestore()
            },
        )
    }
}
