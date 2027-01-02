# Il desk di trading simulato — riassunto per lavorare con due AI (Claude e ChatGPT)

Aggiornato al **20 dicembre 2026**. Questo file serve a chi arriva adesso, che sia **Claude** (Claude Code) o
**ChatGPT / Codex**, per capire in pochi minuti:

- che cos'è il desk;
- quali applicazioni ci sono;
- cosa è stato fatto finora;
- quali regole non si toccano;
- come dividersi il lavoro senza pestarsi i piedi.

Va letto **tutto** prima di fare qualsiasi cosa.

Altri documenti, più lunghi:

- `PASSAGGIO.md`: la storia completa fino al 19/12, con tutti i dettagli su accessi, file e comandi;
- `README.md`: il manuale tecnico del desk;
- `ricerca/README.md`: gli studi sulle strategie.

> Dati personali (email, nomi dei bot, chat id, nome del PC e dell'utente del PC, token, chiavi) **non** sono scritti
> qui apposta. Stanno nei file dei segreti sul PC di casa e lì devono restare. Il repository è **pubblico**.

---

## 1. In due parole

Un **desk di trading simulato**:

- guarda i prezzi al minuto di Borsa Italiana (FTSE MIB) e del Nasdaq 100;
- applica regole scritte;
- chiede un parere a Claude;
- propone le operazioni su Telegram.

**Non dà nessun ordine vero e non è collegato a nessun broker o conto.** Ogni giorno girano da sole due **prove
automatiche**, una per Milano e una per il Nasdaq: prezzi veri, portafoglio finto. Dal 27/12 c'è la terza, la
**Germania** (Slancio su 37 grandi azioni di Xetra, 3.000 € finti, senza Telegram): parte con `bun run germania accendi`.
Londra (dal 21/12) è stata **tolta da sito, piattaforma e bot** il 27/12 su richiesta dell'utente: il suo codice resta. I risultati si vedono:

- sulla **piattaforma** del PC;
- su un **sito** cifrato;
- nell'**app Android 08/18/28**;
- nei **report** serali.

Tutto gira su un **PC Ubuntu** a casa dell'utente.

## 2. L'utente e come parlargli

- **Non è un tecnico.** Scrive in italiano, spesso dal telefono e di fretta (con errori di battitura: si capisce dal
  contesto).
- Risposte **in italiano**, semplici: prima il risultato, poi il resto, senza gergo.
- **Alla fine di ogni risposta, il comando da incollare nel terminale**, in un blocco a parte. Di solito comincia con
  `cd ~/v1/desk-trading && git pull`.
- Ha detto: **«PROCEDI SEMPRE ANCHE SE NON RISPONDO VISTO CHE SIAMO IN TEST»**.
- Eccezione: quando chiede un'**analisi**, vuole **prima le domande dirette**, e si parte solo dopo le sue risposte.
- Se scrive «è solo una domanda» o «non fare modifiche», si risponde e basta.
- Per ogni cambio grafico vuole **vedere le immagini** (screenshot prima e dopo), poi dice se va bene.
- Il suo terminale mostra nome utente e nome del PC: **non ripeterli mai**. Nei percorsi si scrive `~/`.

## 3. Le regole che valgono per tutte e due le AI

**Soldi e mercato**

- Tutto è **simulato**. **Non scrivere nessun codice che parli con un broker o con un conto.** Nessun ordine vero.
- Nessuna operazione registrata senza un **tocco su Telegram** arrivato dopo la preparazione. Nelle prove automatiche
  il tocco lo dà un utente finto, su un portafoglio di prova separato.

**Strategia**

- **NON MODIFICARE LA STRATEGIA** di propria iniziativa.
- Le regole non si inventano, non si propongono e non si cambiano.
- I file delle regole (`REGOLE.md` per Milano, `REGOLE.nasdaq.md` per il Nasdaq) **non si toccano mai a mano**. Si
  cambiano solo:
  - con `bun ricerca/metti.ts …`;
  - dal sito;
  - con `desk-piattaforma strategia-milano`.

  E solo quando lo chiede l'utente. Prima si salva sempre una copia in `regole-di-prima`.
- **Non riavviare e non spegnere** le prove accese di propria iniziativa.
- Report e studi mostrano le altre strategie **come numeri, mai come consigli**.

**Prezzi e segreti**

- Report ed email contengono **solo percentuali e risultati, mai prezzi** (condizioni d'uso della fonte EODHD).
- I prezzi scaricati restano sul PC e **non vanno mai in git**.
- **Mai token, password o codici in chat.** Si salvano con i comandi del progetto, che li chiedono senza mostrarli.
- I file dei segreti non si aprono e non si stampano mai. Sono:
  - `~/.desk-trading/secrets.json`;
  - `~/.desk-trading-nasdaq/secrets.json`;
  - `~/.desk-trading-sito/segreti.json`;
  - la chiave di firma dell'app Android.

**Il PC dell'utente**

- Le modifiche al sistema (sudo, systemd di sistema, pulizie) si **suggeriscono**, non si fanno.
- **Mai cancellare** `~/v1/desk-trading/dati`, `~/.desk-trading*`, i file `REGOLE*.md` e `CONTRATTO.md`, `~/.bun`.
- Mai consigliare di cancellare `~/Scaricati/v1`: è un altro progetto suo.

**Codice**

- **Correggi il codice, non i test.** I test si cambiano solo per un cambio di comportamento voluto, e lo si dice.
- Prima di consegnare: `bun test` **tutto verde**. Oggi sono **893 test**, 0 falliti.
- Fuori da git, sempre: `CONTRATTO.md`, `REGOLE*.md` (sul PC), `dati/barre*/`, `dati/storico*.csv`, `dati/*.xlsx`.
- Nessuna pull request se l'utente non la chiede.

## 4. Dove sta il codice

- Repository GitHub **`v1`** dell'utente (pubblico). Il link lo dà l'utente. Tutto il desk sta nella cartella
  **`desk-trading/`**.
- Il lavoro sta **solo** sul branch **`claude/new-session-iqz96h`**:
  - il branch `main` e i branch `ccr-*` contengono **altri** progetti dell'utente (giochi): **non toccarli**;
  - sul PC il progetto è in `~/v1/desk-trading`, su quel branch, e l'utente aggiorna con `git pull`.
- Strumenti: **Bun** 1.4 e **TypeScript**, con **zero dipendenze** (niente npm install). Le pagine web sono file HTML
  unici, senza librerie, font o file esterni.
- Test: `cd desk-trading && bun test` (cartella `test/`).

**I file principali**

| File | Cosa fa |
|---|---|
| `src/desk.ts`, `tecnico.ts`, `controllore.ts`, `esecutore.ts`, `cervello.ts` | il motore: segnali, limiti, registrazione, il gestore (Claude) |
| `src/vivo.ts`, `automatico.ts`, `prove.ts`, `servizio.ts` | desk dal vivo, prove automatiche, servizi systemd |
| `src/nasdaq.ts`, `tokyo.ts` | gli altri desk (stesso programma, file e bot propri) |
| `src/eodhd.ts`, `fonte.ts`, `scarica.ts`, `indici.ts` | la fonte dei prezzi (EODHD) e gli indici del mondo |
| `src/telegram.ts`, `comandi-desk.ts`, `messaggi.ts` | i bot Telegram |
| `src/piattaforma.ts` + `src/piattaforma.html` | la piattaforma sul PC (porta 4180) |
| `src/telefono.html` | la pagina semplice per il telefono (anche dentro l'app 08/18/28) |
| `src/sito.ts` + `src/sito.html` | il sito cifrato su GitHub Pages, il bot del sito, i report serali |
| `src/sito-pc.ts` | la stessa pagina del sito servita dalla piattaforma del PC, coi dati del PC in chiaro |
| `src/report.ts`, `posta.ts`, `xlsx.ts`, `foglio.ts` | report di fine giornata, email, fogli Excel |
| `src/slancio.ts` | il profilo «Slancio Milano» |
| `src/qqq/` | i due desk QQQ in simulazione: `regole.ts` (formule congelate), `motore.ts` (dal vivo), `servizio.ts`, `pagina.html` |
| `ricerca/*.ts` | studi: `studio`, `metti` (cambia strategia), `occasioni`, `oggi`, `verifica`, `settimana`, … |
| `src/londra/` | **Londra, simulazione sperimentale**: `d.ts` (la strategia D, funzioni pure), `giornata.ts` (la giornata minuto per minuto), `fonte.ts` (EODHD dal vivo o intraday), `archivio.ts` (conto, giornate, modello), `modello.ts` (modello datato e replica 2023), `servizio.ts` (servizio utente `desk-londra`, verifiche, lucchetto), `sito.ts` (i dati per sito e piattaforma, senza prezzi), `nomi.ts` |
| `ricerca/londra/` | l'audit di copertura dei minuti di Londra (calendario LSE, fonti ufficiali e ricostruzione della composizione, scarico, tabella) e il «muro dei costi» (`muro.ts`) |
| `pacchetti/` | il programma per Ubuntu (`.deb`), l'app Android (`android/`, `desk.apk`) e `copia.sh`, che porta i dati su un altro PC senza i segreti. L'utente lavora anche da un PC Windows che non può cambiare: `windows.ps1` installa il codice, `desk.ts` è il comando «desk» (solo analisi; i mercati restano sul PC dei desk) |

## 5. Com'è fatto il desk

| Ruolo | Chi | Cosa fa |
|---|---|---|
| Analista | Claude (`claude -p` sul PC, ricerca web) | note del mattino |
| Tecnico | codice | barre a un minuto, regole, segnali long e short |
| Gestore | Claude (`claude -p`, senza strumenti) | «proponi» o «scarta», col perché |
| Controllore | codice | i limiti delle regole: può solo rifiutare o ridurre |
| Esecutore | codice | registra nel portafoglio **simulato** |
| Utente | Telegram | ✅ Procedi / ❌ Lascia stare |

**I desk**

- **Milano**: i 40 titoli del FTSE MIB, dalle 09:00 alle 17:15. Capitale di prova 3000 €.
- **Nasdaq**: circa 100 titoli del Nasdaq 100, dalle 15:30 alle 21:45 ora italiana. Capitale di prova 3000 $
  (ultimo dato noto: controllare con `bun run nasdaq regole`).
- **Tokyo**: pronto ma non usato, perché nessuna fonte dà i minuti di Tokyo in tempo reale.

**Cosa gira sul PC.** Sono tutti servizi systemd dell'utente, accesi da soli:

- `desk-prova-milano.service` e `desk-prova-nasdaq.service`, comandati con `bun run prove accendi | spegni | stato | riavvia`;
- il **sito** (`bun run sito accendi | riavvia | stato`): pubblica i dati cifrati ogni due minuti, risponde al bot del
  sito, manda il report la sera.

Dopo un `git pull` i servizi restano col codice vecchio: vanno fatti ripartire con `bun run prove riavvia` e
`bun run sito riavvia`. La piattaforma invece rilegge le sue pagine HTML ogni volta: basta ricaricare la finestra.

**«Prezzo fermo».** Molti avvisi di questo tipo sono normali: EODHD vede solo una parte degli scambi, quindi certi
titoli per qualche minuto non hanno prezzi nuovi.

**A PC spento non gira niente.**

## 6. Le strategie

- Si scelgono da un **menu**: `bun ricerca/metti.ts`, oppure «Cambia strategia» sul sito. Ci sono 17 ingressi ×
  28 uscite × 3 modi (solo long, solo short, insieme).
- Il cambio si applica solo **fuori orario**. `bun ricerca/metti.ts indietro` rimette la versione di prima.
- **Milano**: in questa chat (19–20 dicembre) è stato messo il profilo sperimentale **Slancio Milano** (`slancio-30 S insieme`). Alle 09:31
  prende i 7 titoli più mossi nella prima mezz'ora (almeno ±0,5% dall'apertura) e li segue, long o short:
  - 427,71 € per posizione;
  - stop 1% e obiettivo 1%;
  - uscita dopo 60 minuti.

  È stato scritto da **Codex** e applicato da Claude.
- **Nasdaq**: invariato. L'ultimo stato noto è l'ingresso `segue-1.5-dopo-30` (segue un movimento oltre l'1,5% da
  mezz'ora dopo l'apertura), long e short; uscita `P` (stop 2%, nessun obiettivo, fino a chiusura), 3 posizioni: visto sul sito il 23/12.
- **Germania** (dal 27/12, **SIMULAZIONE SPERIMENTALE**, `src/germania.ts`): Slancio identico a Milano su 37 delle 40 del
  DAX. Fuori Allianz, Munich Re e Rheinmetall: una loro azione costa più dei 427,71 € di un posto. Servizio
  `desk-prova-germania`, file in `~/.desk-trading-germania`, regole in `REGOLE.germania.md` (le scrive `accendi`, non le
  riscrive), barre in `dati/barre-germania`. Chiave dei prezzi letta dal desk di Milano o del Nasdaq (`DESK_FONTE`).
  Nessun bot: `--senza-telegram`. Sito e piattaforma la mostrano (lettera **D**) solo se la sua cartella esiste.
  **Sul passato non regge** (`ricerca/slancio-germania.ts`, 6 anni, 10.877 operazioni): −0,007% a operazione prima dei
  costi, −36% ogni 220 sedute coi costi dello 0,2%. Il conto finto sul sito, come quello di Milano e del Nasdaq, **non toglie
  i costi**: per la Germania sono circa 6 € al giorno quando prende 7 titoli.
- **Due desk QQQ** (dal 27/12, `src/qqq/`, servizio `desk-qqq`, pagina locale `http://127.0.0.1:4190`, file in
  `~/.desk-trading-qqq`): le varianti 15 e 16 di Codex, CONGELATE, 10.000 € finti a testa. Formule uguali al suo codice:
  1.556 giornate e 542 operazioni confrontate, zero differenze; il motore dal vivo su 109 sedute vere del 2022 e 2023 dà lo
  stesso conto al centesimo. Non si ottimizzano e non si cambiano. Si usano solo le 28 sedute prima, per gli indicatori.
  **Non validate: nel 2024 e nel 2025 sono in perdita, tra −1,5% e −1,8% l'anno, coi costi.**
- **Londra** (dal 21/12, **tolta dal sito il 27/12**): «D — Falsa rottura», scelta dall'utente tra quelle studiate da
  Codex. **Non è validata e sulla ricerca non è redditizia** (2023, 67 sedute di prova: −0,253% in totale). Non si
  cambiano i parametri e non si riaddestra niente da soli. In breve:
  - alle 09:01 di Londra, tra i titoli del FTSE 100 della seduta (almeno 50 idonei), i 3 col punteggio più alto del
    **modello datato** (congelato una volta sulle prime 30 sedute del secondo semestre 2023, `modello-D.json`);
  - finestra 08:31–09:00; dalle 09:01 alle 11:00 una chiusura oltre il massimo +0,20% (o sotto il minimo −0,20%) e
    il rientro entro 10 minuti: SHORT dopo una rottura in alto, LONG dopo una in basso;
  - approvazione simulata dopo 90 secondi, entrata alla prima apertura dopo, entro 3 minuti dalla decisione; se no,
    saltata e scritta nel registro; dopo un riavvio niente recuperi; barra d'entrata arrivata con 3 minuti di ritardo:
    niente ingresso;
  - 19% del capitale d'inizio giornata, quantità intera per difetto; stop 1,50%, obiettivo 7%, niente stop mobile;
    stop e obiettivo nella stessa barra: vince lo stop; fuori alle 16:15 (se manca la barra, chiusura **stimata**,
    segnata a parte);
  - costi: 0,10% per lato più 0,50% su ogni acquisto (anche la ricopertura di uno short);
  - conto virtuale da 10.000 GBP creato **una volta sola**; mai sommato a euro o dollari; la ricerca del 2023 non entra
    nel conto.
- **Prima di parlare della strategia attuale, controllarla sempre** con `bun run regole` (Milano) e
  `bun run nasdaq regole`, oppure sul sito.
- Cosa vuole l'utente:
  - operazioni brevi (intraday);
  - long e short;
  - uscire in guadagno;
  - regole precise.

  Obiettivo dichiarato: 100 € al giorno. **Non cambiare niente senza che lo chieda lui.**

## 7. Le applicazioni che abbiamo creato

| App | Dove | Cosa fa |
|---|---|---|
| **Bot Telegram** (3) | sul PC | Milano e Nasdaq: `/stato`, `/excel`, `/stop`. Sito: `/codice` (link al sito, vale 5 ore), `/email`, `/basta`, `/stato`, `/excel` |
| **Piattaforma** | sul PC: `http://127.0.0.1:4180` | dal 20/12 **la stessa pagina del sito** (Oggi, Giornate, Strategia, Azioni), coi dati del PC; quella di prima, con le sei schermate qui sotto, resta a `/piattaforma` |
| **Programma Ubuntu** `desk-piattaforma` **1.4.0** | `pacchetti/desk-piattaforma_1.4.0_all.deb` (la 1.3.0 resta accanto) | nel menu: «Desk · piattaforma», «Desk · anche sul telefono», «Chiudi la piattaforma» |
| **App Android 08/18/28** **1.2** | `pacchetti/desk.apk` | finestra sulla piattaforma del PC, solo sulla Wi-Fi di casa |
| **Sito dei risultati** | GitHub Pages di un repository dell'utente | dati **cifrati**; si apre col link del bot del sito; funziona anche fuori casa |
| **Report serali ed Excel** | Telegram, email, sito | solo percentuali e risultati |
| **Servizio di Londra** `desk-londra` | sul PC, servizio utente systemd | la simulazione di Londra, tolta dal sito il 27/12: da spegnere con `bun run desk-londra spegni` |

**Il programma Ubuntu.** Da terminale si usa così:

- `desk-piattaforma` apre la piattaforma solo per questo PC;
- `desk-piattaforma telefono` la apre anche per la rete di casa e scrive l'indirizzo da mettere nell'app;
- `desk-piattaforma spegni` la chiude;
- `desk-piattaforma strategia-milano` applica Slancio Milano.

**Le schermate della piattaforma di prima** (oggi a `http://127.0.0.1:4180/piattaforma`; binario di icone a sinistra; tasti tra parentesi):

- **Terminale** (T): i due desk affiancati, con al centro ore, mappamondo e sedute.
- **Topologia** (G): borse → desk → regole → esiti di oggi.
- **Storico** (S): tutte le operazioni chiuse, con i titoli coinvolti.
- **Azioni** (A): il risultato della strategia; i titoli dove il desk è entrato e le mosse grandi (oltre ±1,5%) che non ha
  preso, ognuna col suo perché; il grafico della giornata del titolo (candele, linea, area; da 1 minuto a 1 ora) con
  quando ha deciso, entrata, uscita, stop e obiettivo. Solo fatti dal registro e dalle barre del PC.
  Dal 02/01 ogni candela ha la sua variazione sulla chiusura di quella prima (`azVariazioni` in `sito.html`): al centro se ci sta, se no sopra le verdi e sotto le rosse, niente a 0,00%; scelta
  dell'utente su due proposte. Solo sul PC: sul sito web le candele non ci sono.
  Dal 28/12 il grafico si ingrandisce (− +, due dita sul touchpad o rotella), si sposta (‹ ›, due dita di lato, trascinando) e va a schermo intero: funzioni
  `azFinestra`, `azMani`, `azApriPieno` in `src/sito.html`. In «Mondo» i tre mercati dei desk stanno in grande; il FTSE MIB
  arriva da un fondo che lo copia (`DBXI.XETRA`): solo la variazione, mai il prezzo del fondo.
- **Strategy Lab** (L): le regole come grafo, sei cifre, grafico e storico delle giornate.
- **Mondo** (W): mappamondo, giornata in 3D, indici delle borse.
- **M** / **N**: lasciano solo Milano o solo il Nasdaq, con un'animazione. Di nuovo la lettera o Esc: tornano tutti e due.
- Tema chiaro o scuro.
- L'unico tasto che fa qualcosa è **«Chiudi posizioni aperte»**, con conferma. Chiede al desk acceso di chiuderle coi
  suoi controlli: non è un ordine.

**La pagina del telefono** (`/telefono`, ed è quella che mostra l'app). È la versione semplice:

- schermate **Oggi** e **Indici**, più M e N;
- posizioni con il prezzo di adesso;
- il tasto «Chiudi posizioni aperte» con conferma;
- in fondo «Apri la versione completa».

**La Germania sul sito e sulla piattaforma del PC** (dal 27/12, al posto di Londra). È un desk come gli altri (`deskDiCasa`),
con le stesse schermate di Milano: lettera **D** (tasto `d`), arancio, sotto i primi due a tutta larghezza. Il pezzo di
pagina di Londra non c'è più; `src/londra/sito.ts` resta solo per i test del suo servizio.

**Il sito.** Schermate **Oggi**, **Giornate**, **Strategia** e **Azioni** (A), più M e N. Funziona così:

- si entra solo con il link del bot del sito, che vale 5 ore;
- i dati sono cifrati;
- **Azioni** sul sito è quella del PC senza candele: entrate, mosse grandi non prese col perché, una striscia del tempo
  con le ore e le percentuali; niente barre né testi del registro (`azioniSito` in `src/sito.ts`); nei giorni passati
  solo gli ultimi 20;
- i tasti (chiudi, cambia strategia, Excel) **aprono Telegram dell'utente**: il sito da solo non manda niente.

Dopo un aggiornamento si ripubblica con `bun run sito riavvia`.

**L'app Android.** È un guscio WebView: apre solo `http://<IP del PC>:4180`. La pagina arriva dal PC, quindi i cambi
grafici arrivano **senza reinstallare** l'app.

- Si costruisce con `bash pacchetti/costruisci-apk.sh`, che richiede gli strumenti Android di Ubuntu.
- Un'APK firmata con un'altra chiave non si installa sopra la vecchia: prima si disinstalla, poi si riscrive l'IP.

## 8. Lo stile grafico (per restare coerenti)

Lo stile si chiama **«Orbital Command Center»**:

- vetro scuro;
- **ciano** per Milano e per il positivo;
- **viola** per il Nasdaq;
- **ambra/giallo** per SIMULAZIONE e per lo short;
- **corallo/rosso** per perdite e stop.

Elementi comuni alle tre pagine (piattaforma, telefono, sito):

- **barra di icone a sinistra**, che sul telefono va in basso, dello **stesso colore delle carte (non viola)**:
  l'utente l'ha chiesto esplicitamente;
- pastiglia **SIMULAZIONE** sempre visibile;
- carte di vetro e numeri in carattere a spaziatura fissa;
- tema chiaro e scuro.

Le pagine non caricano niente da fuori: niente CDN, niente font esterni.

## 9. Cronologia

**5–19 dicembre** (dettagli in `PASSAGGIO.md`):

- desk dal PDF dell'utente;
- bot Telegram e abbonamento EODHD;
- Milano su 40 titoli, poi il Nasdaq 100;
- long e short, Excel, studio delle regole;
- piattaforma, programma Ubuntu e app Android 08/18/28;
- prove automatiche come servizi, sito cifrato con i tasti via Telegram;
- report serali, analisi delle occasioni mancate (`bun run occasioni`).

**Questa chat (19–20 dicembre), con Claude:**

1. **Slancio Milano**: Codex aveva preparato una patch. Claude l'ha applicata senza riscriverla, ha fatto girare i test
   e ha creato il pacchetto Ubuntu **1.3.0**. La strategia di Milano è stata cambiata con il salvataggio delle regole di
   prima. **Nasdaq non toccato e non riavviato.**
2. **Nuovo aspetto della piattaforma** («Orbital Command Center»), solo grafica.
3. **Binario a sinistra e cinque schermate** (Terminale, Topologia, Storico, Strategy Lab, Mondo). Nuovo
   `/api/operazioni`, solo lettura.
4. **M e N** mostrano un desk solo, con una transizione animata.
5. **Sito di Telegram** e **pagina del telefono** rifatti nello stesso stile.
6. **App Android 1.2**: colori e tasti nuovi nelle schermate dell'indirizzo e dell'errore.
7. **Strategy Lab**: le sei cifre (risultato, media al giorno, vinte %, long, short, minuti dentro) ora sono caselle
   ordinate: prima si sovrapponevano.
8. **Link del sito**: ogni link del bot del sito ora vale **5 ore** invece di 2.
9. **Schermata Azioni** (tasto A) nella piattaforma del PC: risultato della strategia, entrate long e short, mosse grandi
   non prese col perché, grafico a candele/linea/area con i momenti del desk. Nuovi `src/azioni.ts` e `/api/azioni`,
   solo lettura; i prezzi restano sul PC (non vanno sul sito né in git).
10. **Azioni anche sul sito di Telegram** (tasto A): la stessa schermata senza il grafico a candele, con una striscia del
    tempo al suo posto. Sul sito vanno le ore, le percentuali e i prezzi delle operazioni del desk; le barre della fonte e i
    testi del registro no.
11. **Backtest «Alle dieci»** (`bun run alle-dieci`, `ricerca/alle-dieci.ts`): la specifica del desk Nasdaq simulato
    (direzione dai portafogli virtuali delle ultime 5 sedute, le 5 salite 9:56→9:59 sopra +0,40% alle 10:00, uscita alle
    12:00 o con la protezione dei Profili A e B, controllo a tempo), rifatta sulle barre salvate del PC. Non tocca il
    desk né le regole; conti di prova da 10.000 $; solo percentuali e simboli.
12. **Audit di copertura di Londra** (`bun run londra prepara | componi | scarica | copertura`, `ricerca/londra/`):
    quanti minuti di continuo EODHD ha per FTSE 100 e FTSE 250 dal 2020. La composizione storica (EODHD non la dà con
    l'abbonamento di adesso) la ricostruisce `componi` sul PC dalle fonti ufficiali: storico dei componenti FTSE Russell,
    lista dei componenti della Borsa di Londra, avvisi FTSE Russell, registro delle imprese per i cambi di nome. Nessun
    backtest; non tocca i desk e lascia loro la quota; dati in `~/.desk-ricerca-londra/`, mai in git.
13. **La piattaforma del PC uguale al sito** (richiesta dell'utente: «il mio .deb identico al sito»). Su
    `http://127.0.0.1:4180/` il computer riceve la pagina del sito (`src/sito.html`), servita da `src/sito-pc.ts`: senza
    repository la pagina sa di essere sul PC e chiede i dati a `/api/sito` (gli stessi del sito, costruiti da
    `partiDelSito` in `src/sito.ts`, ma in chiaro e senza codice; non escono dal PC). Sul PC «Chiudi» lascia la richiesta
    al desk acceso (`/api/chiudi-posizioni`, ora anche con `titolo` per una posizione sola), «Excel» scarica il foglio
    (`/api/sito/excel`), «Cambia strategia» apre Telegram sul bot del sito come sul sito: il nome del bot lo scrive il
    sito in `~/.desk-trading-sito/bot.json`. La piattaforma di prima resta a `/piattaforma`; il telefono (app 08/18/28)
    vede ancora la sua pagina semplice. Il `.deb` non va reinstallato: il lanciatore usa quello del progetto.
14. **Nel sito quello che aveva la piattaforma di prima** (richiesta dell'utente: «nel sito mancano cose, devono essere
    uguali»). «Strategia» ora ha anche lo Strategy Lab (`lab` per desk, da `labDi`): giornate di prova, riquadro Slancio,
    Rule Topology Engine col testo delle regole, le sei cifre, «Performance», «Storico delle giornate», l'ultimo studio.
    In fondo c'è il nastro (`nastro`, da `nastroDa`): indici del mondo e titoli dei desk; sul sito solo nomi e
    percentuali, sul PC (`riassunto(true)`) anche i valori, che sono prezzi della fonte e non escono dal PC.
    «Oggi» è fatta come il Terminale: Milano, una colonna in mezzo (ore di Milano, New York, Tokyo, Shanghai e Londra,
    le sedute in verticale nella tua ora, le borse del mondo da `mondo.borse`), Nasdaq; per ogni desk le sei cifre
    (patrimonio, oggi, posizioni su massimo, ordini ↗↘, vinte, segnali), «Titoli in diretta» (dal nastro: sul sito solo
    percentuali) e «Ordini di oggi» (entrate e uscite, dalle operazioni del desk). Il binario ha anche «Topologia» (T)
    e «Mondo» (W); «Giornate» ha in fondo lo «Storico» delle operazioni, che portano anche la `regola` che le ha aperte
    (`conRegola`). `mondo` (da `mondoDa`): le borse e gli indici in percentuale da ieri; valori solo sul PC.
    «Azioni» è tornata come sulla piattaforma (richiesta dell'utente): un desk e un giorno alla volta, a sinistra le
    voci, a destra il grafico e i passi. Sul PC (`SUL_PC`) le candele e i testi arrivano da `/api/azioni` sullo stesso
    computer; sul sito il grafico si fa senza barre (`azSenzaCandele`), solo con ore e prezzi delle operazioni del desk.

15. **Londra come terzo mercato, in simulazione sperimentale** (20/12, dal documento di Codex
    `CLAUDE-LONDRA-SITO-DEB.md` dell'utente; la patch di Codex `londra-strategia.patch` non è mai arrivata, quindi la
    strategia D è stata riscritta qui e provata uguale al riferimento con 18 test). Servizio `desk-londra` a parte
    (`bun run desk-londra …`), cartella privata `~/.desk-trading-londra` (conto, giornate, modello, registro, stato,
    lucchetto), conto virtuale da 10.000 GBP. Verifiche ogni mattina prima delle 09:01: mercato e calendario, modello
    datato, chiave e licenza della fonte, quota lasciata ai desk, orologio, composizione FTSE 100 della seduta, feed e
    latenza; se una non passa, Londra resta **in osservazione**. Sito e piattaforma del PC mostrano Londra senza prezzi.
    Programma Ubuntu **1.4.0** (testi e riaccensione dopo un aggiornamento anche per `src/londra/`). Nessun bot Telegram
    nuovo: il bot del sito che c'è già ha il comando `/londra` (stato, posizioni, operazioni e conto in GBP e
    percentuali, senza prezzi; `testoLondraTelegram` in `src/londra/sito.ts`). Il menu dei comandi si aggiorna da solo
    quando il sito riparte.
    Milano e Nasdaq non sono stati toccati: regole, strategie, portafogli, servizi e avvio automatico uguali.
16. **Il muro dei costi di Londra** (21/12, `bun ricerca/londra/muro.ts`, solo ricerca). L'utente vuole il 25% l'anno
    al netto dei costi; Codex non ha trovato nessuna regola che ci arrivi (più di cento configurazioni su FTSE 100 e
    FTSE 250, tutte sotto l'1% l'anno). Invece di cercare altre combinazioni, che portano solo a regole che funzionano
    sul passato, il programma misura sul 2021–2023 quante volte su 100 bisognerebbe indovinare la direzione per fare il
    25% con 0,70% di costi a giro (quelli del desk, bollo compreso) e con 0,20% (senza bollo), in giornata e tenendo 1,
    5 o 20 sedute; per la giornata anche il «meglio possibile» (direzione giusta e uscita nel minuto migliore). È il
    conto più favorevole: capitale sempre investito. Il 2024–2026 resta chiuso.
    **Risultato sul PC (22/12)**: coi costi del desk, in giornata serve indovinare almeno 74 volte su 100 (FTSE 250, i
    più mossi, dalle 08:31) e spesso non basta indovinare sempre; il punto più vicino è 62 su 100 (FTSE 250, i più
    mossi, tenuti 5 sedute). Senza bollo scende a 57, ma è un conto teorico: quasi tutti quei titoli il bollo lo pagano.
    Il miglior lordo di Codex, scelto tra tante prove, vale 55 su 100. Quindi a Londra non si cercano altre regole in
    giornata per il 25%. La stessa misura sul Nasdaq, dove il bollo non c'è: `bun ricerca/muro-nasdaq.ts`.
    **Regole da 20 sedute** (chieste dall'utente il 22/12): `bun ricerca/londra/venti.ts`, 24 prove decise prima, solo
    2021–2023. **Il primo risultato (22/12) non vale**: FTSE 250 a +212% in un anno e 2021 vuoto, per errori nella
    lettura dei prezzi (scala penny/sterline, più codici per titolo, storia chiesta troppo fitta). Corretta la
    lettura, non le regole; il nuovo risultato è da leggere. Al massimo UNA regola va poi verificata sul 2024–2026, una volta
    sola, e solo se lo chiede l'utente. Non è collegata a nessun desk.

Nessuna regola o strategia di Milano e Nasdaq è stata cambiata con i lavori grafici o con Londra.

## 10. Come lavorare in due (Claude + ChatGPT)

**Chi fa cosa** (proposta: decide l'utente):

| Lavoro | Adatto a |
|---|---|
| Studiare i risultati, spiegare report e analisi in parole semplici | tutte e due |
| Preparare una modifica come **patch** (file `.patch`) da far applicare all'altra | ChatGPT / Codex (com'è stato per Slancio Milano) |
| Applicare la patch, far girare i 893 test, fare commit e push, dare i comandi all'utente | Claude Code (ha il repository e il terminale) |
| Grafica delle pagine, con le immagini prima e dopo | chi ha un browser per fare gli screenshot |
| Rileggere il lavoro dell'altra (cercare errori, non riscrivere) | tutte e due, a turno |

**Le regole per non pestarsi i piedi**

1. **Una sola AI alla volta sullo stesso file.** Se tutte e due toccano `src/piattaforma.html` nello stesso momento, i
   cambi si scontrano.
2. Prima di cominciare: **`git pull`** sul branch `claude/new-session-iqz96h`, per partire dall'ultima versione.
3. Ogni modifica finisce con:
   - i **test verdi** (`bun test`);
   - un **commit** che dice cosa è cambiato;
   - il **push**.

   Chi riceve una patch la applica **senza riscriverla**; se non si applica o un test fallisce, lo dice invece di
   aggiustarla di nascosto.
4. Se un'AI lavora su un **branch diverso**, deve dirlo all'utente e dargli il comando per passarci. Altrimenti il
   `git pull` del PC non vede niente.
5. Le **regole del punto 3** valgono per tutte e due: niente broker, niente cambi di strategia non chiesti, niente
   segreti in chat, niente prezzi nei report, niente dati personali nel repository pubblico.
6. Alla fine di un lavoro si aggiorna **questo file** (cronologia e cose aperte), così l'altra AI sa dove si è
   arrivati.

## 11. I comandi che l'utente usa di più

```sh
cd ~/v1/desk-trading && git pull                      # prendere l'ultima versione
cd ~/v1/desk-trading && bun run prove riavvia && bun run sito riavvia   # dopo un aggiornamento del desk o del sito
cd ~/v1/desk-trading && bun run tutti                 # Milano, Nasdaq, Germania e «zona» in un colpo: accese? cosa hanno scritto
cd ~/v1/desk-trading && bun run zona stato            # la simulazione a leva 3 sul Nasdaq: conto finto, operazioni, giornate
cd ~/v1/desk-trading && bun run motori                # il conto finto «Tre motori»: che cosa fare alla prossima seduta e come va
cd ~/v1/desk-trading && bun run intraday              # il conto finto «Intraday»: zona senza leva + Crolli, tutto chiuso la sera
cd ~/v1/desk-trading && bun run crolli                # il conto finto «Crolli»: comprare dopo un crollo del 6% in un'ora
cd ~/v1/desk-trading && bun run insieme stato         # il conto finto «Insieme»: Nasdaq col freno + «Fuori dalla zona»
cd ~/v1/desk-trading && bun run prove stato           # le due prove sono accese? cosa hanno scritto e quando
cd ~/v1/desk-trading && bun run regole                # la strategia di Milano; Nasdaq: bun run nasdaq regole
cd ~/v1/desk-trading && bun run occasioni             # occasioni mancate e indizi (anche per email)
desk-piattaforma                                      # la piattaforma sul PC
desk-piattaforma telefono                             # la piattaforma anche per il telefono (scrive l'indirizzo)
desk-piattaforma spegni                               # chiude piattaforma e indici (le prove continuano)
hostname -I | awk '{print $1}'                        # l'indirizzo del PC da scrivere nell'app 08/18/28
cd ~/v1/desk-trading && bun run qqq accendi           # i DUE desk QQQ in simulazione: controlla formule e dati, accende, apre la pagina
cd ~/v1/desk-trading && bun run qqq stato             # anche: spegni, riavvia, verifica, chiudi 1
cd ~/v1/desk-trading && bun run germania accendi      # la Germania: scrive le regole se mancano e accende il servizio
cd ~/v1/desk-trading && bun run germania stato        # anche spegni, riavvia, regole
cd ~/v1/desk-trading && bun run desk-londra spegni    # spegne SOLO Londra e toglie il suo avvio automatico
```

Da fuori casa: `/stato` ai bot di Milano e del Nasdaq; `/codice` al bot del sito per aprire il sito (lì
c'è anche la Germania).

## 12. Cose aperte

1. **App 08/18/28 1.2**: da installare e provare sul telefono. Va prima disinstallata la vecchia, perché la chiave di
   firma è diversa.
2. **Risultato di `bun run occasioni`**: se l'utente incolla il testo, va spiegato in parole semplici, solo fatti.
3. **Slancio Milano**: seguire i primi giorni (solo numeri, nessun consiglio).
4. **Nasdaq, posizioni massime**: l'utente aveva chiesto se passare da 3 a 7. Domanda mai decisa: si cambia solo se
   lo decide lui.
5. **Linger** (`loginctl show-user $USER -p Linger`): mai verificato. Serve perché i servizi partano dopo un riavvio
   del PC anche senza entrare.
6. Desiderio futuro dell'utente: operare davvero sul mercato. **Oggi è escluso**: sarebbe una decisione grossa, da
   prendere esplicitamente con lui.
7. **Piattaforma di prima** (`/piattaforma`, sei schermate): l'utente deve decidere se toglierla o tenerne qualche
   schermata dentro la pagina del sito. Da decidere anche se l'app 08/18/28 debba mostrare la pagina del sito.
8. **Londra**: simulazione sperimentale da lunedì 21/12. Da seguire:
   - il 21/12 (revisione trimestrale del FTSE 100) la composizione non si è potuta verificare e Londra è rimasta in
     osservazione, come previsto; tutte le altre verifiche sono passate, compreso il feed dal vivo a borsa aperta
     (latenza mediana 16 s). Primo giorno pieno atteso: martedì 22/12 (provato con l'orologio finto). Il 24 e il 31
     sono sedute corte (niente ingressi), il 25 e il 28 la borsa è chiusa;
   - `/londra` nel bot del sito funziona. Avvisi automatici di Londra su Telegram non ci sono: da decidere con lui;
   - il modello è congelato sul PC (`D-2023H2-…`); non si riaddestra;
   - il 21/12 alle 07:06 il PC era senza rete: la prova di Milano si è fermata (riaccesa con `bun run prove accendi`),
     Londra ha riprovato da sola. L'utente non vuole, per ora, che la prova di Milano riprovi più a lungo;
   - **Slancio Milano perde titoli alle 09:31** (22/12): il report ne rifà 7, la prova ne ha presi 2. Il desk chiede i
     prezzi 5 secondi dopo la fine del minuto e la scelta è una sola: il titolo di cui il minuto delle 09:30 arriva dopo
     resta fuori tutto il giorno (riprodotto in `test/slancio-persi.test.ts`; sul PC lo dice
     `bun ricerca/slancio-persi.ts`). Il desk NON è stato ancora cambiato. L'utente (22/12)
     propone di decidere 3 o 5 minuti dopo guardando indietro alle 09:30: `bun ricerca/estremi.ts` misura quanto costa
     (si entra al prezzo di allora, mai a quello delle 09:30), poi si cambia il desk;
   - **prima di tutto la latenza** (chiesto il 22/12): `bun ricerca/latenza.ts` (e `… nasdaq`) misura dopo quanti secondi
     dalla fine di un minuto la fonte lo dà, e quanti titoli mancano quando il desk chiede (5 secondi dopo, una volta sola);
     lanciato la mattina prima delle 09:29 aspetta da solo il minuto delle 09:30;
     Misurato il 22/12 fuori dal PC, sul Nasdaq (3 titoli molto scambiati, chiave dimostrativa della fonte), tre prove in
     parte sugli stessi minuti: metà dei minuti arriva entro 5–8 secondi, il più lento tra 30 e 45; a 5 secondi c'erano
     3–5 su 15, 5 su 12 e 8 su 12. Milano è ancora da misurare. Londra sul
     PC il 21/12: 16 secondi (2 titoli);
   - **«gli estremi» e il 25% l'anno** (chiesto il 22/12): `bun ricerca/estremi.ts` (Milano) e `… nasdaq`; 84 prove di
     `nuovo-estremo-60`, scelta sulla prima parte e controllo sulla seconda, serve lo 0,101% netto al giorno. Dal 23/12
     i costi si contano su quanto si compra davvero: prima erano gonfiati, un risultato vecchio va rifatto;
   - **tenere o cambiare** (chiesto il 23/12): `bun ricerca/cambio.ts`, solo Nasdaq. A posti pieni conviene chiudere la
     posizione che va peggio per prendere il segnale nuovo? Quattro modi decisi prima, stessi limiti del desk;
   - **risultati dal PC, 24/12** (al giorno, dopo costi dello 0,2%; servono +0,101%). Nessun desk è stato cambiato:
     - Nasdaq, 100 giornate: tenere +0,007%; cambiare se perde −0,776%, se perde l'1% −0,086%, sempre −2,713%. **Non si cambia.**
     - Nasdaq, estremi, 84 prove: 1 sopra zero, 0 al passo del 25%, nessuna regge il controllo. **Strada chiusa.**
     - Milano, estremi: 13 giornate, verdetto impossibile.
     - Milano, Slancio coi prezzi completi, 13 giornate: alle 09:31 +0,084% (forza 1,3), alle 09:34 uguale, alle 09:36 +0,043%.
       Aspettare 3 minuti non costa niente; l'utente deve dire se vuole la modifica. Latenza di Milano ancora da misurare;
   - **ricerca libera su Nasdaq e Londra** (chiesta il 24/12: «fai tu», unico vincolo niente posizioni di notte). Cinque
     regole pubblicate, coi parametri degli autori, provate su anni di minuti:
     - **Nasdaq: ne regge una**, «fuori dalla zona» (`bun ricerca/zona.ts`): segue QQQ quando esce dal suo movimento
       normale, coi fondi a leva 3 TQQQ (long) e SQQQ (short). Coi prezzi veri dei due fondi, ottobre 2020 – dicembre 2026:
       +24% in 220 sedute con 0,02% di costi per lato, +19% con 0,03%, +11% con 0,05%, −8% con 0,10%; calo massimo −24%.
       Sopra zero in tutti e quattro i periodi dal 2011, anche 2011–2020 (guardati solo dopo averla scelta) e dopo l'uscita
       dello studio; 20 mercati rimescolati danno zero; con parametri spostati resta sopra zero. Con 5 minuti di ritardo
       scende da +23% a +17%. Dal 2011 la giornata peggiore è −18% e il calo massimo −30%. Senza leva rende circa +4%;
     - **la simulazione dal vivo** (24/12, «Sì con leva», 3.000 € finti): `src/zona.ts`, servizio utente `desk-zona`, comandi
       `bun run zona accendi | stato | spegni | riavvia`, file in `~/.desk-trading-zona`. Separata da tutti i desk, nessun
       Telegram, non è sul sito né sulla piattaforma. Usa la stessa funzione dello studio (`sguardo`). Prima seduta
       possibile: lunedì 28/12 dalle 16:00. L'utente deve ancora accenderla sul PC. Da giudicare dopo molte settimane.
       **Scelte dell'utente** (25/12): niente posizioni di notte, confermato anche dopo aver visto che tenere il Nasdaq dal
       2011 ha reso di più. Idea per dopo, da non fare finché non la chiede: dei guadagni, circa un terzo messo da parte su
       un altro conto e due terzi reinvestiti. Oggi la simulazione reinveste tutto;
       **Tasse** (25/12): con gli ETF le perdite non si scalano dai guadagni; a leva 3 il 26% sulle sole vincite vale circa il
       31% del capitale l'anno, più del guadagno (24%). Coi soldi veri servirebbe uno strumento a «redditi diversi».
       **Limiti di perdita: provati e scartati.** Fermarsi a −3% al giorno porta il rendimento da +23% a +18% e il calo
       massimo resta −26%; con quelli del documento di ChatGPT (0,25% a operazione, 0,75% al giorno, 2% a settimana) +8%.
       Dello stesso documento: andare contro il movimento perde (−5/−7% senza leva), QQQ contro mercato USA −3%;
     - **Londra: niente.** Le stesse regole sul fondo del FTSE 100 (ISF, ottobre 2020 – dicembre 2023; 2024–2026 mai letti)
       danno al massimo +0,004% al giorno già prima dei costi. La regola del Nasdaq negli orari di Londra (chiusa alle
       16:30 di Londra) rende un terzo e i costi se la mangiano;
   - **Milano, prove del 25/12** (chieste dall'utente, strategie non cambiate; prezzi di Yahoo presi col connettore
     Firecrawl, 39 titoli del FTSE MIB scelti a memoria, non la lista del PC):
     - «fuori dalla zona» sul FTSE MIB, barre di un'ora, leva 3, costi 0,02% per lato: ultime 220 sedute −7%, le 220 prima
       −16%; lordo circa zero. Il fondo ETFMIB dà lo stesso (−5% e −13%). Sul Nasdaq, stesso metodo, ultime 220: +28%;
     - **Slancio**, 42 giornate (27/10–23/12), barre da 5 minuti, 287 operazioni, costi 0,2%: lordo +0,076% al giorno,
       **netto −0,119%** (forza −2,2). Nelle 28 giornate mai viste prima −0,160%, nelle 14 dal 4/12 −0,037%. Il +0,084% del PC
       (13 giornate, 57 operazioni) quindi non è confermato. Con costi dello 0,04% sarebbe +0,037%. Entrare alle 09:35 non cambia;
     - Dukascopy non dà più i minuti liberamente: servono credenziali Amazon a pagamento. EODHD non ha i minuti passati di
       Milano; Yahoo ha 60 giorni a 5 minuti e 730 giorni a un'ora;
   - **tutto lo storico al minuto del Nasdaq per Codex** (chiesto il 27/12): `bun ricerca/tutto-nasdaq.ts` scarica da EODHD i
     minuti dal 2004 dei titoli del desk più QQQ, TQQQ, SQQQ e SPY e fa due file in `~/Scaricati`: 2004–2023 per cercare, e
     «controllo» dal 2024, da aprire una volta sola a strategia decisa. Prezzi non corretti per i frazionamenti
     (`splits.csv` dentro); titoli del Nasdaq 100 di oggi, quindi mancano i falliti e gli usciti;
   - **Germania accesa il 27/12**, prima seduta lunedì 28/12, ma Slancio sul passato non regge (vedi la tabella dei desk): da
     decidere con l'utente se tenerla o mettere al suo posto «Fuori dalla zona». È un cattivo segno anche per Milano, dove la
     stessa regola è positiva prima dei costi solo su 42 sedute. Con tre mercati le richieste alla fonte sono circa 78.000
     al giorno su 100.000: gli scarichi grossi vanno fatti nel fine settimana;
   - **due desk QQQ**, prima seduta lunedì 28/12: fino all'8 febbraio 2027 i segnali sono possibili solo dalle 16:00 alle
     19:00 italiane, perché tra le 28 sedute ce ne sono di corte. Da guardare i primi giorni: il ritardo dei prezzi e il
     confronto coi dati definitivi nella pagina. **Sugli anni di controllo le due varianti perdono**: 2024 −1,6% (15) e −1,8% (16), 2025 −1,5% e −1,8%, coi costi;
     formule uguali a Codex giorno per giorno sui dati veri del PC. Sono in simulazione per guardarle, non perché reggano;
   - **varianti 15 e 16 sulle singole azioni** (chiesto il 27/12): `bun ricerca/qqq-azioni.ts`: **non regge** (+0,014% a operazione prima dei
     costi, −0,09% dopo; 101 azioni). Poi l'idea delle notizie (28/12): `bun ricerca/qqq-azioni.ts notizie`: **nessun filtro passa**; il
     migliore (volume 3 volte e salto 2%) è a +0,045% netto con forza 0,9, su 920 operazioni in 15 anni. Il
     passaggio ai soli ETF l'aveva suggerito Claude per pagare meno costi; le azioni con questa regola non erano mai state provate;
   - **revisione del dossier di ChatGPT sul Nasdaq** (chiesta il 28/12, «proponimi tu qualcosa»): risultati in `ricerca/README.md`,
     «Revisione del dossier Nasdaq». In breve: conti giusti, ma di giorno il Nasdaq rende poco, coi fondi le tasse mangiano tutto,
     ±20 € al giorno è caso meno i costi, la regola non va su altri mercati. **Proposta**: tenere solo «Fuori dalla zona», leva 2
     invece di 3, strumento con perdite compensabili, costo misurato entro 0,02% per giro (sopra 0,03% si chiude), controllo a
     fine marzo 2027 sulle operazioni e sui costi, non sul guadagno;
   - **«20 euro e a casa»** (28/12, l'utente insiste: +20 € o −20 € al giorno su 10.000 € con le 100 azioni, ritracciamento su long e
     short, short quando la borsa scende): `bun ricerca/venti.ts`. **Non esce**: 36 prove su 36 in perdita dopo i costi; la sua versione
     al meglio fa 39 giorni su 100 a +20 € e −3,73 € al giorno in media. Anche senza costi il massimo è +6,50 € al giorno.
     Poi: take profit dello 0,2% netto a operazione, stop almeno 0,5% (`bun ricerca/venti.ts operazione`): **non regge**, 30 prove su 30 in
     perdita su un milione e mezzo di entrate; soglia a 0,75% invece di 1,5%: uguale. Con soli prezzi, su queste azioni, non c'è altro da cercare;
   - **il desk dinamico** (28/12: «se fa 0,2 in pochi minuti esci, se ritraccia subito esci, e cerca un'altra opportunità»):
     `bun ricerca/dinamico.ts`: **non regge**, 18 prove su 18 in perdita (la migliore −12 € al giorno). Indizio: dopo uno scatto del
     2% in 5 minuti il prezzo tende a tornare indietro; `bun ricerca/mappa.ts` lo misura:
     **nessuna casella su 40 passa**, torna indietro di 0,01–0,10% contro 0,06% di costi;
   - **chi esce meglio, lui o la regola** (28/12: ha chiuso a mano 7 operazioni del desk Nasdaq, +8,40 $ finti): sul passato
     `bun ricerca/tua.ts`, dal vivo `bun ricerca/a-mano.ts` (dopo le 21:45; servono 100 operazioni). La sua chiave,
     detta da lui: IL PASSO, percentuale divisa per i minuti (CRWV +0,29% al minuto, incassata; le altre tutte sotto lo 0,01%).
     **Sul passato non batte il desk**: −0,065% a operazione contro −0,052%; senza costi tutte le uscite sono a zero, come a sorte.
     Entrare allo 0,75% invece che all'1,5%: non aiuta (−0,068%); 14 prove su 14 in perdita.
     Vuole **un'uscita dinamica nel desk**: è nel menu coi codici P10, P20, P40 (non accesa: dopo il risultato è sconsigliata);
   - **la sinusoide** (28/12, idea sua: comprare sul minimo degli ultimi 5 minuti e vendere sul massimo): `bun ricerca/onda.ts`: 24 prove
     su 24 sotto zero dopo i costi, ma **più l'onda è alta più rende** (1%: +0,053% prima dei costi, −0,007% dopo). Il seguito, onde dall'1% al
     3% con l'esecuzione del desk: `bun ricerca/onda-alta.ts`: **prima idea che passa anche la verifica 2019–2023** (onda 3%:
     +0,037% a operazione; onda 2%: +0,006%), ma coi costi doppi va sotto zero. Col conto vero
     (`bun ricerca/onda-conto.ts`, 10.000 $, 3 posti, costi 0,10%) **non passa**: +0,23 $ al giorno, −1,29 nel 2019–2023, sotto zero con un minuto di ritardo. Resta un indizio, non accesa. Lo studio sulle notizie con più azioni: «Non ora»;
   - **le candele da 5 minuti** (02/01/2027, idea sua: si assottigliano quando girano; stop anche cambiando con un'azione più forte): `bun ricerca/candele.ts`, studio sul 2004–2024, **2025 tenuto da
     parte su sua richiesta** e aperto una volta sola se regge, 2026 mai. Da leggere sul PC;
   - **conto finto «Intraday»** (02/01/2027, «Prepara il conto»): `bun run intraday accendi`, poi `bun run intraday`. «Fuori dalla zona» senza leva più i Crolli, tutto chiuso la sera,
     10.000 $, profili SENZA LEVA e PIENO, 1 $ a ordine per la zona. Legge i file della zona e del desk Nasdaq, nessun servizio. Le prove degli altri sull'intraday in `ricerca/README.md`;
   - **«Tre motori», la proposta per il 2027** (30/12, mandato: «trovami tu gli oggetti e la strategia», deve battere il titolo di Stato, long e short): `bun
     ricerca/motori.ts`. Un terzo ciascuno: S&P 500 sopra la media di 200 giorni; rimbalzo RSI(2) su S&P 500 e Nasdaq 100, long e short; tendenza a 12 mesi su 15 mercati,
     long e short. **Tiene le posizioni anche la notte.** 2000–2023 +4,0% l'anno oltre il titolo di Stato, calo massimo −12%; verifica 2024–2026 +4,4%, calo −9%: regge. Dubbi e
     tabella delle 22 prove in `ricerca/README.md`. Conto finto dal vivo in `src/motori.ts`
     (`bun run motori accendi`, poi `bun run motori`): 10.000 €, tre profili, dice anche gli ordini del giorno dopo; niente servizio, niente Telegram, niente sito. Con 3 € a ordine il
     profilo prudente perde contro il BOT; il normale dal 2025 è pari. Giudizio: dopo 6 mesi si guardano ordini e costi, non il guadagno;
   - **il verso sbagliato?** (29/12, ipotesi sua: si entra nel punto più alto; e «guarda il Nasdaq generale»): `bun ricerca/contro.ts`, `bun
     ricerca/contro-germania.ts`; la sinusoide sui giorni veri dei tre desk `bun ricerca/onda-giorni.ts`; la regola di uno studio del 2006 che descrive la sua
     sinusoide `bun ricerca/onda-studio.ts`. Girare il verso non basta (tutte sotto zero dopo i costi). **La regola dello studio invece passa, verifica 2019–2023
     compresa**: comprare dopo un crollo del 6% in un'ora e tenere un'ora, +0,676% a operazione dopo i costi (900 casi). Il controllo severo col conto
     vero (`bun ricerca/crollo-conto.ts`) **passa**: +1.069 $ l'anno su 10.000 $ coi costi a 0,20%, 19 anni su 20 in guadagno, forza 4,9; metà viene dal 2008 e dal 2020. Conto finto dal vivo
     in `src/crolli.ts` (`bun run crolli accendi`, poi `bun run crolli`), sui minuti del desk Nasdaq. Ultimo dubbio, le aziende uscite dall'indice: `bun ricerca/crollo-usciti.ts`, da lanciare a
     borse chiuse. La stessa regola in Germania: `bun ricerca/crollo-germania.ts`, da leggere sul PC. Nessun desk cambiato;
   - **niente azioni ferme** (28/12, chiesto da lui per la strategia del Nasdaq): ingresso `segue-1.5-mosse` nel menu, almeno 0,5% di movimento negli
     ultimi 15 minuti. **Sul passato è il contrario** (`bun ricerca/mosse.ts`:
     mosse −0,066%, ferme −0,038%): sconsigliato, non acceso;
   - **la Dinamica** (28/12, dettata da lui al posto di Slancio su Milano e Germania, `src/dinamica.ts`): 0,75% da ieri, 0,5% in 5 minuti, volume 1,5 volte,
     4 posti da un decimo, +0,2% / −0,4% / 20 minuti / mercato contro dello 0,1% in 3 minuti, costi 0,10%. **Accesa da lui la sera del 28/12; a Milano ha poi rimesso Slancio, resta in Germania**
     (`bun ricerca/metti.ts dinamica` e `… germania dinamica`; si torna indietro con `indietro`). **Sul passato non regge**: Germania −0,10/−0,14% a operazione
     dopo i costi, 40 operazioni al giorno, −12/−17 € al giorno; Milano 13 giornate, +14 € lordi, −106 € netti. Consigliato di rimettere Slancio almeno a
     Milano. Vuole che **a +0,2% la giornata finisca** (si chiude tutto e basta per oggi): con la Dinamica il
     +0,2% netto non si tocca **mai** (0 giornate su 13 a Milano, 0 su 100 in Germania): ogni vincita vale 30 centesimi netti, ne servono 20 di fila. Prove: `bun ricerca/dinamica-minuti.ts` (minuti veri di Milano) e `bun
     ricerca/dinamica-europa.ts` (sei anni di Germania). Sul sito e sulla piattaforma Milano e Germania mostrano lordo e netto;
   - **«a +0,2% basta per oggi»** (28/12, «Metti la regola», per il Nasdaq): `src/traguardo.ts`, riga «traguardo giorno» nei limiti. Al traguardo, tolti i
     costi, chiude tutto e non apre più fino a domani. La mette lui: `bun ricerca/metti.ts nasdaq traguardo 0,2%`. **Accesa il 28/12 sera.** Sul passato
     (`bun ricerca/traguardo.ts`) 54 giornate su 100 ci arrivano ma il risultato non cambia; uscendo anche a −0,2% la giornata peggiore va da −99 a −17 $;
   - **conto finto «Insieme»** (28/12, «iniziamo a prepararla»): Nasdaq tenuto col freno di fine mese (giorno e notte, leva 1) più
     «Fuori dalla zona» a leva 1; 10.000 €; `src/insieme.ts`, `bun run insieme accendi | stato | spegni`. È l'unica eccezione al
     «niente posizioni di notte», nata dalla domanda dell'utente su come guadagnare di notte: gli altri desk chiudono sempre la
     sera. Numeri e limiti in `ricerca/README.md`. L'utente deve accenderla sul PC. Controllo a fine marzo 2027;
   - **una strategia per la Germania** (chiesta il 27/12, col Nasdaq in pausa): `bun ricerca/germania.ts`, sette idee fissate
     prima, scelta sul 2020–2022 e verifica dal 2023 solo per l'idea scelta. **Nessuna passa**: tra 0,00% e +0,06% a operazione
     prima dei costi, contro lo 0,10% che costa. Consigliato di spegnere la Germania (`bun run germania spegni`: sparisce anche dal sito);
   - **i minuti dal vivo sono meno di quelli storici** (22/12): prima giornata in simulazione, verifiche tutte
     superate, ma alle 09:01 solo 26 titoli idonei su 100 (ne servono 50): «dati insufficienti». Su un titolo, negli
     stessi 13 minuti, 12 nello storico e 7 dal vivo. La misura su tutti: `bun ricerca/londra/vivo.ts`, oggi e di nuovo
     il giorno dopo. Primo giro: con lo storico gli idonei erano 60, 50 e 61 il 17, 18 e 21/12, cioè già al limite; a
     fine seduta il 21/12 dal vivo c'era il 66% dei minuti dello storico (62 titoli, i meno scambiati). Non abbassare il limite dei 50 per farla operare: sarebbe un'altra strategia, mai provata;
   - **da correggere prima della revisione del 22/03/2027** (`universoDelGiorno` in `src/londra/fonte.ts`): il giorno
     dopo una revisione la composizione passa senza controllare che la lista contenga le variazioni, perché il
     confronto è con la lista del giorno prima, non verificata. L'avviso della Borsa ha le variazioni solo in un
     allegato, ma il comunicato stampa di LSEG le elenca per nome. A dicembre 2026 controllato a mano il 22/12: un
     titolo entrato e uno uscito, la lista della Borsa li riporta;
   - **obiettivo 25% l'anno netto**: vedi il punto 16 della cronologia; adesso si guarda il risultato del Nasdaq.

---

Uno strumento per fare pratica: non è consulenza finanziaria, e i risultati di una simulazione non dicono niente su
quelli futuri.
