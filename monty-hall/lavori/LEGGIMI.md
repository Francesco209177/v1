# Come sono fatti il teatro e i suoi dati

Il sito e' `index.html` + `stile.css` + `teatro.js`. `teatro.js` si costruisce dai file in `js/`:

    npm install
    npm run costruisci          # js/ -> teatro.js
    npm run chiavetta           # un solo file HTML che funziona senza internet

| File in js/ | Cosa fa |
|---|---|
| `regole.js` | le regole del gioco e le probabilita', le stesse di `monty.c` |
| `atti.js` | cosa succede in ogni parte: la partita nel teatro, poi su fondo semplice simulazione, albero, 50 e 50, conduttore a caso, cento porte, codice |
| `regia.js` | lega la telecamera allo scorrimento della pagina |
| `principale.js` | avvio, inquadrature, luci e suoni di ogni parte |
| `teatro.js`, `attori.js` | la scena in 3D |
| `motore.js`, `materiali.js`, `dati.js`, `moto.js`, `suono.js`, `pelo.js` | attrezzi |

I dati in `dati/` nascono dai programmi di questa cartella (Python 3 con numpy, scipy, pillow, shapely, fonttools, mapbox_earcut; Blender 4.5; gltf-transform):

    T=cartella_di_lavoro
    python3 lavori/ornati.py $T/ornati && python3 lavori/materiali.py $T/grezzi $T/ornati     # superfici
    python3 lavori/sala.py $T && python3 lavori/palco.py $T && python3 lavori/arredi.py $T    # forme
    blender -b -P lavori/cuoci.py -- $T/sala.npz luce $T/casa.npy 2048 72 casa                # luce (anche: scena; palco.npz con scena e nicchie)
    python3 lavori/luce.py dati/sala_casa.webp dati/scale.json casa $T/casa.npy               # mappa di luce per il sito
    python3 lavori/chiudi.py $T/sala.npz dati/sala.glb luce boccascena                        # modello compresso

Se si cambia `monty.c`: `python3 lavori/codice.py`, poi `npm run costruisci`.

Personaggi, premi e suoni hanno i loro programmi: `persone_*` (conduttore e pubblico), `premi_*` (capra e auto, tutto con `premi_tutto.sh`), `suoni.py` (le strisce in `dati/suoni/` e i tempi in `dati/suoni.json`). Da dove viene il materiale di partenza e' scritto nei file `dati/FONTI-*.txt`.

I tempi di `dati/suoni.json` cambiano a ogni rifacimento dei suoni: il sito li legge da li', non vanno copiati altrove.
