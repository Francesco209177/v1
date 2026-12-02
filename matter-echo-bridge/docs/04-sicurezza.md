# 4. Sicurezza

## 4.1 Che cosa è esposto e a chi

| Porta | Uso | Verso |
| --- | --- | --- |
| UDP 5540 | bridge Matter | rete locale |
| UDP 5541 | controller Matter | rete locale |
| UDP 5353 | mDNS | rete locale (multicast) |
| UDP 1900, TCP 49900+ | emulazione WeMo, solo se attivata | rete locale |
| socket Unix `admin.sock` | amministrazione | solo l'utente del servizio |

Nulla è pensato per essere raggiunto da Internet e il bridge non apre connessioni verso l'esterno. **Non inoltrare
queste porte sul router.** Il firewall dell'host può restare attivo: bastano le porte della tabella, aperte verso
la sola rete locale. Con `ufw`:

```bash
sudo ufw allow from 192.168.1.0/24 to any port 5540,5541,5353 proto udp
sudo ufw allow from fe80::/10 to any port 5540,5541,5353 proto udp
```

## 4.2 Credenziali

- **Chiavi Matter.** Le chiavi operative dei due fabric sono nell'archivio `matter/`. matter.js le scrive in
  chiaro, come fanno gli altri controller Matter open source: la protezione è l'accesso al file. La directory dei
  dati è creata con permessi 0700 e i file con 0600; il servizio gira con un utente dedicato senza shell. Chi può
  leggere quella directory può controllare le prese: proteggila come una chiave privata, e cifra il disco se l'host
  può essere sottratto.
- **Codici di abbinamento del bridge.** Sono generati a caso al primo avvio (mai i valori di esempio) e non vengono
  scritti nel log. Li mostra solo `meb bridge pairing`. Dopo l'abbinamento con Alexa la finestra è chiusa; si riapre
  per 15 minuti con `meb bridge open`.
- **Password del Wi-Fi e credenziali Thread.** Servono solo per abbinare via Bluetooth una presa nuova. Non si
  passano sulla riga di comando (sarebbero visibili nell'elenco dei processi): `meb pair` le chiede senza mostrarle,
  oppure le legge da `MEB_WIFI_PASSWORD` e `MEB_THREAD_DATASET`. Viaggiano sul socket locale, restano in memoria
  per la durata dell'abbinamento e non vengono mai salvate né registrate.
- **Log.** I contenuti decifrati dei messaggi Matter sono sempre esclusi dal log, anche a livello `debug`.

## 4.3 Interfaccia di amministrazione

È un socket Unix dentro la directory dei dati, creato fin dal primo istante con permessi 0600. Non ci sono password perché non c'è rete: può
usarlo solo l'utente del servizio (e root). Per gestire il bridge da un altro computer usa SSH.

## 4.4 Emulazione WeMo

Il protocollo WeMo non prevede autenticazione: chiunque raggiunga la porta può accendere e spegnere. Per questo:

- è **disattivata** finché non la abiliti;
- risponde solo a indirizzi privati della rete locale;
- con `wemo.allowedClients` risponde solo agli indirizzi elencati. Metti lì gli indirizzi degli Echo e assegna
  loro un indirizzo fisso sul router. Il bridge avvisa all'avvio se l'elenco è vuoto;
- rifiuta le richieste HTTP che un browser potrebbe essere indotto a inviare (nome host diverso dall'indirizzo del
  bridge, oppure intestazione Origin);
- scarta senza elaborarli i datagrammi SSDP anomali e limita le risposte al secondo. L'indirizzo mittente di un
  datagramma si può falsificare, quindi l'elenco dei client ammessi protegge i comandi (HTTP) ma non la ricerca.

Usala solo se il percorso Matter non funziona.

## 4.5 Verifica dei dispositivi

Durante l'abbinamento di una presa il controller non controlla la catena di attestazione del dispositivo contro
l'archivio dei certificati dei produttori: richiederebbe il registro pubblico CSA (DCL), cioè Internet. matter.js
lo segnala con un avviso nel log e prosegue; anche un dispositivo con certificato di prova viene accettato. In
pratica il bridge si fida del codice di abbinamento. Abbina solo prese che hai acquistato tu e di cui hai il codice.

## 4.6 Limiti dichiarati

- Il bridge usa il vendor ID di test 0xFFF1. La configurazione rifiuta qualsiasi vendor ID reale: dichiararne uno
  senza certificazione significherebbe spacciarsi per quel produttore.
- Non modifica il protocollo Matter e non tocca il firmware dell'Echo o delle prese.

## 4.7 Ripristino della situazione originale

Niente di ciò che il bridge fa è irreversibile.

1. **Riportare una presa sotto Alexa.** `meb share <nome>` apre l'abbinamento sulla presa e stampa un codice:
   inseriscilo nell'app Alexa (Matter > «Prova con il codice numerico»). Poi `meb remove <nome>` toglie la presa dal
   bridge. La presa non va mai azzerata.
2. **Togliere il bridge da Alexa.** Elimina il dispositivo bridge dall'app Alexa, oppure `meb bridge reset --yes`.
3. **Disinstallare.** `sudo deploy/uninstall.sh` rimuove servizio e programma e conserva i dati; con `--purge`
   cancella anche quelli.

Abbinare una presa al bridge non la toglie dall'ecosistema in cui si trova: Matter ammette più controller per
dispositivo, e l'abbinamento esistente continua a funzionare.

## 4.8 Backup

Copia la directory dei dati a servizio fermo:

```bash
sudo systemctl stop matter-echo-bridge
sudo tar -C /var/lib -czf meb-backup.tar.gz matter-echo-bridge
sudo systemctl start matter-echo-bridge
```

L'archivio contiene le chiavi: conservalo come tale. Ripristinandolo su un altro host il bridge riprende con gli
stessi abbinamenti, purché l'host sia sulla stessa rete.
