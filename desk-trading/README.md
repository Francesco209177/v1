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

## Su un altro PC, Windows compreso

Per fare le analisi da un'altra postazione. **I mercati si accendono su un PC solo**, quello dei desk: il bot di Telegram ha un solo ascoltatore, le richieste alla fonte sono contate (due
PC le finiscono), e i conti finti diventerebbero due.

Su Windows non serve Ubuntu né essere amministratori: tutto sta nella cartella dell'utente. In PowerShell, uno alla volta (il primo, rilanciato, aggiorna il codice):

```powershell
irm https://raw.githubusercontent.com/Francesco209177/v1/claude/new-session-iqz96h/desk-trading/pacchetti/windows.ps1 | iex
Get-Clipboard | desk chiave      # la chiave dei prezzi, dopo averla copiata dalla pagina di EODHD: non compare
desk                             # l'elenco delle analisi
desk motori
```

I dati si portano con una chiavetta. Chiavi, token e link non si copiano mai:

```sh
bash pacchetti/copia.sh fai /media/$USER/CHIAVETTA     # sul PC dei desk
desk dati CARTELLA                                     # su Windows; su Linux «bash pacchetti/copia.sh rimetti CARTELLA». Sul PC dei desk si rifiuta
```

Una prova automatica (`.github/workflows/desk-windows.yml`) lo installa su un Windows vero e fa girare le analisi con prezzi inventati.

## Cosa manca perché parta

Il desk non inventa niente al posto tuo. Finché queste tre cose non ci sono, `bun run desk` si ferma e dice cosa manca.

1. **`REGOLE.md`** — titoli, regole, limiti e orari li scrivi tu (formato qui sotto). Adesso contiene solo lo schema vuoto.
   `bun run regole` lo controlla senza accendere niente: se si legge, ripete in parole cosa ha capito il desk.
2. **La fonte dei prezzi** — la indichi tu con `bun run fonte`, dopo averne letto le condizioni d'uso: finché non lo
   fai il desk dal vivo non parte. I passi sono nella sezione «La fonte dei prezzi» qui sotto.
3. **Il bot di Telegram** — i passi sono nella sezione «Aprire Telegram» qui sotto.

