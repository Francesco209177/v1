# 3. Installazione e configurazione

## 3.1 Hardware

- **Host**: un computer Linux sempre acceso. Un Raspberry Pi 3, 4 o 5 basta; va bene anche un mini PC o un NAS che
  esegua Docker con rete host. Collegalo via cavo, se puoi: il bridge deve essere il punto fermo della catena.
- **Stessa rete dell'Echo**: stesso router, stessa sottorete, non una rete ospiti e senza isolamento dei client.
- **Solo per prese Thread**: un Thread border router acceso. Può essere un hub di un altro ecosistema (Apple TV o
  HomePod, Nest Hub, un Echo con Thread) oppure una chiavetta Thread USB con OpenThread Border Router sullo stesso
  host o su un altro.

## 3.2 Prima di installare

```bash
node --version            # serve 22.13 o successivo (oppure 20.19+)
cd matter-echo-bridge
npm ci && npm run build
node dist/src/cli/main.js selftest
node dist/src/cli/main.js diagnose
```

`selftest` prova l'intera catena su una rete simulata: se passa, l'installazione è sana. `diagnose` guarda l'host e
la rete vera. Sistema ciò che segnala come ERRORE prima di proseguire; gli AVVISI vanno letti.

Tre cose che `diagnose` controlla e che conviene sapere:

- **IPv6** deve essere attivo sull'host. Non serve IPv6 verso Internet.
- **La porta TCP 80 dell'host** dovrebbe essere libera durante l'abbinamento con Alexa. Se sull'host gira un server
  web, fermalo per quei minuti.
- **Un solo dispositivo Matter non abbinato alla volta** sull'host mentre Alexa abbina il bridge: se usi
  `meb simulate-plug`, abbinalo prima al bridge oppure fermalo.

## 3.3 Installazione come servizio

```bash
sudo deploy/install.sh
```

Lo script compila il progetto, lo copia in `/opt/matter-echo-bridge`, crea l'utente di sistema `meb`, installa il
servizio `matter-echo-bridge` e il comando `meb`. I dati stanno in `/var/lib/matter-echo-bridge`.

Node.js deve essere installato per tutto il sistema (pacchetto della distribuzione o NodeSource), non con nvm
nella home di un utente: il servizio non ha accesso alle home. Lo script è stato controllato solo nella sintassi,
perché l'ambiente di sviluppo non ha systemd: alla prima installazione leggi l'output con attenzione.

```bash
systemctl status matter-echo-bridge
journalctl -u matter-echo-bridge -f
meb status
```

### Con Docker

```bash
cd deploy/docker
docker compose up -d --build
docker compose exec matter-echo-bridge meb status
```

Serve la rete dell'host (`network_mode: host`), quindi un host Linux: con la rete «bridge» di Docker il multicast
non passa e né Alexa né le prese trovano il servizio. Non ho potuto costruire l'immagine nell'ambiente di sviluppo:
considerala da collaudare.

### Senza installare

```bash
node dist/src/cli/main.js run --data-dir ~/.matter-echo-bridge
```

## 3.4 Configurazione

Senza file di configurazione valgono i valori predefiniti, adatti al caso normale. Per cambiarli crea
`config.json` nella directory dei dati con le sole voci che ti servono; `config/config.example.json` le elenca.
`meb config` mostra la configurazione effettiva e gli avvisi. Una chiave sconosciuta è un errore, così un refuso
non passa inosservato.

| Voce | Predefinito | Significato |
| --- | --- | --- |
| `network.interface` | tutte | limita gli annunci e la ricerca mDNS a un'interfaccia, ad esempio `eth0`. Non chiude le porte Matter sulle altre interfacce: per quello usa il firewall |
| `controller.port` | 5541 | porta del controller verso le prese |
| `controller.subscribeMaxIntervalSeconds` | 30 | ogni quanto una presa deve farsi sentire |
| `controller.ble` | false | abbinamento via Bluetooth (serve `@matter/nodejs-ble`) |
| `commands.timeoutMs` | 8000 | attesa massima della conferma di un comando |
| `matterBridge.port` | 5540 | **non cambiarla**: Alexa cerca solo qui |
| `matterBridge.name` | Matter Echo Bridge | nome del bridge |
| `wemo.enabled` | false | ripiego senza Matter (vedi 3.8) |
| `devices.defaultExposure` | `["matter"]` | canale verso Alexa per le nuove prese |
| `virtualDevices` | `[]` | prese finte per le prove |

Dopo una modifica: `sudo systemctl restart matter-echo-bridge`.

## 3.5 Abbinare le prese al bridge

Il bridge diventa un secondo controller della presa. L'abbinamento che la presa ha già resta valido.

### Via consigliata: condivisione Matter (senza Bluetooth)

Vale per prese Wi-Fi e Thread già configurate in un'app.

1. Nell'app che controlla la presa, attiva la condivisione Matter e ottieni un **codice a 11 cifre**:
   - app del produttore: di solito nelle impostazioni del dispositivo, alla voce Matter;
   - Alexa: scheda del dispositivo > Altri assistenti e app > Aggiungi un altro (codice valido 15 minuti);
   - Apple Casa: impostazioni dell'accessorio > Attiva modalità di abbinamento;
   - Google Home: impostazioni del dispositivo > App e servizi collegati per Matter.

   Le voci delle app cambiano da una versione all'altra: cerca «Matter», «condividi» o «modalità di abbinamento».
2. Sul bridge:
   ```bash
   meb discover                      # facoltativo: la presa deve comparire
   meb pair 12345678901 --name "Lampada salotto"
   meb devices
   ```

