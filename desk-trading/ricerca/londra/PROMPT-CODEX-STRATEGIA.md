# Prompt per Codex: la strategia di Londra (solo backtest)

> Per l'utente: incolla a Codex tutto quello che c'è sotto la riga. Se Codex vede il repository, basta anche scrivergli:
> «Leggi `desk-trading/ricerca/londra/PROMPT-CODEX-STRATEGIA.md` sul branch `claude/new-session-iqz96h` e seguilo».
> La tabella `copertura` è già fatta (20 dicembre 2026): i suoi numeri sono qui sotto, nella sezione «Cosa dice la tabella».

---

## Chi sei e dove lavori

Lavori sul desk di trading **simulato** dell'utente.

- Repository GitHub `v1`, **pubblico**. Tutto sta nella cartella `desk-trading/`, sul branch
  `claude/new-session-iqz96h`. Parti da `git pull`.
- Strumenti: Bun e TypeScript, **zero dipendenze** (niente npm install). Test: `cd desk-trading && bun test`.
- Prima di qualsiasi cosa leggi **tutto** `desk-trading/RIASSUNTO-PER-LE-AI.md`: ci sono le regole che valgono per tutte e
  due le AI, e come parlare all'utente.
- Poi leggi:
  - in `ricerca/README.md`, le sezioni «Londra», «Alle dieci» e «Lo studio»;
  - il codice di `ricerca/londra/`: `calendario.ts`, `composizione.ts`, `scarico.ts`, `audit.ts`;
  - `ricerca/studio.ts` e `ricerca/candidate.ts`, cioè come si rifanno le mosse del desk e come si scrivono le regole;
  - `src/espressioni.ts` (la lingua di `REGOLE.md`) e `src/slancio.ts` (scelta dei titoli più mossi).

L'utente non è un tecnico. Scrive in italiano, spesso dal telefono. Rispondigli in italiano semplice, prima il risultato.
Alla fine metti i comandi da incollare nel terminale, ognuno nel suo blocco.

## Lo scopo

Cercare, **solo in backtest**, se esiste una strategia **intraday** sui titoli del **FTSE 100** e del **FTSE 250** che
regga fuori dal periodo in cui è stata scelta. Si usano le barre da 1 minuto già scaricate sul PC.

Cosa vuole l'utente, scritto nel riassunto:

- operazioni brevi, aperte e chiuse in giornata;
- long e short;
- uscire in guadagno;
- regole precise.

L'obiettivo che ha dichiarato è 100 € al giorno. Riporta quanto la regola ci arriva con il capitale di prova, ma **non
scegliere i parametri per avvicinarti all'obiettivo**.

Se nessuna regola regge, la risposta giusta è «nessuna», detta chiaramente, senza allargare la ricerca finché ne salta
fuori una.

Se ti manca una scelta che spetta all'utente, fagli prima poche domande dirette. Altrimenti usa i valori scritti qui.

## Cosa non si fa

- **Non toccare** i desk di Milano e del Nasdaq: regole, `REGOLE*.md`, servizi, posizioni, sito, piattaforma, app e dati
  operativi (`dati/`, `~/.desk-trading*`).
- Non creare `REGOLE.londra.md` e non accendere niente dal vivo.
- Nessun codice che parli con un broker o con un conto. Tutto è simulato.
- **Nessuna richiesta nuova a EODHD.** Si usa solo la cache del PC. Se un dato manca, si dice che manca.
- Prezzi, ticker, ISIN e barre restano sul PC, in `~/.desk-ricerca-londra/`, e non vanno mai in git, in chat o nei test.
  - A schermo solo etichette, conteggi e percentuali.
  - I test usano dati finti con nomi inventati.
  - Nei commenti del codice, solo esempi inventati.
- Niente dati personali nel repository: email, nomi di bot, nome del PC o dell'utente del PC. Il segreto di EODHD non
  serve e non si apre.
- Non cambiare il codice dell'audit di copertura. Puoi solo aggiungere il nuovo comando al suo elenco.
- «Correggi il codice, non i test.» Nessuna pull request se l'utente non la chiede.

## Dove sono tutti i dati