`CONTRATTO.md` (l'Appendice A della guida) non è in questo repository: copialo a mano nella cartella del progetto.

## I comandi

```sh
bun test                                  # i 16 test del contratto + guasti + regole + fonte + sala + giornate in fila
bun run regole                            # legge REGOLE.md: dice cosa ha capito, oppure tutto quello che non va
bun run fonte                             # quale fonte dei prezzi è indicata, e se i suoi prezzi arrivano in tempo
bun run scarica                           # le settimane passate, dalla fonte, in dati/barre  [--settimana AAAA-MM-GG] [--forza]
bun run replay --giorno AAAA-MM-GG        # rigioca una giornata salvata  [--utente approva|rifiuta|ignora] [--velocita N]
bun run storico                           # tutte le giornate salvate, in fila sullo stesso portafoglio: una tabella di
                                          #   com'è andata e il foglio Excel con tutte le operazioni
                                          #   [--da AAAA-MM-GG] [--a AAAA-MM-GG] [--senza-telegram]
bun run sera                              # a borsa chiusa: scarica la seduta, la rigioca sul portafoglio delle sere prima
                                          #   e manda la pagella su Telegram  [--dal AAAA-MM-GG] [--da-capo]
                                          #   [--senza-scaricare] [--senza-telegram]
bun run addestramento                     # una settimana salvata, due volte: col gestore e con le regole da sole
                                          #   [--settimana AAAA-MM-GG (un lunedì)] [--finto (senza chiamare Claude)]
bun run web                               # la sala operativa: http://127.0.0.1:4173 (Nasdaq: bun run nasdaq web, porta 4174)
bun run piattaforma                       # Milano e Nasdaq insieme, in diretta: http://127.0.0.1:4180
bun run indici                            # gli indici del mondo per la piattaforma (il menu lo accende da solo)
bun run prova                             # la prova del canale Telegram, a desk spento  [--minuti N]
bun run dimostrazione                     # una giornata finta di dieci minuti sul mio Telegram: prezzi e orario inventati,
                                          #   portafoglio di prova. Per capire come funziona, anche senza fonte dei prezzi
bun run automatico                        # prova automatica: prezzi veri di oggi, portafoglio di prova, e ogni proposta
                                          #   approvata da un utente finto. Su Telegram: i fatti, un riepilogo a ogni ora,
                                          #   la pagella  [--senza-gestore] [--da-capo]
bun run desk                              # dal vivo, sul portafoglio simulato, in questo terminale (Ctrl-C per spegnere)
bun run accendi                           # dal vivo come servizio: parte ora e a ogni avvio del PC
bun run spegni                            # lo spegne e toglie l'avvio automatico
bun run stato                             # acceso o spento, e le ultime righe che ha scritto
bun run prove accendi                     # le due prove automatiche (Milano e Nasdaq) come servizi: partono ora e a ogni
                                          #   avvio del PC, e da sole ogni giorno di borsa. Anche: spegni, stato, riavvia
bun run sito accendi                      # il sito dei risultati, da guardare fuori casa: si apre col link che manda
                                          #   il bot del sito (/codice su Telegram, /email per email; vale cinque ore); i suoi
                                          #   tasti chiudono posizioni e cambiano strategia passando dal tuo Telegram.
                                          #   Ogni sera il suo bot manda il report di fine giornata.
                                          #   Prima, una volta: sito github, sito bot (facoltativo: sito email)
bun run report [milano|nasdaq] [giorni]   # il report di fine giornata a mano: l'ultima seduta finita, o quei giorni
                                          #   (AAAA-MM-GG). Con il sito acceso si fa da solo, ogni sera
bun run tokyo <comando>                   # lo stesso comando (regole, fonte, scarica, replay, addestramento, web, desk)
                                          #   sui file del desk di Tokyo, separati da quelli del desk di sempre
bun run nasdaq <comando>                  # il desk del Nasdaq, con un bot di Telegram suo: token, chat, prova, regole,
                                          #   fonte, scarica, automatico, sera, storico, replay, addestramento, web, desk
```

- **Dimostrazione**: serve a vedere il desk al lavoro prima di avere una fonte dei prezzi. Gira il desk vero, con le
  regole di `REGOLE.md` e il bot Telegram vero, ma i prezzi li scrive un copione e l'orologio è finto (una mattina
  dell'ultima seduta già finita, al passo di un minuto vero al minuto). Tre titoli, una storia alla volta: il primo fa
  un gradino in su, arriva la proposta di acquisto e, dopo che l'ho comprato, sale fino all'obiettivo; il secondo dopo
  l'acquisto scende fino allo stop; il terzo si può comprare o lasciar stare. Poi l'orologio salta all'ora di chiusura:
  il desk propone di chiudere quello che è rimasto aperto e manda la pagella. I prezzi seguono quello che faccio io, e
  se non rispondo le proposte scadono come sempre. Ogni messaggio comincia con «🎭 DIMOSTRAZIONE · prezzi e orario
  inventati»; il parere del gestore è finto (non chiama Claude); il portafoglio è in
  `~/.desk-trading/replay/dimostrazione/` e si svuota a ogni partenza, le proposte partono da `P-90001` così un loro
  tasto toccato più tardi non trova niente nel desk vero, e in `dati/barre` non si scrive niente. Si fa a desk spento
  (`bun run spegni`): il bot ha un solo ascoltatore alla volta. I messaggi arrivati al bot prima della partenza
  vengono saltati. **Il risultato della pagella della dimostrazione non dice niente su come va la regola**: i prezzi
  sono inventati apposta per far vedere un guadagno e una perdita. Se le regole di `REGOLE.md` non scattano con un
  gradino in su fino al 2,5% su un titolo fermo, il comando lo dice e non parte.
- **Prova automatica**: è il replay fatto in diretta. Gira il desk vero sui prezzi veri di oggi (la fonte scelta con
  `bun run fonte`), ma al posto mio c'è un utente finto che tocca «Procedi» su ogni proposta, subito. Nel desk non
  cambia niente: senza un tocco non si registra niente, solo che qui il tocco è finto, come nel replay; per questo il
  portafoglio è un altro (`~/.desk-trading/replay/automatica/`, proposte da `P-50001`) e quello del desk non viene
  mai toccato. Il portafoglio di prova continua da un giorno all'altro (`--da-capo` lo azzera). Sul Telegram vero
  arriva una copia di quello che il desk dice (proposta e registrazione, allarmi, pagella), senza tasti, più un
  riepilogo a ogni ora intera — per prima cosa se oggi si è guadagnato o perso — e il conto finale alla chiusura; ogni
  messaggio comincia con «🤖 PROVA AUTOMATICA · approvo tutto da solo, tu non devi toccare niente». Con tanti titoli
  gli allarmi «prezzo fermo» e «giornata a metà» non arrivano uno per uno: finiscono in due righe del riepilogo
  dell'ora, titolo per titolo. Alla chiusura, con la pagella, arriva il foglio Excel con tutte le operazioni della
  prova (resta anche in `dati/prova-automatica.xlsx`). Comandi: `/stato`, `/excel` (il foglio adesso) e `/stop`. All'avvio
  prova se Claude Code risponde: se sì ogni segnale passa dal parere del gestore, se no valgono le regole da sole e lo
  dice (`--senza-gestore` le sceglie apposta). **Se i prezzi arrivano in ritardo** (più di due minuti e mezzo, fino a
  45) lavora in differita: l'orologio del desk resta indietro di quel tanto, lo dice, e le ore dei messaggi sono
  quelle della borsa; il limite dei 3 minuti del contratto resta com'è, si misura sull'orologio spostato. Una fonte
  così va bene per questa prova, non per il desk vero. Se i prezzi di oggi non arrivano proprio lo dice e resta la
  strada di `bun run sera`. **Se della seduta di ieri la fonte non ha i minuti**, come «chiusura di ieri» usa la
  chiusura ufficiale di quel giorno (un prezzo vero, uno solo: resta in memoria, non finisce in `dati/barre`) e lo
  scrive all'avvio. Per Milano EODHD non ha né i minuti passati né la chiusura ufficiale: lì `bun run scarica` (e
  l'avvio della prova) salvano gli ultimi minuti dell'ultima seduta, che la fonte dà ancora dal vivo, e bastano per
  la «chiusura di ieri». Si fa a desk spento e si lascia aperto il terminale: Ctrl-C la ferma.
- **Replay** e **addestramento** usano Telegram e utente finti, scrivono in `~/.desk-trading/replay/` e
  `~/.desk-trading/addestramento/` e non toccano mai i file del vivo. L'addestramento scrive le pagelle e gli appunti
  (`~/.desk-trading/diario/appunti.md`, al massimo dieci, ognuno con giornata e titolo).
- **Storico** rigioca ogni seduta finita di cui ci sono le barre di tutti i titoli, dalla più vecchia, e ogni giornata
  parte dal portafoglio lasciato da quella prima. La prima riga del riepilogo dice se in tutto si è guadagnato o perso, e
  quanto. La tabella finisce anche in `dati/storico.csv` (si apre con LibreOffice o Excel). È la regola da sola: ogni
  proposta approvata in automatico, il gestore non scarta niente, niente commissioni. Ci mette qualche secondo a
  giornata con pochi titoli, circa mezz'ora con cento titoli e quattro mesi di giornate: prima di partire lo dice.
- **Il foglio Excel** (`dati/storico.xlsx`; sul desk del Nasdaq `dati/storico-nasdaq.xlsx`) lo scrive lo storico
  alla fine, e se il bot è configurato lo manda anche su Telegram (`--senza-telegram` per non mandarlo). Dentro:
  «In breve» (guadagnato o perso, e i conti, con long e short contati anche separati), «Operazioni» (un'operazione per
  riga, dall'entrata all'uscita: se era long o short, ore, prezzi, pezzi, risultato, come è uscita), «Giorno per
  giorno», «Per titolo» e «Come leggere». È un `.xlsx` scritto dal
  programma senza librerie (`src/xlsx.ts`); i totali sono formule, col valore già calcolato accanto. Resta sul mio
  computer: `dati/*.xlsx` non entra in git.
- **Sera** è il desk per chi di giorno non può guardare il telefono. Va lanciata a borsa chiusa (la fonte chiude la
  giornata due o tre ore dopo la fine della seduta): scarica le barre che mancano, rigioca la seduta e manda la pagella su
  Telegram. Il suo portafoglio (`~/.desk-trading/replay/sera/`) continua da una sera all'altra e non è quello del vivo.
  La stessa seduta non si rigioca due volte; se salto una sera, la volta dopo recupera in ordine quelle rimaste indietro.
  La prima volta parte dall'ultima seduta finita, oppure dal giorno indicato con `--dal`; `--da-capo` butta il
  portafoglio delle sere e ricomincia. Come nello storico, ogni proposta è approvata in automatico: dice cosa avrebbe
  fatto la regola, non cosa avrei deciso io.
- **Le barre salvate** stanno in `dati/barre/<lunedì della settimana>/<TITOLO>.json`
  (`{ "titolo": "...", "barre": [{ "t", "o", "h", "l", "c", "v" }] }`). Dal vivo il desk le salva da solo a fine giornata.
  Se per un titolo mancano, il replay non parte: con un buco darebbe numeri falsi.
- **Su Telegram**: `/stato`, `/stop` (niente operazioni nuove, proposte di chiusura), `/riprendi`, `/diario`,
  `/riproponi` (ricontrolla le proposte scadute sui prezzi di adesso), `/sblocca TITOLO` (dopo un esito incerto).

### La fonte dei prezzi

Il desk ha bisogno di barre da un minuto che arrivino con meno di 3 minuti di ritardo, da una fonte le cui condizioni
permettano a un programma di leggerle. Molte fonti gratuite non vanno bene per una delle due ragioni: i prezzi di Borsa
Italiana arrivano di solito con 15–20 minuti di ritardo, e le condizioni di diversi siti vietano l'accesso automatico.
La fonte quindi non è scelta nel codice: la indichi tu.

Quella che il desk sa leggere oggi è **EODHD**, un fornitore a pagamento che prende i prezzi europei da Cboe Europe
(Milano compresa) e li dà al minuto in tempo reale.

1. `bun run fonte eodhd` — dice cosa c'è da sapere e dove leggere condizioni e listino. Non cambia niente.
2. Se ti va bene: ti iscrivi sul loro sito al piano che comprende i prezzi in tempo reale e quelli «intraday», e dalla
   tua pagina personale copi la chiave («API token»). **Mai in chat**: è un segreto come il token del bot.
3. `bun run fonte eodhd --ho-letto` — chiede la chiave senza mostrarla, la prova e la salva in
   `~/.desk-trading/secrets.json`. Una chiave che la fonte rifiuta non viene salvata.
4. `bun run fonte` — a borsa aperta, chiede gli ultimi prezzi dei titoli di `REGOLE.md` e dice per ognuno se è fresco
   (✅) o troppo vecchio (✋). È lo stesso metro del desk: con un prezzo fermo da più di 3 minuti non dà segnali.
5. `bun run scarica` — mette in `dati/barre` le settimane passate, per replay e addestramento. Una settimana già salvata
   non si riscarica, tranne con `--forza`. Se la fonte non ha le barre al minuto di un titolo lo dice: in quel caso le
   giornate si accumulano una al giorno, salvate dal desk dal vivo.

In `REGOLE.md` i titoli vanno scritti con le sigle della fonte: per EODHD il codice di Borsa Italiana più `.MI`
(`ENI.MI`, `ENEL.MI`, `ISP.MI`). `bun run fonte togli` toglie la fonte e la sua chiave.

**La storia la tiene il desk.** Dal vivo la fonte dà solo le ultime due ore circa. Davanti a quelle il desk attacca le
giornate salvate in `dati/barre` e i minuti di oggi che ha già visto, ma solo se combaciano:

- se la seduta di ieri non è salvata, all'accensione la chiede alla fonte; se non arriva, quella più vecchia **non**
  prende il suo posto: le regole che guardano a ieri (`chiusura_ieri`) restano mute, e il terminale lo dice;
- se oggi i prezzi non partono dall'apertura (desk acceso più di due ore dopo) o hanno un vuoto di oltre mezz'ora, su
  quel titolo per oggi non propone ingressi e te lo scrive una volta su Telegram; le posizioni aperte restano
  sorvegliate.

Per questo conviene accenderlo prima dell'apertura (`bun run accendi` lo fa partire a ogni avvio del PC).

Per aggiungere un'altra fonte basta un oggetto con `barre(titolo, adesso)` e `storico(titolo, da, a)` che restituiscono
`{ t, o, h, l, c, v }` (`t` = inizio del minuto in millisecondi), aggiunto all'elenco in `src/fonte.ts`.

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

### Le due prove automatiche da sole

`bun run prove accendi` fa per le prove automatiche quello che `bun run accendi` fa per il desk dal vivo: scrive due
servizi del tuo utente (`desk-prova-milano.service` e `desk-prova-nasdaq.service`), li accende e li fa ripartire a ogni
avvio del PC. Non serve più lanciare `bun run automatico` alle 8:55 e `bun run nasdaq automatico` alle 15:25: le prove
restano accese tra un giorno e l'altro e guardano ogni seduta dall'apertura.

- `bun run prove stato` dice di ciascuna se è accesa e mostra le ultime righe; `bun run prove spegni` le spegne e toglie
  l'avvio automatico.
- **Dopo un `git pull`** le prove accese continuano col codice di prima: `bun run prove riavvia` le fa ripartire col nuovo.
- Se all'avvio manca qualcosa (la rete, le regole) la prova riprova da sola ogni due minuti, senza arrendersi.
- Se una prova è già accesa in un terminale, `accendi` lo dice: il servizio la prende in mano quando chiudi il terminale
  (Ctrl-C).
- La prova di Milano usa lo stesso bot del desk dal vivo: se il desk dal vivo è acceso come servizio (`bun run accendi`),
  quella di Milano non si accende e il comando lo spiega. Quella del Nasdaq ha il suo bot e parte comunque.
- Valgono le stesse note del desk dal vivo: `loginctl enable-linger` per partire senza entrare, e il PC acceso la
  mattina.

### Il sito dei risultati

Una pagina su GitHub coi risultati delle due prove, da guardare fuori casa o da girare a chi vuoi. Il PC la aggiorna
ogni due minuti; sopra ci sono solo i conti (risultato, posizioni aperte, operazioni, ultime giornate con la strategia
di ogni giorno, la linea del patrimonio di tutta la prova, il report di fine giornata, e i giorni passati da sfogliare)
e le regole delle prove, **cifrati**: le candele e i prezzi della fonte restano sul PC. Sul telefono i desk stanno uno
sotto l'altro, sul PC affiancati. Nessun conto vero: solo i portafogli di prova.

**Le schermate del sito** (binario di icone; tasti tra parentesi): **Oggi** (O), **Topologia** (T), **Giornate** (G),
**Azioni** (A), **Strategia** (S) e **Mondo** (W), più M e N per un desk solo: le stesse della piattaforma del PC di prima.
«Oggi» è come il Terminale (Milano e Nasdaq ai lati, in mezzo le ore, il mappamondo, le sedute e le borse; per ogni desk
sei cifre, «Titoli in diretta» e «Ordini di oggi»), «Giornate» ha in fondo lo Storico delle operazioni, «Strategia» lo
Strategy Lab; in basso scorre il nastro degli indici e dei titoli. Sul sito indici e titoli sono solo in percentuale: i
loro valori sono prezzi della fonte e si vedono solo sul PC. Azioni è come sulla piattaforma di prima: un desk alla volta (Milano |
Nasdaq) e un giorno alla volta (‹ ›, gli ultimi 20); in alto cinque riquadri (il desk, la giornata, le ultime 5
giornate, da quando ci sono queste regole, le mosse grandi non prese); a sinistra le entrate e le mosse non prese (oltre
±1,5%) col loro perché; a destra l'operazione scelta col grafico (quando ha deciso, dentro la posizione, entrata,
uscita, stop, obiettivo, la prima mezz'ora) e sotto i passi. **Sul PC** il grafico ha le candele (Candele, Linea, Area;
da 1 minuto a 1 ora) e i passi hanno i testi del registro, presi da `/api/azioni` sullo stesso computer. Il grafico si
muove: − e + per ingrandire (il + va sull'entrata del desk), ‹ › o trascinando per andare avanti e indietro, «Tutta» (o
doppio clic) per tornare alla giornata intera, «Schermo intero» (Esc per uscire). **Col touchpad**: due dita su e giù (o
il pizzico) ingrandiscono e rimpiccioliscono dove sta il puntatore, di lato spostano; con la rotella è uguale. A giornata
intera, rimpicciolendo ancora scorre la pagina. Da tastiera le frecce, + − e 0. **Sul sito**
le candele non ci sono (sono prezzi della fonte): il grafico ha solo le ore e i prezzi delle operazioni del desk, e dei
passi solo chi e quando.

