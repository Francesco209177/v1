# Ricerca: mettere alla prova le regole

Questa cartella **non fa parte del desk**: non cambia il programma, non tocca il portafoglio simulato e non manda niente
su Telegram. Legge i prezzi già salvati e il file delle regole, e dice come sarebbero andate tante regole diverse.

## Lo studio

```
bun ricerca/studio.ts            # desk di Milano
bun ricerca/studio.ts nasdaq     # desk del Nasdaq
```

Che cosa fa, in ordine:

1. rifà i conti con **le regole di adesso** e li confronta con l'ultima prova storica del desk («bun run storico»):
   se operazioni e risultato coincidono, ci si può fidare anche del resto;
2. prova le **candidate** di `candidate.ts`: 17 modi di entrare per 28 modi di uscire (dalla A alla Z più A15 e A30:
   obiettivi e stop da 0,3% a 3%, uscite a tempo, uscite «quando la tendenza si rompe»), ognuno long e short insieme,
   solo long e solo short. In tutto 1428 prove. A schermo c'è una tabella per modo, col risultato netto di tutto il periodo:
   l'asterisco segna chi è sopra zero sia nella prima parte sia nella seconda;
3. sceglie le migliori guardando **solo la prima parte** delle giornate (il 70%) e mostra come sono andate nella
   **seconda parte**, che non è servita a sceglierle. Qui i conti sono al netto di una stima minima dei costi veri
   (lo 0,1% dell'importo a operazione). Sotto c'è la «prova del nove»: chi guadagna nella prima parte guadagna
   nella seconda più spesso di chi nella prima perde? Se no, la prima parte non insegna niente;
4. rifà la stessa domanda su **tutti i segnali**, senza il limite di posizioni: sono molti di più, quindi un vantaggio
   vero lì si vede meglio;
5. mostra, solo per curiosità, le cinque migliori **col senno di poi**: non sono una prova;
6. **se vuoi stare dentro poco**: rifà la scelta del punto 3 tenendo solo le prove che restano dentro in media al
   massimo 30 minuti, e dice se tra le prime cinque ce n'è una che regge il controllo (seconda parte positiva con
   forza almeno 2, sopra zero in tutto il periodo). Ogni riga delle classifiche dice anche i «minuti dentro» medi;
7. scrive un **verdetto** con una regola fissata prima di guardare i numeri: tra le prime cinque della prima parte,
   la prima che nella seconda resta positiva con forza almeno 2 e che batte le regole di adesso. Se non ce n'è, lo
   dice. Se la seconda parte ha meno di 15 giornate il verdetto non si dà.

Le formule le calcola il valutatore del desk (`src/espressioni.ts`) e ingressi, uscite e limiti seguono le stesse mosse
del desk. Il testo finisce anche in `~/.desk-trading/studio.txt` (`~/.desk-trading-nasdaq/studio.txt` per il Nasdaq),
e lì in fondo ci sono tutte le 1428 prove, una per riga.

### Una giornata sola

```
bun ricerca/studio.ts 2026-12-07           # Milano, quella giornata (oggi: dai prezzi della prova automatica)
bun ricerca/studio.ts nasdaq 2026-12-07    # Nasdaq
bun ricerca/studio.ts 2026-12-07 segue-1.5-dopo-30   # in più, quell'ingresso con tutte le uscite, long e short
```

Con una data lo studio non fa classifiche né verdetti: prova tutte le regole su quella giornata sola e dice che tipo di
uscita ha funzionato (in media su tutti i modi di entrare), le dieci prove migliori, le dieci migliori tra quelle che
restano dentro in media al massimo 30 minuti, e per ognuna quanti minuti si restava dentro. È col senno di poi: serve a
guardare da vicino, non a scegliere. Per Milano è l'unico modo finché le giornate salvate sono poche: la fonte non ha
lo storico al minuto dei titoli di Milano, e le giornate si aggiungono una al giorno con la prova automatica accesa.

Più regole si provano, più è facile che una sembri buona per caso: per questo c'è la seconda parte, per questo il
verdetto chiede una forza alta, e per questo può essere «nessuna». È sempre una SIMULAZIONE sul passato: non dice come andrà domani.

## Alle dieci (Nasdaq): la specifica del desk simulato, in backtest

```
bun ricerca/alle-dieci.ts                       # tutti i titoli salvati del desk del Nasdaq, conti da 10.000 $
bun ricerca/alle-dieci.ts --capitale 10000      # il capitale di partenza dei conti di prova
bun ricerca/alle-dieci.ts --cartella CARTELLA   # barre nello stesso formato, da un'altra cartella
```

Rifà sulle barre al minuto già salvate (`dati/barre-nasdaq`) la specifica «desk Nasdaq simulato»: non tocca il desk, le
regole, il portafoglio o Telegram. Ore di New York, solo dati che c'erano al momento della scelta:

- **prima dell'apertura**: con le ultime 5 sedute complete si rifanno due portafogli virtuali, tutto long e tutto short
  (basta una salita sopra zero tra le 9:56 e le 9:59, uscita sempre alle 12:00); si compongono i 5 rendimenti netti: se il
  migliore è positivo la seduta è LONG o SHORT, se no (pari, nessuno positivo, storia corta) è FERMO;
- **alle 10:00**: le prime 5 salite dalla chiusura delle 9:56 a quella delle 9:59 (quattro barre valide, non sospette),
  almeno +0,40%, a parità in ordine alfabetico; il 20% del capitale d'inizio seduta ciascuna; si entra all'apertura delle
  10:00, se no delle 10:01, se no il titolo si salta senza sostituti;
- **l'uscita**: a ogni minuto chiuso il risultato netto (0,10% per lato, uscita compresa); Profilo A: si accende a
  +0,20% e segue il massimo, chiude tutto se torna indietro di 0,10 punti; se no dalle 12:00 alla prima apertura valida;
  un titolo senza apertura valida fino alla fine è un problema d'esecuzione e il suo valore una stima;
- **i confronti**: Profilo A, un controllo che esce solo alle 12:00, Profilo B (0,30% e 0,05 punti, per 1,10 dopo una
  seduta positiva, per 0,90 dopo una negativa).

A schermo: la verifica (rendimento composto per seduta contro il riferimento +0,10148% = +25% in 220 sedute, drawdown
massimo, operazioni, uscite anticipate, le due metà del periodo) e le ultime dieci sedute raccontate come chiede la
specifica: prima dell'apertura, dopo l'entrata, a fine seduta. Tutte le sedute in
`~/.desk-trading-nasdaq/alle-dieci.txt`. Solo percentuali, simboli e capitale: nessun prezzo. Le sedute FERMO contano
a zero; le prime 5 servono di storia e restano fuori dai conti. Una seduta conta se almeno metà dei titoli ha barre
dalle 9:35 alle 15:40 (come nello studio «+1% al giorno»: i giorni salvati dal desk acceso finiscono poco prima delle
15:45); le altre, come le mezze giornate, restano fuori e a schermo si vede perché. È una SIMULAZIONE sul passato, nessun
parametro è stato cercato sui dati: non dice come andrà domani.

## Londra: audit di copertura dei minuti (FTSE 100 e FTSE 250)

```
bun run londra prepara                     # cartella, modelli dei file di composizione, elenco dei simboli di Londra
bun run londra componi                     # la composizione storica vera dalle fonti ufficiali (pochi minuti)
bun run londra scarica                     # scarica solo i pezzi di barre che mancano (si può rilanciare quando si vuole)
bun run londra copertura                   # la tabella «copertura» e le note
bun run londra copertura --fino 2025-12-31 # fino a un altro giorno (l'ultima seduta LSE fino a quel giorno)
```

Non è un backtest: conta quanti minuti di continuo EODHD ha per i titoli che erano in FTSE 100 e FTSE 250, giorno per
giorno, dal 1° gennaio 2020 all'ultima seduta LSE finita. Non tocca i desk, le regole, i servizi, le posizioni o il
sito: legge i file `REGOLE*.md` solo per lasciare ai desk accesi le richieste che servono loro fino alla mezzanotte UTC
(quando EODHD azzera il conto), e mentre un desk è in seduta scarica una richiesta alla volta. Tutto resta sul PC in
`~/.desk-ricerca-londra/` (barre, ticker, ISIN); la chiave di EODHD è quella dei desk e non si stampa mai.

