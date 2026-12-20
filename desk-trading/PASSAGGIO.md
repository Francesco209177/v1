# Passaggio di consegne — il desk di trading simulato (Milano e Nasdaq)

> **Aggiornamento 20/12:** il lavoro fatto dopo il 19/12 (Slancio Milano, nuovo aspetto di piattaforma, sito, pagina
> del telefono e app 08/18/28 1.2, schermata Azioni della piattaforma e del sito) e il modo di lavorare con due AI sono in
> `RIASSUNTO-PER-LE-AI.md`.

Questo documento riassume **tutto** il lavoro fatto finora in una lunga chat (dal 5 al 19 dicembre 2026), perché una
chat nuova possa continuare senza ripartire da zero. Va letto per intero prima di fare qualsiasi cosa. I dettagli
tecnici completi stanno in `README.md` (il desk) e in `ricerca/README.md` (gli studi): qui c'è il quadro, le decisioni
prese, le regole da rispettare e cosa resta da fare.

Dati personali (indirizzi email, nomi dei bot, chat id, nome del PC e dell'utente del PC, token, chiavi) **non** sono
scritti qui apposta: stanno nei file dei segreti sul PC di casa, e lì devono restare.

---

## 1. Chi è l'utente e come si lavora con lui

- **Non è un tecnico.** Scrive in italiano, spesso dal telefono e di fretta (molti errori di battitura: si capisce dal
  contesto). Risposte **in italiano**, semplici, prima il risultato e poi il resto, senza gergo.
- **Alla fine di ogni risposta va sempre dato il comando da mettere nel terminale** (in un blocco a parte, pronto da
  copiare). Di solito comincia con `cd ~/v1/desk-trading && git pull && …`.
- Ha detto: **«PROCEDI SEMPRE ANCHE SE NON RISPONDO VISTO CHE SIAMO IN TEST»**: si va avanti senza aspettare conferme.
- **Eccezione**: quando chiede un'**analisi**, vuole **prima le domande dirette**, e si parte solo dopo le sue risposte
  («fammi delle domande dirette sempre prima di partire con la elaborazione»).
- Se scrive «non fare modifiche», «dammi solo la risposta», «è solo una domanda», si risponde e basta.
- Lavora su un **PC Ubuntu** di casa, dove gira tutto. A volte è su un altro PC: da lì i comandi del desk non si possono
  lanciare. Da fuori usa Telegram e il sito.
- Il suo terminale mostra nome utente e nome del PC: **non ripeterli mai** nelle risposte e nei file; nei percorsi si
  scrive `~/` al posto della cartella di casa.

## 2. Le regole da rispettare sempre

**Soldi e mercato**
- Tutto è **simulato**. «Non scrivere nessun codice che parli con un broker o con un conto.» Nessun ordine vero.
- **Niente registrazione senza un tocco** arrivato su Telegram dopo la preparazione (nella prova automatica il tocco
  lo dà un utente finto, su un portafoglio di prova separato).
- L'utente ha detto che **più avanti** vorrebbe che Claude operasse davvero sul mercato. Oggi non si fa: va contro il
  contratto del progetto. Sarebbe una decisione grossa, da prendere esplicitamente con lui, non da anticipare.

**Strategia e regole**
- «**Non inventarne, non proporne, non cambiarne nessuna**» di regola di testa propria. Le regole (`REGOLE.md`,
  `REGOLE.nasdaq.md`) **non si toccano mai a mano**: si cambiano solo con `bun ricerca/metti.ts …` o dal sito, quando
  lo chiede l'utente (prima si salva sempre una copia in `regole-di-prima`).
- «**Non cambiare il desk di adesso**»: non riavviare né spegnere le prove accese di propria iniziativa.
- Report e studi mostrano le altre strategie **come numeri, mai come consigli**. Per l'analisi delle occasioni
  l'utente ha chiesto **«soli fatti sintetici»**: nessuna proposta.
- Report ed email: **solo percentuali e risultati, nessun prezzo** (condizioni d'uso della fonte EODHD: uso privato,
  niente ridistribuzione). I prezzi scaricati restano sul PC e **non vanno mai in git**.

**Segreti e dati personali**
- «Non incollare mai in chat token, password o codici: vanno in un file dei segreti leggibile solo da te.»
- «Non chiedermi il token in chat: lo incollo io nel file.» «I segreti non si vedono mai.» I comandi del progetto li
  chiedono senza mostrarli (`bun run src/segreti.ts token`, `bun run nasdaq token`, `bun run sito bot`, `bun run sito
  github …`, `bun run sito email`, `bun run fonte eodhd --ho-letto`). Se un token finisce in chat: va revocato e rifatto.
- Il repository è **pubblico**: niente email, nomi dei bot, chat id, nome del PC o dell'utente del PC nel codice, nei
  test, nei file, nei messaggi di commit, né in richieste a servizi esterni.

**Il PC dell'utente**
- Le modifiche al sistema (sudo, systemd di sistema, pulizie) si **suggeriscono**, non si fanno di nascosto.
- **Mai cancellare**: `~/v1/desk-trading/dati`, `~/.desk-trading*`, i file `REGOLE*.md` e `CONTRATTO.md`, `~/.bun`.
  Mai consigliare di cancellare `~/Scaricati/v1` (è un altro progetto suo).

**Codice**
- «**Correggi il codice, non i test**»: i test si cambiano solo per un cambio di comportamento voluto.
- Prima di consegnare: `bun test` tutto verde (oggi **496 test**, 0 falliti).
- Fuori da git, sempre: `CONTRATTO.md`, `REGOLE.md`, `REGOLE.nasdaq.md`, `REGOLE.tokyo.md`, `dati/barre*/`,
  `dati/storico*.csv`, `dati/*.xlsx`.
- Nessuna pull request se l'utente non la chiede.

## 3. Dove sta il lavoro (git): attenzione al branch

- Repository: questo (`v1`). Tutto il desk sta nella cartella **`desk-trading/`**.
- Il lavoro sta **solo** sul branch **`claude/new-session-iqz96h`**. Il branch predefinito del repository e `main`
  **non** lo contengono (`main` ha altri progetti dell'utente: giochi «Caveau/Cassaforte»; i branch `ccr-*` sono altri
  progetti ancora). **Non toccarli.**
- Il PC di casa segue `claude/new-session-iqz96h`: l'utente aggiorna con `git pull` dentro `~/v1/desk-trading`.
  Una chat nuova che lavora su un altro branch deve dirglielo e dargli il comando per passarci
  (`git fetch origin <branch> && git checkout <branch>`), altrimenti il suo `git pull` non vede le modifiche.
- Per avere il lavoro: `git fetch origin claude/new-session-iqz96h && git checkout claude/new-session-iqz96h`.
- Strumenti: **Bun** (1.4), TypeScript, **zero dipendenze**. Test: `cd desk-trading && bun test`.
  Con `tsc` ci sono 5 errori di tipo che c'erano già (in `src/sito.ts` e `test/sito.test.ts`, Uint8Array/BufferSource
  e `void | Error`): non sono nuovi.

