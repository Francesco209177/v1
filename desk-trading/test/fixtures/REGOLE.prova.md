# Regole finte, solo per i test

Titoli inventati e una regola scelta perché sia facile da far scattare a comando: non è una strategia.

## Titoli
- ALFA
- BETA

## Regole d'ingresso e d'uscita
### gradino
- ingresso: chiusura > prec(chiusura, 1) + 1
- uscita: chiusura < prezzo_ingresso - 5
- stop: chiusura - 2
- obiettivo: chiusura + 4

## Limiti
- capitale simulato: 10000
- costo massimo operazione: 100
- peso massimo posizione: 20%
- posizioni aperte: 2
- operazioni al giorno: 3
- perdita massima giorno: 150
- perdita massima settimana: 300
- silenzio massimo: 30 minuti

## Orari
- borsa: NYSE
- mio fuso: Europe/Rome
- note del mattino: 09:00
- apertura: 09:35
- chiusura: 15:45
