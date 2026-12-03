package io.github.francesco209177.contabomboniere

import android.content.ContentResolver
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import io.github.francesco209177.contabomboniere.data.Delivery
import io.github.francesco209177.contabomboniere.data.Ledger
import io.github.francesco209177.contabomboniere.data.LedgerStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.time.LocalDate

class LedgerViewModel(
    private val repository: LedgerRepository,
    private val contentResolver: ContentResolver,
) : ViewModel() {

    /** Esiti da mostrare all'utente con un messaggio a fondo schermo. */
    enum class Message { BACKUP_SAVED, BACKUP_FAILED, RESTORE_INVALID, RESTORE_DONE }

    val ledger: StateFlow<Ledger> = repository.ledger

    /** Backup letto da file che aspetta la conferma prima di sostituire i dati. */
    private val _pendingRestore = MutableStateFlow<Ledger?>(null)
    val pendingRestore: StateFlow<Ledger?> = _pendingRestore.asStateFlow()

    private val _messages = Channel<Message>(Channel.BUFFERED)
    val messages: Flow<Message> = _messages.receiveAsFlow()

    fun addPerson(name: String) {
        repository.update { it.addPerson(name) }
    }

    fun renamePerson(id: Long, name: String) {
        repository.update { it.renamePerson(id, name) }
    }

    fun removePerson(id: Long) {
        repository.update { it.removePerson(id) }
    }

    /** Restituisce la consegna creata, oppure null se i dati non erano validi. */
    fun addDelivery(personId: Long, date: LocalDate, quantity: Int, note: String): Delivery? {
        val newId = ledger.value.nextId
        return repository.update { it.addDelivery(personId, date, quantity, note) }.delivery(newId)
    }

    fun updateDelivery(id: Long, date: LocalDate, quantity: Int, note: String) {
        repository.update { it.updateDelivery(id, date, quantity, note) }
    }

    fun removeDelivery(id: Long) {
        repository.update { it.removeDelivery(id) }
    }

    fun restoreDelivery(delivery: Delivery) {
        repository.update { it.restoreDelivery(delivery) }
    }

    fun saveBackup(uri: Uri) {
        val text = LedgerStore.encode(ledger.value)
        viewModelScope.launch {
            val saved = withContext(Dispatchers.IO) {
                try {
                    contentResolver.openOutputStream(uri, "wt")!!.use { it.write(text.toByteArray()) }
                    true
                } catch (e: Exception) {
                    false
                }
            }
            _messages.send(if (saved) Message.BACKUP_SAVED else Message.BACKUP_FAILED)
        }
    }

    /** Legge il file scelto; se è un backup valido lo mette in attesa di conferma. */
    fun readBackup(uri: Uri) {
        viewModelScope.launch {
            val backup = withContext(Dispatchers.IO) {
                try {
                    contentResolver.openInputStream(uri)!!.use { input ->
                        input.readTextUpTo(MAX_BACKUP_BYTES)?.let { LedgerStore.decode(it) }
                    }
                } catch (e: Exception) {
                    null
                }
            }
            // Un oggetto JSON qualsiasi si legge come registro vuoto: senza persone non è un backup.
            if (backup == null || backup.people.isEmpty()) {
                _messages.send(Message.RESTORE_INVALID)
            } else {
                _pendingRestore.value = backup
            }
        }
    }

    fun confirmRestore() {
        val backup = _pendingRestore.value ?: return
        _pendingRestore.value = null
        repository.update { backup }
        _messages.trySend(Message.RESTORE_DONE)
    }

    fun cancelRestore() {
        _pendingRestore.value = null
    }

    companion object {
        // Il selettore mostra qualsiasi file: non si carica in memoria un video scelto per sbaglio.
        private const val MAX_BACKUP_BYTES = 5 * 1024 * 1024

        val Factory: ViewModelProvider.Factory = viewModelFactory {
            initializer {
                val app = this[ViewModelProvider.AndroidViewModelFactory.APPLICATION_KEY] as BomboniereApplication
                LedgerViewModel(app.repository, app.contentResolver)
            }
        }

        private fun InputStream.readTextUpTo(limit: Int): String? {
            val bytes = ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (true) {
                val read = read(buffer)
                if (read < 0) break
                bytes.write(buffer, 0, read)
                if (bytes.size() > limit) return null
            }
            return String(bytes.toByteArray(), Charsets.UTF_8)
        }
    }
}