## 4. Il progetto in breve

Un desk di trading **simulato** nato da una guida in PDF che l'utente ha caricato all'inizio (il «contratto»: la sua
Appendice A è `CONTRATTO.md`, che sta solo sul PC, fuori da git). Guarda i prezzi al minuto, applica le regole scritte
in `REGOLE.md`, chiede un parere a Claude e propone le operazioni su Telegram.

| Pezzo | Chi | Cosa fa |
|---|---|---|
| Analista | Claude (`claude -p`, ricerca web) | note del mattino |
| Tecnico | codice | barre a un minuto, regole, segnali (long e short) |
| Gestore | Claude (`claude -p`, senza strumenti) | «proponi» o «scarta», col perché |
| Controllore | codice | i limiti di REGOLE.md: può solo rifiutare o ridurre |
| Esecutore | codice | registra nel portafoglio simulato |
| Utente | Telegram | ✅ Procedi / ❌ Lascia stare |

Ci sono **tre desk**, stesso programma con file e bot propri:
- **Milano**: i 40 titoli del FTSE MIB (`ENI.MI`, `UCG.MI`, …), dalle 09:00 alle 17:15 ora italiana;
- **Nasdaq** (`bun run nasdaq …`): i ~100 titoli del Nasdaq 100 (`AAPL.US`, …), dalle 09:30 alle 15:45 di New York
  (15:30–21:45 in Italia);
