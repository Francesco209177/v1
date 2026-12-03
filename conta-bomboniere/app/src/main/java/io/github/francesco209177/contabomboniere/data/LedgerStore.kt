package io.github.francesco209177.contabomboniere.data

import kotlinx.serialization.json.Json
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/** Legge e scrive il registro su un file JSON; lo stesso formato serve per i backup. */
class LedgerStore(private val file: File) {

    /**
     * Il registro salvato, oppure quello iniziale se il file non esiste ancora.
     * Un file illeggibile non viene sovrascritto: resta accanto con il suffisso ".danneggiato".
     */
    fun load(): Ledger {
        if (!file.exists()) return Ledger.initial()
        return try {
            decode(file.readText())
        } catch (e: Exception) {
            file.copyTo(File(file.path + ".danneggiato"), overwrite = true)
            Ledger.initial()
        }
    }

    /** Scrive prima su un file temporaneo e poi lo scambia, così un'interruzione non rovina i dati. */
    fun save(ledger: Ledger) {
        file.parentFile?.mkdirs()
        val temp = File(file.path + ".tmp")
        temp.outputStream().use { out ->
            out.write(encode(ledger).toByteArray())
            out.fd.sync()
        }
        Files.move(
            temp.toPath(),
            file.toPath(),
            StandardCopyOption.REPLACE_EXISTING,
            StandardCopyOption.ATOMIC_MOVE,
        )
    }

    companion object {
        private val json = Json {
            ignoreUnknownKeys = true
            prettyPrint = true
        }

        fun encode(ledger: Ledger): String = json.encodeToString(Ledger.serializer(), ledger)

        /** Lancia un'eccezione se il testo non è un registro valido. */
        fun decode(text: String): Ledger = json.decodeFromString(Ledger.serializer(), text).sanitized()
    }
}
