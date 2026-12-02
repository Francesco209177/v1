# 6. Risoluzione dei problemi

Il primo passo è sempre lo stesso:

```bash
meb status
meb diagnose
meb events --level warn
```

## L'app Alexa non trova il bridge o l'abbinamento fallisce

| Controllo | Come |
| --- | --- |
| Il bridge è in esecuzione e in attesa | `meb bridge pairing` deve mostrare il codice; se dice che l'abbinamento è chiuso o scaduto (succede dopo due giorni senza abbinamento, o dopo molti tentativi falliti), `meb bridge open` |
| Echo e host sulla stessa rete | stesso router e sottorete, niente rete ospiti, niente isolamento dei client Wi-Fi |
| mDNS passa | `meb diagnose` deve vedere dispositivi in rete; se non vede nulla, il multicast è filtrato |
| IPv6 attivo | riga «IPv6 sull'host» di `meb diagnose`; sul router non disattivare IPv6 per la rete locale |
| Porta 5540 | `matterBridge.port` deve restare 5540; nessun altro programma Matter sull'host |
| Porta TCP 80 libera | `meb diagnose` avvisa se è occupata: ferma quel servizio durante l'abbinamento (errore GS014 dell'app) |
| Un solo dispositivo non abbinato | ferma `meb simulate-plug` e altri bridge Matter sull'host durante l'abbinamento |
| Avviso «non certificato» | va confermato; se l'app si ferma lì, riprova dopo aver riavviato l'Echo |
| Firewall dell'host | UDP 5540 e 5353 aperte verso la rete locale |

Per capire a che punto si ferma l'abbinamento imposta `"logging": { "matterLevel": "info" }`, riavvia il servizio
e ripeti il tentativo guardando `journalctl -u matter-echo-bridge -f`:

- **nessuna riga `PaseServer Received pairing request « udp://[...]`**: l'Echo non ha mai raggiunto il bridge. È
  un problema di rete (mDNS, porta 5540, reti separate), non del bridge. L'indirizzo tra parentesi è quello di chi
  sta abbinando;
- **la riga compare, seguono `armFailSafe` e `attestationRequest`, e poi l'Echo tace**: l'Echo ha raggiunto il
  bridge e ha interrotto dopo. È il caso descritto dalle segnalazioni sulla porta 80 e sull'avviso «non certificato».

Se nulla aiuta, prova con il solo Echo Show 5 acceso (spegni per qualche minuto gli altri Echo): con più Echo è
uno qualsiasi di loro a eseguire l'abbinamento.

Se il bridge Matter non si abbina in nessun modo, resta l'emulazione WeMo (installazione, 3.8).

## Alexa dice che la presa non risponde

1. `meb on "nome"` dal bridge.
   - **Funziona**: il percorso bridge-presa è sano, il problema è tra Echo e bridge. Guarda in `meb status` se il
     bridge risulta abbinato e controlla i punti della tabella sopra.
   - **Non funziona**: il problema è tra bridge e presa. Continua qui sotto.
2. `meb status`: la presa è «NON RAGGIUNGIBILE»? `meb nodes` mostra lo stato della connessione e il tipo di rete.
   - presa Wi-Fi: è alimentata? ha campo? il router le ha cambiato rete (banda, access point)?
   - presa Thread: il border router è acceso? la riga «Rotte verso reti Thread» di `meb diagnose` è OK?
3. `meb events` mostra da quando e quante volte è successo.

Il bridge si ricollega da solo quando la presa torna. Dopo un'interruzione servono in genere da pochi secondi a un
minuto; una presa sparita senza preavviso viene segnalata come non raggiungibile entro circa un minuto, o subito
al primo comando rimasto senza risposta.

## La presa non si abbina al bridge

- `meb discover` deve elencarla. Se non compare: la finestra di abbinamento è scaduta (rigenera il codice), oppure
  la presa è nuova di fabbrica e visibile solo via Bluetooth, oppure il multicast non passa.
- «pairing-failed» con un codice appena generato: controlla di averlo copiato per intero e che la presa non abbia
  esaurito i controller ammessi (ogni dispositivo Matter ne accetta almeno cinque; rimuovi quelli che non usi).
- Hai inserito il codice del bridge? Il bridge lo riconosce e lo rifiuta: a `meb pair` serve il codice della presa.

## In Alexa i dispositivi compaiono due volte

- La presa è abbinata sia direttamente ad Alexa sia attraverso il bridge: elimina l'abbinamento diretto.
- La presa è esposta sia come Matter sia come WeMo: `meb expose "nome" matter`.

## Dopo una modifica Alexa ha «dimenticato» stanze o routine

È un comportamento segnalato di Alexa quando cambia l'elenco dei dispositivi di un bridge. Il bridge mantiene
identità e numerazione stabili per evitarlo, ma aggiunte e rimozioni frequenti lo possono innescare. Riassegna le
stanze e in futuro raggruppa le modifiche.

## Alexa non aggiorna il nome dopo `meb rename`

Il nuovo nome viene pubblicato subito; Alexa può impiegare del tempo a rileggerlo. Puoi rinominare il dispositivo
anche direttamente nell'app Alexa: il nome usato dalla voce è quello dell'app.

## Il servizio non parte

`journalctl -u matter-echo-bridge -n 50`. I casi tipici:

- **«Invalid configuration»**: il messaggio elenca ogni voce sbagliata di `config.json`.
- **«Device registry ... cannot be read»**: `devices.json` è danneggiato. Ripristinalo da un backup. Spostarlo
  altrove fa ripartire il bridge da zero, ma ogni presa riceverà una nuova identità verso Alexa.
- **«A bridge is already running»**: c'è già un'istanza sulla stessa directory dei dati.
- **porta occupata**: un altro programma usa la 5540 o la 5541.

## Raccogliere informazioni per un'analisi

```bash
meb status --json > stato.json
meb diagnose --json > diagnosi.json
meb events --limit 200 --json > eventi.json
```

Per il dettaglio del protocollo imposta `"logging": { "matterLevel": "debug" }` e riavvia: il log mostra ogni
scambio Matter, senza i contenuti cifrati. Ricordati di riportarlo a `notice`.