Il codice stampato sulla presa funziona solo alla prima configurazione o dopo un reset di fabbrica.

### Prese Thread

Segui la via consigliata, partendo dall'ecosistema che possiede il border router. In più, l'host del bridge deve
accettare le rotte annunciate dal border router:

```bash
sudo cp deploy/sysctl/60-matter-echo-bridge.conf /etc/sysctl.d/   # correggi prima il nome dell'interfaccia
sudo sysctl --system
meb diagnose            # la riga "Rotte verso reti Thread" deve essere OK
```

Sul Raspberry Pi il servizio `dhcpcd` può riportare `accept_ra` a 0: la documentazione di matter.js indica di
aggiungere in quel caso le righe `noipv6` e `noipv6rs` a `/etc/dhcpcd.conf`
([dettagli](https://github.com/matter-js/matter.js/blob/main/docs/TROUBLESHOOTING.md)). Dopo l'abbinamento
`meb nodes` mostra `rete: thread`.

Se non hai nessun border router, la presa Thread non è raggiungibile da nessun dispositivo IP: ne serve uno.

### Presa nuova di fabbrica, via Bluetooth

Serve un adattatore Bluetooth sull'host e il modulo facoltativo:

```bash
cd /opt/matter-echo-bridge && sudo npm install @matter/nodejs-ble@0.18.1
```

Imposta `controller.ble` a `true`, estendi i permessi del servizio come indicato nei commenti del file
`deploy/systemd/matter-echo-bridge.service`, riavvia e poi:

```bash
meb pair <codice sulla presa> --name "Lampada" --wifi-ssid "NomeRete"   # chiede la password senza mostrarla
MEB_THREAD_DATASET=<dataset esadecimale> meb pair <codice> --thread        # presa Thread, con il dataset del tuo OTBR
```

Questo percorso passa per matter.js e non ho potuto provarlo: qui non c'è hardware Bluetooth. La condivisione
Matter resta la via più sicura.

## 3.6 Abbinare il bridge ad Alexa

1. `meb bridge pairing` mostra il QR e il codice a 11 cifre. Un bridge mai abbinato resta in attesa per due giorni
   dall'avvio; se il comando dice che l'abbinamento è scaduto, riaprilo con `meb bridge open`.
2. Nell'app Alexa: **Dispositivi > + > Aggiungi dispositivo > Matter**, conferma, poi inquadra il QR oppure scegli
   il codice numerico e inseriscilo. Le voci dell'app possono cambiare leggermente da una versione all'altra.
3. Alexa avvisa che il dispositivo **non è certificato Matter**: conferma. È normale per un bridge non commerciale.
4. A fine procedura le prese compaiono come dispositivi separati. Assegnale alle stanze e prova: «Alexa, accendi
   lampada salotto».

`meb status` mostra con quale controller il bridge è abbinato. Se in casa ci sono più Echo compatibili con Matter,
ognuno si collega al bridge per conto proprio: è previsto.

Prima di esporre una presa attraverso il bridge, **elimina da Alexa il suo eventuale abbinamento diretto**, altrimenti
la vedrai due volte.

Le prese abbinate al bridge in seguito compaiono in Alexa da sole, senza ripetere l'abbinamento del bridge. Evita
però di aggiungere e togliere dispositivi di continuo: ci sono segnalazioni di Alexa che, dopo un cambio
dell'elenco, reimporta tutti i dispositivi e perde stanze e routine.

## 3.7 Uso quotidiano

```bash
meb status                       # tutto in una schermata
meb on "Lampada salotto"         # comando locale, utile per distinguere i problemi di Alexa da quelli della presa
meb rename "Lampada salotto" "Lampada"
meb events --level warn          # interruzioni e comandi falliti
meb expose "Ciabatta 2" none     # nasconde ad Alexa una sola uscita senza disaccoppiare nulla
meb remove "Lampada"             # disaccoppia la presa; per una presa multipla serve --all (tutte le uscite insieme)
```

## 3.8 Ripiego: emulazione WeMo

Da usare solo se l'Echo non riesce ad abbinare il bridge Matter. Le prese compaiono in Alexa come prese WeMo,
trovate in locale senza Matter né IPv6. Non è confermato che l'Echo Show 5 di prima generazione esegua questa
ricerca: `meb status` mostra quali indirizzi hanno interrogato l'emulazione, ed è il modo per saperlo.

1. In `config.json`:
   ```json
   {
     "wemo": { "enabled": true, "allowedClients": ["192.168.1.50"] },
     "devices": { "defaultExposure": ["wemo"] }
   }
   ```
   In `allowedClients` metti l'indirizzo dell'Echo (assegnagli un indirizzo fisso sul router).
2. Riavvia il servizio. Per le prese già presenti: `meb expose "Lampada" wemo`.
3. Di' «Alexa, trova i miei dispositivi», oppure nell'app: Aggiungi dispositivo > Presa > Altro.

L'host deve avere un indirizzo IP fisso: Alexa ricorda indirizzo e porta di ogni presa emulata. Non esporre la
stessa presa sia come Matter sia come WeMo.

## 3.9 Aggiornare

```bash
git pull
sudo deploy/install.sh
```

I dati non vengono toccati. Fai un backup prima di aggiornare (vedi sicurezza): la versione di matter.js è fissata
nel progetto e un suo aggiornamento può cambiare il formato dell'archivio.

## 3.10 Disinstallare

Vedi «Ripristino della situazione originale» in [04-sicurezza.md](04-sicurezza.md).