Su ogni candela c'è **quanto ha chiuso sopra o sotto quella prima**: al centro del corpo se ci sta, se no sopra le verdi e sotto le
rosse; niente se fa 0,00%. Quando le candele sono tante restano solo i movimenti più grandi: per le altre basta passarci sopra col
mouse, oppure ingrandire.

**Come app sul telefono.** Dal browser del telefono, sul sito: «Aggiungi a schermata Home» (Safari: tasto Condividi;
Chrome: menu ⋮). Si apre a tutto schermo con la sua icona. Il link scade lo stesso dopo cinque ore: quando è scaduto, la
pagina ha il tasto «Chiedi un link nuovo su Telegram», che apre il bot del sito; il link nuovo lo tocchi da lì.

**Come si entra.** Niente password fissa: chiedi un link nuovo al bot del sito su Telegram. Con `/codice` te lo manda
lì, in chat; con `/email` lo manda all'indirizzo che hai preparato (vedi sotto), e su Telegram arriva solo la conferma.
Ogni link vale **cinque ore**, non di più (anche quelli chiesti prima di questa versione). Il codice è di 22 caratteri a
caso, ogni volta diverso: indovinarlo non si può. Sta nel link dopo il `#`, una parte che il browser non manda mai a
GitHub. Dopo l'ora scritta il link muore: chi l'aveva non legge più niente di quello che si pubblica dopo. `/basta`
chiude subito tutti i link; `/stato` dice cosa è aperto. Il bot risponde solo alla tua chat.

**I tasti: chiudere e cambiare strategia.** Il sito da sé non manda niente a nessuno. I suoi tasti aprono il **tuo**
Telegram sul bot del sito; tocchi «Avvia» e la richiesta arriva al bot, che accetta solo la tua chat (a chi apre un
link girato i tasti non servono a niente).