- **Composizione**: EODHD, con l'abbonamento di adesso, non dà i componenti degli indici. `bun run londra componi` la
  ricostruisce dalle fonti ufficiali e scrive i file in `~/.desk-ricerca-londra/composizione/` (formati in
  `LEGGIMI.txt` lì), con la fonte di ogni riga:
  - lo **storico dei componenti di FTSE Russell** (un PDF per indice, «Historic Additions and Deletions», con le date
    effettive), letto con `pdftotext -layout` (se manca: `sudo apt install poppler-utils`);
  - la **lista dei componenti di oggi della Borsa di Londra** (codice di Borsa, ISIN, SEDOL; niente prezzi): il punto di
    partenza. Si torna indietro variazione per variazione. La lista si salva sul PC con la data e si riusa: una revisione
    trimestrale dopo l'ultima data dello storico non si saprebbe disfare (FTSE Russell la pubblica in un allegato
    riservato), quindi serve una lista presa prima del suo lunedì effettivo;
  - gli **avvisi FTSE Russell** sul notiziario della Borsa per le variazioni dopo l'ultima data dello storico (nome,
    SEDOL, data effettiva; se un avviso è aggiornato vale l'ultimo);
  - il **registro delle imprese** del Regno Unito per le società che hanno cambiato nome (il nome vecchio nello storico,
    quello nuovo nella lista), e i nomi e gli ISIN dei simboli di Londra di EODHD, attivi e delistati.

  Gli errori evidenti dello storico (righe ripetute, colonne scambiate, un nome nella colonna sbagliata, l'uscita
  dall'altro indice non scritta) si correggono con il motivo; quello che non torna resta com'è. Tutto finisce in
  `~/.desk-ricerca-londra/ricostruzione.txt`, con i nomi; a schermo solo conteggi. L'identificativo stabile è l'ISIN;
  senza ISIN il codice; senza l'uno e l'altro il nome (il titolo conta tra i membri, ma senza barre). Dove la
  composizione non è documentata, o il numero di membri è fuori tolleranza (98–102 e 245–255), c'è una lacuna: si
  segnala e lì non si conta.
- **Calendario**: festività di Inghilterra e Galles, sedute corte il 24 e il 31 dicembre (12:30; nel fine settimana il
  venerdì prima, come ipotesi segnalata), continuo 08:00–12:00 e 12:02–16:30 (ora di Londra), senza l'asta EDSP
  10:10–10:15 del terzo venerdì (FTSE 100 ogni mese, FTSE 250 a marzo, giugno, settembre, dicembre). I timestamp restano
  in UTC; dai dati si vede se indicano l'inizio o la fine del minuto, e il calendario si confronta con le barre.
- **Minuti**: valido = una sola barra coerente con volume positivo (i doppioni identici contano una volta); poi assenti,
  a volume zero, invalidi o discordanti, sospesi. Niente riempimenti. Una titolo-seduta è coperta con almeno l'80% (e il
  90%) dei minuti attesi validi. Gennaio–maggio 2020 resta nel denominatore anche se EODHD lì non ha barre.
- **Tabella** `copertura.csv` (e note in `copertura-note.txt`): una riga per anno, indice, tipo di seduta (standard o
  corta) e gruppo (tutti, ancora nell'indice alla data finale, usciti: i gruppi si sovrappongono). Solo etichette,
  conteggi e percentuali; ND dove il denominatore è zero o non si conosce. Una richiesta fallita resta distinta da una
  risposta valida senza barre: i suoi minuti restano tra gli attesi senza classe, e si conta in
  `richieste_dati_fallite`.

La cache delle barre può arrivare a circa 2 GB; il conto completo dura qualche minuto.

## Londra: il muro dei costi (25% l'anno netto)

```
bun ricerca/londra/muro.ts
```

Non è una strategia e non sceglie parametri: misura se il 25% l'anno al netto dei costi è alla portata di una regola,
prima di cercarla. Sui minuti già salvati sul PC (FTSE 100 e FTSE 250 della seduta, dal 2021 al 2023; da novembre 2020
solo per la volatilità di partenza) prende il prezzo alle 08:31, 09:31, 11:15, 13:30, 14:30 e 16:15 di Londra (l'ultimo
nei 10 minuti prima) e calcola, per ogni tenuta (in giornata fino alle 16:15, oppure 1, 5 o 20 sedute):

- il **movimento medio** in su o in giù: quanto prenderebbe chi indovina sempre la direzione, prima dei costi;
- in giornata, il **meglio possibile**: direzione giusta e uscita nel minuto migliore prima delle 16:15 (nessuna regola,
  con stop o obiettivi, fa di più in media);
- quanto **serve** a giro per il 25% l'anno con 0,70% di costi (0,10% per lato e 0,50% di bollo sull'acquisto, come il
  desk di Londra) e con 0,20% (senza bollo), con il capitale sempre tutto investito: il conto più favorevole;
- quante volte su 100 bisognerebbe **indovinare** la direzione, a parità di movimento: (2p − 1) × movimento = serve;
  «impossibile» se non basta nemmeno indovinare sempre;
- **comprare e tenere** tutti i titoli, un giro dopo l'altro, coi costi a ogni giro (dividendi esclusi).

Per tutti i titoli e per i «più mossi» (il quinto con la volatilità più alta nelle 20 sedute prima, che si sa prima di
entrare). I movimenti troppo grandi per essere veri (oltre il 20% in giornata, 25%, 40% e 60% a 1, 5 e 20 sedute) si
scartano e si contano. Il 2024, il 2025 e il 2026 restano chiusi: nessuna data dopo il 2023, nemmeno per le uscite.
A schermo e in `~/.desk-ricerca-londra/muro.csv` solo etichette, conteggi e percentuali. Non tocca nessun desk.

La stessa misura sul Nasdaq, sulle barre già salvate del desk (`dati/barre-nasdaq`), coi suoi costi (0,2% il giro, niente
bollo), dalle 9:31, 10:00, 11:00, 12:00 e 14:00 alle 15:45 di New York oppure a 1, 5 e 20 sedute. Dice anche quanto si
farebbe in un anno indovinando 53 o 55 volte su 100:

```
bun ricerca/muro-nasdaq.ts
```

## Londra: prezzi dal vivo contro storico

La strategia D è nata sui minuti storici di EODHD, ma dal vivo legge un altro canale. `ricerca/londra/vivo.ts` conta, sui
titoli del FTSE 100, quanti minuti hanno un prezzo nell'uno e nell'altro, e quanti titoli sarebbero idonei alle 09:01.

```
bun ricerca/londra/vivo.ts
```

Va lanciato due volte: il giorno stesso, dopo le 11:00 di Londra, e la mattina dopo, quando esce lo storico. Costa circa
100 richieste per i minuti dal vivo e 500 per ogni finestra di storico, e parte solo se restano libere dopo la riserva dei
desk. I minuti restano in `~/.desk-ricerca-londra/vivo/`; a schermo solo conteggi. Non calcola rendimenti e non tocca il
servizio di Londra.

## Londra: regole da circa 20 sedute

`ricerca/londra/venti.ts` prova regole lente, dove il bollo si paga poche volte l'anno. Legge i minuti già salvati sul PC
(nessuna richiesta nuova), solo 2021–2023; il 2024–2026 resta chiuso.

```
bun ricerca/londra/venti.ts
```

