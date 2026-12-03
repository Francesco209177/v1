package io.github.francesco209177.contabomboniere

import android.app.Application
import android.util.Log
import io.github.francesco209177.contabomboniere.data.Ledger
import io.github.francesco209177.contabomboniere.data.LedgerStore
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File
import java.util.concurrent.Executors

class BomboniereApplication : Application() {
    val repository: LedgerRepository by lazy {
        LedgerRepository(LedgerStore(File(filesDir, LEDGER_FILE_NAME)))
    }

    companion object {
        const val LEDGER_FILE_NAME = "bomboniere.json"
    }
}

/** Il registro in memoria, unico per tutta l'app, con il salvataggio su file a ogni modifica. */
class LedgerRepository(private val store: LedgerStore) {
    // Un solo thread: i salvataggi avvengono nell'ordine delle modifiche e l'ultimo vince.
    private val writer = Executors.newSingleThreadExecutor()

    private val _ledger = MutableStateFlow(store.load())
    val ledger: StateFlow<Ledger> = _ledger.asStateFlow()

    /** Applica una modifica e la salva in background. Va chiamato dal thread principale. */
    fun update(transform: (Ledger) -> Ledger): Ledger {
        val before = _ledger.value
        val after = transform(before)
        if (after == before) return before
        _ledger.value = after
        writer.execute {
            try {
                store.save(after)
            } catch (e: Exception) {
                Log.e("ContaBomboniere", "Salvataggio non riuscito", e)
            }
        }
        return after
    }
}