Il PC è un Ubuntu a casa dell'utente. Il progetto lì sta in `~/v1/desk-trading`. I dati di Londra **non** sono nel
repository: stanno solo sul PC, in una cartella a parte.

### La cartella di Londra: `~/.desk-ricerca-londra/`

Se la variabile `DESK_RICERCA_LONDRA` è impostata, la cartella è quella. Nel codice la dà `cartellaRicerca()` di
`ricerca/londra/scarico.ts`. Oggi la cache occupa circa 1,2 GB per 545 codici.

```
~/.desk-ricerca-londra/
├── LEGGIMI.txt              la guida della cartella, con i formati dei file
├── simboli.json.gz          i simboli di Londra di EODHD, attivi e delistati: codice, ISIN, nome, tipo
├── composizione/            chi era nell'indice e quando (la scrive «bun run londra componi»)
│   ├── iniziale.csv         indice,data,isin,ticker,nome,fonte              i membri al 1° gennaio 2020
│   ├── variazioni.csv       data_effettiva,indice,azione,isin,ticker,nome,fonte   azione = entra | esce
│   ├── collegamenti.csv     data,da_isin,da_ticker,a_isin,a_ticker,fonte    cambi di ticker o di ISIN
│   ├── periodi.csv          indice,dal,al,fonte                             i periodi documentati
│   ├── modello-*.csv        solo le intestazioni
│   └── copie/<data-ora>/    le versioni di prima
│                            (sospensioni.csv non c'è: nessuna sospensione confermata)
├── cache/                   le barre da 1 minuto, così come le ha date EODHD
│   └── <CODICE>/            il codice EODHD senza «.LSE»; i punti diventano trattini («ABC.A» → «ABC-A»)
│       ├── <dal>_<al>.json.gz     un pezzo di 118 giorni, da «dal» compreso ad «al» escluso
│       └── <dal>_<al>.errore.json un pezzo fallito (oggi nessuno)
├── fonti/                   le fonti ufficiali della composizione: PDF FTSE Russell e il loro testo,
│                            lista-borsa-<data>.json, avvisi/, registro/ (non servono per la strategia)
├── ricostruzione.txt        le correzioni fatte alla composizione, con i nomi
├── copertura.csv            la tabella di copertura
├── copertura-note.txt       le note della tabella
└── strategia/               la tua cartella: la crei tu, per il dettaglio delle operazioni e il registro
```

**Un pezzo della cache** (`.json.gz`, JSON compresso) ha questi campi:

- `codice`, `dal`, `al`;
- `esito`: `"barre"`, oppure `"vuoto"` per una risposta valida senza barre;
- `illeggibili`: le righe senza un orario leggibile;
- `barre`: colonne parallele `t`, `o`, `h`, `l`, `c`, `v`. `t` sono secondi UTC dall'epoca, all'**inizio** del minuto.
  Gli altri valori possono essere `null`, e lo stesso minuto può comparire più volte.

**Gli identificativi dei titoli.** Nella composizione ogni titolo ha un identificativo stabile:

- `I:<ISIN>`, se l'ISIN è noto;
- `T:<codice>`, se c'è solo il codice;
- `N:<nome>`, se non c'è né l'uno né l'altro: è uno dei 10 titoli senza barre.

Un identificativo può avere **più codici EODHD**, se ha cambiato ticker. In ogni giorno usa il codice che ha i dati di
quel giorno; l'audit, se ce n'è più d'uno, prende quello con più minuti validi.

### Come si leggono, nel codice

Tutto è già scritto in `ricerca/londra/`: riusalo, non riscriverlo. `audit.ts` si può importare senza far partire il
comando.