- **24 prove decise prima**, nessun parametro cercato: forza (6 mesi senza l'ultimo), rimbalzo (1 mese), calma
  (volatilità di 60 sedute), massimi (vicinanza al massimo di 120 sedute); solo long, long col freno (indice sopra la
  media di 100 sedute), long e short; FTSE 100 e FTSE 250 della seduta.
- 10 titoli in parti uguali (long e short: metà e metà), 4 quote sfasate di 5 sedute, decisione con le chiusure fino al
  giorno prima, scambi alle 16:15. Costi del desk più 1% l'anno di prestito sugli short. Mai leva.
- Confronto: comprare tutto l'indice in parti uguali, stessi costi. «Fortuna» tiene conto di tutte le 24 prove insieme.
- Su 75 mercati finti fatti a caso non ha mai detto «promettente»; «da verificare» invece esce quasi una volta su due.
- Prezzi: per ogni titolo un codice alla volta (quello con più barre; gli altri solo prima e dopo), unità sistemata nei
  passaggi penny/sterline e nei frazionamenti, picchi di un giorno tolti. In fondo il programma scrive quante volte.
- Se l'indice in parti uguali fa più di ±45% in un anno, o una prova perde più di tutto, non dà nessun verdetto: sono i
  dati. Il primo giro (22/12) era così e non vale; dopo si è corretta la lettura dei prezzi, non le regole.
- Limiti: niente dividendi; un titolo tolto dalla Borsa si chiude all'ultimo prezzo noto.
- La prima volta salva i prezzi alle ore fisse in `~/.desk-ricerca-londra/prezzi-ore-fisse.gz` (resta sul PC);
  `--rileggi` li rifà.

## Obiettivo +1% al giorno (Nasdaq)

```
bun ricerca/uno-per-cento.ts          # tutti i titoli salvati del desk del Nasdaq, ognuno un conto a sé
bun ricerca/uno-per-cento.ts AAPL     # un titolo solo
bun ricerca/uno-per-cento.ts --cartella CARTELLA [TITOLO]   # barre nello stesso formato, da un'altra cartella
```

Cerca due regole intraday, long e short, con un obiettivo di **+1% dal prezzo d'entrata**, e dice se reggono. Usa solo
le barre al minuto già salvate (`dati/barre-nasdaq`), nessuna fonte esterna, e non tocca il desk. Le regole del gioco
sono fissate nel file prima di guardare i numeri:

- orari di New York: alle 15:45 ET si chiude tutto, niente notte; una posizione alla volta, senza leva;
- raggiunto il +1% la giornata è chiusa; uno stop costa al massimo lo 0,5% del capitale **costi compresi** (con uno
  stop più largo si usa meno capitale); perdite del giorno al massimo 1%;
- costi 0,05% di slittamento + 0,05% di spread per lato, 0,2% il giro;
- si entra all'apertura del minuto dopo il segnale; se nello stesso minuto si toccano stop e obiettivo, conta lo stop;
- **Regola 1**: si esce a +1%, oppure allo stop, oppure a tempo. **Regola 2**: stessa entrata e stesso stop, ma
  raggiunto il +1% si resta dentro e si esce quando il prezzo torna indietro di una soglia dal meglio raggiunto (0,25%,
  0,5% o 0,75%), e comunque appena torna al +1%: il +1% non si restituisce;
- 192 combinazioni per la Regola 1: 4 entrate (rottura dei primi 15 o 30 minuti, ±1,5% dalla chiusura di ieri, VWAP
  nella direzione del giorno), con o senza filtro del volume, 2 finestre per entrare (fino alle 11:30 o alle 14:30),
  4 stop (0,3%, 0,5%, 0,8%, 3 volte l'ATR di un minuto), 3 uscite a tempo (60 o 120 minuti, nessuna). Si sceglie solo
  tra quelle che operano almeno un giorno su quattro: una regola che non opera mai non perde, ma non punta a niente.

Sceglie sui **primi due mesi** degli ultimi tre e guarda l'**ultimo mese** una volta sola, alla fine. Per ogni regola
dice: giornate col +1%, media delle giornate senza +1%, drawdown, peggiore giornata, win rate, profit factor,
rendimento medio giornaliero netto e quante volte sono scattati i limiti. Il verdetto è fissato prima: «robusta» solo
se guadagna nei due periodi e anche il basso della forbice al 95% dell'ultimo mese è sopra zero. Altrimenti lo dice.
Il testo finisce anche in `~/.desk-trading-nasdaq/uno-per-cento.txt`, con tutte le 192 combinazioni dei primi due mesi.

## Mettere una regola in REGOLE.md

```
bun ricerca/metti.ts nasdaq rottura-60 D insieme   # ingresso, uscita, modo (long, short, insieme)
bun ricerca/metti.ts nasdaq indietro               # rimette le regole di prima
```

Cambia solo la parte «Regole d'ingresso e d'uscita» del file delle regole: titoli, limiti e orari restano quelli.
Prima salva una copia delle regole che c'erano (in `~/.desk-trading/regole-di-prima/`), e non scrive niente se il desk
non capisce le regole nuove. Poi «bun run storico» le rigioca col desk vero.

## La settimana delle due prove

```
bun ricerca/settimana.ts               # Milano e Nasdaq: la settimana di oggi (se non c'è ancora niente, quella prima)
bun ricerca/settimana.ts 2026-12-09    # la settimana di quel giorno
```

Una riga per giorno e per desk: operazioni chiuse, vinte e risultato, gli stessi numeri della piattaforma (col parere
del gestore, con le chiusure a mano, senza costi). Poi il totale della settimana e quello dall'inizio della prova. In
fondo a ogni riga dice com'è andata la giornata: «regolare», oppure **acceso tardi** (e a che ora: i segnali di prima il
desk non li ha visti), **riavviato** a seduta aperta, **spento prima della chiusura**, **chiuse a mano** dalla
piattaforma, desk spento tutto il giorno. Legge solo i registri delle due prove.

Quando lo studio della giornata dà per le regole di adesso numeri molto diversi dalla verifica, di solito è perché il
desk è stato acceso tardi: lo studio guarda tutti i prezzi del giorno, la verifica parte dai segnali che il desk ha
visto, cioè solo quelli da quando è partito.

## Senza data, nel fine settimana

`verifica.ts`, `oggi.ts` e `prezzi-fermi.ts` senza data guardano oggi; se oggi la borsa è chiusa (sabato, domenica,
festa) guardano l'ultima seduta, e lo scrivono nella prima riga.

## Perché tanti «prezzo fermo» nella prova automatica

```
bun ricerca/prezzi-fermi.ts            # prova automatica di Milano, oggi
bun ricerca/prezzi-fermi.ts nasdaq     # prova automatica del Nasdaq, oggi
```

Legge il registro della prova e i prezzi che ha ricevuto, e per ogni avviso dice se il prezzo è arrivato **in ritardo**
(mancava un minuto finito da più di 2 minuti, la fonte l'ha dato dopo), se il titolo aveva **scambi radi** (mancava solo
l'ultimo minuto appena finito) o se **non c'erano scambi** affatto. Dice anche in quanti minuti, in tutto, il desk non
ha potuto decidere, separando i titoli che sulla fonte si scambiano quasi ogni minuto dagli altri. Si può lanciare
mentre la prova gira: non cambia niente.

## Che fine hanno fatto i segnali di oggi

```
bun ricerca/oggi.ts            # prova automatica di Milano, oggi
bun ricerca/oggi.ts nasdaq     # prova automatica del Nasdaq, oggi
```

Il riepilogo dell'ora su Telegram conta le operazioni e i rifiuti del controllore, ma non i segnali che il gestore
(Claude) ha scartato. Questo li elenca tutti, uno per riga: ora, titolo, long o short, prezzo, e come è finita
(rifiutato dai limiti, scartato dal gestore col suo perché, diventato operazione). Legge solo il registro della prova.

## I titoli che Slancio non ha preso (Milano)

```
bun ricerca/slancio-persi.ts                # tutte le sedute con Slancio acceso
bun ricerca/slancio-persi.ts 2026-12-22     # quella seduta
```

Slancio sceglie una volta sola, alle 09:31 e 5 secondi, coi prezzi arrivati fino a lì. Questo rifà la stessa scelta coi
prezzi completi e per ogni titolo da prendere dice se il desk l'ha preso o perché no: prezzi arrivati dopo, prezzo
fermo, limite, minuti mancanti. «Arrivati dopo» si ricava per esclusione, perché il registro non segna i secondi. A
schermo titoli, movimenti in percento e motivi, nessun prezzo. Legge soltanto.

## La latenza dei prezzi

```
bun ricerca/latenza.ts            # Milano, a borsa aperta
bun ricerca/latenza.ts nasdaq     # Nasdaq, a borsa aperta
```

Il desk chiede i prezzi una volta al minuto, 5 secondi dopo la fine del minuto. Questo programma chiede lo stesso minuto dopo
2, 5, 8, 12, 16, 20, 30 e 45 secondi, finché arriva, per quattro minuti di fila (al massimo 40 titoli). Dice quanti prezzi
c'erano a ogni istante, quanti titoli mancavano al desk nel minuto che decide Slancio, se l'orologio del PC è giusto, e se la
fonte riempie o corregge dei minuti dopo. Lanciato la mattina prima delle 09:29 aspetta da solo.

Fa da qualche centinaio a circa 1.300 richieste; se la fonte dice di rallentare si ferma. Non salva niente e non mostra prezzi.

## Slancio che aspetta, e gli estremi contro il 25% l'anno

```
bun ricerca/estremi.ts            # Milano: tutte e due le domande
bun ricerca/estremi.ts nasdaq     # Nasdaq: solo gli estremi
```

- **Slancio che aspetta** (Milano): stessa scelta sui prezzi fino alle 09:30, ma decisa alle 09:31, 09:34 o 09:36, con
  l'ingresso al prezzo di quel momento. Alle 09:31 dà gli stessi conti dello studio e del report.
- **Gli estremi**: `nuovo-estremo-60` con le 28 uscite, solo long, solo short e insieme (84 prove), coi posti e gli importi
  del desk. Serve lo 0,101% netto al giorno sul capitale (composto per 220 sedute fa il 25%). Si sceglie sul primo 70% delle
  giornate e si controlla sul resto; per il verdetto servono almeno 15 giornate di controllo.

Costi contati: 0,2% di quanto si compra davvero. A schermo solo conteggi e percentuali. Legge i prezzi salvati, non tocca
nessun desk.

## Tenere le posizioni o cambiare la peggiore

```
bun ricerca/cambio.ts             # solo Nasdaq, con le regole che ha adesso
```

A posti pieni il desk rifiuta i segnali nuovi. Qui si rifanno le giornate salvate in quattro modi: come oggi; cambiando la
posizione che va peggio se è in perdita; solo se perde almeno l'1%; sempre. «Va peggio» si decide coi prezzi di quel
minuto. Segnali, stop, importi e limiti (posti, operazioni al giorno, perdita del giorno e della settimana) sono quelli del
desk; tolti i limiti di operazioni e perdite, «come oggi» dà gli stessi conti dello studio.

Il cambio migliore si sceglie sul primo 70% delle giornate e si controlla sul resto, sempre rispetto a «come oggi». Dice
anche come sarebbero andati i segnali rifiutati a posti pieni. Si suppone che uscita ed entrata riescano nello stesso minuto.

## Fuori dalla zona (Nasdaq 100, fondi a leva)

```
bun ricerca/zona.ts               # la prima volta scarica i minuti (qualche minuto), poi solo quelli nuovi
```

La regola è pubblicata (Zarattini, Aziz, Barbon, «Beat the Market», maggio 2024) e si usa coi suoi parametri. La zona è
quanto QQQ si allontana di solito dall'apertura a quell'ora, nella media di 14 sedute. Ogni mezz'ora, dalle 10:00 alle 15:30
di New York: sopra la zona e sopra il prezzo medio del giorno si va long, sotto tutti e due short; si esce quando rientra, e
comunque alla chiusura. Per il long si compra TQQQ, per lo short SQQQ (3 volte il Nasdaq), con tutto il capitale.

- **Com'è stata scelta** (24/12/2026): cinque regole pubblicate su QQQ, VTI, AAPL, AMZN, TSLA e sul fondo del FTSE 100. Su QQQ
  questa era la migliore dal 2020; il 2011–2020 è stato guardato solo dopo, come controllo.
- **Regge** se è sopra zero, coi costi, in tutti e quattro i periodi, con forza almeno 2 in tutto.
- **I costi decidono tutto.** Lo scarto tra domanda e offerta dei due fondi è un centesimo, circa 0,01% per lato (visto il
  24/12); in più ci sono le commissioni. Con 0,10% per lato perde.
- Si suppone di entrare e uscire al primo prezzo dopo la mezz'ora. Sedute corte saltate. La leva 3 moltiplica anche le perdite.

I minuti restano in `~/.desk-ricerca-nasdaq/`; a schermo solo percentuali. Circa 110 richieste la prima volta. Nessun desk toccato.

**Dal vivo, in simulazione** (`src/zona.ts`): un conto finto da 3.000 €, leva 3, separato da tutti i desk.

```
bun run zona accendi              # servizio utente «desk-zona»; poi: stato, spegni, riavvia
```

Stessa funzione dello studio per decidere. Si entra e si esce all'apertura del primo minuto che comincia dopo la decisione,
quindi circa un minuto dopo lo studio. Se mancano minuti lo sguardo si salta e resta scritto; un ingresso senza prezzo entro
5 minuti si annulla; se il PC era spento alla chiusura si vende all'ultimo prezzo di allora, segnato «in ritardo». Costi
0,02% per lato; lo stato dice anche quanto resterebbe con 1 € di commissione a ordine. Il cambio euro-dollaro non è contato.

## Revisione del dossier Nasdaq (28/12/2026)

Controllo indipendente delle ricerche fatte con ChatGPT, coi soli dati fino al 2023. I suoi conti tornano. Che cosa ne esce:

- **Il Nasdaq di giorno rende poco.** Ogni 220 sedute, senza costi: 2004–2018 di giorno +0,4%, di notte +8,3%; 2019–2023 di
  giorno +11,6%, di notte +6,3%. Dei 4.986 periodi di cinque anni dal 1999 solo 13 hanno avuto giornate migliori del 2019–23.
- **Pareggio** di «compra in apertura, vendi in chiusura» nel 2019–23: 0,0496% andata e ritorno.
- **Tasse italiane.** Coi fondi (ETF) le perdite non si tolgono dai guadagni: 26% su ogni operazione vinta. Anche a costo zero
  10.000 € nel 2019–23 diventano 4.028. Vale per ogni strategia che gira fondi tutti i giorni.
- **18 prove fissate prima** su QQQ (ingressi ritardati, solo se sale, stop, media 200, ultima mezz'ora): nessuna ha forza 2 nel
  2012–2018. «Solo dopo un calo» fa +9,4% nel 2019–23 e perde prima: un caso.
- **«Fuori dalla zona» su altri otto mercati** (2020–2023, 0,03%): tutti insieme −2,2%. Oro, petrolio, titoli di Stato, Europa ed
  emergenti sotto zero. Resta il Nasdaq. Idea scartata.
- **«Fuori dalla zona» sul Nasdaq, 2012–2023**: +0,049% lordo a operazione (a caso, il migliore di 1.000 dà 0,040%). Con 0,02% per
  giro: leva 2, annata tipica +10%, 16 su 100 arrivano al 25%, 22 su 100 perdono, calo massimo −24%; dopo le tasse +7,6% se le
  perdite si compensano, −7,5% coi fondi.
- La «configurazione 95» di ChatGPT è zona a 28 sedute × 1,5, un'operazione, tenuta fino a sera: il massimo provato su tutti e
  due i parametri. Non è la regola pubblicata (14 × 1, uscita al rientro).

## «Insieme»: il Nasdaq col freno più «Fuori dalla zona» (28/12/2026)

Chiesta dall'utente dopo aver visto che il Nasdaq guadagna di notte. Regole pubblicate e criterio scritti prima dei numeri, dati
fino al 2023, dopo costi e tasse italiane.

- **Comprare la sera e vendere la mattina non rende.** 2000–2023, da 10.000 €, dopo le tasse: 232 € coi fondi (26% su ogni notte
  buona, perdite mai scalate), 8.172 € coi CFD (finanziamento ogni notte). Tenere sempre: 39.706 €, ma con un calo dell'83%.
- **Il freno** (tenere finché a fine mese il Nasdaq è sopra la media di 10 mesi; Faber 2007): 38.104 €, calo 43%. Due operazioni l'anno.
- **Freno 1x + «Fuori dalla zona» 1x**, ogni 220 sedute, 0,02% per giro della zona. Guadagnano in momenti diversi (legame −0,08).

| Periodo | Prima delle tasse | Dopo | Calo massimo |
|---|---|---|---|
| aprile 2012 – 2023 | +18,8% | +14,1% | −31% |
| febbraio 2004 – marzo 2012, zona su VTI | +9,0% | +5,9% | −20% |
| tutto, 2004–2023 | +14,7% | +10,7% | −31% |

Nel 2008 l'insieme fa +27% mentre il Nasdaq perde il 42%. Annate da 220 sedute: tipica +15%, 27 su 100 arrivano al 25%, 16 su 100
perdono. **Limiti**: i minuti di QQQ iniziano il 24/3/2011, prima la zona si guarda su tutta la borsa USA (VTI, col 30% di
sedute mancanti) e quasi tutto il suo guadagno è nel 2008; prima del 2004 l'insieme non si può provare e il solo freno perdeva il
43%; il 2012–2023 è stato un periodo molto buono. La leva di notte è 1, di giorno può arrivare a 2.

```
bun run insieme accendi          # un conto finto da 10.000 €; poi: stato, spegni
```

`src/insieme.ts`, file in `~/.desk-trading-insieme`. Non è un servizio: a ogni «stato» rifà il conto dall'inizio, coi prezzi ufficiali
di fine giornata (una richiesta) e con le operazioni scritte da «Fuori dalla zona», che deve restare accesa. È uguale allo studio
al centesimo su 2.956 giornate. È l'unico conto che tiene qualcosa di notte.

## «20 euro e a casa» (28/12/2026)

```
bun ricerca/venti.ts        # qualche minuto, sui minuti delle 100 azioni già sul PC
```

Chiesta dall'utente: 10.000 €, 3 posti, stop che insegue il prezzo su long e short (anche in perdita), a +20 € netti nella giornata
si chiude tutto, e così a −20 €. Quattro modi di entrare (la regola del desk, i più mossi, solo nel verso della borsa di oggi, al
contrario) × tre ritracciamenti × tre limiti in perdita: 36 prove fissate prima, più un controllo con titolo e verso a sorte. Scelta
sul 2004–2018, verifica 2019–2023 solo per quella scelta. Il risultato separa le giornate di borsa in salita e in discesa.

**Risultato (28/12/2026): non esce.** 101 azioni, 3.775 giornate. Tutte e 36 le prove perdono dopo i costi (0,05% andata e ritorno), da
−3,73 € a −15,15 € al giorno, forza da −4 a −20. La versione dell'utente (+20 o −20 e a casa), al meglio: 39 giorni su 100 a +20 €, 59 in
rosso, −3,73 € al giorno; uguale con la borsa in salita (39 su 100) e in discesa (40). Titolo e verso a sorte: 33–36 su 100. Senza
limite in perdita si arriva a +20 € fino a 75 giorni su 100, ma i 21 in rosso costano 127 € l'uno: −4,95 € al giorno. Anche a costo zero la
migliore fa +6,50 € al giorno. Solo andare **contro** i più mossi rende qualcosa prima dei costi: pareggia sotto lo 0,025% andata e
ritorno, meno di quanto costano le azioni. La verifica 2019–2023 non è stata aperta.

`bun ricerca/venti.ts operazione`: chiesta subito dopo, lo **0,2% netto su ogni operazione** invece dei 20 € sulla giornata. Stessi
ingressi; stop mai più stretto dello 0,5%, fermo (0,5%, 1%, 2%) o che insegue (0,5%, 1%), oppure nessuno. Tra gli ingressi c'è anche «segue» con la
soglia a 0,75% invece di 1,5% (chiesta dall'utente): 30 prove. Tutti i segnali,
ognuno per conto suo, con quante entrate e come sono finite. Con lo stop fermo allo 0,5% si pareggia vincendo circa 74 volte su
100; su prezzi inventati a caso se ne vincono 65.

**Risultato (28/12/2026): non regge.** Un milione e mezzo di entrate nel 2004–2018, 30 prove su 30 in perdita, in media da −0,058% a
−0,109% a operazione, cioè quanto i costi o peggio. Con lo stop fermo allo 0,5%: «segue 1,5%» prende lo 0,2% 63 volte su 100, «segue
0,75%» 61, a caso 60, «contro» 66; ne servono circa 73. Abbassare la soglia non aiuta: più entrate, stesso esito. Anche senza costi
nessuna prova è sopra zero. La verifica 2019–2023 non è stata aperta.

## Il desk dinamico (28/12/2026)

```
bun ricerca/dinamico.ts        # qualche minuto, sui minuti delle 100 azioni già sul PC
```

Chiesto dall'utente, con parole sue: se un'azione fa +0,2% subito, incassa e cerca altro; se appena entrato va in rosso, esci e cerca
altro. Tradotto: ogni minuto, coi posti liberi (3), si prende chi si è mosso di più negli ultimi 5 minuti (almeno 0,3%, 1% o 2%);
fuori a +0,2% netto, oppure in rosso dopo 1, 3 o 5 minuti, oppure a −0,5%, oppure dopo mezz'ora. Nel verso della mossa o al contrario:
18 prove fissate prima, più azione e verso a sorte. Scelta sul 2004–2018, verifica 2019–2023 solo per quella scelta.

**Risultato (28/12/2026): non regge.** 18 prove su 18 in perdita: da −12 € al giorno (4 entrate) a −677 € (272 entrate). Ogni giro costa
circa 2 €. Un indizio: seguire chi scatta del 2% in 5 minuti perde 17–18 € al giorno anche senza costi, cioè dopo lo scatto il prezzo
tende a tornare indietro. `bun ricerca/mappa.ts` lo misura senza stop né traguardi: dopo uno scatto (0,5–1%, 1–2%, 2–3%, oltre 3%, in
5 o 30 minuti) dove va il prezzo dopo 5, 15, 30, 60 minuti e la sera. Solo 2004–2018: il 2019–2023 resta chiuso.

**La mappa (28/12/2026): nessuna casella su 40 supera l'esame.** Dopo uno scatto il prezzo torna davvero un po' indietro, ma quasi sempre
di 0,01–0,10%, contro un costo di circa 0,06%. La più grande è lo scatto oltre il 3% in 5 minuti: −0,21% dopo 15 minuti, forza 3,1 in
tutto, ma con 1.129 casi in 15 anni e non in tutti e due i periodi.

## L'uscita dell'utente (28/12/2026)

```
bun ricerca/tua.ts           # sul passato: entra il desk, esce lui. Qualche minuto
bun ricerca/a-mano.ts        # dal vivo: le sue chiusure a mano contro la regola. Dopo le 21:45
```

Il 28/12 l'utente ha chiuso a mano le 7 operazioni del desk Nasdaq: +8,40 $ finti (+0,28%), di cui 6,56 da una sola, incassata dopo 5
minuti a +1,47%. Le altre sei chiuse in due giri dopo circa 42 minuti, tra −0,41% e +0,38%. `tua.ts` traduce quell'uscita (scatto
incassato, se no 45 minuti; poi, corretto da lui, **il passo**: percentuale divisa per i minuti, chi sta sotto lo 0,01% al minuto
libera il posto) e la confronta con quella del desk (stop 2%, se no la sera) su tutti i segnali del 2004–2018; il 2019–2023
si apre solo se paga. `a-mano.ts` legge registro e barre e dice, operazione per operazione, che cosa avrebbe fatto la regola restando
dentro: sotto le 100 operazioni non dà ragione a nessuno.

**Risultato (28/12/2026): il passo non batte l'uscita del desk.** 458.850 entrate all'1,5%, 2004–2018, a operazione e dopo i costi: il passo a
40 minuti −0,065% (il migliore dei tre), il desk −0,052%. Senza costi tutte e sette le uscite stanno tra −0,009% e +0,008%, cioè a zero, come con
azione e verso tirati a sorte (tra −0,006% e +0,000%). L'uscita cambia la forma dei risultati (quante vinte, quanto grandi), non la
media. Nessuna supera l'esame: il 2019–2023 resta chiuso. **Entrare allo 0,75%** (764.697
entrate) non aiuta: il passo a 40 minuti −0,068%, l'uscita del desk −0,065%; senza costi tra −0,005% e −0,010%. 14 prove su 14 in perdita.

**Nel desk.** L'uscita col passo sta nel menu delle strategie (sito e `metti.ts`) coi codici **P10, P20, P40**: i minuti lasciati prima di
giudicare. Non è fra le 28 uscite degli studi, che non sanno rifare un'uscita legata al prezzo d'ingresso: la rifà `tua.ts`, e un test
controlla che desk e studio escano nello stesso minuto. `tua.ts` prova anche l'entrata allo 0,75%.

```
bun ricerca/metti.ts nasdaq segue-1.5-dopo-30 P40 insieme    # sconsigliata dopo il risultato; a desk fermo, dalle 22:45; poi: bun run prove riavvia
```

## La sinusoide (28/12/2026)

```
bun ricerca/onda.ts          # qualche minuto
```

Idea dell'utente: durante il giorno il prezzo fa delle onde; si compra sul minimo degli ultimi 5 minuti e si vende sul massimo, lo short al
contrario. Onda alta almeno 0,3%, 0,5% o 1%; si entra sul minimo oppure quando è risalito di un quarto; si esce in cima all'onda, oppure
alla cima degli ultimi 5 minuti di adesso; stop 0,5%, fuori dopo 30 minuti. Accanto, le stesse regole su 15 minuti. 24 prove fissate prima,
2004–2018; il 2019–2023 si apre solo se una paga. Su prezzi inventati a caso, prima dei costi, dà tra −0,02% e +0,02%: meno dei
costi (0,05–0,07%).

**Risultato (28/12/2026): non passa, ma c'è un indizio.** 24 prove su 24 sotto zero dopo i costi. Però sui 5 minuti, comprando sul minimo e
vendendo in cima, più l'onda è alta e più rende: senza costi +0,006% (0,3%), +0,018% (0,5%), +0,053% (1%, 170.555 entrate), che dopo i costi
è −0,007%. Sui 15 minuti la stessa scala è più debole (+0,002%, +0,008%, +0,026%). Il 2019–2023 resta chiuso.

```
bun ricerca/onda-alta.ts     # il seguito: onde di almeno 1%, 1,5%, 2% e 3%. Qualche minuto
```

Nei momenti agitati è facile illudersi, quindi conta l'esecuzione «come il desk» (stop e cima visti a minuto finito, uscita al minuto dopo).
8 prove fissate prima; passa chi ha forza almeno 3 sul 2004–2018 ed è sopra zero in tutte e due le metà; poi la verifica 2019–2023.

**Risultato (28/12/2026): due versioni passano, verifica compresa.** È la prima volta. Onda 3% con stop 0,5%: +0,094% a operazione dopo i costi nel 2004–2018,
+0,037% nel 2019–2023 (2.297 entrate, forza 2,2). Onda 2% con stop a metà: +0,069% e +0,006% (8.723 entrate, forza 3,4). Coi costi doppi (0,10%) la
verifica va sotto zero: −0,013% e −0,044%. Due quinti delle entrate sul 3% sono del 2008. Su prezzi inventati e molto agitati l'esecuzione «come il desk» dà circa
zero, quella «perfetta» regala circa 0,05%: conta solo la prima. Il 2019–2023 ora è aperto anche per questa idea; il 2024–2026 resta chiuso.

```
bun ricerca/onda-conto.ts    # il controllo prima di crederci: un conto da 10.000 $ con 3 posti. Qualche minuto
```

Costi da 0,05% a 0,20%, solo long e solo short, un minuto di ritardo, senza le 20 giornate migliori. Si può mettere in prova, con soldi finti, solo se coi costi a
0,10% è sopra zero nel 2004–2018 e nel 2019–2023, con forza 2, e anche col ritardo.

**Risultato (28/12/2026): resta un indizio, non si accende.** Onda 3%: prima dei costi +0,115% a operazione; coi costi a 0,05% +1,83 $ al giorno su 10.000, a 0,10%
+0,23 (forza 0,3; 2019–2023 −1,29), con un minuto di ritardo −0,76; 8 anni su 20 in guadagno; senza le 20 giornate migliori −5.824 $ in tutto. Onda 2%: a 0,10%
−1,58 $ al giorno. Il long va meglio dello short, ma l'elenco delle azioni di oggi lo aiuta.

## Le candele da 5 minuti (02/01/2027)

```
bun ricerca/candele.ts       # da 5 a 15 minuti
```

Chiesto dall'utente: capire se certe candele da 5 minuti danno segnali («tendono ad assottigliarsi quando cambiano il verso»), restare nel trend, uscire in guadagno, e come stop anche il
**cambio** con un'azione che ha un segnale migliore. Tre passi, fissati prima dei numeri:

1. **La mappa**: dodici figure (si assottiglia, cresce, tre decise, ombra lunga, ingloba, doji, stella, enorme, enorme e pausa, molla, trend, trend che si spegne), entrando **un minuto dopo** la fine
   della candela, a 5, 15, 30 e 60 minuti, su tutte le azioni e solo su quelle mosse. È vero un segnale con forza almeno 4 nel 2004–2018, lo stesso segno nelle due metà e almeno 0,05% prima dei costi.
2. **La strategia** coi segnali veri, 10.000 $ e 3 posti: a tempo; fuori quando si assottigliano, in guadagno, con stop all'1%; lo stesso più il cambio.
3. **L'esame**: scelta sul 2004–2018, controllo sul 2019–2024, e solo se regge il 2025, una volta sola («tieni da parte il 2025»). Il 2026 non si legge.

Su prezzi inventati a caso fa zero prima dei costi, come deve. Da leggere sul PC dei desk.

## Strategie che chiudono ogni sera: che cosa dicono le prove degli altri (02/01/2027)

Chiesto dall'utente: «cercami delle prove di strategie vincenti intraday con chiusure giornaliere». Letti estratti e riassunti, non tutti gli studi interi.

- **Quante reggono.** Fill or Kill: 200 strategie pubblicate rifatte coi prezzi reali, 4 passano (fok-research.org). DarkStar Quants: 29 regole intraday sul Nasdaq, nessuna dopo i costi.
  GQResearch: 12 studi rifatti, nessuno utilizzabile. Taiwan 1992–2006: meno dell'1% di chi fa day trading guadagna in modo stabile (Barber, Lee, Liu, Odean).
- **«Fuori dalla zona» su QQQ è una delle 4**: senza leva +11,2% l'anno dal 2016, +8,8% oltre i titoli di Stato, calo massimo −10,2%, mai di notte; regge anche nel 2023–2026. Conferme sul Nasdaq:
  SSRN 7609644 (2020–luglio 2026, forza annua 1,14), newhighs.nl. Più fredde: EdgeLab (2018–2026, 0,69), Krueger (dal maggio 2024 +8,7% l'anno, ma quasi tutto in cinque giorni). Sull'S&P 500 dopo la
  pubblicazione non funziona più. Nelle nostre prove senza leva rende circa la metà.
- **Comprare dopo un crollo**: uno studio del 2021 (ScienceDirect S1062976921000922) trova un rimbalzo di circa il 31% del crollo. È la nostra regola dei Crolli.
- **Non reggono**: prima candela da 5 minuti sulle azioni mosse (coi prezzi reali perde), ultima mezz'ora (sparita dal 2020), comprare all'apertura chi è sceso di notte (+0,4% l'anno dal 2019),
  rimbalzo di fine giornata di Baltussen, Da e Soebhag (vero, ma 0,04–0,06% al giorno prima dei costi).

**Il conto finto «Intraday»** (02/01/2027, `src/intraday.ts`, chiesto dall'utente): le due che reggono, insieme. 10.000 $, due profili: SENZA LEVA (metà alla zona, metà ai Crolli) e PIENO (tutto a
tutte e due, fino a 2 volte). Legge le operazioni che la zona scrive e i minuti del desk Nasdaq: devono restare accesi tutti e due.

```
bun run intraday accendi     # parte dalla prossima seduta di New York
bun run intraday             # com'è andata e che cosa è aperto adesso
```

Che cosa aspettarsi, su 10.000 $ e prima delle tasse: la zona fa circa 224 operazioni l'anno, cioè 448 $ di commissioni a 1 $ per ordine. Contando per la zona tra il 4% (nostre prove) e l'11% l'anno (Fill or
Kill) e per i Crolli 755 $, SENZA LEVA verrebbe tra +130 e +480 $ l'anno, PIENO tra +700 e +1.400 $; il BOT 262 € netti. È una stima, non una prova del conto insieme.

## Tre motori: la proposta per il 2027 (30/12/2026)

```
bun ricerca/motori.ts        # circa 15 richieste la prima volta, poi pochi secondi; dice anche che cosa fanno i tre motori all'ultima chiusura
```

Mandato dell'utente: trovare da zero strumenti e strategia che battano il titolo di Stato, long e short, anche quando la borsa scende. Metro: BOT 12 mesi, asta del
10/12/2026, 3,19% lordo e 2,82% netto. **La differenza dai desk: le posizioni si tengono per giorni o mesi, anche la notte.** Le regole scritte prima di guardare: dieci,
pubblicate, coi numeri degli autori; 22 prove; scelta fino al 2023; il 2024–2026 aperto una volta sola. Passa chi, dopo i costi, batte il titolo a breve con forza almeno 2,
in tutte e due le metà, con un calo massimo entro il 25% e in guadagno nella media dei trimestri peggiori della borsa.

| Regola (fino al 2023) | All'anno | Oltre il titolo di Stato | Forza | Calo massimo | Passa |
|---|---|---|---|---|---|
| S&P 500 e fermi, dal 1993 | +10,0% | +7,6% | 2,7 | −55% | no: il calo |
| Faber, 5 mercati, media a 10 mesi | +4,0% | +2,9% | 1,6 | −16% | no |
| **Tendenza a 12 mesi, long e short, 15 mercati** | +6,3% | +4,4% | 2,2 | −21% | **sì** |
| Tendenza a 1, 3 e 12 mesi, long e short | +3,3% | +1,4% | 0,9 | −27% | no |
| S&P 500 sopra la media di 200 giorni, se no titolo di Stato | +8,2% | +5,9% | 2,8 | −24% | no: perde un poco nei trimestri brutti |
| **Rimbalzo RSI(2), long e short, S&P 500** | +9,0% | +6,7% | 4,6 | −17% | **sì** |
| **Rimbalzo RSI(2), long e short, Nasdaq 100** | +5,9% | +4,2% | 2,0 | −21% | **sì** |
| Solo la notte, S&P 500 | senza costi +9,5% | +7,2% | 3,7 | −33% | no: coi costi −5,9% |
| Solo il giorno, S&P 500 (come i desk) | senza costi +0,5% | **−1,8%** | −0,2 | −69% | no |
| Fine mese, S&P 500 | +4,9% | +2,6% | 1,9 | −18% | no |
| Antonacci, doppio momentum | +7,4% | +6,0% | 2,1 | −34% | no |

**Di giorno la borsa americana, in 31 anni, non ha dato niente: il guadagno è arrivato quasi tutto tra una chiusura e l'apertura dopo.** Per questo i desk che chiudono la sera
partono in salita.

**La scelta: un terzo per motore** (azioni col freno, rimbalzo su S&P 500 e Nasdaq 100, tendenza), il resto in titoli a breve, niente leva. Rimbalzo eseguito all'apertura dopo:
- 2000–2023: +5,7% l'anno, +4,0% oltre il titolo di Stato, forza 2,6, calo massimo −12%, 3 anni in perdita su 24 (il peggiore −4,6%). Nei sei anni in cui la borsa è scesa: +4, +7, +3, +10, −5, 0;
- **verifica 2024–2026: +8,8% l'anno, +4,4% oltre il titolo di Stato, calo −9%: regge.** Sono solo tre anni (forza 0,9), e il 2026 chiude a −1,7%;
- con un fondo vero di tendenza (DBMF) al posto del motore C, 2019–2026: +8,2% l'anno contro +8,0%.

**Dubbi, da non nascondere.**
- S&P 500 comprato e fermo ha reso di più (+8,0% contro +6,0% dal 2000, +17% contro +9% dal 2024), con cali di oltre la metà.
- Il rimbalzo prima del 1993 perdeva, e dopo la pubblicazione rende circa la metà (+4% oltre il titolo di Stato invece di +6/+12%); nel 2024–2026 solo +0,7%. Regge però con 36 numeri spostati su 36 e su tutti gli indici azionari provati.
- La tendenza rende meno di una volta: il fattore pubblicato da AQR, senza costi, +17% l'anno nel 1985–1994, +5% nel 2013–2023. Nei 20 trimestri peggiori della borsa dal 1985 ha fatto in media +6%, 15 volte su 20 in guadagno.
- **Non esiste una quota che renda molto e non perda mai.** Coi motori al 20% e il resto in BOT i dodici mesi peggiori sono in pari, ma il guadagno in più è di circa 65 € l'anno su 10.000. Al 100%: +586 € in media, −1.031 € nei dodici mesi peggiori. A leva 2: +901 € e −2.258 €.
- Tasse: con gli ETF le perdite non si scalano; sui motori A e B costano l'1,8% l'anno del capitale invece dell'1,0% con strumenti compensabili (ETP, certificati, futures).
- Commissioni fisse: il rimbalzo fa circa 21 operazioni l'anno (42 ordini). A 3 € a ordine sono 126 € l'anno: su 10.000 € pesano.
- Il cambio euro-dollaro non è contato: servono versioni coperte o strumenti a leva giornaliera.

Conti fatti due volte, con due programmi scritti separatamente (Python e questo): stessi numeri. Fonti: EODHD per i fondi, AQR, Kenneth French e FRED per le serie lunghe.

**Il conto finto dal vivo** (30/12/2026, `src/motori.ts`): 10.000 €, separato da tutti i desk, tre profili insieme (motori al 20%, 100%, 200%).

```
bun run motori accendi       # parte dalla prossima seduta di New York
bun run motori               # che cosa fare alla prossima seduta, e come va. Da leggere la mattina, prima delle 15:30
```

Per la tendenza usa un fondo vero (DBMF) invece dei 15 mercati, e toglie 3 € a ordine. **Coi 3 € a ordine i numeri peggiorano**: circa 50 ordini l'anno. Fatto partire nel passato: dal
2/1/2020 NORMALE +4.765 € dopo le tasse contro +1.983 € del BOT; dal 2/1/2025 **+500 € contro +528 €**, cioè pari; PRUDENTE perde contro il BOT tutte e due le volte (−308 € e −267 €).
Con 10.000 € il profilo PRUDENTE quindi non ha senso con un broker a commissione fissa. Il BOT è contato al rendimento di oggi per tutto il periodo.

## Il verso sbagliato? (29/12/2026)

```
bun ricerca/contro.ts              # Nasdaq: le entrate del desk girate al contrario, e guardando il Nasdaq generale
bun ricerca/contro-germania.ts     # la Dinamica girata al contrario, sei anni
bun ricerca/onda-giorni.ts         # la sinusoide sui giorni veri raccolti dai tre desk, oggi compreso: pochi secondi
bun ricerca/onda-studio.ts         # la regola di uno studio pubblicato sulla sinusoide, sui nostri dati
```

L'utente, dopo una giornata storta: «entriamo sempre nel punto più alto e poi crolla: l'entrata ha il verso sbagliato», e «se guardavi l'andamento del Nasdaq
generale saresti entrato short». `contro.ts`: 16 prove fissate prima (8 al contrario, 8 col mercato, che è la media delle azioni), costi 0,10%, esame sul
2004–2018 e verifica 2019–2023. `contro-germania.ts`: la regola di adesso girata, su tutti gli anni, e sei versioni scelte sul 2020–2022.

Lo studio: Zawadowski, Andor, Kertész, «Short-term market reaction after extreme price changes of liquid stocks», Quantitative Finance 2006 (arXiv cond-mat/0406696).
Nasdaq 2000–2002: dopo un crollo di oltre il 4% in un'ora il prezzo recupera nei 30–60 minuti dopo (1,3% e 1,6% in media, pagata la differenza tra
compra e vendi); a New York quasi niente. Nagel, «Evaporating Liquidity» (2012): questi rimbalzi rendono soprattutto quando il mercato è agitato.

**Risultati (29/12/2026).**
- *Al contrario*: Germania −0,132% a operazione invece di −0,140%, Nasdaq 8 prove su 8 sotto zero dopo i costi; col Nasdaq generale 8 su 8 sotto zero. La cosa più
  buona è girare le più mosse uscendo dopo un'ora: +0,059% prima dei costi. **Il verso da solo non basta.**
- *Giorni veri* (07–29/12): Nasdaq, onda 1%, 1.319 operazioni, +0,067% prima dei costi e +0,007% dopo, come nel passato; Milano, 86 operazioni, −0,145% prima dei costi: lì il
  prezzo continua; Germania, troppo poco.
- *La regola dello studio*: **passa, verifica compresa.** Comprare dopo un crollo del 6% in un'ora e tenere un'ora: +0,865% dopo i costi nel 2004–2018 (1.121 casi), **+0,676% nel
  2019–2023** (900 casi, forza 5,0); col 4%: +0,282% e +0,140%. Vendere dopo le salite non regge. Il 2019–2023 ora è aperto; il 2024–2026 resta chiuso.

```
bun ricerca/crollo-conto.ts        # si prova a smontarla: conto da 10.000 $, 3 posti, costi fino a 0,50%, ritardi. Qualche minuto
```

**Il conto vero (30/12/2026): passa.** 10.000 $, 3 posti, costi 0,20%, crollo del 6% in un'ora, dal 2004 al 2023:
- +1.069 $ l'anno in media, 64 operazioni l'anno, 58% vinte, **19 anni su 20 in guadagno**, forza 4,9; giornata peggiore −605 $, calo più lungo −2.167 $;
- sopra zero in tutti e tre i periodi (2019–2023: +1.599 $), due minuti dopo e solo se è ancora giù (+755 $), cinque minuti dopo (+685 $), anche coi costi a 0,50% (+432 $), e senza
  le 20 giornate migliori (+9.295 $ in 20 anni). Lo stop al 3% peggiora;
- circa metà del guadagno viene dal 2008 e dal 2020: +4.614 e +5.375 $. Negli altri diciotto anni in media circa +630 $. Passa anche il 6% in due ore; il 4% no (nel 2019–2023 perde).

Resta un dubbio: l'elenco è quello delle azioni di oggi, chi è uscito dall'indice non c'è. Lo guarda:

```
bun ricerca/crollo-usciti.ts       # l'elenco di ogni giorno, con le aziende uscite. Scarica fino a 15.000 richieste: meglio a borse chiuse
```

**Vale sulle altre borse?** (30/12/2026, chiesto dall'utente.) Provato solo sul Nasdaq. New York: lo studio del 2006 dice quasi niente, per i costi. Milano: la fonte non ha i minuti passati.
Germania: la stessa regola sulle 40 azioni del DAX e le sei uscite, Wirecard compresa, barre da 5 minuti dal 2020, soglie 3%, 4% e 6%:

```
bun ricerca/crollo-germania.ts     # un minuto o due, prezzi già sul PC. Da leggere
```

Il motore «rimbalzo» dei Tre motori, provato su fondi americani di altri mercati (fino al 2023, oltre il titolo di Stato, costi 0,03% per lato): Germania +3,2% l'anno, Italia +4,0%, Giappone
+3,3%, piccole USA +4,9%, emergenti +5,2%; obbligazioni e oro circa zero.

**Il conto finto dal vivo** (`src/crolli.ts`): 10.000 $, versione più severa (due minuti dopo, se è ancora giù), costi 0,20%. Legge i minuti che il desk Nasdaq raccoglie già: nessuna
richiesta in più, nessun servizio. Non usa il filtro dei prezzi sospetti del desk, che scarterebbe i primi minuti di un crollo vero.

```
bun run crolli accendi       # parte dalla prossima seduta di New York
bun run crolli               # com'è andata, che cosa è aperto adesso, e che cosa sarebbe successo nei giorni già raccolti
```

## Ferme o mosse (28/12/2026)

```
bun ricerca/mosse.ts                                           # sul passato, qualche minuto
bun ricerca/metti.ts nasdaq segue-1.5-mosse P insieme          # nel desk, a desk fermo (dalle 22:45); poi: bun run prove riavvia
```

L'utente, dopo una perdita su un'azione ferma: «non devi prendermi azioni ferme, questo va messo anche nella strategia». L'ingresso nuovo
`segue-1.5-mosse` è quello del desk Nasdaq, ma solo se tra massimo e minimo degli ultimi 15 minuti c'è almeno lo 0,5%. Sta nel menu (sito e
`metti.ts`), non nei 17 ingressi degli studi. `mosse.ts` divide tutti i segnali del 2004–2018 per quanto l'azione si stava muovendo, con
l'uscita del desk e col passo a 40 minuti: il filtro «aiuta» solo se è meglio in tutte e due le metà.

**Risultato (28/12/2026): non aiuta, è il contrario.** 434.637 segnali: le mosse rendono −0,066% a operazione, le ferme −0,038%, tutte insieme −0,052%. Più
l'azione si stava muovendo, peggio va seguirla (oltre il 2%: −0,312%). Torna con la sinusoide: dopo un movimento forte il prezzo tende a tornare indietro.
Consigliato di non accendere `segue-1.5-mosse`.

## La Dinamica di Milano e della Germania (28/12/2026)

```
bun ricerca/dinamica-minuti.ts              # Milano, sui minuti veri salvati dal desk: la regola esatta, poche giornate
bun ricerca/dinamica-minuti.ts germania     # la Germania, dal 28/12/2026
bun ricerca/dinamica-europa.ts              # la Germania dal 2020, barre da 5 minuti: un minuto o due
bun ricerca/dinamica-perche.ts              # perché oggi poche operazioni: quante volte ogni condizione è stata passata
bun ricerca/metti.ts dinamica               # nel desk di Milano, a desk fermo; poi: bun run prove riavvia
bun ricerca/metti.ts germania dinamica      # nel desk della Germania
```

Dettata dall'utente, domanda per domanda, al posto di Slancio. Tutto il giorno (ultima entrata alle 17:00), 40 azioni del FTSE MIB e quelle del
DAX: oltre lo 0,75% da ieri, almeno 0,5% negli ultimi 5 minuti nello stesso verso, volume almeno 1,5 volte il solito a quell'ora; prima la
più mossa; 4 posizioni da un decimo del capitale. Esce a +0,2%, a −0,4%, dopo 20 minuti, o se il mercato va contro dello 0,1% in 3 minuti;
rientro immediato; costi 0,10%. Sta in `src/dinamica.ts`, coi numeri in un posto solo (`NUMERI`).

Differenze da quello che ha detto: «l'indice» è la media delle azioni del desk, perché la fonte dà DAX e FTSE MIB con un quarto d'ora di
ritardo; il desk chiude alle 17:15 come prima, quindi chi entra alle 17:00 ha un quarto d'ora; un'azione che costa più di 300 € non si può
prendere. Il gestore (Claude) non viene chiamato: decidono le regole.

Con +0,2% e −0,4%, e lo 0,10% di costi, per andare in pari bisogna vincerne 83 su 100; a caso, prima dei costi, se ne vincono 67. Su prezzi inventati
la prova dà −0,01% prima dei costi.

**Risultato (28/12/2026): non regge.** Germania, 1.552 giornate e 61.429 operazioni (39,6 al giorno): prima dei costi −0,040% col conto prudente e
−0,004% col generoso, dopo −0,140% e −0,104%, cioè tra −17 e −12 € al giorno su 3.000; negativa in tutti e tre i periodi. Col verso tirato a sorte
viene uguale (−0,036% prima dei costi). Milano, 13 giornate di minuti veri e 403 operazioni: +14,46 € lordi, −106,44 € netti.
Le perdite sono quasi tutte costi: 40 operazioni da 300 € allo 0,10% fanno 12 € al giorno.

**Durante la giornata.** L'utente: «se una giornata è a +0,2% a me non interessa più operare». Le due prove ora seguono il conto istante per istante, posizioni
aperte comprese (`momenti.ts`): il momento migliore e la sua ora, e come sarebbe finita chiudendo tutto la prima volta che si tocca +0,2% netto
(6 € su 3.000), oppure +0,2% o −0,2%. Accanto, lo stesso col verso tirato a sorte.

**Risultato (28/12/2026): il traguardo non si tocca mai.** Dopo i costi, 0 giornate su 13 a Milano e 0 su 100 in Germania (prima dei costi 3 su 13, e
tra 8 e 22 su 100). È aritmetica: +0,2% su un posto da 300 € sono 60 centesimi, 30 dopo i costi, e per fare 6 € ne servono 20 vinte in più senza
una persa. Andare a casa anche a −0,2% riduce la perdita (Germania da −12/−17 a circa −6 € al giorno, Milano da −106 a −69 €) solo perché si opera meno.

Nella prova sui sei anni il verdetto è fissato prima: «regge» se il conto prudente è sopra zero in tutti
e tre i periodi con forza 2; «non regge» se anche quello generoso è sotto zero.

## «A +0,2% basta per oggi» (28/12/2026)

```
bun ricerca/metti.ts nasdaq traguardo 0,2%     # nel desk, a desk fermo (dalle 22:45); poi: bun run prove riavvia
bun ricerca/metti.ts nasdaq traguardo via      # lo toglie
bun ricerca/traguardo.ts                       # sul passato, qualche minuto
```

Chiesto dall'utente per il Nasdaq. È una riga facoltativa dei limiti in REGOLE.md, «traguardo giorno: 0,2%» (in parti del capitale simulato: 6 $ su 3.000).
Ogni minuto, prima di guardare i segnali, il desk somma le operazioni chiuse oggi e quelle aperte al prezzo di adesso, tolti i costi (0,05% andata
e ritorno più 0,02% per lo short; 0,10% a Milano e in Germania). Appena arriva al traguardo chiude tutto («traguardo del giorno») e fino a
domani non apre più; continua però a leggere e salvare i prezzi. Resta così anche dopo un riavvio. Sta in `src/traguardo.ts`. La prova sul passato
dice quante giornate ci arrivano e che cosa cambia, anche col filtro «niente ferme».

**Risultato (28/12/2026):** 3.775 giornate, 54 su 100 arrivano a +0,2% (a caso 41 su 100), ma il risultato non cambia: −1,24 $ al giorno invece di −1,25. Uscendo anche a
−0,2% si perde un po' meno (−0,99 $) e soprattutto la giornata peggiore passa da −98,89 a −16,83 $. Accesa dall'utente sul Nasdaq la sera del 28/12.

## Tutto lo storico al minuto del Nasdaq, da dare a un'altra AI

```
bun ricerca/tutto-nasdaq.ts              # i titoli del desk più QQQ, TQQQ, SQQQ e SPY, dal 2004
bun ricerca/tutto-nasdaq.ts AAPL TSLA    # solo questi
bun ricerca/tutto-nasdaq.ts --anno 2025  # un anno solo, da quello già scaricato: pochi secondi, file nasdaq-minuti-2025.zip
```

Circa 15 GB da scaricare la prima volta; si rilancia e riprende da dov'era. Usa al massimo qualche decina di migliaia di
richieste e lascia ai desk le loro. In `Scaricati` fa due file: 2004–2023 per cercare una strategia, e «controllo» dal 2024
in poi, da aprire una volta sola quando la strategia è decisa. Dentro ci sono anche `splits.csv` (i prezzi non sono corretti
per i frazionamenti) e un `LEGGIMI.txt` col formato e i difetti dei dati. Mai in git.

## Le varianti 15 e 16 sulle singole azioni

```
bun ricerca/qqq-azioni.ts   # un paio di minuti: legge i minuti già scaricati, non scarica prezzi
```

La regola congelata dei due desk QQQ, con le stesse funzioni, sulle circa 100 azioni del Nasdaq invece che sugli ETF: il segnale
è dell'azione stessa, long si compra, short si vende allo scoperto (0,02% in più). Due tabelle: quanto rende in media ogni
segnale di ogni azione, e i due desk da 10.000 € con un'operazione al giorno (il primo segnale; a pari minuto il più lontano
dalla sua banda), accanto agli stessi desk sugli ETF. «Regge» se i due desk sono sopra zero in tutti i periodi e la media netta
fino al 2023 è sopra zero con forza almeno 2. 2024 e 2025 si guardano una volta, a regola ferma; il 2026 non si legge.

**Risultato (28/12/2026): non regge.** 101 azioni, circa 71.000 segnali. Un'operazione rende +0,014% prima dei costi e ne costa
circa 0,11: in media −0,09%, negativa in tutti i periodi, long e short. Solo 11 azioni su 85 sopra zero. Il desk da 10.000 € con
un'operazione al giorno: −31%, −19%, −16%, −15% ogni 220 sedute, poi +7% nel 2025, l'unico anno buono su cinque periodi. Sugli
ETF la stessa regola va molto meglio (+7% e +6% fino al 2023, −1% nel 2024 e nel 2025).

`bun ricerca/qqq-azioni.ts notizie`: gli stessi segnali, ma solo sulle azioni «con una notizia», riconosciute dall'impronta che
lascia (volume molto sopra il solito, apertura lontana da ieri). Sei filtri fissati prima; si sceglie sul 2004–2018 e si
verifica dal 2019 solo quello scelto.

**Risultato (28/12/2026): nessun filtro passa.** 40.519 segnali fino al 2018. Più la notizia è forte più il segnale rende, ma non
abbastanza: con volume 3 volte e salto del 2% insieme +0,15% lordo e +0,045% netto, forza 0,9 (ne serviva 2), su 920
operazioni in quindici anni. La verifica dal 2019 non è stata aperta: per questi filtri quegli anni restano puliti.

## Una strategia per la Germania: sette idee

```
bun ricerca/germania.ts   # un minuto: usa le barre da 5 minuti già scaricate per Slancio
```

Sette idee, ognuna nei due versi, scritte prima di vedere i numeri: banda dei desk QQQ, salto all'apertura, classifica della
notte, di ieri e delle 11:00, movimento all'apertura di New York, prima mezz'ora. Fino a 6 azioni al giorno, un sesto del
capitale a testa, sempre fuori alle 17:15 (dopo, in certi periodi, la fonte non ha i prezzi). Si sceglie sul 2020–2022, coi
costi dello 0,10% e forza almeno 2; il 2023–2026 si apre solo per l'idea scelta. Ci sono anche le sei azioni uscite dal DAX.

**Risultato (27/12/2026): nessuna passa**, su 46 azioni. Prima dei costi un'operazione rende tra 0,00% e +0,06%, contro lo 0,10%
che costa. La meno peggio è andare contro i salti d'apertura (+0,06% lordo, −0,04% netto, forza −0,3). La verifica 2023–2026
non è stata aperta: quegli anni restano puliti per queste idee.

## Slancio sulla Germania

```
bun ricerca/slancio-germania.ts   # la prima volta scarica circa 500 MB, poi legge quello che ha
```

La strategia di Milano coi suoi parametri, sulle 40 azioni del DAX dal 2020: più di sei anni invece di poche settimane, quindi
dice anche se l'idea di Slancio regge. Barre da 5 minuti: si entra alle 09:30, e a parte alle 09:35. Costi 0,2% a operazione
come per Milano, e in più 0,1% e 0,04%. «Regge» se è sopra zero in tutti e tre i periodi, con forza almeno 2. A parte, il conto
con sei azioni uscite dal DAX. I prezzi restano in `~/.desk-ricerca-germania/`; a schermo solo percentuali.

**Risultato (27/12/2026): non regge.** 1.568 sedute e 10.877 operazioni, dal 12/10/2020 al 23/12/2026: un'operazione rende
−0,007% prima dei costi, cioè niente. Coi costi dello 0,2% fa −36% ogni 220 sedute (forza −26), negativo in tutti e tre i
periodi; anche con costi dello 0,04% fa −10%. Entrare 5 minuti dopo o aggiungere le sei uscite non cambia niente.

## Se il gestore avesse detto sì

```
bun ricerca/verifica.ts            # prova automatica di Milano, oggi
bun ricerca/verifica.ts nasdaq     # prova automatica del Nasdaq, oggi
```

Prende i segnali di oggi dal registro della prova e i prezzi veri di oggi, minuto per minuto, e rifà i conti come se
il gestore avesse detto sì a tutti: i limiti di REGOLE.md come il controllore, poi stop, obiettivo e uscita come il
tecnico, e alla chiusura si chiude tutto. Dice come sarebbero finite (obiettivo, stop, chiusura), quanto si sarebbe
guadagnato o perso tolta una stima minima dei costi, e **quanto tempo si sarebbe rimasti dentro**. Poi prova tutte le
uscite dello studio sugli stessi segnali (anche A15 e A30: obiettivo 0,5%, stop 3%, fuori comunque dopo 15 o 30
minuti). Una giornata sola non basta a giudicare una regola: serve a vedere da vicino.

## Occasioni mancate e indizi (Milano e Nasdaq)

```
bun run occasioni                 # il testo a schermo, in ~/.desk-trading/occasioni.txt e per email
bun run occasioni --senza-email
```

Non cambia né le regole né la strategia: guarda il passato e scrive **solo fatti, in percentuale** (nessun prezzo,
nessuna proposta). Due parti per ogni desk:

- **la prova**: nei giorni della prova automatica, ogni titolo della lista che dall'apertura è arrivato a +1% (long) o
  a −1% (short) prima della chiusura del desk è un'occasione. Per ognuna dice se la prova l'ha presa e, se no, perché:
  il segnale c'era ma è stato rifiutato (posizioni piene o un altro limite) o scartato dal gestore; la prova quel giorno
  era spenta o è partita tardi; la soglia è arrivata nei primi minuti, prima che la prova vedesse i primi prezzi del
  giorno; il prezzo del titolo era fermo proprio in quel momento; oppure la strategia non ha dato nessun segnale. Dice
  anche quante delle mancate hanno toccato la soglia nella prima mezz'ora. Le 10 più
  grandi tra le mancate hanno accanto i loro indizi;
- **gli indizi**, sugli ultimi tre mesi: com'era andato il giorno prima (su o giù di almeno il 2%, chiuso vicino al
  massimo o al minimo), il salto all'apertura (almeno l'1%), la prima mezz'ora (almeno lo 0,5%: allora l'esito si guarda
  da lì in poi), il mercato (per Milano Wall Street dopo la chiusura di Milano; per il Nasdaq il salto medio dei titoli
  della lista), le notizie specifiche sul titolo nella notte e il loro tono. Per ognuno: quante volte dopo è arrivato
  prima +1% o −1%, contro il solito. ✓ vuol dire che la differenza (almeno 5 punti) c'è in tutte e due le metà del
  periodo; «pochi» che i casi sono meno di 30.

