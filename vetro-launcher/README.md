# Vetro — Home in stile vetro liquido per Android

Launcher (app Home) per Android 12+ con un'interfaccia originale in stile "vetro liquido".
Funziona senza sblocco del bootloader e senza root. È pensato per Redmi Note 14 Pro 5G (HyperOS, Android 16)
e Xiaomi 11T Pro (Android 14).

| Home | Icone "Vetro" | Centro di Controllo | Personalizza |
|---|---|---|---|
| ![](docs/1-home.jpg) | ![](docs/2-home-vetro.jpg) | ![](docs/3-centro-controllo.jpg) | ![](docs/6-personalizza-vetro.jpg) |

## Cosa fa

- **Home** a pagine con griglia 4×6, dock e pillola "Cerca" in vetro che rifrange lo sfondo (libreria Kyant Backdrop).
- **Widget** in prima pagina: *Oggi* (meteo Open-Meteo, prossima sveglia, assistente), *Musica* (qualsiasi app),
  *Anelli* (batteria, spazio, RAM).
- **4 stili di icone**: Predefinito, Scuro (vetro fumé), Vetro (trasparente), Tonalità (colore a scelta).
  L'icona del Calendario mostra la data di oggi. Pallini con il numero di notifiche.
- **Centro di Controllo** (scorri in giù dall'alto a destra): connessioni, musica, luminosità, volume,
  modalità suoneria, comandi rapidi personalizzabili (Modifica → − / Aggiungi), barra dell'assistente.
- **Personalizza**: stile icone, sfondi originali (Orbite, Onda, Perla, Viola…) o foto, stile dei moduli
  (Vetro liquido, Smerigliato, Neo scuro, Contorno), trasparenza e sfumatura del vetro, colore d'accento.
- Modalità modifica con icone che tremano, trascinamento tra pagine e nel dock, Libreria app, ricerca.

## Limiti (app Home, non sistema operativo)

Schermata di blocco, multitasking, barra di stato e il Centro di Controllo di sistema restano quelli di HyperOS.
Wi-Fi, Bluetooth e modalità aereo aprono il pannello di sistema perché Android non permette alle app di cambiarli.

## Permessi

Tutti facoltativi e chiesti solo quando servono: posizione approssimativa (meteo), accesso alle notifiche
(pallini e musica), modifica impostazioni di sistema (luminosità e rotazione), accesso "Non disturbare".

## Compilare

```bash
export ANDROID_HOME=/percorso/android-sdk
gradle :app:assembleRelease          # APK in app/build/outputs/apk/release/
gradle :app:testDebugUnitTest        # screenshot in app/build/shots/ (Robolectric, senza telefono)
```

Per firmare la versione release crea `keystore.properties` (non va nel repository) con
`storeFile`, `storePassword`, `keyAlias`, `keyPassword`; senza, si usa la chiave di debug.
