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

## Mettere una regola in REGOLE.md

```
bun ricerca/metti.ts nasdaq rottura-60 D insieme   # ingresso, uscita, modo (long, short, insieme)
bun ricerca/metti.ts nasdaq indietro               # rimette le regole di prima
```

Cambia solo la parte «Regole d'ingresso e d'uscita» del file delle regole: titoli, limiti e orari restano quelli.
Prima salva una copia delle regole che c'erano (in `~/.desk-trading/regole-di-prima/`), e non scrive niente se il desk
non capisce le regole nuove. Poi «bun run storico» le rigioca col desk vero.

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