I dati: i minuti salvati sul computer, il registro della prova, e dalla fonte (EODHD, con la chiave già salvata) i
prezzi ufficiali di fine giornata di Milano (lo storico al minuto di Milano la fonte non ce l'ha) e le notizie dei
titoli americani (per quelli di Milano la fonte risponde «simbolo non trovato»). Le notizie si tengono in
`~/.desk-trading-nasdaq/notizie/`: la prima volta ci vuole qualche minuto, poi si chiedono solo gli ultimi giorni. Per
avere tre mesi di minuti del Nasdaq: `bun run nasdaq scarica`. L'email parte all'indirizzo dell'email del sito
(`bun run sito email` la prepara).

## Profilo sperimentale Slancio Milano

```sh
bun ricerca/metti.ts slancio-30 S insieme
```

Solo su Milano con capitale 3000 e orari 09:00–17:15, fuori orario. Una sola selezione alle 09:31:
dalle barre chiuse dei primi 30 minuti (almeno 24, comprese la prima e l'ultima), segue il movimento
di almeno ±0,5% rispetto all'apertura. Ordina per movimento assoluto, poi per sigla; considera i primi 7,
senza sostituire i titoli rifiutati. Massimo 7 ingressi e 7 posizioni; 427,71 € per posizione, riserva
per i costi della ricerca, stop e obiettivo 1%, uscita a 60 minuti e chiusura di fine giornata.
Il comando salva l'intero file precedente, inclusi i limiti. Per ripristinarlo, scegliere la copia salvata sul sito.

La prova automatica Slancio usa il gestore finto favorevole come nello studio; il controllore e il tocco simulato
restano obbligatori. Nel desk con conferme vere rimane il gestore. Prezzi fermi, sospetti e dati incompleti
restano soggetti ai controlli del desk. Il prezzo di proposta è l'ultima chiusura nota alle 09:31, mentre
la ricerca iniziale usava l'apertura del minuto 31 e livelli di uscita simulati: i risultati possono differire.
La prova automatica continua a registrare senza commissioni; i report stimano i costi come prima.
Il profilo è disponibile anche come scelta dedicata dal sito, mentre la griglia delle 1428 combinazioni resta invariata.
