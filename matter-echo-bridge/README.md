# Matter Echo Bridge

Un servizio locale che fa da intermediario tra Alexa e le prese Matter che l'Echo Show 5 di prima generazione non riesce a gestire da solo.

Il bridge abbina le prese con un proprio controller Matter e le ripresenta ad Alexa come un **bridge Matter** standard, raggiungibile via Wi-Fi/Ethernet. Tutta la comunicazione resta nella rete di casa: nessun cloud e nessuna skill.

```
                 rete di casa (IP)                                    Wi-Fi oppure Thread
┌──────────────┐   Matter, fabric di Alexa   ┌──────────────────────────────┐   Matter, fabric del bridge   ┌─────────┐
│ Echo Show 5  │◄───────────────────────────►│ Matter Echo Bridge           │◄─────────────────────────────►│ presa 1 │
│ (1ª gen.)    │   UDP 5540 + mDNS           │  bridge Matter ◄─ nucleo ─► controller Matter               │ presa 2 │
└──────────────┘                             │  (ripiego: emulazione WeMo)  │   (Thread: serve un border    │   ...   │
                                             └──────────────────────────────┘    router acceso in rete)     └─────────┘
```

## La diagnosi in breve

L'analisi completa, con le fonti, è in [docs/01-analisi.md](docs/01-analisi.md). I punti che contano:

- **L'Echo Show 5 di prima generazione è un controller Matter.** La documentazione Amazon (aggiornata al 4 novembre 2026) elenca «Echo Show 5 (1st Gen and newer)» tra i dispositivi Matter. Non è quindi incompatibile in sé.
- **Non ha la radio Thread.** Non compare nell'elenco Amazon dei Thread border router. Una presa Matter-over-Thread non può essere aggiunta con il solo Echo Show 5: è la causa più probabile se le tue prese sono Thread (ad esempio Eve Energy; sulla confezione compare il logo Thread).
- **Per le prese Wi-Fi** le cause tipiche sono di rete (IPv6 disattivato sul router, multicast/mDNS filtrato, rete ospiti o isolamento dei client) oppure del firmware della presa.

Il comando `meb diagnose` distingue i tre casi sulla tua rete. Senza i suoi risultati non posso dire quale sia il tuo: qui dentro non ho accesso né all'Echo né alle prese.

Il bridge risolve il caso Thread (il controller del bridge raggiunge le prese attraverso un border router e Alexa vede solo dispositivi IP) e sposta su un host stabile la gestione di prese Wi-Fi capricciose. Non può aiutare se l'Echo non riesce a raggiungere nemmeno il bridge: per quel caso c'è il ripiego con l'emulazione WeMo, che non usa né Matter né IPv6.

## Cosa serve

- Un host Linux sempre acceso sulla stessa rete dell'Echo: un Raspberry Pi 3/4/5 o un mini PC, meglio se collegato via cavo. Node.js 22.13 o successivo.
- IPv6 attivo sull'host e sulla rete locale. Bastano gli indirizzi link-local; non serve IPv6 verso Internet.
- Solo per prese Thread: un Thread border router acceso in rete (hub Apple, Google o Echo che lo integrano, oppure una chiavetta Thread con OpenThread Border Router).

## Avvio rapido

```bash
cd matter-echo-bridge
npm ci && npm run build
node dist/src/cli/main.js selftest     # prova l'intera catena su rete simulata
node dist/src/cli/main.js diagnose     # controlla host e rete di casa
sudo deploy/install.sh                 # installa il servizio systemd e il comando "meb"
```

Poi:

1. **Abbina una presa al bridge.** La via più semplice è la condivisione Matter: nell'app che oggi controlla la presa genera un codice di abbinamento e passalo al bridge con `meb pair <codice> --name "Lampada"`.
2. **Abbina il bridge ad Alexa.** `meb bridge pairing` mostra QR e codice numerico. Nell'app Alexa: Dispositivi > + > Aggiungi dispositivo > Matter. Alexa avvisa che il dispositivo non è certificato: è normale, conferma.
3. **Prova.** «Alexa, accendi lampada». `meb status` mostra stato, collegamenti ed errori.

La procedura completa è in [docs/03-installazione.md](docs/03-installazione.md).

## Comandi principali

| Comando | Effetto |
| --- | --- |
| `meb status` | stato del bridge, dei dispositivi e dei collegamenti |
| `meb diagnose` | controlla IPv6, porte, mDNS, Thread border router, Echo e spiega cosa non va |
| `meb selftest` | prova tutta la catena su rete simulata |
| `meb discover` / `meb pair <codice>` | cerca e abbina prese Matter |
| `meb devices`, `meb on\|off\|toggle <nome>` | elenca e comanda i dispositivi |
| `meb rename`, `meb expose`, `meb remove` | gestisce nome, canale verso Alexa, rimozione |
| `meb bridge pairing\|open\|reset` | abbinamento del bridge con Alexa |
| `meb share <nome>` | riapre l'abbinamento della presa per un altro ecosistema (anche per tornare indietro) |
| `meb events` | errori e problemi di comunicazione registrati |
| `meb simulate-plug` | presa Matter virtuale sulla rete reale, per provare senza hardware |

`meb help` elenca tutte le opzioni.

## Documentazione

1. [Analisi e causa del problema](docs/01-analisi.md)
2. [Architettura](docs/02-architettura.md)
3. [Installazione e configurazione](docs/03-installazione.md)
4. [Sicurezza](docs/04-sicurezza.md)
5. [Test](docs/05-test.md)
6. [Risoluzione dei problemi](docs/06-risoluzione-problemi.md)

## Cosa è stato verificato e cosa no

Verificato con test automatici, su una rete simulata che esegue il vero stack Matter (matter.js 0.18.1):
abbinamento delle prese, bridge abbinato da un secondo controller nel ruolo dell'Echo, accensione e spegnimento,
sincronizzazione dello stato nei due sensi, riavvio del bridge, perdita e ritorno di una presa, perdita del
collegamento con il controller, ri-abbinamento senza duplicati, emulazione WeMo, interfaccia di amministrazione,
diagnostica. I dettagli sono in [docs/05-test.md](docs/05-test.md).

**Non verificato**, perché richiede il tuo hardware:

- l'abbinamento con un vero Echo Show 5 di prima generazione. Altri modelli di Echo abbinano bridge basati su
  matter.js; per questo modello non ho trovato segnalazioni né positive né negative;
- il comportamento con le tue prese reali;
- come Alexa mostra una presa che il bridge segnala «non raggiungibile»;
- l'emulazione WeMo con questo modello di Echo;
- l'immagine Docker, che in questo ambiente non ho potuto costruire.

L'ambiente in cui il progetto è stato sviluppato non ha IPv6. La catena sullo stack di rete reale (socket UDP,
mDNS, IPv6) gira quindi nel workflow GitHub Actions del repository
(`.github/workflows/matter-echo-bridge.yml`), dove è stata superata: presa, bridge e controller erano però sulla
stessa macchina, non su dispositivi distinti di una rete domestica.

Il bridge usa gli identificativi di test di Matter (vendor 0xFFF1): non è un prodotto certificato e non può
esserlo senza l'adesione alla Connectivity Standards Alliance.