```ts
import { join } from "node:path";
import { barreA, classifica, indicizza, leggiSimboli, mezzanotteLondra } from "./audit.ts";
import { fasceContinuo, minutiAttesi, sedute } from "./calendario.ts";
import { leggiComposizione, membriIl, seduteVerificate } from "./composizione.ts";
import { cartellaRicerca, leggiPezzo, pezziInCache } from "./scarico.ts";

const cartella = cartellaRicerca();
const simboli = leggiSimboli(cartella);
const comp = leggiComposizione(join(cartella, "composizione"), simboli, "2026-12-18");

const ids = membriIl(comp, "FTSE100", giorno);            // chi era nel FTSE 100 quel giorno
const codici = [...(comp.codici.get(id) ?? [])];          // i suoi codici EODHD
const { riusciti } = pezziInCache(cartella, codice);      // i pezzi di un codice: { dal, al, file }
const ix = indicizza(riusciti.map((p) => leggiPezzo(p.file).barre));
const base = mezzanotteLondra(giorno);                    // minuto UTC della mezzanotte di Londra
for (const m of minutiAttesi(giorno, "FTSE100")) {        // minuti del continuo, da mezzanotte (08:00 = 480)
  const barre = barreA(ix, base + m);                     // le barre di quel minuto
  if (classifica(barre) === "valido") { /* barre[0] è il minuto valido */ }
}
```

`indicizza` tiene in memoria tutte le barre di un codice: va bene un codice alla volta, non tutti insieme.

### Cosa c'è nel repository (codice, niente dati)

- `ricerca/londra/calendario.ts`: sedute, sedute corte, orari del continuo, aste.
- `ricerca/londra/composizione.ts`: lettura della composizione, membri per giorno, sedute verificate.
- `ricerca/londra/scarico.ts`: la cache (posto, formato, lettura).
- `ricerca/londra/audit.ts`: pulizia dei minuti (`coerente`, `classifica`), indice per minuto (`indicizza`,
  `barreA`), simboli (`leggiSimboli`), il comando `bun run londra`.
- `ricerca/londra/componi.ts`, `fonti.ts`, `ricostruzione.ts`: come si è ricostruita la composizione. Non servono
  per la strategia.
- `ricerca/studio.ts`, `ricerca/candidate.ts`, `src/espressioni.ts`, `src/slancio.ts`: come il desk rifà le mosse e
  scrive le regole.
- `test/londra.test.ts` e `test/londra-composizione.test.ts`: esempi di dati finti nel formato giusto.

### Le altre cartelle del PC: da non toccare

Sapere che esistono serve solo a starne lontano.

- `~/v1/desk-trading/dati/`: le barre dei desk di Milano e del Nasdaq (`dati/barre`, `dati/barre-nasdaq`).
- `~/v1/desk-trading/REGOLE.md` e `REGOLE.nasdaq.md`: le regole dei desk accesi.
- `~/.desk-trading/`, `~/.desk-trading-nasdaq/`, `~/.desk-trading-sito/`: i desk, il sito, i portafogli di prova e i
  **file dei segreti**. La chiave di EODHD sta lì: non serve, perché non si fanno richieste nuove, e quei file non si
  aprono e non si stampano mai.

### Come pulire i minuti

- Usa `classifica` e `coerente` di `audit.ts`, con le stesse regole dell'audit.
- Vale solo un minuto **valido**: una barra coerente, con volume positivo. I doppioni identici contano una volta.
- Gli altri minuti non si usano. **Nessun buco si riempie.**
- Gennaio–maggio 2020 **non ha barre**: le risposte valide arrivano vuote.

### Il calendario e gli orari (`calendario.ts`, tutto in ora di Londra, `Europe/London`)

- Funzioni: `sedute`, `corta`, `fasceContinuo`, `minutiAttesi`, `astaEdsp`.
- Si tratta solo nel continuo: **08:00–12:00 e 12:02–16:30**. Le aste non contano:
  - apertura 07:50–08:00;
  - metà giornata 12:00–12:02;
  - chiusura 16:30–16:35;
  - EDSP 10:10–10:15 del terzo venerdì.
- Le sedute corte (24 e 31 dicembre) chiudono alle 12:30.
- L'apertura di New York cade alle 14:30 di Londra, ma alle 13:30 nelle settimane in cui l'ora legale cambia in date
  diverse.

### La copertura

- I file sono `copertura.csv` e `copertura-note.txt`, nella cartella di Londra.
- Le note dicono che il timestamp di una barra indica l'**inizio** del minuto. I numeri sono nella sezione qui sotto.

## Cosa dice la tabella copertura

Sono i numeri veri, presi sul PC il 20 dicembre 2026, dal 2020-01-01 al 2026-12-18. Le percentuali sono sui minuti attesi
del continuo, sedute standard, gruppo «tutti».