- **Tokyo** (`bun run tokyo …`): pronto ma **non usato**. Era la prima richiesta: nessuna fonte dà i minuti di Tokyo
  in tempo reale, quindi si è passati a Milano.

Quello che gira davvero ogni giorno sono le **due prove automatiche** (Milano e Nasdaq): prezzi veri, desk vero, un
utente finto che approva tutto, **portafoglio di prova** da 3000 (€ per Milano, $ per il Nasdaq). Il desk «dal vivo»
(quello che aspetta il tocco dell'utente) esiste ma oggi non è acceso.

## 5. Gli accessi: cosa c'è e dove

Niente di questo si può usare da una chat «nel vuoto»: i segreti stanno **sul PC di casa**, e tutto quello che parla
con Telegram, con GitHub o con la posta **gira sul PC**. Una chat lavora sul codice e dà all'utente i comandi; oppure
gira direttamente sul PC (vedi il punto 12).

| Cosa | Dove sta il segreto (sul PC) | Come si (ri)fa |
|---|---|---|
| Bot Telegram di **Milano** (desk e prova di Milano) | `~/.desk-trading/secrets.json` (600) | `bun run src/segreti.ts token`, poi `… chat` |
| Bot Telegram del **Nasdaq** | `~/.desk-trading-nasdaq/secrets.json` | `bun run nasdaq token`, `bun run nasdaq chat` |
| Bot Telegram del **sito** (link, tasti, report serali) | `~/.desk-trading-sito/segreti.json` | `bun run sito bot`, `bun run sito chat` |
| Fonte dei prezzi **EODHD** (abbonamento attivo, tempo reale + intraday) | `~/.desk-trading/secrets.json` (il Nasdaq la riusa) | `bun run fonte eodhd --ho-letto` |
| **GitHub** del sito: un repository pubblico suo, token «fine-grained» solo su quello, *Contents: read and write* | `~/.desk-trading-sito/segreti.json` | `bun run sito github utente/repository` |
| **Email** del sito: Gmail con «password per le app»; mittente e destinatario già impostati | `~/.desk-trading-sito/segreti.json` (`email_da`, `email_a`, `email_password`) | `bun run sito email` |
| **Claude Code** sul PC (gestore e analista via `claude -p`) | il suo login | `claude --version` deve rispondere |

- Comandi dei bot. Bot di Milano/Nasdaq (prova automatica): `/stato`, `/excel`, `/stop`; desk dal vivo: `/stato`,
  `/stop`, `/riprendi`, `/diario`, `/riproponi`, `/sblocca TITOLO`. Bot del sito: `/codice` (link al sito in chat),
  `/email` (link per email), `/basta` (chiude tutti i link), `/stato`, `/excel`. Ogni link al sito vale **cinque ore** (due ore fino al 20/12).
- I bot rispondono **solo** alla chat privata dell'utente. Un bot ha un solo ascoltatore alla volta (long polling).
- Nell'account claude.ai dell'utente sono collegati anche dei **connettori** (tra cui EODHD, Gmail, Firecrawl): una
  chat nuova nello stesso account li vede. Servono per controlli al volo, non al desk (il desk usa la sua chiave).

## 6. Cosa c'è sul PC di casa e cosa gira

- Progetto: `~/v1/desk-trading` (clonato dal repository, branch `claude/new-session-iqz96h`).
- **Servizi systemd dell'utente**, accesi e con avvio automatico:
  - `desk-prova-milano.service` e `desk-prova-nasdaq.service` (`bun run prove accendi | spegni | stato | riavvia`):
    restano accesi tra un giorno e l'altro, guardano ogni seduta dall'apertura, e se manca la rete riprovano ogni
    due minuti. **Non serve più lanciare niente la mattina.**
  - il **sito** (`bun run sito accendi | spegni | stato | riavvia | basta`): pubblica i risultati cifrati su GitHub
    ogni due minuti, risponde al bot del sito, e la sera manda il report.
  - **Dopo ogni `git pull`** i servizi continuano col codice vecchio: `bun run prove riavvia` e `bun run sito riavvia`.
- La sospensione del PC è stata disattivata dall'utente (`systemctl mask sleep.target suspend.target …`), così può
  chiudere lo schermo. **Da verificare**: `loginctl show-user $USER -p Linger` (con `Linger=yes` i servizi partono
  anche senza entrare nel PC dopo un riavvio). L'utente non ha mai riportato il risultato.
- **A PC spento non gira niente.** Già spiegato: le strade sono l'accensione automatica (rtcwake + linger), un mini PC
  sempre acceso, o un server in cloud. Per ora l'utente tiene il PC acceso.
- Piattaforma locale (Milano e Nasdaq insieme, in diretta): `bun run piattaforma` → `http://127.0.0.1:4180`. È anche
  un programma installato (`pacchetti/desk-piattaforma_1.2.0_all.deb`, nel menu «Desk · piattaforma») e un'app
  Android **08/18/28** (`pacchetti/desk.apk`) che funziona solo sulla Wi-Fi di casa.

**File sul PC (fuori da git)**

| Cosa | Dove |
|---|---|
| regole | `~/v1/desk-trading/REGOLE.md` (Milano), `REGOLE.nasdaq.md` |
| prezzi al minuto salvati | `dati/barre/<lunedì>/<TITOLO>.json` (Milano), `dati/barre-nasdaq/…` |
| fogli Excel | `dati/prova-automatica.xlsx`, `dati/storico*.xlsx` |
| prova automatica di Milano | `~/.desk-trading/replay/automatica/` (portafoglio, `eventi/AAAA-MM-GG.jsonl`) |
| prova automatica del Nasdaq | `~/.desk-trading-nasdaq/replay/automatica/` |
| report di fine giornata | `~/.desk-trading/report/`, `~/.desk-trading-nasdaq/report/` |
| copie delle regole di prima | `~/.desk-trading/regole-di-prima/`, `~/.desk-trading-nasdaq/regole-di-prima/` |
| sito: segreti, link, strategia di ogni giorno | `~/.desk-trading-sito/` |
| occasioni mancate (ultimo testo) e notizie scaricate | `~/.desk-trading/occasioni.txt`, `~/.desk-trading-nasdaq/notizie/` |

## 7. Le strategie

- Si scelgono da un **menu** (`bun ricerca/metti.ts`, o il pannello «Cambia strategia» del sito): **17 ingressi × 28
  uscite × 3 modi** (solo long, solo short, insieme). `bun ricerca/metti.ts indietro` (o la lista delle copie sul
  sito) rimette la versione di prima. Il cambio si applica solo **fuori orario**; chiesto a borsa aperta resta in
  attesa fino alla sera.
- L'ingresso scelto per tutti e due i desk è **`segue-1.5-dopo-30`**: segue il movimento oltre l'1,5% rispetto alla
  chiusura di ieri, solo da mezz'ora dopo l'apertura fino a cinque ore dopo (niente salti d'apertura), long e short.
- Le uscite usate finora (lettere del menu):
  - **R**: obiettivo 0,5%, stop 1%, fuori comunque dopo 30 minuti (Milano dal 7/12);
  - **T**: obiettivo 1%, stop 1%, fuori dopo 120 minuti (Milano dal 9/12 pomeriggio);
  - **P**: nessun obiettivo (fino alla chiusura), stop 2% (Nasdaq dal 7/12; il 9/12 sera è stata messa anche su Milano).
- **Ultimo stato noto (9/12), da verificare**: tutti e due con `segue-1.5-dopo-30`, uscita **P**, long e short
  insieme. Dal 13/12 il cambio si può fare anche dal sito, quindi **controllare sempre** con `bun run regole` e
  `bun run nasdaq regole`, oppure sul sito (sotto ogni giornata c'è la strategia di quel giorno).
- Limiti: capitale simulato 3000; **posizioni aperte 3** (ultimo dato noto). Col Nasdaq i posti si riempiono subito:
  il 15/12 183 segnali sono stati rifiutati per «posizioni piene». L'utente ha chiesto se passare da 3 a 7: domanda
  rimasta aperta.

**Cosa pensa l'utente** (detto in chat): vuole stare **dentro poco** (intraday, uscite rapide); vuole **long e short**
(«guadagnare sia quando la borsa sale che quando scende»); vuole uscire **in guadagno** e non solo sugli stop; preferisce
regole **precise**, senza sentimenti; gli piacerebbe uno stop che si sposta seguendo il prezzo (trailing), ma senza
cambiare strategia di sua iniziativa. Obiettivo dichiarato: **100 € al giorno** (fatto uno studio «+1% al giorno»
sul Nasdaq, `ricerca/uno-per-cento.ts`). Ha notato che la strategia «entra sui picchi»: fatto un confronto con la
strategia **al contrario** (`contro-1.5-dopo-30`), solo come studio.

## 8. Risultati finora (prove automatiche, simulazione)

Ultimo dato visto (16/12 mattina, `bun run prove stato`):
- **Milano** il 15/12: −2,99; patrimonio di prova 2998,77 (−1,23 dall'inizio).
- **Nasdaq** il 15/12: +5,42 con 3 operazioni short; patrimonio 3007,90 (+7,90 dall'inizio). 183 segnali rifiutati per
  posizioni piene; molti «prezzo fermo».

**«Prezzo fermo»**: arrivano tanti avvisi. Non è un guasto: EODHD vede solo una parte degli scambi (Cboe Europe per
Milano, alcune sedi per gli USA), quindi certi titoli per qualche minuto non hanno prezzi nuovi. Verificato dal vivo
(UCG.MI contro TIT.MI, ADSK). Mentre un titolo è fermo la prova non fa niente su di lui, nemmeno le uscite.

## 9. Cronologia di tutto il lavoro

**5–6 dicembre — la base**
- Il desk dal PDF dell'utente: motore, replay, addestramento, test del contratto. Preparazione del PC Linux (Bun,
  clone, `bun test`), creazione del bot Telegram con BotFather, token e chat salvati da terminale.
- `bun run regole` (controlla REGOLE.md), `bun run fonte` (la fonte la indica l'utente dopo averne letto le condizioni),
  servizio systemd per il desk dal vivo, gestione della sospensione.
- Discussione sulla fonte: le gratuite sono in ritardo di 15–20 minuti o vietano l'accesso automatico; l'utente ha
  fatto l'**abbonamento EODHD**. Calendario di Tokyo, poi il passaggio a Milano.
- La regola iniziale dell'utente («+1% / −3%»), chiarita con domande; prova storica long e short senza guardare il
  futuro. L'utente ha chiesto che sia Claude a costruire la regola d'ingresso.
- `bun run storico`, `bun run sera`, `bun run dimostrazione` (giornata finta su Telegram), **prova automatica**
  (`bun run automatico`). Un canale Gmail per le conferme è stato abbozzato e poi tolto: il desk resta su Telegram.
- Milano su **tutti i 40 titoli del FTSE MIB** («voglio le all star»). Desk del **Nasdaq 100** con bot suo e i 120 giorni
  di storico EODHD. **Long e short** nel motore. Foglio **Excel** con tutte le operazioni (`src/xlsx.ts`, senza librerie).

**7 dicembre — lo studio delle regole**
- `ricerca/studio.ts`: tante regole provate sugli stessi prezzi, uscite dalla A alla Z, quanto tempo si resta dentro,
  anche una giornata sola. `ricerca/oggi.ts` (che fine hanno fatto i segnali di oggi), `ricerca/verifica.ts` (se il
  gestore avesse detto sì), `ricerca/prezzi-fermi.ts` (perché arrivano gli avvisi).
- Scelte con l'utente: Milano `segue-1.5-dopo-30` R, Nasdaq `segue-1.5-dopo-30` P, insieme (long e short).

**8–9 dicembre — piattaforma e app**
- Piattaforma «Milano e Nasdaq su una pagina», 3D, candele 1/5/15/30/60 minuti, quotazioni in diretta, cosa fa il desk
  adesso, tema chiaro/scuro, scorrere nel passato, scostamento in percentuale, le cinque grandi borse del mondo,
  indici del mondo in diretta (ritardati ~15 min dalla fonte; il FTSE MIB la fonte non lo dà).
- Programma per Ubuntu (`.deb`) e app Android (`.apk`) chiamata **08/18/28**, con icona scelta dall'utente (il tabellone
  «G3»: 08 verde, 18 bianco, 28 rosso su blu notte); versione semplice per il telefono.
- Tasto **«Chiudi posizioni aperte»** (decide l'utente quando chiudere).
- Studio «obiettivo +1% al giorno» sul Nasdaq. Domande dell'utente sul «book» (nessuna modifica), su Termux, su
  GitHub Actions, su Conto Arancio, sullo spazio del PC (fatta pulizia guidata).
- 9/12: Milano passa all'uscita T, poi la sera a P.

**12–13 dicembre — prove da sole, sito, report**
- `ricerca/settimana.ts` (la settimana delle due prove). **`bun run prove accendi`**: le due prove come servizi.
- **Il sito dei risultati** su un repository GitHub pubblico dell'utente, dati **cifrati**, link usa-e-getta dal bot
  del sito (`/codice`, `/email`; ogni link vale due ore; codice di 22 caratteri dopo il `#`). Giorni passati da
  sfogliare; sul PC i due desk affiancati; come app sul telefono («Aggiungi a schermata Home»).
- Dal sito, passando dal Telegram dell'utente: **chiudere una posizione o tutte**, **cambiare strategia**, **rimettere
  una copia salvata** delle regole, ricevere l'**Excel**.
- **Report di fine giornata** (10 minuti dopo la chiusura): la prova e la stessa giornata rifatta con tutte le 1428 voci
  del menu, solo come numeri; anche sul sito. Avviso se una prova si ferma a borsa aperta. Strategia di ogni giorno e
  linea del patrimonio sul sito.
- 13/12: `prove accendi` dice «già ACCESA» se un servizio è già acceso.

**14–16 dicembre — controlli e analisi**
- `prove stato` dice quando sono state scritte le ultime righe (oggi/ieri/data), e che è normale se oggi non c'è
  ancora niente.
- Domande: come girano le prove senza comandi (servizi systemd), PC spento (vedi sopra), i tanti «prezzo fermo».
- **16/12 — `bun run occasioni`** (`ricerca/occasioni.ts`): l'analisi a posteriori chiesta dall'utente, «senza variare
  la strategia: perché non ha intercettato un long o uno short vincente, e se c'erano segnali che potevano aiutare».
  Risposte dell'utente alle domande: Milano e Nasdaq; giorni della prova + 2–3 mesi di storico; soglia ±1%
  dall'apertura; indizi = chiusura del giorno prima, prima mattina, notizie, Wall Street/mercato; gira **sul PC**;
  risultato **per email** (all'indirizzo già impostato per l'email del sito); **solo fatti sintetici**.

**17–19 dicembre**
- L'utente era su un altro PC e non ha potuto lanciare `bun run occasioni`: ha scelto di **aspettare di tornare a
  casa** (nessuna versione ridotta). Il risultato **non è ancora stato visto**.

## 10. L'analisi delle occasioni (`bun run occasioni`): come leggerla

- **La prova**: un'occasione è un titolo della lista che dall'apertura arriva a +1% (long) o −1% (short) prima della
  chiusura del desk. Per ognuna: presa o no, e perché (segnale rifiutato per posizioni piene o da un altro limite,
  scartato dal gestore, rimasto a metà; prova spenta o partita tardi; soglia nei primi minuti, prima dei primi prezzi;
  prezzo fermo proprio in quel momento; nessun segnale), e quante sono arrivate nella prima mezz'ora. Le 10 mancate
  più grandi con accanto i loro indizi.
- **Gli indizi** (ultimi 3 mesi): ieri ±2%, ieri chiuso vicino a massimo/minimo, salto all'apertura ±1%, prima mezz'ora
  ±0,5% (poi l'esito da lì in poi), mercato ±0,5% (Milano: Wall Street dopo la chiusura di Milano; Nasdaq: salto medio
  della lista), notizia specifica nella notte, notizia di tono negativo. Per ognuno: quante volte poi arriva prima
  +1% o −1%, contro il solito. **✓** = la differenza (≥5 punti) c'è in tutte e due le metà del periodo; «pochi» = meno
  di 30 casi.
- Limiti: per Milano la fonte **non ha notizie** (risponde «simbolo non trovato») e **non ha lo storico al minuto**
  (fuori dalla prova si usano i prezzi di fine giornata: si vede se tocca +1%/−1%, non quale prima). Per il Nasdaq
  servono i minuti salvati: se sono pochi il testo suggerisce `bun run nasdaq scarica`.
- Quando l'utente incolla il testo, va **spiegato in parole semplici**, restando sui fatti (niente regole proposte,
  a meno che non sia lui a chiederlo).

## 11. I comandi che l'utente usa di più

```sh
cd ~/v1/desk-trading && bun run prove stato          # le due prove sono accese? cosa hanno scritto e quando
cd ~/v1/desk-trading && git pull && bun run prove riavvia && bun run sito riavvia   # dopo un aggiornamento
cd ~/v1/desk-trading && bun run regole               # cosa c'è in REGOLE.md (Milano); Nasdaq: bun run nasdaq regole
cd ~/v1/desk-trading && bun run occasioni            # occasioni mancate e indizi (anche per email)
cd ~/v1/desk-trading && bun ricerca/oggi.ts [nasdaq]          # i segnali di oggi
cd ~/v1/desk-trading && bun ricerca/verifica.ts [nasdaq] [giorno]   # se il gestore avesse detto sì
cd ~/v1/desk-trading && bun ricerca/studio.ts [nasdaq] [giorno]     # lo studio delle regole
cd ~/v1/desk-trading && bun ricerca/settimana.ts                  # la settimana delle due prove
cd ~/v1/desk-trading && bun run report [milano|nasdaq] [giorno]   # il report di fine giornata a mano
cd ~/v1/desk-trading && bun run piattaforma          # la piattaforma sul PC: http://127.0.0.1:4180
```

Da fuori casa: `/stato` ai bot di Milano e del Nasdaq; `/codice` o `/email` al bot del sito per aprire il sito.

## 12. Come lavorare da una chat nuova

- **Sul codice** (Claude Code sul web, con questo repository): si lavora sul branch `claude/new-session-iqz96h` (vedi
  il punto 3), si fanno girare i test, si fa commit e push, e si dà all'utente il comando `git pull` + riavvii.
- **Direttamente sul PC di casa**, con accesso a tutto quello che c'è lì (prove, registri, regole, comandi): l'utente
  apre Claude Code **sul PC**, nel terminale, dentro `~/v1/desk-trading` (`claude`), oppure lo segue dal telefono con
  `claude remote-control` (la sessione compare nell'app Claude Code). Anche lì valgono tutte le regole del punto 2: **i
  file dei segreti non si aprono e non si stampano mai**.
- Telegram, GitHub del sito ed email funzionano **solo dal PC** (sono i programmi del desk e del sito a usarli, con i
  segreti salvati lì).

## 13. Cose aperte

1. **Risultato di `bun run occasioni`**: da lanciare sul PC di casa, poi spiegare il testo all'utente (solo fatti).
2. **Linger**: `loginctl show-user $USER -p Linger` mai verificato.
3. **Nasdaq, posizioni da 3 a 7?** Domanda dell'utente rimasta senza decisione: con 3 posti centinaia di segnali vengono
   rifiutati. Si cambia solo se lo decide lui.
4. **PC spento**: se l'utente vuole spegnerlo, serve una delle strade del punto 6 (decisione sua).
5. **Strategia attuale**: confermare con `bun run regole` / `bun run nasdaq regole` prima di parlarne.
6. Desiderio futuro dell'utente: operare davvero sul mercato. Oggi escluso dal contratto (punto 2).

Uno strumento per fare pratica: non è consulenza finanziaria, e i risultati di una simulazione non dicono niente su
quelli futuri.
