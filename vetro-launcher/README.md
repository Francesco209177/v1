# Vetro — Home in stile vetro liquido per Android

Launcher (app Home) per Android 12+ con un'interfaccia originale in stile "vetro liquido".
Funziona senza sblocco del bootloader e senza root. È pensato per Redmi Note 14 Pro 5G (HyperOS, Android 16)
e Xiaomi 11T Pro (Android 14).

| Home | Meteo e Calendario | Centro di Controllo | Centro Notifiche | Schermata di blocco | Personalizza blocco | Libreria app | Icone |
|---|---|---|---|---|---|---|---|
| ![](docs/1-home.jpg) | ![](docs/2-meteo-calendario.jpg) | ![](docs/3-centro-controllo.jpg) | ![](docs/7-notifiche.jpg) | ![](docs/6-blocco.jpg) | ![](docs/8-blocco-editor.jpg) | ![](docs/4-libreria.jpg) | ![](docs/5-icone.jpg) |

## Cosa fa

- **Home** a pagine con griglia 4×6, dock e pillola "Cerca" in vetro che rifrange lo sfondo (libreria Kyant Backdrop).
- **Widget** in prima pagina, a scelta: *Meteo* (cielo che cambia con il tempo, città, temperatura, massima e
  minima; dati Open-Meteo), *Musica* (qualsiasi app) e *Batterie* (anelli con simbolo e percentuale per batteria,
  spazio e RAM), oppure *Meteo* e *Calendario* quadrati con gli eventi di oggi. Senza permessi i widget spiegano
  cosa fare invece di mostrare valori vuoti.
- **Sfondi a seta** (Seta, Lilla, Cipria) disegnati in codice, applicabili anche alla schermata di blocco.
- **Simboli con angoli arrotondati** (play, pausa, avanti, indietro, freccia, fulmine).
- **Libreria app** a categorie e, toccando la ricerca, elenco alfabetico con indice A–Z da scorrere.
- **Icone di sistema ridisegnate** (Telefono, Messaggi, Fotocamera, Foto, Impostazioni, Orologio, Meteo, Note,
  Calcolatrice, File, Mappe e altre, più WhatsApp, Instagram e Google Foto, 37 in tutto): disegni con profondità in stile vetro
  (simbolo in rilievo con ombra morbida, bordo superiore lucido, luce dall'alto), angoli arrotondati continui.
- **4 stili di icone**: Predefinito, Scuro (vetro fumé), Vetro (trasparente), Tonalità (colore a scelta).
  Le icone delle altre app vengono "lette" (sfondo e simbolo separati) così anche negli stili Vetro e Tonalità
  si vede un simbolo pulito, non un quadrato sbiadito; nello stile Scuro il simbolo tiene i suoi colori e le parti
  scure vengono schiarite, così nessuna icona resta un riquadro vuoto. L'icona del Calendario mostra la data di oggi.
  Pallini rossi con il numero di notifiche.
- **Carattere Inter** (tagli Text e Display, spaziatura dinamica), molto vicino a quello di iPhone.
- **Centro di Controllo** (scorri in giù dall'alto a destra), compatto e senza etichette: modulo connessioni
  (aereo, Bluetooth, Wi-Fi, dati, NFC, posizione, hotspot), musica, cursori a capsula per luminosità e volume,
  pillola delle modalità (Suoneria, Vibrazione, Silenzioso, Non disturbare) e comandi tondi personalizzabili
  ("+" in alto → − / Aggiungi).
- **Centro Notifiche** (scorri in giù dall'alto a sinistra): data e ora, notifiche raggruppate per
  app in pile che si aprono con un tocco, scorri di lato per cancellarne una, "Cancella tutto", tocca per aprire.
  Serve l'accesso alle notifiche: finché manca, il Centro Notifiche spiega come attivarlo.
- **Schermata di blocco** (attiva di serie, si spegne da Personalizza → Home; dal benvenuto la provi subito): data
  con meteo, ora con **numeri di vetro** (lo sfondo si vede dentro le cifre, con bordo luminoso), fino a 3 widget
  rotondi (batteria, meteo, sveglia, calendario, spazio), musica, riepilogo delle notifiche (solo quante e da quali
  app) e due pulsanti in basso; si sblocca scorrendo in alto. Si apre sopra quella di sistema quando spegni lo
  schermo: PIN, impronta e sequenza restano quelli del telefono.
- **Personalizza la schermata di blocco**: tieni premuto sulla schermata di blocco (o Personalizza → Home →
  "Personalizza la schermata di blocco"). Prima scegli lo sfondo scorrendo le schede, poi "Personalizza":
  tocca l'ora per vetro o pieno, spessore, **dimensione** e **altezza** dei numeri e colore (oppure "−"/"+" o due
  dita sull'ora); tocca la data per il meteo, il riquadro sotto per i widget, i pulsanti in basso per cambiarli
  ("−" li toglie, "+" li aggiunge: torcia, fotocamera, silenzioso, non disturbare); scorri di lato per il filtro
  dello sfondo (Naturale, Scuro, Sfocato, Bianco e nero, Vivace) e "Cambia sfondo" per sfondi o una tua foto.
  "Annulla" lascia tutto com'era, "Fine" salva.
- **Personalizza**: stile icone, sfondi originali (Orbite, Onda, Perla, Viola…) o foto, stile dei moduli
  (Vetro liquido, Smerigliato, Neo scuro, Contorno), trasparenza e sfumatura del vetro, colore d'accento.
- Modalità modifica con icone che tremano, trascinamento tra pagine e nel dock, ricerca.
- **Tornare alla Home di Xiaomi**: Personalizza → Sistema → "Torna alla Home di Xiaomi" (scegli "Launcher di
  sistema"), oppure dal PC `adb shell cmd role add-role-holder android.app.role.HOME com.miui.home`.

## Limiti (app Home, non sistema operativo)

Multitasking, barra di stato e il Centro di Controllo di sistema restano quelli di HyperOS. La schermata di blocco
di Vetro sta sopra quella di sistema, che resta sotto per la sicurezza: dopo lo scorrimento chiede PIN o impronta.
Su HyperOS servono i permessi "Mostra sulla schermata di blocco" e "Apri nuove finestre in background".
Wi-Fi, Bluetooth e modalità aereo aprono il pannello di sistema perché Android non permette alle app di cambiarli.

## Permessi

Tutti facoltativi e chiesti solo quando servono: posizione approssimativa (meteo), calendario (eventi nel widget),
accesso alle notifiche (pallini, musica e Centro Notifiche), modifica impostazioni di sistema (luminosità e rotazione),
accesso "Non disturbare".

## Licenze

Il carattere Inter è © The Inter Project Authors, sotto SIL Open Font License 1.1
(testo in `app/src/main/assets/licenses/Inter-OFL.txt`).

WhatsApp e Instagram sono marchi dei rispettivi proprietari: Vetro ne ridisegna l'icona solo per
mostrare e aprire le app già installate sul telefono, come fa un normale pacchetto di icone.

## Compilare

```bash
export ANDROID_HOME=/percorso/android-sdk
gradle :app:assembleRelease          # APK in app/build/outputs/apk/release/
gradle :app:testDebugUnitTest        # screenshot in app/build/shots/ (Robolectric, senza telefono)
```

Per firmare la versione release crea `keystore.properties` (non va nel repository) con
`storeFile`, `storePassword`, `keyAlias`, `keyPassword`; senza, si usa la chiave di debug.