**Composizione**

- Verificata in 1761 sedute su 1761 per tutti e due gli indici, nessuna lacuna.
- Nei file ci sono 147 titoli del FTSE 100 e 436 del FTSE 250.
- 10 titoli non hanno né un codice né un ISIN tra i simboli di EODHD: non hanno barre.
- Richieste di dati fallite: 0.

**Timestamp e orari**

- Il timestamp indica l'**inizio** del minuto: la barra delle 10:05 copre 10:05:00–10:05:59.
- La barra delle 08:00 c'è nel 67,9% delle titolo-sedute, quella delle 08:01 nel 48,4%. Probabilmente la barra delle 08:00
  comprende gli scambi dell'asta d'apertura: non trattarla come un minuto qualsiasi.
- La barra delle 16:29 c'è nel 76,6% dei casi, quella delle 16:30 nel 13,2%. Dalle 16:30 è già asta di chiusura.

**Sedute senza dati**

- Gennaio–maggio 2020: nessuna barra. Le prime arrivano verso fine maggio 2020.
- Nessuna barra valida per nessun titolo in una seduta del 2022 e nelle due sedute corte del 2023 (22 e 29 dicembre).
- Il 2020-10-27 è una seduta standard, ma di solito le barre finiscono alle 11:33.
- Nel 2021, 12 sedute hanno barre per il FTSE 100 ma nessuna per il FTSE 250.

**Quanti minuti ci sono**

Nessun minuto ha volume zero: un minuto senza scambi visti dalla fonte non ha barra, quindi è assente.

| Anno | FTSE 100: minuti validi | FTSE 100: titolo-sedute ≥80% | FTSE 250: minuti validi | FTSE 250: titolo-sedute ≥80% |
|---|---|---|---|---|
| 2020 (barre da fine maggio) | 30,6% | 21,7% | 13,2% | 1,9% |
| 2021 | 64,5% | 43,9% | 28,1% | 3,5% |
| 2022 | 68,4% | 46,7% | 25,9% | 2,5% |
| 2023 | 68,3% | 33,7% | 20,7% | 0,7% |
| 2024 | 67,9% | 34,0% | 22,6% | 0,4% |
| 2025 | 70,0% | 39,4% | 27,8% | 1,2% |
| 2026 | 73,7% | 45,6% | 30,9% | 1,8% |

Titolo-sedute ≥90%, FTSE 100: dal 12% al 26% secondo l'anno. FTSE 250: sotto l'1,5%.

**Minuti invalidi o discordanti** (barre incoerenti o doppioni diversi nello stesso minuto)

- FTSE 100: 6,5% dei minuti attesi nel 2020, 9,8% nel 2022, 2,7% nel 2023, 1,0% nel 2024, quasi zero nel 2025 e nel
  2026.
- FTSE 250: 7,3% nel 2022, 5,0% nel 2023, quasi zero nel 2025 e nel 2026.

**Cosa ne segue per il backtest**

- Una soglia dell'80% per titolo-seduta lascerebbe fuori più di metà del FTSE 100 e quasi tutto il FTSE 250. Per questo
  le regole qui sotto usano il 50%, e l'80% solo come confronto.
- Il FTSE 250 ha circa un minuto su quattro: si studia a parte e non entra nella scelta della regola.

## Se lavori senza il PC

Se lavori nel cloud, non hai i dati. Scrivi il codice e i test con dati finti. Poi dai all'utente il comando da lanciare
sul PC: lui ti incolla l'output, che contiene solo percentuali e conteggi.

## Le regole del backtest

1. **Chi si può tradare.** In ogni seduta, solo i membri dell'indice di quel giorno, compresi chi poi è uscito o è stato
   delistato.
   - L'universo su cui si sceglie è il **FTSE 100**. Il FTSE 250 si fa girare con la stessa regola e si riporta a parte.
   - Una titolo-seduta entra se ha almeno il **50%** dei minuti attesi validi.
   - Una seduta conta se almeno **metà** dei membri del FTSE 100 entra. Le sedute senza dati o finite presto (vedi la
     tabella) restano fuori.
   - Le escluse restano fuori dai conti, e si contano a parte con il motivo.
   - Per la regola finale, riporta anche il risultato con la soglia dell'80%.
