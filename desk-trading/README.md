# Desk di trading simulato

Un desk che gira su un computer sempre acceso (costruito e provato su Linux): guarda i prezzi al minuto dei titoli che scegli, applica le **tue** regole,
chiede un parere a Claude su ogni segnale, fa controllare tutto a del codice e ti manda la proposta su Telegram.
Niente viene registrato senza il tuo tocco, e tutto è un **portafoglio simulato**: qui non c'è nessun codice che parli
con un broker o con un conto.

| Pezzo | Chi è | Cosa fa |
|---|---|---|
| Analista | Claude, solo ricerca web | le note del mattino sui tuoi titoli |
| Tecnico | codice | barre a un minuto, regole di `REGOLE.md`, segnali |
| Gestore | Claude, senza strumenti | un parere: «proponi» o «scarta», col perché |
| Controllore | codice | i limiti di `REGOLE.md`: può solo rifiutare o ridurre |
| Esecutore | codice | prepara e registra nel portafoglio simulato |
| Io | Telegram | ✅ Procedi / ❌ Lascia stare: l'ultima parola |

Serve [Bun](https://bun.sh) (provato con la 1.4). Non ci sono dipendenze da installare.

## Preparare il PC (Linux)

Un passo alla volta: dopo aver installato Bun il terminale non lo conosce ancora, finché non rileggi `~/.bashrc`.

```sh
curl -fsSL https://bun.sh/install | bash          # Bun (gli serve «unzip»)
source ~/.bashrc                                   # oppure chiudi e riapri il terminale
bun --version                                      # deve rispondere con un numero
```

```sh
git clone https://github.com/Francesco209177/v1.git
cd v1 && git checkout claude/new-session-iqz96h && cd desk-trading
bun test                                           # deve finire tutto verde
```

Serve anche **Claude Code** installato e con l'accesso fatto col tuo abbonamento: nel terminale `claude --version` deve
rispondere. Il desk lo chiama da solo (`claude -p`) per l'analista e per il gestore.

## Cosa manca perché parta

Il desk non inventa niente al posto tuo. Finché queste tre cose non ci sono, `bun run desk` si ferma e dice cosa manca.

1. **`REGOLE.md`** — titoli, regole, limiti e orari li scrivi tu (formato qui sotto). Adesso contiene solo lo schema vuoto.
   `bun run regole` lo controlla senza accendere niente: se si legge, ripete in parole cosa ha capito il desk.
2. **La fonte dei prezzi** — `src/fonte.ts` è vuoto di proposito: va scelta da te, dopo averne letto le condizioni d'uso,
   e deve dare barre a un minuto con meno di 3 minuti di ritardo. Basta un oggetto con
   `barre(titolo, adesso)` che restituisce `{ t, o, h, l, c, v }` (`t` = inizio del minuto in millisecondi).
3. **Il bot di Telegram** — i passi sono nella sezione «Aprire Telegram» qui sotto.

`CONTRATTO.md` (l'Appendice A della guida) non è in questo repository: copialo a mano nella cartella del progetto.

## I comandi

```sh
bun test                                  # i 16 test del contratto + guasti + regole + sala
bun run regole                            # legge REGOLE.md: dice cosa ha capito, oppure tutto quello che non va
bun run replay --giorno AAAA-MM-GG        # rigioca una giornata salvata  [--utente approva|rifiuta|ignora] [--velocita N]
bun run addestramento                     # una settimana salvata, due volte: col gestore e con le regole da sole
                                          #   [--settimana AAAA-MM-GG (un lunedì)] [--finto (senza chiamare Claude)]
bun run web                               # la sala operativa: http://127.0.0.1:4173
bun run prova                             # la prova del canale Telegram, a desk spento  [--minuti N]
bun run desk                              # dal vivo, sul portafoglio simulato, in questo terminale (Ctrl-C per spegnere)
bun run accendi                           # dal vivo come servizio: parte ora e a ogni avvio del PC
bun run spegni                            # lo spegne e toglie l'avvio automatico
bun run stato                             # acceso o spento, e le ultime righe che ha scritto
```

- **Replay** e **addestramento** usano Telegram e utente finti, scrivono in `~/.desk-trading/replay/` e
  `~/.desk-trading/addestramento/` e non toccano mai i file del vivo. L'addestramento scrive le pagelle e gli appunti
  (`~/.desk-trading/diario/appunti.md`, al massimo dieci, ognuno con giornata e titolo).
- **Le barre salvate** stanno in `dati/barre/<lunedì della settimana>/<TITOLO>.json`
  (`{ "titolo": "...", "barre": [{ "t", "o", "h", "l", "c", "v" }] }`). Dal vivo il desk le salva da solo a fine giornata.
  Se per un titolo mancano, il replay non parte: con un buco darebbe numeri falsi.
- **Su Telegram**: `/stato`, `/stop` (niente operazioni nuove, proposte di chiusura), `/riprendi`, `/diario`,
  `/riproponi` (ricontrolla le proposte scadute sui prezzi di adesso), `/sblocca TITOLO` (dopo un esito incerto).

### Aprire Telegram

Il desk parla con te solo da un bot tuo, in una chat privata. Token e chat id stanno in
`~/.desk-trading/secrets.json` (permessi 600) e non compaiono mai in chat, nei messaggi, nel registro o a schermo.

1. Su Telegram scrivi a **@BotFather**, comando `/newbot`, e scegli nome e indirizzo del bot. Ti dà un **token**:
   non incollarlo in Claude Code né in nessuna chat, e non mandarne schermate.
2. Apri la chat col tuo bot e scrivigli un messaggio qualunque: così la chat esiste.
3. Copia il token: in BotFather scrivi `/token`, scegli il bot e clicca sul token nella risposta (lo copia intero).
4. Sul computer, nella cartella del progetto:

   ```sh
   bun run src/segreti.ts token
   ```

   Incolla (nel terminale: Ctrl+Shift+V) e premi Invio: mentre incolli non compare niente. Il comando chiede a
   Telegram se riconosce il token, lo scrive in `~/.desk-trading/secrets.json` con permessi 600 e salva anche la tua
   chat, prendendola dall'ultimo messaggio ricevuto dal bot: se non ce n'è nessuno te lo dice e aspetta un minuto che
   tu gliene scriva uno. Un token che Telegram non riconosce non viene salvato.
5. Prova il canale, anche prima di avere regole e prezzi:

   ```sh
   bun run prova                    # dura 10 minuti, o Ctrl-C
   ```

   Devi ricevere il messaggio d'apertura coi due tasti; `/stato` deve risponderti (e dirti cosa manca ancora al desk
   vero); toccando un tasto devi leggere quale è arrivato. Poi la prova al contrario: fai scrivere al bot da un altro
   account. Non deve ricevere nessuna risposta, e nel terminale compare solo «Ignorato qualcosa arrivato da un'altra chat».

Chi preferisce fare a mano: `bun run src/segreti.ts prepara` crea il file coi campi vuoti, il token va incollato con
un editor tra le virgolette di `telegram_token`, e `bun run src/segreti.ts chat` salva la chat.

Da sapere:

- **Solo chat privata**, non un gruppo: il desk accetta solo quello che arriva dalla tua chat privata col bot.
  La chat salvata è quella dell'ultimo messaggio ricevuto dal bot: fai il passo 4 subito dopo avergli scritto tu.
  Se il messaggio d'apertura della prova non ti arriva, la chat salvata non è la tua: riscrivi al bot e lancia
  `bun run src/segreti.ts chat`.
- **Un bot dedicato**, senza webhook e senza altri programmi che lo ascoltano: il desk usa il long polling
  (`getUpdates`) e un bot ha un solo ascoltatore alla volta. Per questo la prova si fa a desk spento.
- In prova gli altri comandi (`/stop`, `/riprendi`…) **non vengono eseguiti**, e la risposta lo dice.
- Se un token finisce per sbaglio in una chat, in una schermata o in un log: `/revoke` da BotFather, poi `/token`
  e di nuovo il passo 4 con quello nuovo.
- Se un comando dice che **Telegram non riconosce il token**, nel file c'è quello vecchio oppure è copiato a metà;
  se dice che il file dei segreti **si è rovinato**, è stato toccato male a mano. In tutti e due i casi basta rifare
  il passo 4: il file viene riscritto da capo.
- Quando il desk vero si accende (`bun run desk`) manda lui il suo messaggio d'apertura, con titoli e orari.

### Dal vivo: accendere, spegnere, vedere lo stato

`bun run accendi` scrive un servizio del tuo utente (`~/.config/systemd/user/desk-trading.service`), lo accende e lo fa
ripartire a ogni avvio. Se manca qualcosa (regole, segreti, fonte dei prezzi) il desk esce subito e il comando ti
mostra il perché. `bun run spegni` e `bun run stato` fanno il resto. Tutto resta sul portafoglio simulato.

- Il servizio parte quando entri col tuo utente. Per farlo partire all'accensione anche senza entrare:
  `loginctl enable-linger` (lo decidi tu: il desk non lo fa da solo).
- **Sospensione**: il desk chiede al sistema di non sospendersi solo negli orari di `REGOLE.md`, dalle note del mattino
  alla pagella della sera, e mai nei giorni di borsa chiusa. Non può però svegliare un PC già sospeso: la mattina
  deve essere acceso. Se il sistema rifiuta la richiesta, lo trovi scritto una volta in `bun run stato`.
- Dopo un riavvio non partono mai due desk, e un lucchetto rimasto dal giorno prima non blocca la partenza.
- Dove non c'è systemd: `bun run desk` in un terminale.

### La sala operativa

`bun run web` apre una pagina che **legge** registro, stato e barre e non scrive niente: non ha tasti che arrivino al
desk, risponde solo a richieste di lettura e solo a indirizzi della rete locale. Mostra il portafoglio simulato e il
risultato del giorno, le candele a un minuto del titolo a fuoco con ingressi, uscite, stop e obiettivo, i sei pezzi del
desk coi loro sì, no e veto, il telefono coi messaggi di Telegram e il nastro della giornata. Le giornate salvate si
rivedono a 60×, 300× o 900×. Dal vivo si aggiorna da sola ogni pochi secondi; se il desk è spento resta l'ultima
fotografia.

Di suo ascolta solo su questo computer (`127.0.0.1`). Per guardarla da un altro apparecchio della rete di casa:
`DESK_WEB_HOST=0.0.0.0 bun run web` — sapendo che così la vede chiunque sia su quella rete.

## Il formato di REGOLE.md

Quattro sezioni, tutte obbligatorie. Nessun valore ha un predefinito: se manca qualcosa il desk elenca tutto quello che
non va e non parte. Se una regola non si traduce in un calcolo preciso, si ferma e lo dice.

```markdown
## Titoli
- (un titolo per riga, oppure separati da virgola)

## Regole d'ingresso e d'uscita
### nome-della-regola
- ingresso: (una condizione: quando scatta il segnale)        obbligatoria
- uscita: (una condizione: quando propone di uscire)          facoltativa
- stop: (un prezzo)                                           obbligatorio
- obiettivo: (un prezzo)                                      facoltativo
- importo: (quanto investire: una cifra o una % del patrimonio) facoltativo

## Limiti
- capitale simulato: …
- costo massimo operazione: …      (quanto si perde se scatta lo stop: cifra o %)
- peso massimo posizione: …        (cifra o % del patrimonio)
- posizioni aperte: …
- operazioni al giorno: …          (si contano gli ingressi)
- perdita massima giorno: …         (cifra o % del patrimonio)
- perdita massima settimana: …     (cifra o % del patrimonio)
- silenzio massimo: … minuti       (se non rispondo per così tanto, il desk va in pausa)

## Orari
- borsa: NYSE | MILANO | XETRA | CONTINUA
- fuso: …                          (serve solo con CONTINUA)
- mio fuso: …                      (facoltativo, es. Europe/Rome: i messaggi mostrano anche la mia ora; senza, vale quello del computer)
- note del mattino: HH:MM          (facoltativa)
- apertura: HH:MM                  (ora della borsa: da quando può proporre)
- chiusura: HH:MM                  (ora della borsa: da qui propone di chiudere tutto)
```

Il vocabolario delle condizioni e dei prezzi (tutto calcolato sulle barre a un minuto già chiuse):

- **Serie**: `apertura`, `massimo`, `minimo`, `chiusura`, `volume`
- **Giornata**: `apertura_giorno`, `massimo_giorno`, `minimo_giorno`, `chiusura_ieri`, `minuti_da_apertura`, `vwap`
- **Posizione** (solo in `uscita`): `prezzo_ingresso`, `minuti_in_posizione`, `massimo_da_ingresso`
- **Funzioni**: `media(serie, n)`, `ema(serie, n)`, `rsi(serie, n)`, `atr(n)`, `piu_alto(serie, n)`, `piu_basso(serie, n)`,
  `prec(serie, n)`, `incrocia_sopra(a, b)`, `incrocia_sotto(a, b)`, `ass(x)`, `massimo_primi(n)`, `minimo_primi(n)`
- **Operatori**: `+ - * /`, `> >= < <= == !=`, `e`, `o`, `non`; `2%` vale `0.02`; nei calcoli i decimali si scrivono col punto

Finché non ci sono abbastanza minuti per calcolare una regola, quella regola non dà segnali.

## Dove stanno le cose

| Cosa | Dove |
|---|---|
| codice, `REGOLE.md`, `CONTRATTO.md` | questa cartella |
| segreti | `~/.desk-trading/secrets.json` (600) |
| portafoglio simulato e stato | `~/.desk-trading/simulato.json`, `stato.json` |
| registro degli eventi | `~/.desk-trading/eventi/AAAA-MM-GG.jsonl` (una riga per evento: `ts, ruolo, tipo, titolo, testo, dati`) |
| pagelle e appunti | `~/.desk-trading/diario/` |
| barre salvate | `dati/barre/` (fuori da git) |

Variabili d'ambiente: `DESK_HOME` (al posto di `~/.desk-trading`), `DESK_REGOLE`, `DESK_DATI`, `DESK_MODELLO` (il modello
per `claude -p`), `DESK_TEMPO_GESTORE_SEC` (60), `DESK_WEB_HOST`, `DESK_WEB_PORT`.

