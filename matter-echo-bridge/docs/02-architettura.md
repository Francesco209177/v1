# 2. Architettura

## 2.1 I tre strati

```
        verso Alexa (nord)                     nucleo                      verso i dispositivi (sud)
┌───────────────────────────────┐   ┌───────────────────────────┐   ┌──────────────────────────────────┐
│ MatterBridgeExposer           │   │ BridgeCore                │   │ MatterControllerSource           │
│  aggregatore + endpoint       │◄─►│  stato di ogni dispositivo│◄─►│  controller Matter: abbinamento, │
│  bridged, UDP 5540            │   │  instradamento comandi    │   │  sottoscrizioni, riconnessione   │
│ WemoExposer (ripiego)         │   │  eventi verso gli exposer │   │ VirtualSource                    │
│  SSDP + un listener HTTP      │   │ DeviceRegistry (su disco) │   │  prese finte per le prove        │
│  per dispositivo              │   │ EventLog (su disco)       │   │                                  │
└───────────────────────────────┘   └───────────────────────────┘   └──────────────────────────────────┘
                 AdminServer (socket Unix)  ◄──  comando meb          NetworkDiagnostics (meb diagnose)
```

- **Sorgenti** (`src/southbound`): possiedono i dispositivi reali e sanno comandarli. Interfaccia `DeviceSource`.
- **Nucleo** (`src/core`): non conosce Matter né Alexa. Tiene lo stato, decide a quale voce del registro
  corrisponde un dispositivo, instrada i comandi con una scadenza e annuncia ogni cambiamento.
- **Exposer** (`src/northbound`): presentano i dispositivi ad Alexa. Interfaccia `Exposer`.

Aggiungere un protocollo significa scrivere una classe che implementa `DeviceSource` (ad esempio prese MQTT) o
`Exposer`, e registrarla in `BridgeApp`. Il resto non cambia. Aggiungere una presa non richiede codice: si fa con
`meb pair`.

## 2.2 I due nodi Matter

Il processo esegue due nodi Matter distinti, con archivi separati:

- **controller** (UDP 5541): possiede un proprio fabric, di cui è l'autorità, e vi abbina le prese. Non è mai
  abbinabile da altri.
- **bridge** (UDP 5540): è il dispositivo che Alexa abbina. Contiene l'aggregatore (endpoint 1) e, per ogni presa,
  un endpoint con i cluster On/Off e Bridged Device Basic Information.

Tenerli separati fa sì che lo stato «abbinato» del bridge rifletta solo Alexa, e che azzerare l'abbinamento con
Alexa non tocchi le prese. Il controller rifiuta il codice del proprio bridge: un bridge che controlla sé stesso
si riesporrebbe all'infinito.

## 2.3 Percorso di un comando

1. Alexa invia `On` all'endpoint della presa sul bridge.
2. L'exposer chiama `BridgeCore.setOnOff`. I comandi per la stessa presa sono messi in fila.
3. Il nucleo inoltra alla sorgente con una scadenza: 8 secondi se la presa risulta raggiungibile, 2,5 se no.
4. La sorgente invia il comando Matter alla presa e attende la conferma.
5. **Solo dopo la conferma** l'exposer aggiorna l'attributo e risponde ad Alexa con successo.

Se la presa non conferma, Alexa riceve un errore e non un falso «fatto». Alla scadenza il comando viene ritirato
anche dallo stack Matter: non può arrivare alla presa in ritardo né bloccare i comandi successivi. La presa viene
subito segnata come non raggiungibile, e il primo segno di vita la riabilita.

## 2.4 Sincronizzazione dello stato

Il controller tiene una sottoscrizione con ogni presa. Un cambiamento fatto dal pulsante fisico o da un'altra app
arriva come rapporto, il nucleo aggiorna lo stato e l'exposer aggiorna l'attributo; Alexa lo riceve attraverso la
propria sottoscrizione al bridge. Non c'è interrogazione periodica.

Una presa che sparisce senza chiudere la sessione viene dichiarata persa, per specifica Matter, solo dopo
l'intervallo massimo di rapporto (`controller.subscribeMaxIntervalSeconds`, 30 secondi) più circa 40 secondi di
ritrasmissioni. Un comando rimasto senza risposta accorcia l'attesa.

## 2.5 Identità stabili e nessun duplicato

Ogni dispositivo ha nel registro (`devices.json`) un id generato una volta sola. Da quell'id derivano il nome
dell'endpoint sul bridge (quindi il suo numero, che matter.js conserva), il suo UniqueID verso Alexa e la porta
dell'emulazione WeMo.

Quando una presa viene azzerata e abbinata di nuovo riceve un nuovo identificativo di nodo. Il bridge la riconosce
dalla sua identità fisica: numero di serie più indirizzo MAC dell'interfaccia Wi-Fi o Ethernet, oppure il solo MAC
se il numero di serie manca o è un segnaposto. Riusa allora la voce esistente: Alexa continua a vedere lo stesso
dispositivo, con lo stesso nome.

Il riuso è prudente. Subito dopo l'abbinamento il controller interroga il vecchio nodo con la stessa identità: solo
se non risponde lo considera morto e ne elimina la registrazione locale, senza mai contattare la presa attraverso
il vecchio abbinamento. Se risponde, sono due prese distinte e restano due dispositivi. Un comando rimasto senza
risposta non basta a far considerare morta una presa.

Una presa spenta resta nell'elenco come «non raggiungibile»: l'elenco che Alexa vede non si accorcia e non si
riallunga a ogni interruzione.

Restano due modi di ottenere doppioni, entrambi segnalati dal bridge o evitabili: esporre lo stesso dispositivo
sia come Matter sia come WeMo, e lasciare in Alexa anche l'abbinamento diretto della stessa presa.

## 2.6 Avvio, arresto, riavvio

All'avvio partono prima le sorgenti, che hanno fino a 8 secondi per ricollegarsi alle prese; poi gli exposer, così
Alexa vede subito gli stati veri. La struttura delle prese è in cache: i dispositivi esistono anche se una presa è
spenta al momento dell'avvio. All'arresto l'ordine è inverso, le sessioni vengono chiuse e il registro salvato.

## 2.7 Dati su disco

Nella directory dei dati (predefinita `~/.matter-echo-bridge`, `/var/lib/matter-echo-bridge` per il servizio):

| File | Contenuto |
| --- | --- |
| `config.json` | configurazione (facoltativa) |
| `devices.json` | registro dei dispositivi: id, nome, sorgente, canale di esposizione |
| `identity.json` | numero di serie dell'installazione |
| `events.jsonl`, `events.jsonl.1` | eventi: errori, prese perse e ritrovate, abbinamenti |
| `matter/` | archivio di matter.js: fabric, chiavi, abbinamenti del controller e del bridge |
| `admin.sock` | socket dell'interfaccia di amministrazione |

Un file `devices.json` danneggiato blocca l'avvio con un errore esplicito, invece di ripartire da zero: ripartire
da zero darebbe a ogni presa una nuova identità e le duplicherebbe tutte in Alexa.

## 2.8 Simulazione

`src/sim` contiene una rete IP simulata su cui girano nodi Matter veri: una presa (`SimulatedPlug`) e un controller
nel ruolo dell'Echo (`MatterTestController`). Scoperta, abbinamento, sessioni cifrate e sottoscrizioni sono quelle
reali; sono simulati solo i socket. È ciò che usano i test e `meb selftest`.