2. **Niente senno di poi.** Una decisione presa al minuto m usa solo barre già finite.
   - Fai un test che lo dimostri: se cambi le barre future, la decisione non cambia.
   - Se serve «il mercato», calcolalo come media dei rendimenti dei membri. Non servono dati nuovi.
3. **Le mosse come nel desk.** Rifai le mosse come le rifà `ricerca/studio.ts` (leggi i commenti in cima): segnale,
   «sì» su Telegram 90 secondi dopo, stop e obiettivo, limiti, prezzo vecchio. Con queste differenze, più prudenti:
   - si entra all'**apertura della prima barra valida che comincia dopo il tocco**, non al prezzo del minuto del
     segnale;
   - se nello stesso minuto sono toccati sia lo stop sia l'obiettivo, conta lo **stop**;
   - tutto si chiude entro un'ora dichiarata prima, dentro il continuo;
   - si entra e si esce solo in minuti del continuo, mai nelle aste.

   Riporta anche il risultato con le convenzioni esatte di `studio.ts`, per confronto.

   I minuti mancano spesso. Per questo:
   - **non riempire i buchi**: entrate e uscite avvengono solo su barre valide vere;
   - se dopo il tocco non c'è una barra valida entro un'attesa massima dichiarata prima, l'entrata salta e si conta;
   - un'uscita senza barre valide fino alla fine è un problema d'esecuzione: il suo valore è una stima e si conta a parte,
     come in «Alle dieci»;
   - una regola che guarda una finestra (per esempio la prima mezz'ora) dichiara prima quanti minuti validi le servono lì.
4. **I costi.** Si sceglie sullo scenario **A**; gli altri si riportano accanto.
   - **A**: 0,10% per lato, come in «Alle dieci», più lo **0,5% di imposta di bollo britannica su ogni acquisto**
     (entrata long e chiusura short). È un'ipotesi prudente: vale per tutti i titoli, anche se in realtà alcuni ne
     sono esenti.
   - **B**: solo 0,10% per lato.
   - **C**: come A, più 0,10% per lato sui titoli del FTSE 250, che hanno meno scambi.
5. **I minuti non sono rettificati.** Dividendi e frazionamenti creano salti tra la chiusura di ieri e i prezzi di oggi.
   - Preferisci regole che usano solo i minuti di oggi.
   - Se una regola usa ieri, dillo tra i limiti.
   - Controlla anche i salti di circa ×100 tra minuti vicini (pence e sterline mescolati): trattali come minuti invalidi
     e contali.
6. **Capitale e posizioni.**
   - Capitale di prova 3000, come i desk di adesso, con il parametro `--capitale`.
   - Peso per posizione e numero massimo di posizioni si dichiarano prima e restano fissi.
   - Tutti i risultati in percentuale.
7. **Lo short è simulato.** Il prestito dei titoli e il suo costo non si modellano: va scritto tra i limiti.

## Come si cerca, per non ingannarsi

**I tre periodi** (si decidono prima, per data):

- **Sviluppo**: dal 1° giugno 2020 (prima non ci sono barre) fino al 31 dicembre 2023;
- **Validazione**: tutto il 2024;
- **Prova finale**: dal 1° gennaio 2025 all'ultima seduta LSE completa.

**Prima di far girare qualsiasi cosa**, scrivi in un file del repository:

- le famiglie di regole;
- tutte le combinazioni da provare, **al massimo 300 in tutto**;
- il criterio di scelta, con soglie precise.

Il criterio comprende almeno queste condizioni, tutte nello scenario A:

- risultato netto positivo in Sviluppo e in ciascuna delle sue due metà;
- almeno 200 operazioni;
- il risultato non dipende da un solo anno.

**Famiglie da considerare**, come esempi: ne scegli tu, motivandole.

- Seguire o andare contro il movimento della prima mezz'ora. Per i titoli più mossi c'è il meccanismo di Slancio
  Milano.
- La reazione all'apertura di New York.
- La prima mezz'ora che anticipa l'ultima ora.
- La forza di un titolo rispetto alla media dei membri dell'indice.

Preferisci regole scrivibili nella lingua di `REGOLE.md`, valutate con `src/espressioni.ts` come in `studio.ts`. Se una
regola non si può scrivere così, di' quale codice nuovo servirebbe nel desk.

**Le tre fasi**, ognuna segnata in un registro sul PC (`~/.desk-ricerca-londra/strategia/registro.txt`), con data, ora
e quante regole erano in gioco:

1. **Senza opzioni**, il comando mostra solo lo Sviluppo. Qui si può aggiustare.
2. **`--validazione`** mostra il 2024 per al massimo 5 candidate, scelte col criterio scritto prima.
3. **`--prova-finale`** mostra il periodo finale per **una sola** regola, quella scelta in Validazione col criterio
   scritto prima. Se si rifà dopo un cambio, il registro lo deve mostrare.

**Il confronto col caso**: per la regola finale, gli stessi orari di entrata con una direzione a caso, long o short (100
estrazioni, seme fisso). Di' dove cade la regola tra le 100.

## Cosa consegnare

1. **Il codice.** `ricerca/londra/strategia.ts` (più i moduli che servono), con il comando
   `bun run londra strategia [--validazione] [--prova-finale] [--fino GIORNO] [--capitale N]`. Il comando si aggiunge
   all'elenco di `audit.ts` senza cambiare l'audit.
2. **Memoria e tempi.**
   - La cache può arrivare a circa 2 GB compressi: lavora a flusso, una seduta o un pezzo alla volta.
   - Se serve, un passo di preparazione può scrivere sul PC una cache compatta dei minuti validi per seduta. Si rifà
     solo se manca.
   - Resta sotto circa 2 GB di memoria e scrivi a che punto sei mentre lavora.
3. **A schermo**, per ogni periodo, solo etichette, conteggi e percentuali, senza prezzi né ticker:
   - sedute usate ed escluse, con il motivo;
   - operazioni, vinte in percentuale, media netta per operazione;
   - rendimento composto, peggior calo dal massimo;
   - divisi per long e short, FTSE 100 e FTSE 250, sedute standard e corte, anno;
   - gli scenari A, B e C, il confronto con le convenzioni di `studio.ts`, il confronto col caso;
   - quanto vale al giorno, in media, con 3000 di capitale.
4. **Sul PC**, in `~/.desk-ricerca-londra/strategia/`:
   - il dettaglio delle operazioni, con i codici;
   - il registro delle fasi;
   - solo se una regola passa tutte le fasi, `regola-proposta.md`: la regola in parole semplici e nella lingua di
     `REGOLE.md`. **Non applicarla.**
5. **I test**, in `test/londra-strategia.test.ts`, solo con dati finti. Controllano almeno:
   - il senno di poi;
   - il ritardo del tocco;
   - i minuti mancanti: nessun riempimento, entrata saltata dopo l'attesa massima;
   - aste e sedute corte escluse;
   - i membri giusti per seduta;
   - i costi A, B e C;
   - lo stop prima dell'obiettivo nello stesso minuto;
   - una seduta esclusa per copertura;
   - il salto ×100.

   `bun test` deve essere **tutto verde** (oggi sono 574 test).
6. **La documentazione.**
   - Una sezione in `ricerca/README.md`.
   - In `RIASSUNTO-PER-LE-AI.md`, la cronologia e le «Cose aperte». Tra le cose aperte va anche il desk dal vivo di
     Londra: il desk non conosce la Borsa di Londra (`Borsa` in `src/calendario.ts`, `borse` in `src/fonte.ts`), e
     non è verificato che EODHD dia i minuti di Londra con meno di 3 minuti di ritardo. Non è parte di questo lavoro.
7. **La consegna.** Come per Slancio Milano: una patch (`git format-patch`) che Claude Code applica senza riscriverla,
   oppure commit e push sullo stesso branch se hai accesso. Di' all'utente quale delle due.
8. **Il messaggio finale all'utente**, in italiano semplice:
   - prima il verdetto: «c'è una regola che regge» oppure «nessuna»;
   - poi i numeri, solo percentuali e conteggi, e i limiti;
   - infine i comandi, ognuno nel suo blocco.

   Ricorda che è una simulazione sul passato e non dice come andrà domani.