- **Chiudi** accanto a una posizione, o **Chiudi tutte**: solo sulla giornata di oggi, a borsa aperta. Come il tasto
  della piattaforma: il desk prende la richiesta al suo minuto e propone di chiudere, coi controlli di sempre (nella
  prova automatica l'utente finto approva da solo). Se in tre minuti il desk non l'ha presa, il bot te lo dice. Il
  tasto di una posizione sola lo conosce solo il programma nuovo: dopo il `git pull`, `bun run prove riavvia`.
- **Cambia strategia**: le stesse voci di `bun ricerca/metti.ts` (un ingresso, un'uscita, un verso), niente da scrivere
  a mano. Cambia solo la parte «Regole d'ingresso e d'uscita» di `REGOLE.md` (o di `REGOLE.nasdaq.md`); titoli, limiti
  e orari restano, e prima si salva una copia in `regole-di-prima`. Il desk legge le regole quando parte: il cambio si
  mette solo fuori dall'orario del desk (prima dell'apertura, dopo la pagella, o a borsa chiusa) e poi la prova di quel
  desk riparte da sola. Chiesto a borsa aperta resta **in attesa** fino alla sera, e dal sito lo puoi annullare.
  **Rimetti una copia salvata**: nel pannello della strategia c'è l'elenco delle copie (una a ogni cambio, le ultime
  dodici), ognuna con la strategia che c'era dentro e fino a quando è stata in uso. Se ne sceglie una e si rimette
  intera (anche titoli, limiti e orari di allora); prima si salva quella di adesso, quindi si torna sempre indietro.
  Vale la stessa regola dell'orario. Il desk dal vivo, o una prova accesa in un terminale, non si tocca: prende le
  regole nuove quando lo riaccendi.
- **Excel**, accanto alle ultime giornate (o `/excel` al bot del sito): il bot ti manda su Telegram il foglio con tutte
  le operazioni della prova, lo stesso di `/excel` della prova. Lo legge e basta: il portafoglio non si tocca.

**Cosa scrive il bot da solo.** Solo tre cose: il report di fine giornata (sotto); un avviso se a borsa aperta, nelle
ore del desk, una prova è spenta, ferma o senza regole da cinque minuti (con i comandi per vedere e riaccendere), e un
messaggio quando riparte; e se il sito non riesce più ad aggiornarsi. «/stop» e la pausa li hai chiesti tu: per quelli
non scrive.

**La strategia di ogni giorno.** Mentre il desk lavora, il sito si segna quale strategia c'è nel file delle regole (le
regole si cambiano solo fuori orario, quindi è quella del giorno) e la scrive sotto ogni giornata. Comincia dal giorno
in cui accendi questa versione del sito: i giorni di prima restano senza.

Cosa il sito non può promettere: chi ha aperto un link ha visto quello che c'era, e può averlo salvato. Un link girato
a qualcuno vale anche per lui, fino alla sua ora. E il PC dev'essere acceso: è lui che pubblica e che risponde al bot.

**Da preparare una volta sola.**

1. Su GitHub crea un repository nuovo, **pubblico** (i dati sopra sono cifrati; da un repository privato la pagina non
   li legge), con un README. Il nome lo scegli tu.
2. Fai un token solo per lui: GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens →
   Generate new token. In «Repository access» scegli *Only select repositories* e quel repository; in «Permissions»
   metti *Contents: Read and write*. Nient'altro.
3. `bun run sito github nome-utente/nome-repository`: incolli il token (non compare) e il programma mette la pagina sul
   repository. Il token sta in `~/.desk-trading-sito/segreti.json`, leggibile solo da te.
4. Nel repository: Settings → Pages → *Deploy from a branch*, ramo `main`, cartella `/ (root)`, Save. Dopo un paio di
   minuti la pagina è su `https://nome-utente.github.io/nome-repository/`.
5. Un bot nuovo, solo per il sito: da BotFather `/newbot`. Poi `bun run sito bot`, incolli il suo token e gli scrivi
   `/start` da Telegram. (Non si usa il bot di Milano: lì `/stop` e gli altri comandi sono della prova.)
6. `bun run sito accendi`: il sito parte ora e a ogni avvio del PC. `bun run sito stato`, `spegni`, `riavvia` come per
   le prove; `bun run sito basta` chiude tutti i link dal PC. Dopo un `git pull`: `bun run sito riavvia`, e se la pagina
   è cambiata la rimette su GitHub da solo.

**Il link per email (facoltativo).** Scrivi `/email` al bot del sito e il link nuovo arriva per email, da un account
Gmail. Le email di un giorno stanno in una conversazione sola; quelle vecchie non si cancellano, ma i loro link sono già
morti. Se l'email non parte il bot te lo dice e chiude subito quel link: riprovi, o usi `/codice`.

1. Sull'account Gmail che manda serve la verifica in due passaggi accesa. Poi su
   `https://myaccount.google.com/apppasswords` crei una «password per le app» (nome: `desk`): sono 16 lettere.
   La password normale dell'account non serve e non si usa.
2. `bun run sito email`: ti chiede l'indirizzo Gmail che manda e dove le vuoi ricevere (li vedi mentre li scrivi;
   Invio da solo = lo stesso), poi incolli le 16 lettere (quelle non compaiono). Parte un'email di prova: si salva
   solo se arriva al server. Si può anche scrivere tutto subito: `bun run sito email nome@gmail.com altro@indirizzo.it`.
3. Non serve riavviare il sito. Per smettere: `bun run sito email togli`, che toglie anche la password dal file.

Attenzione: la password per le app apre tutta la casella di quell'account. Sta solo nel file dei segreti del sito,
leggibile solo da te; più tranquillo ancora è un account Gmail nuovo, solo per mandare, che scrive alla tua casella di
sempre. Se il PC finisce in mani sbagliate la revochi da Google in un clic (Password per le app → cestino). E come per
Telegram, chi gestisce la posta può leggere il link: dura cinque ore.

### Il report di fine giornata

Dieci minuti dopo la chiusura del desk il sito rigioca i prezzi di quel giorno con la strategia della prova e con
**tutte le voci del menu** di `bun ricerca/metti.ts` (17 ingressi × 28 uscite × solo long, solo short, insieme: 1428
prove), con lo stesso motore dello studio e la stessa stima minima dei costi a ogni operazione. Poi il bot del sito
manda su Telegram, una volta per desk:

- com'è andata la prova (risultato, vinte su chiuse, patrimonio) e con quale strategia;
- che cosa ha fatto il mercato (in media dall'apertura alla chiusura, quanti titoli saliti e scesi);
- la strategia del giorno rifatta come le altre, e quante delle voci che hanno operato hanno fatto meglio;
- le migliori e le peggiori del giorno (almeno tre operazioni), le uscite in media;
- dall'inizio dei report: la strategia di ogni giorno sommata, la stessa strategia in tutti i giorni, le migliori.

Sul sito lo stesso report sta sotto ogni giornata, con «Mostra tutto il report» per le tabelle intere; sfogliando i
giorni passati si vede il report di quel giorno. Sono **numeri col senno di poi**, non consigli: tra 1428 prove
qualcuna va bene per caso, e la prova vera può differire da quella rifatta (lì il gestore dice sì o no). Il report non
cambia niente: le regole le cambi solo tu. Se il PC era spento la sera, al primo avvio il sito recupera le giornate di
prova senza report (fino alle ultime dieci) e manda quello dell'ultima seduta. Il calcolo gira in un processo a parte:
il sito intanto risponde. I report restano sul PC, in `~/.desk-trading/report/` e `~/.desk-trading-nasdaq/report/`:
solo risultati, nessun prezzo. A mano: `bun run report nasdaq` (l'ultima seduta finita) o `bun run report milano
2026-12-11`.

### La sala operativa

`bun run web` apre una pagina che **legge** registro, stato e barre e non scrive niente: non ha tasti che arrivino al
desk, risponde solo a richieste di lettura e solo a indirizzi della rete locale. Mostra il portafoglio simulato e il
risultato del giorno, le candele a un minuto del titolo a fuoco con ingressi, uscite, stop e obiettivo, i sei pezzi del
desk coi loro sì, no e veto, il telefono coi messaggi di Telegram e il nastro della giornata. Le giornate salvate si
rivedono a 60×, 300× o 900×. Dal vivo si aggiorna da sola ogni pochi secondi; se il desk è spento resta l'ultima
fotografia. Nel primo menu si sceglie cosa guardare: il desk dal vivo, la prova automatica (che si segue anche lei
minuto per minuto), i replay, la prova storica, quella della sera e l'addestramento. Di suo apre la giornata più recente.

Ogni desk ha la sua porta, così le sale possono restare aperte insieme: Milano `http://127.0.0.1:4173`, Nasdaq
(`bun run nasdaq web`) `http://127.0.0.1:4174`, Tokyo `http://127.0.0.1:4175`.

Di suo ascolta solo su questo computer (`127.0.0.1`). Per guardarla da un altro apparecchio della rete di casa:
`DESK_WEB_HOST=0.0.0.0 bun run web` — sapendo che così la vede chiunque sia su quella rete.

### La piattaforma: Milano e Nasdaq su una pagina

**Dal 20 dicembre, sul computer la piattaforma mostra la stessa pagina del sito** (Oggi, Topologia, Giornate, Azioni,
Strategia, Mondo):
`http://127.0.0.1:4180/` dà la pagina del sito (`src/sito-pc.ts`), che qui chiede i dati alla piattaforma stessa, in
chiaro e senza link né codice; i dati non vanno su internet. Sul PC «Chiudi» lascia la richiesta al desk acceso (come il
tasto di sempre, anche per una posizione sola), «Excel» scarica il foglio, «Cambia strategia» apre Telegram sul bot del
sito come sul sito (il nome del bot lo scrive il sito quando parte: dopo l'aggiornamento serve `bun run sito riavvia`).
La piattaforma descritta qui sotto, con le sue sei schermate, resta a `http://127.0.0.1:4180/piattaforma`; sul telefono
(app 08/18/28) si apre ancora la pagina semplice.

`bun run piattaforma` apre `http://127.0.0.1:4180`, che guarda **tutti e due i desk insieme**, mentre lavorano. Non dà
ordini: tutto è in lettura tranne un tasto, «Chiudi posizioni aperte» (più sotto), che manda solo una richiesta al desk
acceso. Risponde solo dalla rete locale e non prende niente da internet. Si lancia in un terminale a parte e non disturba
le prove in corso.

- **La giornata in 3D**: per ogni desk un nastro col risultato minuto per minuto e una colonna per ogni operazione chiusa
  (in su se ha guadagnato, in giù se ha perso). Gira da sola; si trascina per girarla. In alto a destra un mappamondo,
  girato verso dove è giorno, con **le cinque borse più grandi del mondo** (NYSE, Nasdaq, Shanghai, Tokyo, Euronext):
  quelle aperte pulsano, e accanto c'è l'ora del posto, fra quanto chiudono o riaprono e come va il loro indice. Sono
  orari normali con le feste del calendario del desk; per Shanghai le feste non sono segnate, e la pagina lo scrive.
  Solo da guardare.
- **Come vanno le borse del mondo**: gli indici di America (S&P 500, Nasdaq Composite, Dow Jones), Europa (Euro Stoxx
  50, DAX, CAC 40) e Asia (Nikkei 225, Shanghai Composite, Hang Seng), con il valore, quanto sono sopra o sotto la
  chiusura di ieri, la linea della giornata e la media di ogni parte del mondo; scorrono anche nel nastro in alto. Li
  chiede alla fonte del desk (EODHD), con la sua chiave, **un programma a parte**, `bun run indici`, che il menu accende
  insieme alla piattaforma: ogni minuto quelli delle borse aperte, ogni mezz'ora gli altri, e li scrive in
  `~/.desk-trading/indici.json`, solo su questo computer. La fonte conta una richiesta per indice: con le borse aperte
  sono tre o sei al minuto. EODHD dà gli indici con un ritardo, di solito un quarto d'ora, e ogni riquadro dice di che
  ora è il suo valore. Il FTSE MIB la fonte non lo dà: al suo posto si legge il fondo Xtrackers che lo copia, a
  Francoforte (`DBXI.XETRA`), e si mostra **solo la variazione**, perché il prezzo del fondo non è il valore
  dell'indice. Nella pagina nuova i tre mercati dei desk (Milano, Nasdaq, Germania) stanno in grande, sopra gli altri.
  I desk non li usano: sono solo da guardare.
- **Adesso**: una riga per desk che dice che cosa sta facendo in questo momento (quanti titoli guarda, l'ora dell'ultimo
  prezzo, segnali e posizioni, il titolo più vicino alla soglia d'ingresso). Se la borsa è aperta e il desk oggi non ha
  scritto niente, o tace da cinque minuti, lo dice in giallo e mostra il comando per rilanciare la prova.
- **Quotazioni in diretta**: tutti i titoli seguiti, con prezzo, variazione da ieri, quanto manca alla soglia della regola
  (quando la regola è del tipo «incrocia la chiusura di ieri per un numero»), la lineetta della giornata e l'ora
  dell'ultimo prezzo; scorrono anche nel nastro in alto. Sono le barre al minuto che legge il desk: la piattaforma non
  chiama nessuna fonte di prezzi e non usa nessuna chiave. Un clic su un titolo lo porta nel grafico a candele.
- **I riassunti**: patrimonio simulato, risultato di oggi (incassato e in corso), posizioni, ordini, vinte, segnali.
- **Le candele** del titolo a fuoco a 1, 5, 15, 30 minuti o un'ora, con entrate (▲ long, ▼ short), uscite col risultato,
  segnali, carico, stop e obiettivo. «Segui gli ordini» sposta il fuoco sul titolo dell'ultimo ordine. Si può **scorrere
  nel passato**: trascinando il grafico verso destra, con ◀ ▶, con «giorno prima» o con le frecce della tastiera; arrivati
  all'inizio, la pagina chiede le giornate salvate prima (solo le barre già sul computer, nessuna chiamata alla fonte) e
  ogni giornata ha la sua data in alto. «adesso» torna agli ultimi prezzi.
- **Posizioni aperte** col risultato in corso e lo scostamento in percentuale dal prezzo di carico, **ordini di oggi** (quelli che apre e quelli che chiude, i nuovi arrivano
  con un'animazione) e **cosa sta facendo il desk**, riga per riga.
- **Il tasto «Chiudi posizioni aperte»**, sotto le posizioni (anche nella pagina del telefono, quindi nell'app 08/18/28):
  chiude tutte le posizioni aperte, long e short, quando lo decidi tu. C'è solo sulla giornata di oggi, a borsa aperta,
  col desk o la prova automatica acceso. Prima chiede conferma; poi lascia una richiesta in `~/.desk-trading/chiudi-posizioni.json`
  (per il Nasdaq in `~/.desk-trading-nasdaq/`), e il desk, al suo prossimo minuto, propone di chiudere ogni posizione, una
  proposta per posizione, coi controlli di sempre. Dal vivo ogni chiusura ti arriva su Telegram e aspetta il tuo «Procedi»;
  nella prova automatica si approvano da sole. Non è /stop: dopo, il desk continua a lavorare, e con un segnale nuovo può
  aprire altre posizioni. Una richiesta vale cinque minuti: se il desk non la prende in tempo (spento, borsa chiusa,
  intervallo, prima dell'apertura) non chiude niente e lo scrive su Telegram. La piattaforma la accetta solo dalla sua
  pagina (stesso indirizzo e una testata che altri siti non possono mettere), e nel foglio Excel queste uscite si leggono
  «chiusa dalla piattaforma».
- **Statistiche dal minuto in su**: ultimo minuto, 15 minuti, un'ora, oggi e tutta la prova.
- **Gli esperimenti in corso**: le regole che ogni desk sta provando, i numeri giornata per giornata e l'ultimo studio.
- **Azioni** (tasto A, icona a candela nel binario): per un desk e un giorno, in alto solo il risultato della strategia
  (il giorno, le ultime cinque giornate e da quando ci sono le regole di adesso). A sinistra i titoli dove il desk è
  entrato, long e short, e le **mosse grandi non prese**: i titoli andati oltre ±1,5% dall'apertura all'ultimo prezzo
  senza il desk, ognuno col suo perché (uscito prima con lo stop, nell'altro verso, non tra i 7 di Slancio alle 09:31,
  prima mezz'ora sotto ±0,5%, segnale rifiutato o scartato, nessun segnale, desk spento quel giorno). Un clic apre il
  grafico della giornata del titolo (candele, linea o area; 1, 5, 15, 30 minuti o un'ora) con quando il desk ha deciso,
  dove è entrato e uscito, stop e obiettivo, la prima mezz'ora; per una mossa non presa, dove parte e quando passa la
  soglia. Sotto i passi del registro (segnale, gestore, controllore, entrata, uscita) e i fatti dopo l'uscita: quanto è
  andato ancora a favore, dove ha finito, cosa avrebbe fatto restando dentro. Sono solo fatti, nessuna regola proposta;
  i dati vengono da `/api/azioni` (`src/azioni.ts`), che legge il registro e le barre già sul computer.

Dopo un `git pull`, se è ancora accesa la piattaforma di prima, la pagina lo dice in giallo: va chiusa e riaperta (dal
menu lo fa da sola). Segue da sola la giornata più recente di ciascun desk, dal vivo o della prova automatica (se ci sono tutte e due, quella
scritta per ultima); dal menu si rivede un altro giorno. Gli orari del Nasdaq si leggono anche nell'ora di chi guarda. In alto a destra un tasto passa dal tema scuro a
quello chiaro e ritorno; la pagina si ricorda la scelta. La porta si cambia con `DESK_PIATTAFORMA_PORT`, l'indirizzo con `DESK_WEB_HOST` come per la sala.

### La piattaforma come programma sul PC e come app sul telefono

**Sul PC (Ubuntu)**, una volta sola:

```bash
cd ~/v1/desk-trading && git pull && sudo apt install ./pacchetti/desk-piattaforma_1.2.0_all.deb
```

Nel menu compaiono **Desk · piattaforma** (si apre in una finestra sua, solo per questo computer) e **Desk · anche sul
telefono** (la stessa cosa, ma visibile anche dalla rete di casa, e ti dice l'indirizzo da scrivere nell'app). Il
programma vero resta nel progetto, e anche il lanciatore del menu passa a quello del progetto: dopo un `git pull` il
menu apre la versione nuova e, se la piattaforma di prima era ancora accesa, la riaccende da solo. Insieme accende gli
indici del mondo. Cerca il progetto in `~/v1/desk-trading` (altrove: `DESK_PROGETTO`) e ha bisogno di bun.
`desk-piattaforma spegni` chiude piattaforma e indici; i desk e le prove sono altri programmi e continuano.
Con Chrome o Chromium la finestra si apre con un profilo tutto suo (`~/.local/share/desk-piattaforma`, o sotto `~/snap`
se il browser è uno snap): così nella barra in basso ha l'icona 08/18/28 anche quando Chrome è già aperto o Ubuntu usa
Wayland. Senza un profilo suo la finestra prende il nome di Chrome e in basso compare una rotella.

**Sul telefono (Android 6 o più nuovo)** si installa `pacchetti/desk.apk` (sul telefono va permessa l'installazione
da questa fonte). L'app **08/18/28** chiede una volta l'indirizzo del computer e poi mostra la stessa piattaforma, con gli
stessi dati in diretta: è una finestra sul computer di casa, non ha dati suoi, non dà ordini (l'unico tasto, «Chiudi posizioni aperte», chiede
al desk acceso di chiuderle) e apre soltanto quell'indirizzo. Telefono e computer devono stare sulla stessa Wi-Fi, e sul computer la piattaforma va aperta
con «Desk · anche sul telefono» oppure con `bun run piattaforma-telefono`, che scrive l'indirizzo. Fuori casa non si
vede: la piattaforma risponde solo alla rete di casa. Se il computer è spento l'app lo dice e riprova da sola ogni
10 secondi; «indietro» permette di cambiare indirizzo.

Sul telefono (l'app 08/18/28, o il browser di un telefono) si apre la **versione semplice**: per ogni desk se la borsa è
aperta e se il desk lavora, il risultato di oggi (incassato e in corso), patrimonio, vinte, una linea della giornata,
le posizioni aperte (dentro a quanto, adesso a quanto, stop e obiettivo) e le operazioni chiuse; sotto, gli indici del
mondo. Niente scena 3D, candele o esperimenti. In fondo c'è «Apri la versione completa»; la semplice si apre anche dal
computer, all'indirizzo `/telefono`. Non serve reinstallare l'app: la pagina la sceglie la piattaforma.

I due pacchetti si rifanno con `bash pacchetti/costruisci-deb.sh` e `bash pacchetti/costruisci-apk.sh` (per l'app
servono `sudo apt install aapt apksigner zipalign dalvik-exchange android-sdk-platform-23 openjdk-17-jdk-headless`; la
chiave per firmarla resta in `~/.desk-trading`, fuori dal progetto). Un'app firmata con una chiave diversa non si
installa sopra la vecchia: prima si disinstalla. L'icona (il tabellone 08/18/28: 08 verde, 18 bianco, 28 rosso su blu
notte) sta in `pacchetti/icona.svg`; se cambia il disegno, `node pacchetti/icona.cjs` rifà le icone dei due pacchetti.

## Il formato di REGOLE.md

Quattro sezioni, tutte obbligatorie. Nessun valore ha un predefinito: se manca qualcosa il desk elenca tutto quello che
non va e non parte. Se una regola non si traduce in un calcolo preciso, si ferma e lo dice.

```markdown
## Titoli
- (un titolo per riga, oppure separati da virgola)

## Regole d'ingresso e d'uscita
### nome-della-regola
- verso: long | short                                         facoltativo: senza, la regola è long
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
- traguardo giorno: …              (facoltativo: arrivati a questo guadagno, tolti i costi, chiude tutto e per oggi basta)

## Orari
- borsa: NYSE | NASDAQ | MILANO | XETRA | TOKYO | CONTINUA
- fuso: …                          (serve solo con CONTINUA)
- mio fuso: …                      (facoltativo, es. Europe/Rome: i messaggi mostrano anche la mia ora; senza, vale quello del computer)
- note del mattino: HH:MM          (facoltativa)
- apertura: HH:MM                  (ora della borsa: da quando può proporre)
- chiusura: HH:MM                  (ora della borsa: da qui propone di chiudere tutto)
```

**Long e short.** Una regola `long` compra e poi rivende: guadagna se il prezzo sale. Una regola `short` vende allo
scoperto e poi ricompra: guadagna se il prezzo scende. Il verso non lo sceglie nessuno al momento: lo dice la regola che
scatta. Per una regola short lo `stop` va scritto **sopra** il prezzo e l'`obiettivo` **sotto** (per esempio
`stop: chiusura * 1.03` e `obiettivo: chiusura * 0.995`): con lo stop dalla parte sbagliata il controllore rifiuta
l'ingresso. Una coppia di regole che entra long quando il titolo sale e short quando scende:

```markdown
### piu-15-su-ieri
- ingresso: incrocia_sopra(chiusura, chiusura_ieri * 1.015)
- stop: chiusura * 0.97
- obiettivo: chiusura * 1.005

### meno-15-su-ieri
- verso: short
- ingresso: incrocia_sotto(chiusura, chiusura_ieri * 0.985)
- stop: chiusura * 1.03
- obiettivo: chiusura * 0.995
```

Su Telegram uno short si legge «Vendo allo scoperto 20 ALFA a 98.00?» all'ingresso e «Ricompro 20 ALFA a 96.00?»
all'uscita; `/stato` lo chiama «short». Vale tutto quello che vale per un long: i limiti, una posizione per titolo, la
chiusura all'ora di `REGOLE.md`, e soprattutto il tocco, senza il quale non si registra niente.

Il vocabolario delle condizioni e dei prezzi (tutto calcolato sulle barre a un minuto già chiuse):

- **Serie**: `apertura`, `massimo`, `minimo`, `chiusura`, `volume`
- **Giornata**: `apertura_giorno`, `massimo_giorno`, `minimo_giorno`, `chiusura_ieri`, `minuti_da_apertura`, `vwap`
- **Posizione** (solo in `uscita`): `prezzo_ingresso`, `minuti_in_posizione`, `massimo_da_ingresso`
- **Funzioni**: `media(serie, n)`, `ema(serie, n)`, `rsi(serie, n)`, `atr(n)`, `piu_alto(serie, n)`, `piu_basso(serie, n)`,
  `prec(serie, n)`, `incrocia_sopra(a, b)`, `incrocia_sotto(a, b)`, `ass(x)`, `massimo_primi(n)`, `minimo_primi(n)`;
  e quelle che contano i minuti veri di oggi: `ampiezza(n)` (massimo meno minimo, in parti del prezzo), `variazione(n)`, `volume_relativo(n)` (contro
  le sedute prima alla stessa ora), `paniere(n)` (la variazione media delle azioni del desk; c'è solo con la strategia dinamica)
- **Operatori**: `+ - * /`, `> >= < <= == !=`, `e`, `o`, `non`; `2%` vale `0.02`; nei calcoli i decimali si scrivono col punto

Finché non ci sono abbastanza minuti per calcolare una regola, quella regola non dà segnali.

## Dove stanno le cose

| Cosa | Dove |
|---|---|
| codice, `REGOLE.md`, `CONTRATTO.md` | questa cartella |
| segreti: token del bot, chat id, chiave della fonte | `~/.desk-trading/secrets.json` (600) |
| quale fonte dei prezzi ho indicato | `~/.desk-trading/fonte.json` |
| portafoglio simulato e stato | `~/.desk-trading/simulato.json`, `stato.json` |
| registro degli eventi | `~/.desk-trading/eventi/AAAA-MM-GG.jsonl` (una riga per evento: `ts, ruolo, tipo, titolo, testo, dati`) |
| pagelle e appunti | `~/.desk-trading/diario/` |
| barre salvate | `dati/barre/` (fuori da git) |
| i report di fine giornata | `~/.desk-trading/report/AAAA-MM-GG.json` (e `~/.desk-trading-nasdaq/report/`): solo risultati |
| le copie delle regole di prima | `~/.desk-trading/regole-di-prima/` (e `~/.desk-trading-nasdaq/regole-di-prima/`) |
| le occasioni mancate e gli indizi (`bun run occasioni`) | `~/.desk-trading/occasioni.txt`; le notizie scaricate in `~/.desk-trading-nasdaq/notizie/` |
| il sito: segreti, link aperti, strategia di ogni giorno, report già mandati | `~/.desk-trading-sito/` (`segreti.json` 600, `codici.json`, `strategie.json`, `report-mandati.json`) |
| il desk di Tokyo (`bun run tokyo …`) | `REGOLE.tokyo.md`, `dati/barre-tokyo/`, `~/.desk-trading-tokyo/` (tutti fuori da git) |
| il desk del Nasdaq (`bun run nasdaq …`) | `REGOLE.nasdaq.md`, `dati/barre-nasdaq/`, `~/.desk-trading-nasdaq/` con i segreti del suo bot (tutti fuori da git) |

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

- Una posizione per titolo, long oppure short, mai tutte e due insieme; ingressi sul fronte del segnale (la regola deve
  passare da falsa a vera).
- **Lo short c'è perché l'ho chiesto io**, e cambia una riga del contratto («niente vendite allo scoperto»): vale solo
  sul portafoglio simulato, e solo per le regole che scrivono `verso: short`. Resta **niente leva**: per uno short il
  portafoglio mette da parte l'intero importo venduto, come per un acquisto, e lo restituisce alla chiusura col guadagno
  o meno la perdita; i soldi di uno short non si possono spendere altrove. Una vendita senza posizione e senza regola
  short resta rifiutata. Dal vero uno short costa di più di quello che si vede qui: c'è il prestito dei titoli, non
  tutti i titoli si possono vendere allo scoperto in ogni momento, e se il prezzo salta sopra lo stop la perdita non ha
  il tetto che ha un acquisto.
- Le uscite (stop, obiettivo, regola, chiusura, emergenza) non passano dal gestore, ma hanno comunque bisogno del tocco.
  Una chiusura rifiutata non viene riproposta lo stesso giorno per lo stesso motivo; stop e obiettivo restano sorvegliati.
- Il portafoglio simulato registra al prezzo della proposta: niente spread, niente commissioni, niente scostamenti.
  È il limite più grosso: i risultati simulati sono migliori di quelli che si avrebbero davvero.
- **Minuto sospetto**: una barra il cui prezzo sta a più del 3% dalla mediana delle ultime dieci chiusure del giorno.
  La soglia è una scelta mia (`SCARTO_SOSPETTO` in `src/prezzi.ts`): un movimento vero e molto rapido viene trattato
  come sospetto per qualche minuto, cioè niente segnali e niente uscite finché i prezzi non si assestano.
- Calendario delle borse calcolato per regola (festività fisse e mobili); le sedute ridotte del NYSE sono trattate come
  chiuse; chiusure straordinarie non previste.
- **Tokyo** (`borsa: TOKYO`): fuso `Asia/Tokyo`, festività giapponesi con le regole in vigore dal 2022 (confrontate nei
  test con l'elenco ufficiale della borsa per 2026 e 2027) e l'intervallo di metà seduta, 11:30–12:30, in cui non si
  scambia. Nell'intervallo il desk aspetta: niente proposte, niente allarmi per i prezzi fermi, e un «Procedi» toccato
  lì non registra niente (la proposta scade da sola). L'intervallo è un fatto della borsa, come le festività: non si
  scrive in `REGOLE.md`. Gli importi di `REGOLE.md` sono nella valuta dei prezzi, quindi per Tokyo in yen; il desk
  conta i pezzi uno per uno e non conosce il lotto minimo di 100 azioni della borsa vera.
- **Nasdaq** (`bun run nasdaq …`, `borsa: NASDAQ`): un secondo desk con file suoi e un bot di Telegram suo, che può
  restare acceso insieme a quello di sempre. Calendario e fuso sono quelli di New York (le sedute corte il desk le
  salta); gli orari di `REGOLE.nasdaq.md` sono nell'ora di New York (apertura 09:30) e i messaggi li mostrano accanto
  alla mia. I titoli si scrivono come li vuole EODHD (`AAPL.US`); gli importi sono in dollari. `bun run nasdaq token`
  salva il token del bot nuovo senza mostrarlo, `bun run nasdaq fonte eodhd --ho-letto` riusa la chiave già salvata
  per il desk di sempre, `bun run nasdaq scarica` prende gli ultimi 120 giorni di minuti dei titoli americani (EODHD li ha dal 2004)
  (solo la seduta regolare, tre titoli alla volta: per cento titoli sono circa 250 MB e qualche minuto). Fuori seduta
  la fonte dà i minuti di prima dell'apertura e del dopo chiusura: `bun run nasdaq fonte` dice che il titolo risponde
  e non li scambia per una sigla sbagliata. I comandi che il programma suggerisce, a schermo e su Telegram, portano
  «nasdaq» davanti. Con cento titoli e tre posti, nella prova automatica i segnali rifiutati dal controllore non
  arrivano uno per uno: sono contati nel riepilogo dell'ora.
- **Tokyo dal vivo non parte**: nessuna delle fonti che il desk sa leggere dà i minuti di Tokyo in tempo reale, e con
  prezzi più vecchi di 3 minuti il desk non propone niente. `bun run desk` e `bun run fonte` lo dicono. Le giornate già
  chiuse si possono rivedere con `bun run replay` se le barre al minuto sono in `dati/barre`.
- Dopo la pagella della sera il desk smette di chiedere prezzi fino all'apertura successiva.
- La prova del canale (`bun run prova`) è una mia lettura di «avvia il desk in modalità prova» della guida: prova
  Telegram da solo, senza regole e senza prezzi, così si può fare subito.
- La fonte dei prezzi (EODHD) è provata sul servizio vero solo con la sua chiave dimostrativa pubblica: lettura dei
  minuti dal vivo, scarico delle settimane passate e replay su un titolo americano. Sui titoli di Milano con un
  abbonamento vero non ho potuto provarla: se i prezzi arrivano in tempo lo dice `bun run fonte` a borsa aperta, e se lo
  storico al minuto di Milano c'è lo dice `bun run scarica`.
- Dei titoli americani il desk tiene solo la seduta regolare (09:30–16:00 di New York): i minuti fuori orario che la
  fonte manda vengono scartati.
- Non provati qui, perché servono il tuo computer e i tuoi servizi: Telegram vero e l'analista con
  la ricerca web. Del servizio di systemd ho potuto far validare il file e provare i comandi con un sistema finto, non
  accenderlo davvero; il blocco della sospensione è provato solo nella logica. La chiamata al gestore con `claude -p` è stata provata una volta, con dati
  inventati.

Uno strumento per fare pratica: non è consulenza finanziaria e i risultati di una simulazione non dicono niente su
quelli futuri.

### Profilo sperimentale Slancio Milano

Dal sito, sotto **Cambia strategia** di Milano, scegliere **Attiva Slancio Milano**: la richiesta passa dal
bot e viene applicata fuori orario salvando regole e limiti precedenti. In alternativa:
```sh
bun ricerca/metti.ts slancio-30 S insieme
```
Il programma Ubuntu (dalla 1.3.0) supporta anche `desk-piattaforma strategia-milano` (applica il profilo,
non riavvia le prove). Dopo il cambio da terminale, fuori orario, riavviare solo la prova di Milano
e il sito se già accesi. Il Nasdaq resta indipendente. Per dettagli e limiti, vedere `ricerca/README.md`.

### Germania · SIMULAZIONE SPERIMENTALE

Slancio, la strategia di Milano, su 37 grandi azioni di Xetra: 3.000 € finti, nessun conto, nessun bot Telegram. Il
servizio, le regole (`REGOLE.germania.md`), il portafoglio e le barre sono suoi; la chiave dei prezzi è quella degli altri
desk. Sul sito e sulla piattaforma compare, con la lettera **D**, dopo la prima accensione.

```sh
bun run germania accendi        # scrive le regole se mancano, accende il servizio (riparte da solo a ogni ingresso)
bun run germania stato          # anche: spegni, riavvia, regole
bun run tutti                   # in un colpo: Milano, Nasdaq, Germania e «zona»
bun run zona stato              # la simulazione a leva 3 sul Nasdaq (conto finto a parte): vedi ricerca/README.md
bun run motori                  # il conto finto «Tre motori»: ordini della prossima seduta e conto (ricerca/README.md)
bun run intraday                # il conto finto «Intraday»: zona senza leva + Crolli, tutto chiuso la sera (ricerca/README.md)
bun run crolli                  # il conto finto «Crolli»: −6% in un'ora, si tiene un'ora (ricerca/README.md)
bun run insieme stato           # il conto finto «Insieme»: Nasdaq col freno + «Fuori dalla zona» (ricerca/README.md)
```

### Due desk QQQ · SIMULAZIONE · varianti 15 e 16

Le due strategie congelate di Codex (`ricerca/chatgpt/` nel suo ramo), in paper trading: segnali da QQQ ogni 30 minuti,
TQQQ per il long e SQQQ per lo short, un'operazione al giorno, stop 2%, sempre fuori entro la chiusura. Due conti finti da
10.000 €, indipendenti: Desk 1 rischia l'1,5% del capitale operativo a operazione, Desk 2 il 2%.

```sh
bun run qqq accendi             # controlla le formule coi risultati di Codex e i dati, accende i DUE desk e apre la pagina
bun run qqq stato               # anche: spegni, riavvia, verifica
bun run qqq chiudi 1            # «avrei chiuso adesso»: va in un registro a parte, il conto automatico non cambia
```

La pagina è `http://127.0.0.1:4190`, solo su questo computer. Tutto quello che scrivono sta in `~/.desk-trading-qqq`: conti,
minuti visti, registro, chiusure a mano. Il programma è in `src/qqq/`:

- `regole.ts`: le formule, provate uguali al codice di Codex (`test/qqq-parita.test.ts`; il riferimento l'ha scritto lui);
- `motore.ts`: il dal vivo. Un minuto si elabora quando è finito e arrivato, e non si rivede più. Un segnale saputo più di 3
  minuti dopo è perso e quel giorno non si entra. Se il PC si spegne con una posizione aperta, si finisce coi prezzi veri di
  quel giorno. Il giorno dopo la giornata si rifà coi dati definitivi e si dice se è uguale;
- `servizio.ts` e `pagina.html`: comandi, servizio `desk-qqq` e pagina.

Da sapere: il prezzo d'ingresso è l'apertura del minuto dopo il segnale, come nei backtest, anche se il dato arriva qualche
secondo più tardi (il ritardo si vede nella pagina). Dopo una seduta corta, per 28 sedute non ci sono segnali dopo le 13:00 di
New York: è così anche nei backtest, perché la media chiede tutte e 28 le sedute. Il cambio è fisso a 1,10.

### Londra · tolta dal sito il 27/12/2026

La simulazione «D — Falsa rottura» sul FTSE 100 non è più sul sito, sulla piattaforma e nel bot. Il programma resta, a
parte, e si può spegnere o guardare da terminale.

```sh
bun run desk-londra modello     # una volta: congela il modello datato dai dati di ricerca del PC (~/.desk-ricerca-londra)
bun run desk-londra replica     # la replica isolata del 2023, solo percentuali (deve dare −0,253%)
bun run desk-londra verifica    # le verifiche del mattino adesso, senza operare (a borsa chiusa: «in attesa»)
bun run desk-londra accendi     # scrive e accende il servizio utente desk-londra (riparte da solo a ogni avvio)
bun run desk-londra stato       # servizio, verifiche, feed, conto: niente prezzi
bun run desk-londra resoconto   # le giornate del conto virtuale
bun run desk-londra riavvia     # riavvia solo Londra (gli ingressi decisi e non fatti non si recuperano)
bun run desk-londra spegni      # spegne solo Londra e toglie il suo avvio automatico
```

Ogni mattina, prima delle 09:01 di Londra, il servizio controlla mercato e calendario, modello datato, chiave e licenza
della fonte, quota lasciata ai desk, orologio, composizione del FTSE 100 della seduta, feed e latenza: se una sola non
passa resta **in osservazione** per tutta la giornata. Le regole, il conto e i casi (zero segnali, dati insufficienti,
mercato chiuso, servizio fermo) sono in `src/londra/`; tutto quello che scrive sta in `~/.desk-trading-londra`, mai in
git.