## Le garanzie, e dove sono nel codice

- **Nessuna registrazione senza tocco**: `registra` accetta solo una prova di tocco arrivata da Telegram dopo la
  preparazione e non scaduta (10 minuti). Nel codice c'è una sola riga che la chiama.
- **Mai due volte la stessa operazione**: l'identificativo nasce da giorno, minuto, titolo, lato e regola; il registro
  delle intenzioni si scrive prima di registrare, e al riavvio il desk rilegge il portafoglio invece di riprovare.
- **Esito incerto**: nessun secondo tentativo, allarme, titolo bloccato finché non scrivi `/sblocca`.
- **Il controllore è codice**: titoli fuori elenco, limiti, tetto del giorno, budget (perdite già fatte + rischio delle
  posizioni aperte + nuova operazione), prezzi fermi da più di 3 minuti, minuti sospetti.
- **Se Telegram non risponde** non si preparano operazioni nuove; le posizioni aperte restano sorvegliate e, quando torna,
  il desk dice quanti messaggi non ti sono arrivati.
- **Ogni messaggio** porta l'identificativo del giro, l'ora e la parola SIMULAZIONE. I segreti non finiscono mai nel
  registro, nei messaggi o a schermo.

## Scelte fatte dove il contratto non dice, e limiti che conosco

