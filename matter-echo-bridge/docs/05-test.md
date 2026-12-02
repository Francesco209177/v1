# 5. Test

## 5.1 Come eseguirli

```bash
npm test                 # unitari + end-to-end su rete simulata (circa 3 minuti)
npm run test:unit
npm run test:e2e
npm run test:real        # catena completa sullo stack di rete reale; richiede IPv6 sull'host
node dist/src/cli/main.js selftest
MEB_SOAK_SECONDS=3600 node --test dist/test/e2e/soak.test.js   # prova di durata
```

`real-network` esegue presa, bridge e controller sullo stack di rete dell'host: prova che il bridge funziona su
socket veri, ma i tre nodi stanno sulla stessa macchina. Non sostituisce il collaudo con l'Echo (5.4).

I test end-to-end non usano mock del protocollo. Ogni presa, il bridge e il controller che fa la parte dell'Echo
sono nodi Matter veri (matter.js), ciascuno su un proprio host di una rete IP simulata: scoperta mDNS, abbinamento,
sessioni cifrate e sottoscrizioni sono quelle reali. La rete simulata permette di staccare un host, come un cavo.

## 5.2 Copertura dei test richiesti

| Verifica richiesta | Test automatici |
| --- | --- |
| Rilevamento delle prese | `chain`: «finds plugs that are in pairing mode»; `diagnostics`: scanner mDNS |
| Accensione e spegnimento | `chain`: comandi On/Off/Toggle dal controller, più prese insieme; `wemo`: SOAP |
| Aggiornamento dello stato | `chain`: pulsante sulla presa visto dal controller; `resilience`: stato cambiato a bridge spento e durante un'interruzione |
| Comunicazione locale | tutti i test girano senza alcun accesso a Internet; `real-network` usa solo la rete dell'host |
| Riavvio del bridge | `resilience`: stesse identità, stessi numeri di endpoint, abbinamento conservato, controller ricollegato |
| Perdita temporanea della connessione | `resilience`: presa che sparisce in silenzio, presa senza corrente, collegamento controller-bridge interrotto |
| Compatibilità con Alexa | `chain` e `resilience` verificano ciò che un controller Matter osserva (bridge su 5540, aggregatore su endpoint 1, Bridged Device Basic Information, Reachable, errori invece di false conferme). Il comportamento specifico di Alexa va provato sull'Echo: vedi 5.4 |
| Stabilità prolungata | `soak`: traffico misto con interruzioni; mai una conferma falsa, stato sempre riallineato |

Altri comportamenti coperti: ri-abbinamento della stessa presa senza duplicati, prese con più uscite, rifiuto del
codice del proprio bridge, rinomina, nascondere e mostrare un dispositivo, rimozione, reset del bridge, presa
virtuale, permessi dei file, configurazione non valida, registro danneggiato, controllo degli accessi
dell'emulazione WeMo, interfaccia di amministrazione.

## 5.3 Risultati

Eseguiti nell'ambiente di sviluppo (Node.js 22, Linux, senza IPv6) e, a ogni push, su un runner Linux di GitHub
Actions che ha IPv6:

| Suite | Esito |
| --- | --- |
| unitari (`core`, `wemo`, `admin`, `diagnostics`, `app`) | 44 test, tutti superati |
| end-to-end su rete simulata (`chain`, `resilience`) | 29 test, tutti superati |
| `soak` da 20 secondi | superato |
| `soak` da 240 secondi | superato: 564 comandi, 248 pressioni del pulsante, 19 interruzioni; nessuna conferma falsa, memoria stabile |
| `selftest` | 10 passi, tutti superati |
| `real-network` | saltato in sviluppo (niente IPv6); **superato su GitHub Actions** il 2 dicembre 2026: scoperta mDNS e abbinamento di una presa in 5,4 s, abbinamento del bridge sulla porta 5540 e comando end-to-end in 1,5 s, su socket UDP, multicast e IPv6 reali |

Problemi reali trovati dai test e corretti durante lo sviluppo:

- il controller del bridge vedeva il proprio bridge tra i dispositivi da abbinare;
- un comando scaduto restava in coda nello stack Matter: poteva arrivare alla presa in ritardo e bloccava i
  comandi successivi. Ora viene ritirato;
- una presa sparita in silenzio veniva dichiarata persa solo dopo oltre 40 secondi. Ora basta un comando rimasto
  senza risposta;
- dopo un reset e un nuovo abbinamento la stessa presa veniva duplicata.

Una revisione indipendente del codice, fatta a implementazione conclusa, ha poi trovato quattordici difetti che i
test non coprivano. Sono stati tutti corretti e ciascuno ha ora un test di regressione dove è riproducibile. I più
rilevanti:

- con l'emulazione WeMo attiva, un solo datagramma SSDP costruito ad arte bloccava l'intero servizio per secondi;
- un segnale di arresto arrivato durante l'avvio veniva consumato e il servizio non si fermava più;
- un bridge mai abbinato smetteva di accettare l'abbinamento dopo due giorni continuando a dichiararsi pronto;
- un cambiamento di stato arrivato mentre il bridge costruiva i suoi endpoint andava perso;
- su host con più interfacce di rete la diagnostica interrogava una sola interfaccia;
- una presa che aveva solo mancato un comando poteva essere scambiata per un'altra con lo stesso numero di serie.

## 5.4 Collaudo sull'hardware reale

Queste prove richiedono il tuo Echo e le tue prese; non ho potuto eseguirle.

| # | Prova | Esito atteso |
| --- | --- | --- |
| 1 | `meb diagnose` sull'host | nessun ERRORE; l'Echo compare tra i dispositivi Amazon |
| 2 | Presa virtuale + abbinamento del bridge nell'app Alexa | il bridge si abbina dopo l'avviso «non certificato»; la presa virtuale compare |
| 3 | «Alexa, accendi <presa virtuale>» | `meb status` mostra ACCESO; conferma del percorso Echo-bridge |
| 4 | `meb pair` di una presa reale, poi comando vocale | la presa commuta; in `meb status` nessun errore |
| 5 | Pulsante fisico sulla presa | lo stato nell'app Alexa si aggiorna in pochi secondi |
| 6 | `sudo systemctl restart matter-echo-bridge` | dopo un minuto i comandi vocali funzionano; nessun dispositivo nuovo o doppio in Alexa |
| 7 | Stacca la presa dalla corrente, chiedi ad Alexa di accenderla, ricollegala | Alexa segnala che non risponde; dopo il ritorno i comandi funzionano. Annota come l'app mostra la presa mentre è staccata |
| 8 | Riavvia il router | bridge e prese si ricollegano da soli (`meb events`) |
| 9 | Lascia in funzione 48 ore, poi `meb events --level warn` | nessuna perdita ricorrente; se una presa cade a intervalli regolari annota l'intervallo |
| 10 | Internet scollegato | `meb on` continua a funzionare; verifica se il comando vocale funziona (per questo modello non è documentato) |

Se la prova 2 fallisce, il problema è tra Echo e rete: segui [06-risoluzione-problemi.md](06-risoluzione-problemi.md)
e, come ultima risorsa, l'emulazione WeMo.
