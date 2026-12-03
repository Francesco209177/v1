# Conta Bomboniere

App Android per tenere il conto di quante bomboniere portano Bono, Vecchia, Brenna, Eroide e Paride.

- **Conteggio**: il totale di ognuno e quello complessivo, da sempre, nell'anno o nel mese in corso.
  Il pulsante **+** accanto a una persona registra una consegna (quantità, data, nota facoltativa).
- **Storico**: tutte le consegne mese per mese; toccandone una la si corregge o la si elimina.
- Toccando una persona si apre la sua scheda, da cui si può anche rinominarla o eliminarla.
- Dal menu ⋮: aggiungere una persona, condividere il riepilogo come testo, salvare un backup su file
  e ripristinarlo.

I dati restano sul telefono, nel file `bomboniere.json` dell'app.

## Installare e aggiornare

L'APK si scarica dagli *Artifacts* dell'ultima esecuzione di **APK Conta Bomboniere** nella scheda
Actions di GitHub (lo zip contiene `ContaBomboniere.apk`). Sul telefono va consentita l'installazione
da origini sconosciute.

Ogni APK compilato da questo repository è firmato con la stessa chiave (`signing/`), quindi una
versione nuova si installa sopra la precedente e i conteggi restano. Prima di distribuire una
versione nuova va aumentato `versionCode` in `app/build.gradle.kts`.

## Compilare

Servono JDK 21 e l'SDK Android (API 37).

```
./gradlew assembleRelease     # app/build/outputs/apk/release/app-release.apk
./gradlew testDebugUnitTest   # prove; salva anche le anteprime in app/build/anteprime
```

`ci/collaudo.py` installa l'APK su un emulatore pulito collegato con adb, registra una consegna e
controlla che resti dopo il riavvio dell'app; GitHub Actions lo esegue a ogni compilazione.
