# Il gioco di Monty Hall

Tre porte, un'auto, due capre: conviene cambiare porta?

In cima al sito c'è un teatro in 3D dove si gioca una partita. Sotto c'è la spiegazione, divisa in due parti:

- **Parte matematica**: l'albero, i due modi per calcolare la probabilità di vincere cambiando, il "50 e 50", il conduttore che apre a caso, la formula con N porte e k aperte.
- **Parte informatica**: la simulazione di migliaia di partite e il programma in C, eseguito riga per riga.

## I risultati

| Porte | Ne apre | Se resti | Se cambi |
|---|---|---|---|
| 3 | 1 | 1/3 | 2/3 |
| 100 | 98 | 1/100 | 99/100 |
| N | k | 1/N | (N − 1)/N · 1/(N − 1 − k) |

Se il conduttore apre a caso e trova una capra, con tre porte cambiare o restare vale 1/2.

## Il programma in C

    gcc monty.c -o monty
    ./monty

Dal menu si può giocare, simulare le partite che si vuole, oppure stampare la tabella che confronta le frequenze con le probabilità calcolate.

## Aprire il sito sul proprio computer

I browser non caricano i modelli 3D da un file aperto con doppio clic: serve un piccolo server.

    python3 -m http.server

e poi si apre http://localhost:8000.

## Come è fatto

| | |
|---|---|
| `index.html`, `stile.css` | la pagina |
| `js/` | il codice del sito; `teatro.js` si costruisce da qui |
| `dati/` | modelli, luci, suoni e le loro fonti |
| `lavori/` | i programmi che hanno creato modelli, luci e suoni ([spiegazione](lavori/LEGGIMI.md)) |
| `monty.c` | il programma |

Le fonti di modelli, suoni, immagini e caratteri sono in fondo al sito e, con tutti i dettagli, nei file `dati/FONTI-*.txt` e `lib/LICENZE.txt`.
