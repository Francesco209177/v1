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
2. prova le **candidate** di `candidate.ts`: 17 modi di entrare (ognuno long e short) per 7 modi di uscire;
3. sceglie le migliori guardando **solo la prima parte** delle giornate (il 70%) e mostra come sono andate nella
   **seconda parte**, che non è servita a sceglierle. Qui i conti sono al netto di una stima minima dei costi veri
   (lo 0,1% dell'importo a operazione);
4. scrive un **verdetto** con una regola fissata prima di guardare i numeri: tra le prime cinque della prima parte,
   la prima che resta positiva e solida anche nella seconda e che batte le regole di adesso. Se non ce n'è, lo dice.

Le formule le calcola il valutatore del desk (`src/espressioni.ts`) e ingressi, uscite e limiti seguono le stesse mosse
del desk. Il testo finisce anche in `~/.desk-trading/studio.txt` (`~/.desk-trading-nasdaq/studio.txt` per il Nasdaq).

Più regole si provano, più è facile che una sembri buona per caso: per questo c'è la seconda parte, e per questo il
verdetto può essere «nessuna». È sempre una SIMULAZIONE sul passato: non dice come andrà domani.

## Mettere una regola in REGOLE.md

```
bun ricerca/metti.ts nasdaq rottura-60 D insieme   # ingresso, uscita, modo (long, short, insieme)
bun ricerca/metti.ts nasdaq indietro               # rimette le regole di prima
```

Cambia solo la parte «Regole d'ingresso e d'uscita» del file delle regole: titoli, limiti e orari restano quelli.
Prima salva una copia delle regole che c'erano (in `~/.desk-trading/regole-di-prima/`), e non scrive niente se il desk
non capisce le regole nuove. Poi «bun run storico» le rigioca col desk vero.