- Solo acquisti e poi vendite (niente vendite allo scoperto), una posizione per titolo, ingressi sul fronte del segnale
  (la regola deve passare da falsa a vera).
- Le uscite (stop, obiettivo, regola, chiusura, emergenza) non passano dal gestore, ma hanno comunque bisogno del tocco.
  Una chiusura rifiutata non viene riproposta lo stesso giorno per lo stesso motivo; stop e obiettivo restano sorvegliati.
- Il portafoglio simulato registra al prezzo della proposta: niente spread, niente commissioni, niente scostamenti.
  È il limite più grosso: i risultati simulati sono migliori di quelli che si avrebbero davvero.
- **Minuto sospetto**: una barra il cui prezzo sta a più del 3% dalla mediana delle ultime dieci chiusure del giorno.
  La soglia è una scelta mia (`SCARTO_SOSPETTO` in `src/prezzi.ts`): un movimento vero e molto rapido viene trattato
  come sospetto per qualche minuto, cioè niente segnali e niente uscite finché i prezzi non si assestano.
- Calendario delle borse calcolato per regola (festività fisse e mobili); le sedute ridotte del NYSE sono trattate come
  chiuse; chiusure straordinarie non previste.
- Dopo la pagella della sera il desk smette di chiedere prezzi fino all'apertura successiva.
- La prova del canale (`bun run prova`) è una mia lettura di «avvia il desk in modalità prova» della guida: prova
  Telegram da solo, senza regole e senza prezzi, così si può fare subito.
- Non provati qui, perché servono il tuo computer e i tuoi servizi: Telegram vero, la fonte dei prezzi e l'analista con
  la ricerca web. Del servizio di systemd ho potuto far validare il file e provare i comandi con un sistema finto, non
  accenderlo davvero; il blocco della sospensione è provato solo nella logica. La chiamata al gestore con `claude -p` è stata provata una volta, con dati
  inventati.

Uno strumento per fare pratica: non è consulenza finanziaria e i risultati di una simulazione non dicono niente su
quelli futuri.
