// Il desk: mette in fila i pezzi. Segnale → gestore → controllore → preparazione → messaggio → mio tocco → registrazione.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { borsaChiusa, inIntervallo } from "./calendario.ts";
import { type Appunto, type Cervello, ErroreCervello, type Parere, rigaAppunto } from "./cervello.ts";
import { prendiRichiestaChiusura, RICHIESTA_VALIDA_MS } from "./chiusura-a-mano.ts";
import { patrimonio, type Quadro, valoreDi, type Verdetto, verificaIngresso, verificaUscita } from "./controllore.ts";
import type { Esecutore, EsitoRegistra } from "./esecutore.ts";
import { dettagliIngresso, dettagliUscita, domanda, intestazione, nomeOperazione, PERCHE_USCITA, soldi, testoStato } from "./messaggi.ts";
import { giornoLocale, hhmm, istante, minutiLocali, oraLocale, type Orologio } from "./orologio.ts";
import { calcolaPagella, type Fotografia, testoPagella } from "./pagella.ts";
import { type Ambiente, dirBarreOggi, dirEventi, dirPagelle, fileAppunti, fileStato } from "./percorsi.ts";
import { chiuse, type FontePrezzi, Prezzi, salvaBarre } from "./prezzi.ts";
import { Registro, type RuoloEvento } from "./registro.ts";
import type { Regole } from "./regole.ts";
import { caricaStato, type Giro, giornataNuova, salvaStato, type StatoDesk } from "./stato.ts";
import { paniere, usaDinamica } from "./dinamica.ts";
import { SLANCIO_POSTI, usaSlancio } from "./slancio.ts";
import { esamina, type SegnaleIngresso, valeAdesso } from "./tecnico.ts";
import { nettoDiOggi, sogliaTraguardo } from "./traguardo.ts";
import { type Aggiornamento, type Tasto, TASTI_PROPOSTA, type Telegram, toccoDa } from "./telegram.ts";
import { apre, type Barra, eShort, type Lato, latoIngresso, latoUscita, type Movimento, type Posizione, type Preparazione, type Verso, versoDi } from "./tipi.ts";

const MINUTO = 60_000;
/** Dopo l'apertura si aspetta qualche minuto prima di dare l'allarme per un titolo che non ha ancora prezzi. */
const TOLLERANZA_APERTURA_MIN = 5;
const COMANDI = ["/stato", "/stop", "/riprendi", "/diario", "/riproponi", "/sblocca"];

export interface Pezzi {
  regole: Regole;
  orologio: Orologio;
  fonte: FontePrezzi;
  esecutore: Esecutore;
  cervello: Cervello;
  telegram: Telegram;
  ambiente: Ambiente;
  /** false: niente note del mattino (replay e addestramento) */
  analista?: boolean;
  /** false: la sera non si aggiornano gli appunti */
  diario?: boolean;
  segreti?: string[];
  /** dal vivo: dopo la chiusura le barre della giornata si salvano qui */
  salvaBarreIn?: string;
  /** il file dove il tasto «Chiudi posizioni aperte» della piattaforma lascia la richiesta (solo desk e prova automatica) */
  chiusuraAMano?: string;
  /** il file dove il sito lascia la richiesta di chiudere una posizione sola */
  chiusuraUna?: string;
}

type MotivoUscita = "stop" | "obiettivo" | "regola" | "chiusura" | "emergenza" | "a_mano" | "traguardo";
/** chiusura, emergenza e a_mano: solo proposte di chiudere le posizioni. traguardo: uguale, ma si continua a guardare i prezzi di tutti */
type Modo = "operativo" | "chiusura" | "emergenza" | "a_mano" | "traguardo";

export function idOperazione(minuto: number, titolo: string, lato: Lato, regola: string, fuso: string): string {
  return `${giornoLocale(minuto, fuso)}-${oraLocale(minuto, fuso).replace(":", "")}-${titolo}-${lato}-${regola}`;
}

export class Desk {
  readonly registro: Registro;
  readonly prezzi: Prezzi;
  stato: StatoDesk;
  private fila: Promise<unknown> = Promise.resolve();
  private ultimiPrezzi: Record<string, number> = {};
  private barreOggi = new Map<string, Barra[]>();
  private sospettiVisti = new Set<string>();
  private conPrezziOggi = new Set<string>();
  private telegramGiuDetto = false;
  /** messaggi che non sono partiti mentre Telegram non rispondeva: al ritorno lo si dice */
  private nonConsegnati = 0;
  private ritornoDaDire = false;

  constructor(private p: Pezzi) {
    this.registro = new Registro(dirEventi(p.ambiente), p.regole.orari.fuso, p.segreti ?? []);
    this.prezzi = new Prezzi(p.fonte);
    this.stato = caricaStato(fileStato(p.ambiente));
  }

  // ───────────────────────────── attrezzi

  private adesso(): Date {
    return this.p.orologio.adesso();
  }

  private salva(): void {
    salvaStato(fileStato(this.p.ambiente), this.stato);
  }

  /** Minuti e messaggi si trattano uno alla volta: due giri non si pestano mai i piedi. */
  private inFila<T>(lavoro: () => Promise<T>): Promise<T> {
    const esito = this.fila.then(lavoro, lavoro);
    this.fila = esito.catch(() => {});
    return esito;
  }

  private evento(ruolo: RuoloEvento, tipo: string, titolo: string | null, testo: string, dati: Record<string, unknown> = {}): void {
    this.registro.scrivi(this.adesso(), ruolo, tipo, titolo, testo, dati);
  }

  private segnaTelegram(risponde: boolean): void {
    if (!risponde && !this.telegramGiuDetto) {
      this.evento("sistema", "telegram_giu", null, "Telegram non risponde: niente operazioni nuove; le posizioni aperte restano sorvegliate.");
    } else if (risponde && this.telegramGiuDetto) {
      this.evento("sistema", "telegram_su", null, "Telegram è tornato a rispondere.");
      this.ritornoDaDire = this.nonConsegnati > 0;
    }
    this.telegramGiuDetto = !risponde;
  }

  /** Quando Telegram torna, una riga dice quanti messaggi si sono persi: allarmi compresi. */
  private async diRitorno(): Promise<void> {
    if (!this.ritornoDaDire) return;
    const persi = this.nonConsegnati;
    this.ritornoDaDire = false;
    this.nonConsegnati = 0;
    await this.manda(null, `📡 Telegram è tornato. Mentre non rispondeva non ti sono arrivati ${persi} messaggi e non ho preparato nessuna operazione: scrivi /stato per vedere com'è la situazione.`);
  }

  private async manda(idGiro: string | null, corpo: string, tasti?: Tasto[]): Promise<number | null> {
    const testo = `${intestazione(idGiro, this.adesso(), this.p.regole.orari)}\n${corpo}`;
    const idMessaggio = await this.p.telegram.manda(testo, tasti);
    this.evento("sistema", "messaggio", null, testo, { idGiro, idMessaggio, consegnato: idMessaggio !== null, tasti: Boolean(tasti) });
    if (idMessaggio === null) this.nonConsegnati++;
    this.segnaTelegram(idMessaggio !== null);
    return idMessaggio;
  }

  private async allarme(tipo: string, titolo: string | null, testo: string, idGiro: string | null = null): Promise<void> {
    this.evento("sistema", "allarme", titolo, testo, { tipo, idGiro });
    await this.manda(idGiro, `🚨 ${testo}`);
  }

  /** true la prima volta che una chiave si accende nella giornata: serve a non ripetere lo stesso allarme ogni minuto. */
  private accendi(chiave: string): boolean {
    const { allarmi } = this.stato.giornata;
    if (allarmi.includes(chiave)) return false;
    allarmi.push(chiave);
    return true;
  }

  private spegni(chiave: string): boolean {
    const { allarmi } = this.stato.giornata;
    const i = allarmi.indexOf(chiave);
    if (i >= 0) allarmi.splice(i, 1);
    return i >= 0;
  }

  private async fotografia(): Promise<Fotografia> {
    return { saldo: await this.p.esecutore.saldo(), posizioni: await this.p.esecutore.posizioni() };
  }

  private async quadro(adesso: Date): Promise<Quadro> {
    const e = this.p.esecutore;
    return {
      regole: this.p.regole,
      adesso,
      saldo: await e.saldo(),
      posizioni: await e.posizioni(),
      movimenti: await e.movimenti(),
      preparazioni: await e.preparazioni(adesso),
      prezzi: this.ultimiPrezzi,
      fermo: this.stato.fermo,
      inPausa: this.stato.inPausa,
      bloccati: Object.keys(this.stato.bloccati),
    };
  }

  private appunti(): string {
    const file = fileAppunti(this.p.ambiente);
    return existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  }

  private nuovoGiro(id: string, titolo: string, lato: Lato, verso: Verso, regola: string, motivo: string, quantita: number, prezzo: number): Giro {
    const giro: Giro = {
      id,
      giorno: this.stato.giornata.giorno,
      titolo,
      lato,
      ...(verso === "short" ? { verso } : {}),
      regola,
      motivo,
      stato: "segnale",
      quantita,
      prezzo,
      idPreparazione: null,
      scadeAlle: null,
      parere: null,
      riproposta: false,
    };
    this.stato.giri[id] = giro;
    return giro;
  }

  // ───────────────────────────── avvio

  /** Al riavvio si rilegge il portafoglio: quello che il processo stava registrando quando è morto non si rifà mai. */
  async avvia(): Promise<void> {
    return this.inFila(async () => {
      this.evento("sistema", "avvio", null, `Desk avviato (${this.p.ambiente.ambito}).`);
      for (const giro of Object.values(this.stato.giri)) {
        if (giro.stato !== "in_registrazione") continue;
        let movimento: Movimento | undefined;
        let letto = true;
        try {
          movimento = (await this.p.esecutore.movimenti()).find((m) => m.idOperazione === giro.id);
        } catch {
          letto = false;
        }
        if (movimento) {
          giro.stato = "registrata";
          const foto = await this.fotografia();
          const pos = foto.posizioni.find((x) => x.titolo === giro.titolo);
          this.evento("esecutore", "riconciliata", giro.titolo, `Dopo il riavvio ${giro.id} risulta già nel portafoglio: non si rifà.`, {
            idGiro: giro.id,
            movimento,
            ...foto,
            stop: pos?.stop ?? null,
            obiettivo: pos?.obiettivo ?? null,
          });
          await this.manda(giro.id, `♻️ Sono ripartito mentre registravo «${nomeOperazione(giro)}». Ho riletto il portafoglio: l'operazione c'è. Non la rifaccio.`);
        } else if (letto) {
          giro.stato = "non_registrata";
          if (giro.idPreparazione) await this.p.esecutore.annulla(giro.idPreparazione);
          this.evento("esecutore", "non_registrata", giro.titolo, `Dopo il riavvio ${giro.id} non risulta nel portafoglio: resta non registrata.`, { idGiro: giro.id });
          await this.manda(giro.id, `♻️ Sono ripartito mentre registravo «${nomeOperazione(giro)}»: nel portafoglio non c'è, e da solo non la registro. Se la vuoi ancora: /riproponi.`);
        } else {
          await this.incerta(giro, "dopo il riavvio non riesco a rileggere il portafoglio");
        }
      }
      this.salva();
    });
  }

  /** Il messaggio d'apertura: dice che il desk è acceso, su cosa lavora e come gli si parla. */
  async apri(): Promise<void> {
    return this.inFila(async () => {
      const { titoli, orari } = this.p.regole;
      await this.manda(null, `👋 Desk acceso sul portafoglio simulato. Seguo ${titoli.join(", ")} dalle ${hhmm(orari.apertura)} alle ${hhmm(orari.chiusura)}, ora della borsa. Comandi: ${COMANDI.join(", ")}.`);
      this.salva();
    });
  }

  // ───────────────────────────── il minuto

  /** Da chiamare una volta al minuto. Decide in che momento della giornata siamo e fa quello che tocca. */
  async minuto(): Promise<void> {
    return this.inFila(() => this.unMinuto());
  }

  private async unMinuto(): Promise<void> {
    const adesso = this.adesso();
    const { orari } = this.p.regole;
    const giorno = giornoLocale(adesso, orari.fuso);
    if (this.stato.giornata.giorno !== giorno) await this.nuovaGiornata(giorno);
    const g = this.stato.giornata;
    if (this.p.chiusuraAMano) await this.chiusuraAMano(adesso, this.p.chiusuraAMano, false);
    if (this.p.chiusuraUna) await this.chiusuraAMano(adesso, this.p.chiusuraUna, true);

    const chiusa = borsaChiusa(giorno, orari.borsa);
    if (chiusa) {
      if (!g.chiusaDetta) {
        g.chiusaDetta = true;
        this.evento("sistema", "borsa_chiusa", null, `Oggi la borsa è chiusa (${chiusa}): il desk non fa niente.`);
        await this.manda(null, `🚪 Oggi la borsa è chiusa (${chiusa}): il desk non fa niente.`);
      }
      this.salva();
      return;
    }

    await this.scadenze(adesso);
    await this.controllaSilenzio(adesso);
    const ora = minutiLocali(adesso, orari.fuso);
    if (orari.note !== null && ora >= orari.note && ora < orari.apertura && !g.noteFatte) await this.noteDelMattino();

    if (ora >= orari.chiusura) {
      if (!g.chiusuraDetta) {
        g.chiusuraDetta = true;
        this.evento("sistema", "ora_di_chiusura", null, `Sono le ${hhmm(orari.chiusura)}: ora di chiusura di REGOLE.md. Si propone di chiudere tutto.`);
      }
      // Fatta la pagella la giornata è finita: niente più prezzi né proposte fino alla prossima apertura.
      if (!g.pagellaFatta) {
        await this.giroTitoli(adesso, "chiusura");
        await this.forseFineGiornata();
      }
    } else if (ora >= orari.apertura) {
      if (!g.aperturaDetta) {
        g.aperturaDetta = true;
        this.evento("sistema", "apertura", null, `Il desk comincia a guardare i prezzi (${hhmm(orari.apertura)}–${hhmm(orari.chiusura)}).`);
      }
      if (inIntervallo(ora, orari.intervallo)) {
        // Nell'intervallo di metà seduta la borsa non scambia: i prezzi fermi sono normali, e non c'è niente da proporre né da chiudere.
        if (!g.intervalloDetto) {
          g.intervalloDetto = true;
          const { da, a } = orari.intervallo!;
          this.evento("sistema", "intervallo", null, `La borsa è nell'intervallo di metà seduta (${hhmm(da)}–${hhmm(a)}): il desk aspetta, senza proposte e senza allarmi.`);
          await this.manda(null, `☕ La borsa è nell'intervallo di metà seduta: fino alle ${hhmm(a)} (ora della borsa) non si scambia e il desk aspetta.`);
        }
      } else await this.giroTitoli(adesso, this.stato.fermo ? "emergenza" : (await this.alTraguardo(adesso)) ? "traguardo" : "operativo");
    } else if (this.stato.fermo) {
      await this.giroTitoli(adesso, "emergenza");
    }
    await this.diRitorno();
    this.salva();
  }

  /**
   * Il tasto «Chiudi posizioni aperte» della piattaforma, o un «Chiudi» del sito: se c'è una richiesta, si propone di
   * chiudere ogni posizione (o quella sola chiesta), long e short, una proposta per posizione e coi controlli di sempre.
   * Poi il desk continua a lavorare come sempre.
   * Conta l'ora vera, non quella del desk: nella prova automatica il desk può lavorare in differita.
   */
  private async chiusuraAMano(adesso: Date, file: string, una: boolean): Promise<void> {
    const r = prendiRichiestaChiusura(file, Date.now());
    if (r.stato === "nessuna") return;
    // Dal file di una posizione sola, una richiesta senza titolo (o con un titolo storto) non vuol mai dire «tutte».
    if (una && !r.titolo) {
      this.evento("io", "chiusura_a_mano", null, "È arrivata una richiesta di chiudere una posizione, ma non si capisce quale: non si chiude niente.", { chiesta: r.chiesta, esito: "no", da: r.da });
      await this.manda(null, "✋ Mi è arrivata una richiesta di chiudere una posizione, ma non si capisce quale: non chiudo niente.");
      return;
    }
    const daDove = r.da === "sito" ? "Dal sito" : "Dalla piattaforma";
    const cosa = r.titolo ? `di chiudere ${r.titolo}` : "di chiudere le posizioni aperte";
    const { orari } = this.p.regole;
    const g = this.stato.giornata;
    const ora = minutiLocali(adesso, orari.fuso);
    const chiusa = borsaChiusa(g.giorno, orari.borsa);
    let no: string | null = null;
    if (r.stato === "scaduta") no = `la richiesta mi è arrivata dopo più di ${RICHIESTA_VALIDA_MS / MINUTO} minuti, e così vecchia non vale più`;
    else if (chiusa) no = `oggi la borsa è chiusa (${chiusa})`;
    else if (ora < orari.apertura) no = `il desk comincia a guardare i prezzi alle ${hhmm(orari.apertura)}`;
    else if (g.pagellaFatta) no = "la giornata è già finita";
    else if (inIntervallo(ora, orari.intervallo)) no = `la borsa è nell'intervallo di metà seduta fino alle ${hhmm(orari.intervallo!.a)} e non si scambia`;
    if (no) {
      this.evento("io", "chiusura_a_mano", r.titolo, `${daDove} hai chiesto ${cosa}, ma ${no}: non si chiude niente.`, { chiesta: r.chiesta, esito: "no", da: r.da });
      await this.manda(null, `✋ ${daDove} mi hai chiesto ${cosa}, ma ${no}: non chiudo niente.`);
      return;
    }
    // Un «Lascia stare» di una richiesta di prima non vale per questa: il tasto l'hai toccato di nuovo.
    g.lasciate = g.lasciate.filter((x) => !x.endsWith(":a_mano") || (r.titolo !== null && !x.startsWith(`${r.titolo}:`)));
    if (r.titolo) {
      const tutte = await this.p.esecutore.posizioni().catch(() => null);
      const pos = tutte?.find((x) => x.titolo === r.titolo) ?? null;
      const esito = tutte && !pos ? "nessuna" : "si";
      this.evento("io", "chiusura_a_mano", r.titolo, `${daDove} hai chiesto ${cosa}${tutte && !pos ? ", ma non è tra le posizioni aperte" : ""}.`, { chiesta: r.chiesta, esito, da: r.da, titoli: pos ? [r.titolo] : [] });
      if (tutte && !pos) {
        await this.manda(null, `✋ ${daDove} mi hai chiesto di chiudere ${r.titolo}, ma non è tra le posizioni aperte: non chiudo niente.`);
        return;
      }
      if (pos) await this.manda(null, `✋ ${daDove} mi hai chiesto di chiudere ${r.titolo}${eShort(pos) ? " (short)" : ""}: ti propongo di chiuderla. Le altre posizioni restano come sono, e il desk continua a lavorare come sempre.`);
      await this.giroTitoli(adesso, "a_mano", r.titolo);
      return;
    }
    const aperte = await this.p.esecutore.posizioni().catch(() => null);
    const nomi = (aperte ?? []).map((x) => `${x.titolo}${eShort(x) ? " (short)" : ""}`).join(", ");
    this.evento("io", "chiusura_a_mano", null, `${daDove} hai chiesto di chiudere tutte le posizioni aperte${aperte ? `: ${nomi || "non ce n'è nessuna"}` : ""}.`, {
      chiesta: r.chiesta,
      esito: "si",
      da: r.da,
      titoli: (aperte ?? []).map((x) => x.titolo),
    });
    if (aperte && !aperte.length) {
      await this.manda(null, `✋ ${daDove} mi hai chiesto di chiudere le posizioni aperte, ma non ce n'è nessuna.`);
      return;
    }
    if (aperte) {
      await this.manda(null, `✋ ${daDove} mi hai chiesto di chiudere tutte le posizioni aperte: ti propongo di chiudere ${nomi}, una proposta per posizione. Dopo il desk continua a lavorare come sempre.`);
    }
    await this.giroTitoli(adesso, "a_mano");
  }

  private async nuovaGiornata(giorno: string): Promise<void> {
    // Dei giri dei giorni passati si tengono solo quelli ancora aperti: scadranno con le regole di sempre.
    for (const [id, giro] of Object.entries(this.stato.giri)) {
      if (giro.giorno !== giorno && giro.stato !== "in_attesa" && giro.stato !== "in_registrazione") delete this.stato.giri[id];
    }
    this.stato.giornata = giornataNuova(giorno);
    this.barreOggi.clear();
    this.conPrezziOggi.clear();
    this.sospettiVisti.clear();
    const foto = await this.fotografia().catch(() => null);
    const { titoli, orari } = this.p.regole;
    this.evento("sistema", "giornata", null, `Comincia la giornata ${giorno}.`, {
      saldo: foto?.saldo ?? null,
      posizioni: foto?.posizioni ?? [],
      titoli,
      apertura: hhmm(orari.apertura),
      chiusura: hhmm(orari.chiusura),
      fuso: orari.fuso,
    });
  }

  private async scadenze(adesso: Date): Promise<void> {
    for (const giro of Object.values(this.stato.giri)) {
      if (giro.stato === "in_attesa" && giro.scadeAlle !== null && +adesso > giro.scadeAlle) await this.scade(giro);
    }
  }

  private async scade(giro: Giro): Promise<void> {
    giro.stato = "scaduta";
    if (giro.idPreparazione) await this.p.esecutore.annulla(giro.idPreparazione, "scaduta");
    this.evento("sistema", "scaduta", giro.titolo, `La proposta ${giro.idPreparazione} è scaduta senza un tocco: operazione abbandonata.`, {
      idGiro: giro.id,
      idPreparazione: giro.idPreparazione,
    });
    const seguito = apre(giro)
      ? "Con /riproponi ricontrollo la regola sui prezzi di adesso."
      : `Non ho ${eShort(giro) ? "ricomprato" : "venduto"} niente: la ripropongo finché la condizione resta vera.`;
    await this.manda(giro.id, `⌛ Proposta ${giro.idPreparazione} scaduta senza risposta: operazione abbandonata. ${seguito}`);
  }

  private async controllaSilenzio(adesso: Date): Promise<void> {
    const minuti = this.p.regole.limiti.silenzioMinuti;
    if (this.stato.inPausa || this.stato.attesaDal === null || +adesso - this.stato.attesaDal <= minuti * MINUTO) return;
    this.stato.inPausa = true;
    this.evento("controllore", "pausa", null, `Nessuna tua risposta da più di ${minuti} minuti: niente operazioni nuove finché non arriva /riprendi.`);
    await this.manda(null, `⏸ Non rispondi da più di ${minuti} minuti: niente operazioni nuove finché non scrivi /riprendi. Le posizioni aperte restano sorvegliate.`);
  }

  private async noteDelMattino(): Promise<void> {
    const g = this.stato.giornata;
    g.noteFatte = true;
    if (this.p.analista === false) return;
    try {
      g.note = await this.p.cervello.analista(this.p.regole.titoli, this.appunti(), g.giorno);
      for (const n of g.note) this.evento("analista", "note", n.titolo, n.riassunto, { fonti: n.fonti });
      const righe = g.note.map((n) => `• ${n.titolo}: ${n.riassunto}\n  Fonti: ${n.fonti.join(" ") || "nessuna"}`);
      await this.manda(null, `🗞 Note del mattino\n${righe.join("\n") || "L'analista non ha trovato niente da segnalare."}`);
    } catch (e) {
      const perche = e instanceof ErroreCervello ? e.message : "errore imprevisto";
      this.evento("analista", "errore", null, `L'analista non ha prodotto le note del mattino: ${perche}.`);
      await this.allarme("cervello", null, `Errore del cervello: oggi niente note del mattino (${perche}).`);
    }
  }

  // ───────────────────────────── il tecnico su ogni titolo

  /** La giornata è arrivata al traguardo di REGOLE.md? Una volta arrivata, lo resta fino a domani. */
  private async alTraguardo(adesso: Date): Promise<boolean> {
    const { regole } = this.p;
    const g = this.stato.giornata;
    if (g.traguardo) return true;
    const soglia = sogliaTraguardo(regole);
    if (soglia === null) return false;
    let netto: number;
    try {
      const aperte: { pos: Posizione; prezzo: number }[] = [];
      for (const pos of await this.p.esecutore.posizioni()) {
        const esame = esamina(pos.titolo, (await this.prezzi.barre(pos.titolo, adesso)).barre, regole, adesso, pos);
        // su un minuto sospetto non si decide: si riguarda tra un minuto
        if (esame.stato === "sospetto") return false;
        aperte.push({ pos, prezzo: esame.ultima && esame.ultima.t + MINUTO > pos.apertaAlle ? esame.ultima.c : pos.prezzoCarico });
      }
      netto = nettoDiOggi(await this.p.esecutore.movimenti(), aperte, regole, adesso);
    } catch {
      return false; // il portafoglio non si legge: lo dice già il giro dei titoli
    }
    if (netto < soglia) return false;
    g.traguardo = +adesso;
    this.evento("controllore", "traguardo", null, `La giornata è a +${soldi(netto)} tolti i costi: è arrivata al traguardo di ${soldi(soglia)}. Si chiude tutto, e fino a domani non si apre più niente.`, { netto, soglia });
    await this.manda(null, `🏁 Traguardo: la giornata è a +${soldi(netto)} tolti i costi (ne bastavano ${soldi(soglia)}). Chiudo tutto, e fino a domani non apro più niente.`);
    this.salva();
    return true;
  }

  /** operativo: segnali d'ingresso e d'uscita. chiusura, emergenza e a_mano: solo proposte di chiudere le posizioni. */
  private async giroTitoli(adesso: Date, modo: Modo, solo: string | null = null): Promise<void> {
    const { regole } = this.p;
    let posizioni: Posizione[];
    try {
      posizioni = await this.p.esecutore.posizioni();
    } catch {
      if (this.accendi("portafoglio")) await this.allarme("portafoglio", null, "Non riesco a leggere il portafoglio simulato: finché non torna non propongo niente.");
      return;
    }
    this.spegni("portafoglio");
    const inPortafoglio = posizioni.map((x) => x.titolo);
    // chiudendo a mano una posizione sola, si guarda solo quella
    const daGuardare = modo === "operativo" || modo === "traguardo" ? [...new Set([...regole.titoli, ...inPortafoglio])] : inPortafoglio.filter((t) => solo === null || t === solo);
    const ora = minutiLocali(adesso, regole.orari.fuso);
    const dopoApertura = ora - regole.orari.apertura;
    const { intervallo } = regole.orari;
    // Appena finito l'intervallo l'ultimo prezzo è per forza quello di prima: si aspetta qualche minuto, come all'apertura.
    const appenaRipresa = intervallo !== null && ora >= intervallo.a && ora - intervallo.a < TOLLERANZA_APERTURA_MIN;

    const slancio = usaSlancio(regole);
    const candidati: SegnaleIngresso[] = [];
    // La Dinamica esce se il mercato va contro: prima servono i prezzi di tutte le azioni, poi si guarda ognuna.
    const dinamica = usaDinamica(regole);
    const letti = new Map<string, Awaited<ReturnType<typeof this.prezzi.barre>>>();
    if (dinamica && modo === "operativo") for (const titolo of daGuardare) letti.set(titolo, await this.prezzi.barre(titolo, adesso));
    const mercato = letti.size ? paniere([...letti.values()].map((x) => chiuse(x.barre, adesso)), +istante(giornoLocale(adesso, regole.orari.fuso), 0, regole.orari.fuso)) : undefined;
    for (const titolo of daGuardare) {
      const pos = posizioni.find((x) => x.titolo === titolo) ?? null;
      const { barre, errore } = letti.get(titolo) ?? (await this.prezzi.barre(titolo, adesso));
      if (errore) {
        if (this.accendi(`fonte:${titolo}`)) this.evento("sistema", "errore_prezzi", titolo, `Prezzi di ${titolo}: ${errore}.`);
      } else this.spegni(`fonte:${titolo}`);

      const esame = esamina(titolo, barre, regole, adesso, pos, mercato);
      if (esame.stato === "fermo" || esame.stato === "vuoto") {
        const daSegnalare = !appenaRipresa && (pos !== null || this.conPrezziOggi.has(titolo) || dopoApertura >= TOLLERANZA_APERTURA_MIN);
        if (daSegnalare && this.accendi(`fermo:${titolo}`)) {
          const da = esame.ultima ? `l'ultimo è delle ${oraLocale(esame.ultima.t + MINUTO, regole.orari.fuso)}` : "non ne è arrivato nessuno";
          this.evento("tecnico", "prezzo_fermo", titolo, `Prezzi di ${titolo} fermi (${da}): nessun segnale finché non ripartono.`);
          await this.allarme("prezzo_fermo", titolo, `Prezzo fermo su ${titolo} (${da}): niente segnali${pos ? " e niente uscite" : ""} finché non riparte.`);
        }
        continue;
      }
      this.conPrezziOggi.add(titolo);
      this.ricorda(titolo, barre);
      if (this.spegni(`fermo:${titolo}`)) this.evento("tecnico", "prezzo_ripartito", titolo, `I prezzi di ${titolo} sono ripartiti.`);
      if (esame.stato === "sospetto") {
        const u = esame.ultima!;
        if (!this.sospettiVisti.has(`${titolo}:${u.t}`)) {
          this.sospettiVisti.add(`${titolo}:${u.t}`);
          this.evento("tecnico", "minuto_sospetto", titolo, `Minuto sospetto su ${titolo} (${soldi(u.c)}): troppo lontano dai minuti prima. Nessun segnale e nessuna uscita.`, {
            minuto: u.t,
            prezzo: u.c,
          });
        }
        continue;
      }
      this.ultimiPrezzi[titolo] = esame.prezzo!;
      if (this.stato.bloccati[titolo]) continue;

      if (pos) {
        // Se la chiusura di tutto l'ho lasciata stare, la posizione resta sorvegliata come sempre: stop, obiettivo, uscita della regola.
        const daChiudere = modo !== "operativo" && !this.stato.giornata.lasciate.includes(`${titolo}:${modo}`);
        if (daChiudere) await this.giroUscita(pos, modo, esame.prezzo!, Math.floor(+adesso / MINUTO) * MINUTO);
        else if (esame.uscita && modo !== "a_mano") await this.giroUscita(pos, esame.uscita.motivo, esame.uscita.prezzo, esame.uscita.minuto);
      } else if (modo === "operativo") {
        // Con la giornata a metà (desk acceso tardi, o spento a lungo) apertura, massimi e medie del giorno non tornano: niente nuovi ingressi.
        const vuoto = this.prezzi.incompleto(titolo, adesso);
        if (vuoto) {
          if (this.accendi(`incompleto:${titolo}`)) await this.allarme("giornata_incompleta", titolo, `Su ${titolo} ${vuoto}: oggi non propongo ingressi su questo titolo. Le posizioni aperte restano sorvegliate.`);
        } else for (const s of esame.ingressi) {
          if (slancio || dinamica) candidati.push(s);
          else await this.giroIngresso(s);
        }
      }
    }
    // La scelta va fatta su tutti i titoli, prima di preparare la prima proposta.
    if (slancio && modo === "operativo" && dopoApertura === 31 && this.accendi("slancio:scelta")) {
      this.salva(); // anche al riavvio: una sola selezione, niente rimpiazzi o nuovi ingressi
      candidati.sort((a, b) => b.priorita! - a.priorita! || a.titolo.localeCompare(b.titolo));
      for (const s of candidati.slice(0, Math.min(SLANCIO_POSTI, regole.limiti.posizioniAperte))) {
        if (+this.adesso() - (s.minuto + MINUTO) > 3 * MINUTO) break;
        await this.giroIngresso(s);
      }
    }
    if (dinamica && modo === "operativo" && candidati.length) await this.scegliDinamica(candidati);
  }

  /** I posti liberi vanno a chi si è mosso di più negli ultimi minuti. Chi non trova posto non è un rifiuto: tra un minuto si riguarda. */
  private async scegliDinamica(candidati: SegnaleIngresso[]): Promise<void> {
    const { limiti } = this.p.regole;
    candidati.sort((a, b) => b.priorita! - a.priorita! || a.titolo.localeCompare(b.titolo));
    const presi = (q: Quadro) => q.posizioni.length + q.preparazioni.filter(apre).length;
    for (const s of candidati) {
      let q: Quadro;
      try {
        q = await this.quadro(this.adesso());
      } catch {
        return;
      }
      if (presi(q) >= limiti.posizioniAperte) return;
      // proposta un minuto fa e non ancora registrata: è già il suo turno
      if (q.preparazioni.some((x) => x.titolo === s.titolo)) continue;
      const tetto = valoreDi(limiti.pesoPosizione, patrimonio(q));
      if (s.prezzo > tetto) {
        if (this.accendi(`caro:${s.titolo}`)) this.evento("controllore", "troppo_caro", s.titolo, `${s.titolo} costa ${soldi(s.prezzo)} l'una, più dei ${soldi(tetto)} di un posto: oggi non si può prendere.`);
        continue;
      }
      const prima = presi(q);
      await this.giroIngresso(s);
      // rifiutata (per esempio dal tetto di perdita del giorno): le altre avrebbero la stessa risposta
      if (presi(await this.quadro(this.adesso()).catch(() => q)) <= prima) return;
    }
  }

  /** Tiene da parte le barre di oggi: dal vivo servono alla sala operativa e, dopo la chiusura, al salvataggio. */
  private ricorda(titolo: string, barre: Barra[]): void {
    if (!this.p.salvaBarreIn) return;
    const { fuso } = this.p.regole.orari;
    const oggi = barre.filter((b) => giornoLocale(b.t, fuso) === this.stato.giornata.giorno);
    this.barreOggi.set(titolo, oggi);
    const cartella = dirBarreOggi(this.p.ambiente);
    mkdirSync(cartella, { recursive: true });
    const file = join(cartella, `${titolo}.json`);
    writeFileSync(`${file}.tmp`, JSON.stringify({ titolo, giorno: this.stato.giornata.giorno, barre: oggi }));
    renameSync(`${file}.tmp`, file);
  }

  // ───────────────────────────── il giro di un'operazione

  /** Il percorso di un segnale d'ingresso. Qui non si registra niente: al massimo si arriva a una proposta. */
  async giroIngresso(s: SegnaleIngresso): Promise<void> {
    const adesso = this.adesso();
    const { regole } = this.p;
    // Il verso lo dice la regola: long si entra comprando, short si entra vendendo allo scoperto.
    const verso = versoDi(s);
    const short = verso === "short";
    const id = idOperazione(s.minuto, s.titolo, latoIngresso(verso), s.regola, regole.orari.fuso);
    if (this.stato.giri[id]) return;
    const giro = this.nuovoGiro(id, s.titolo, latoIngresso(verso), verso, s.regola, "ingresso", 0, s.prezzo);
    this.evento("tecnico", "segnale", s.titolo, `Segnale d'ingresso${short ? " short" : ""} su ${s.titolo}: la regola «${s.regola}» è scattata a ${soldi(s.prezzo)}.`, {
      idGiro: id,
      regola: s.regola,
      ...(short ? { verso } : {}),
      prezzo: s.prezzo,
      stop: s.stop,
      obiettivo: s.obiettivo,
      minuto: s.minuto,
    });
    const regola = regole.regole.find((r) => r.nome === s.regola);
    const richiesta = { titolo: s.titolo, ...(short ? { verso } : {}), prezzo: s.prezzo, stop: s.stop, importo: regola?.importo ?? null };
    const illeggibile: Verdetto = { ok: false, codice: "portafoglio", motivo: "non riesco a leggere il portafoglio simulato" };

    let quadro: Quadro;
    try {
      quadro = await this.quadro(adesso);
    } catch {
      return this.rifiuta(giro, illeggibile);
    }
    // Lo stesso segnale già visto da un altro processo: l'operazione esiste, non si rifà niente.
    if (quadro.movimenti.some((m) => m.idOperazione === id) || quadro.preparazioni.some((x) => x.idOperazione === id)) return this.doppione(giro);

    // Primo passaggio dal controllore prima di chiamare il gestore: un segnale già fuori dai limiti non costa una chiamata a Claude.
    let v = verificaIngresso(richiesta, quadro);
    if (!v.ok) return this.rifiuta(giro, v);
    if (this.p.telegram.giu) return this.rifiuta(giro, { codice: "telegram", motivo: "Telegram non risponde, e senza il tuo sì non si prepara niente" });

    let parere: Parere;
    try {
      parere = await this.p.cervello.gestore({
        segnale: { titolo: s.titolo, regola: s.regola, ...(short ? { verso: "short: si vende allo scoperto per ricomprare più in basso" } : {}), condizione: regola?.testo.ingresso, prezzo: s.prezzo, stop: s.stop, obiettivo: s.obiettivo, ora: oraLocale(s.minuto, regole.orari.fuso) },
        noteDelMattino: this.stato.giornata.note,
        portafoglio: { saldo: quadro.saldo, patrimonio: patrimonio(quadro), operazioniOggi: quadro.movimenti.filter((m) => giornoLocale(m.ts, regole.orari.fuso) === giro.giorno).length },
        posizioni: quadro.posizioni,
        appunti: this.appunti(),
      });
    } catch (e) {
      const perche = e instanceof ErroreCervello ? e.message : "errore imprevisto";
      giro.stato = "scartato";
      this.evento("gestore", "errore", s.titolo, `Il gestore non ha dato un parere valido (${perche}): segnale scartato.`, { idGiro: id });
      return this.allarme("cervello", s.titolo, `Errore del cervello su ${s.titolo}: ${perche}. Il segnale è scartato.`, id);
    }
    giro.parere = parere;
    this.evento("gestore", "parere", s.titolo, `Il gestore dice «${parere.decisione}» (fiducia ${parere.fiducia}): ${parere.perche}`, { idGiro: id, ...parere });
    if (parere.decisione === "scarta") {
      giro.stato = "scartato";
      return;
    }

    // Mentre il gestore pensava il portafoglio può essere cambiato: i limiti si ricontrollano sull'ora di adesso.
    const dopo = this.adesso();
    try {
      quadro = await this.quadro(dopo);
      v = verificaIngresso(richiesta, quadro);
    } catch {
      v = illeggibile;
    }
    if (!v.ok) return this.rifiuta(giro, v);
    giro.quantita = v.quantita;
    this.evento("controllore", "via_libera", s.titolo, `Dentro i limiti: ${v.quantita} pezzi di ${s.titolo}, se va male costa al massimo ${soldi(v.costo)}.${v.ridotta ? ` Quantità ${v.ridotta}.` : ""}`, {
      idGiro: id,
      quantita: v.quantita,
      importo: v.importo,
      costo: v.costo,
      ridotta: v.ridotta,
    });
    const via = v;
    await this.proponi(giro, s.stop, s.obiettivo, parere.perche, (prep) => dettagliIngresso(prep, regola, giro, via, quadro));
  }

  private async giroUscita(pos: Posizione, motivo: MotivoUscita, prezzo: number, minuto: number): Promise<void> {
    if (this.stato.giornata.lasciate.includes(`${pos.titolo}:${motivo}`)) return;
    const aperto = Object.values(this.stato.giri).some((x) => x.titolo === pos.titolo && !apre(x) && (x.stato === "in_attesa" || x.stato === "in_registrazione"));
    if (aperto) return;
    if (this.p.telegram.giu) {
      if (this.accendi(`muto:${pos.titolo}`)) this.evento("sistema", "uscita_in_sospeso", pos.titolo, `Su ${pos.titolo} ci sarebbe un'uscita da proporre (${motivo}), ma Telegram non risponde: la posizione resta sorvegliata.`);
      return;
    }
    this.spegni(`muto:${pos.titolo}`);
    const etichetta = motivo === "regola" ? pos.regola : motivo === "stop" || motivo === "obiettivo" ? `${pos.regola}-${motivo}` : motivo;
    // Un long si chiude vendendo, uno short ricomprando.
    const verso = versoDi(pos);
    const id = idOperazione(minuto, pos.titolo, latoUscita(verso), etichetta, this.p.regole.orari.fuso);
    if (this.stato.giri[id]) return;
    const giro = this.nuovoGiro(id, pos.titolo, latoUscita(verso), verso, etichetta, motivo, pos.quantita, prezzo);
    const perche = PERCHE_USCITA[motivo]!(pos);
    // Chiudere a mano non nasce da un segnale del tecnico: l'ora di chiusura, /stop, il tasto della piattaforma o del sito.
    const daOrologio = motivo === "chiusura" || motivo === "emergenza" || motivo === "a_mano" || motivo === "traguardo";
    this.evento(daOrologio ? "sistema" : "tecnico", daOrologio ? "chiusura" : "segnale_uscita", pos.titolo, `Uscita da ${pos.titolo}: ${perche}.`, {
      idGiro: id,
      motivo,
      prezzo,
      minuto,
    });
    let v: Verdetto;
    try {
      v = verificaUscita({ titolo: pos.titolo, quantita: pos.quantita, prezzo }, await this.quadro(this.adesso()));
    } catch {
      v = { ok: false, codice: "portafoglio", motivo: "non riesco a leggere il portafoglio simulato" };
    }
    if (!v.ok) return this.rifiuta(giro, v);
    await this.proponi(giro, null, null, perche, (prep) => dettagliUscita(prep, pos, perche));
  }

  private async rifiuta(giro: Giro, v: { codice: string; motivo: string }): Promise<void> {
    giro.stato = "rifiutato";
    this.evento("controllore", "rifiuto", giro.titolo, `Rifiutata ${giro.id}: ${v.motivo}.`, { idGiro: giro.id, codice: v.codice });
    await this.manda(giro.id, `⛔ Rifiutata dal controllore: ${nomeOperazione(giro)}.\nMotivo: ${v.motivo}.`);
  }

  private doppione(giro: Giro): void {
    giro.stato = "doppione";
    this.evento("esecutore", "doppione", giro.titolo, `${giro.id} esiste già nel portafoglio o tra le proposte in attesa: non si prepara una seconda volta.`, { idGiro: giro.id });
  }

  /** Prepara l'operazione e manda i due messaggi. Da qui in poi tutto resta fermo finché non arriva un mio tocco. */
  private async proponi(giro: Giro, stop: number | null, obiettivo: number | null, perche: string, dettagli: (prep: Preparazione) => string): Promise<void> {
    const adesso = this.adesso();
    const esito = await this.p.esecutore.prepara(
      { idOperazione: giro.id, titolo: giro.titolo, lato: giro.lato, ...(giro.verso ? { verso: giro.verso } : {}), quantita: giro.quantita, prezzo: giro.prezzo, stop, obiettivo, regola: giro.regola, motivo: giro.motivo },
      adesso,
    );
    if (!esito.ok) {
      if (esito.codice === "gia_registrata" || esito.codice === "gia_preparata") return this.doppione(giro);
      return this.rifiuta(giro, esito);
    }
    const prep = esito.preparazione;
    giro.idPreparazione = prep.id;
    giro.scadeAlle = prep.scadeAlle;
    this.evento("esecutore", "preparata", giro.titolo, `Preparata ${prep.id}: ${nomeOperazione(giro)}. Scade alle ${oraLocale(prep.scadeAlle, this.p.regole.orari.fuso)}. Niente è ancora registrato.`, {
      idGiro: giro.id,
      preparazione: prep,
    });
    const primo = await this.manda(giro.id, dettagli(prep));
    const secondo = primo === null ? null : await this.manda(giro.id, domanda(prep, perche, this.p.regole.orari), TASTI_PROPOSTA(prep.id));
    if (secondo === null) {
      await this.p.esecutore.annulla(prep.id);
      giro.stato = "annullata";
      this.evento("esecutore", "annullata", giro.titolo, `Telegram non risponde: la proposta ${prep.id} è annullata. Senza il tuo sì non si registra niente.`, { idGiro: giro.id, idPreparazione: prep.id });
      return;
    }
    giro.stato = "in_attesa";
    this.stato.attesaDal ??= +adesso;
    this.salva();
  }

  // ───────────────────────────── quello che arriva da Telegram

  /** Legge gli aggiornamenti di Telegram e li tratta uno alla volta. Dal vivo aspetta fino a `attesaSec` (long polling). */
  async ricevi(attesaSec = 0): Promise<number> {
    const lista = await this.p.telegram.aggiornamenti(this.stato.ultimoAggiornamento, attesaSec);
    this.segnaTelegram(lista !== null);
    if (!lista) return 0;
    for (const a of lista) await this.inFila(() => this.gestisci(a));
    await this.inFila(() => this.diRitorno());
    return lista.length;
  }

  private async gestisci(a: Aggiornamento): Promise<void> {
    if (a.id <= this.stato.ultimoAggiornamento) return;
    this.stato.ultimoAggiornamento = a.id;
    if (a.tipo === "estraneo") {
      this.evento("sistema", "estraneo", null, "Messaggio o tocco da una chat che non è la tua: ignorato, nessun comando eseguito.");
    } else if (a.tipo === "messaggio" || a.tipo === "tocco") {
      if (a.tipo === "messaggio") await this.comando(a.testo);
      else await this.tocco(a);
      // Ti sei fatto vivo: il conto del silenzio riparte, e solo se resta qualcosa a cui rispondere.
      const inAttesa = Object.values(this.stato.giri).some((x) => x.stato === "in_attesa");
      this.stato.attesaDal = inAttesa ? a.ricevutoAlle : null;
    }
    this.salva();
  }

  private async tocco(a: Extract<Aggiornamento, { tipo: "tocco" }>): Promise<void> {
    const giro = Object.values(this.stato.giri).find((x) => x.idPreparazione === a.idPreparazione);
    this.evento("io", "tocco", giro?.titolo ?? null, `Hai toccato «${a.scelta === "si" ? "Procedi" : "Lascia stare"}» sulla proposta ${a.idPreparazione}.`, {
      scelta: a.scelta,
      idPreparazione: a.idPreparazione,
      idGiro: giro?.id ?? null,
    });
    const rispondi = (testo: string) => this.p.telegram.conferma(a.idRichiamo, testo);
    if (!giro) return rispondi("Proposta sconosciuta o troppo vecchia: non registro niente.");
    if (giro.stato !== "in_attesa") {
      const gia: Partial<Record<Giro["stato"], string>> = {
        registrata: "Già registrata: non la rifaccio.",
        in_registrazione: "La sto già registrando: non la rifaccio.",
        scaduta: "Proposta scaduta: non registro niente.",
        lasciata: "L'avevi già lasciata stare.",
      };
      return rispondi(gia[giro.stato] ?? "Questa proposta non è più valida: non registro niente.");
    }
    if (giro.scadeAlle !== null && a.ricevutoAlle > giro.scadeAlle) {
      await rispondi("Proposta scaduta: non registro niente.");
      return this.scade(giro);
    }
    const { orari } = this.p.regole;
    if (a.scelta === "si" && inIntervallo(minutiLocali(this.adesso(), orari.fuso), orari.intervallo)) {
      // Nell'intervallo nessuno scambia: registrare adesso sarebbe inventare un prezzo. La proposta resta lì e scade da sola.
      return rispondi(`La borsa è nell'intervallo di metà seduta fino alle ${hhmm(orari.intervallo!.a)}: adesso non registro niente.`);
    }
    if (a.scelta === "no") {
      giro.stato = "lasciata";
      await this.p.esecutore.annulla(a.idPreparazione);
      if (!apre(giro)) this.stato.giornata.lasciate.push(`${giro.titolo}:${giro.motivo}`);
      this.evento("esecutore", "annullata", giro.titolo, `Proposta ${a.idPreparazione} lasciata stare: niente è stato registrato.`, { idGiro: giro.id, idPreparazione: a.idPreparazione });
      await rispondi("Lasciata stare.");
      await this.manda(giro.id, `❌ Lasciata stare: ${nomeOperazione(giro)}. Niente è stato registrato.`);
      return;
    }

    // Si scrive l'intenzione prima di registrare: se il processo muore qui in mezzo, al riavvio si rilegge il portafoglio.
    giro.stato = "in_registrazione";
    this.salva();
    let esito: EsitoRegistra;
    try {
      esito = await this.p.esecutore.registra(a.idPreparazione, toccoDa(a)!, this.adesso());
    } catch {
      esito = { esito: "incerto", motivo: "il portafoglio ha dato un errore durante la registrazione" };
    }
    await rispondi(esito.esito === "registrata" ? "Registrata." : "Guarda il messaggio qui sotto.");
    if ("movimento" in esito) {
      if (esito.esito === "registrata") return this.registrata(giro, esito.movimento);
      giro.stato = "registrata";
      return this.doppione(giro);
    }
    if (esito.esito === "scaduta") return this.scade(giro);
    if (esito.esito === "incerto") {
      // Prima si rilegge il portafoglio. Qualunque cosa dica, un secondo tentativo non si fa mai.
      let movimento: Movimento | undefined;
      let letto = true;
      try {
        movimento = (await this.p.esecutore.movimenti()).find((m) => m.idOperazione === giro.id);
      } catch {
        letto = false;
      }
      if (movimento) return this.registrata(giro, movimento);
      return this.incerta(giro, letto ? `${esito.motivo} e nel portafoglio l'operazione non risulta` : `${esito.motivo} e non riesco a rileggere il portafoglio`);
    }
    giro.stato = "non_registrata";
    this.evento("esecutore", "non_registrata", giro.titolo, `Non registrata ${giro.id}: ${esito.motivo}.`, { idGiro: giro.id, esito: esito.esito });
    await this.allarme("registrazione", giro.titolo, `Non ho registrato «${nomeOperazione(giro)}»: ${esito.motivo}. Da solo non riprovo.`, giro.id);
  }

  private async registrata(giro: Giro, movimento: Movimento): Promise<void> {
    giro.stato = "registrata";
    // Dopo ogni registrazione si rilegge il portafoglio: conta solo quello che c'è davvero.
    const foto = await this.fotografia().catch(() => null);
    const pos = foto?.posizioni.find((x) => x.titolo === giro.titolo);
    this.evento("esecutore", "registrata", giro.titolo, `Registrata ${giro.id}: ${nomeOperazione(movimento)}.`, {
      idGiro: giro.id,
      movimento,
      saldo: foto?.saldo ?? null,
      posizioni: foto?.posizioni ?? null,
      stop: pos?.stop ?? null,
      obiettivo: pos?.obiettivo ?? null,
    });
    const risultato = movimento.risultato === null ? "" : ` Risultato: ${movimento.risultato >= 0 ? "+" : ""}${soldi(movimento.risultato)}.`;
    const dopo = foto ? `\nSaldo ${soldi(foto.saldo)} · posizioni aperte: ${foto.posizioni.map((x) => x.titolo).join(", ") || "nessuna"}` : "\nNon riesco a rileggere il portafoglio: controlla /stato.";
    await this.manda(giro.id, `✅ Registrata nel portafoglio simulato: ${nomeOperazione(movimento)}.${risultato}${dopo}`);
  }

  private async incerta(giro: Giro, perche: string): Promise<void> {
    giro.stato = "incerta";
    this.stato.bloccati[giro.titolo] = `${giro.id}: ${perche}`;
    // La proposta si ritira: se l'operazione non c'è, da qui in poi non può più entrare da nessuna strada. Se c'è già, annullare non la tocca.
    if (giro.idPreparazione) await this.p.esecutore.annulla(giro.idPreparazione).catch(() => {});
    this.evento("esecutore", "incerto", giro.titolo, `Esito incerto per ${giro.id}: ${perche}. Nessun secondo tentativo; ${giro.titolo} è bloccato.`, { idGiro: giro.id });
    await this.allarme("esito_incerto", giro.titolo, `Esito incerto su «${nomeOperazione(giro)}»: ${perche}. Non riprovo. ${giro.titolo} resta bloccato finché non decidi tu: guarda /stato, poi /sblocca ${giro.titolo}.`, giro.id);
  }

  // ───────────────────────────── i comandi

  private async comando(testo: string): Promise<void> {
    const [primo = "", argomento = ""] = testo.trim().split(/\s+/);
    const nome = primo.toLowerCase().replace(/@.*$/, "");
    if (!COMANDI.includes(nome)) {
      this.evento("io", "messaggio", null, "Hai scritto qualcosa che non è un comando del desk.");
      await this.manda(null, `Comandi: ${COMANDI.join(", ")}.`);
      return;
    }
    this.evento("io", "comando", null, `Hai scritto ${nome}.`, { comando: nome });
    const adesso = this.adesso();

    if (nome === "/stato") {
      try {
        await this.manda(null, testoStato(await this.quadro(adesso), this.stato, this.telegramGiuDetto));
      } catch {
        await this.manda(null, "Non riesco a leggere il portafoglio simulato.");
      }
    } else if (nome === "/stop") {
      this.stato.fermo = true;
      for (const giro of Object.values(this.stato.giri)) {
        if (giro.stato !== "in_attesa" || !apre(giro)) continue;
        giro.stato = "annullata";
        if (giro.idPreparazione) await this.p.esecutore.annulla(giro.idPreparazione);
        this.evento("esecutore", "annullata", giro.titolo, `/stop: la proposta ${giro.idPreparazione} è annullata.`, { idGiro: giro.id, idPreparazione: giro.idPreparazione });
      }
      this.evento("controllore", "stop", null, "/stop: niente operazioni nuove; si propone di chiudere tutte le posizioni.");
      const aperte = await this.p.esecutore.posizioni().catch(() => []);
      await this.manda(null, `🛑 /stop ricevuto: niente operazioni nuove.${aperte.length ? ` Ti propongo di chiudere ${aperte.map((x) => x.titolo).join(", ")}, una proposta per posizione.` : " Non ci sono posizioni aperte."} Per ripartire: /riprendi.`);
      await this.giroTitoli(adesso, "emergenza");
    } else if (nome === "/riprendi") {
      this.stato.fermo = false;
      this.stato.inPausa = false;
      this.stato.attesaDal = null;
      this.evento("controllore", "ripresa", null, "/riprendi: il desk torna a proporre operazioni nuove.");
      await this.manda(null, "▶️ Ripreso: il desk torna a proporre operazioni nuove, dentro gli orari e i limiti di REGOLE.md.");
    } else if (nome === "/diario") {
      const cartella = dirPagelle(this.p.ambiente);
      const ultima = existsSync(cartella) ? readdirSync(cartella).sort().at(-1) : undefined;
      const pagella = ultima ? readFileSync(join(cartella, ultima), "utf8") : "Ancora nessuna pagella.";
      await this.manda(null, `📓 Appunti\n${this.appunti() || "Il quaderno è vuoto."}\n\n${pagella}`);
    } else if (nome === "/riproponi") {
      await this.riproponi(adesso);
    } else {
      const bloccati = Object.keys(this.stato.bloccati);
      const titolo = argomento.toUpperCase() || (bloccati.length === 1 ? bloccati[0]! : "");
      if (!bloccati.length) await this.manda(null, "Non c'è nessun titolo bloccato.");
      else if (!this.stato.bloccati[titolo]) await this.manda(null, `Titoli bloccati: ${bloccati.join(", ")}. Scrivi /sblocca TITOLO.`);
      else {
        delete this.stato.bloccati[titolo];
        const pos = (await this.p.esecutore.posizioni().catch(() => [])).find((x) => x.titolo === titolo);
        this.evento("io", "sblocco", titolo, `Hai sbloccato ${titolo}.`);
        await this.manda(null, `🔓 ${titolo} sbloccato. Nel portafoglio simulato ${pos ? `ci sono ${pos.quantita} pezzi${eShort(pos) ? " short" : ""} a ${soldi(pos.prezzoCarico)}` : "non c'è nessuna posizione"} su ${titolo}.`);
      }
    }
  }

  /** /riproponi: per ogni proposta d'ingresso scaduta oggi, la regola si ricontrolla sui prezzi di adesso; se vale, il giro riparte da capo. */
  private async riproponi(adesso: Date): Promise<void> {
    const { regole } = this.p;
    const scadute = Object.values(this.stato.giri).filter(
      (x) => x.giorno === this.stato.giornata.giorno && apre(x) && (x.stato === "scaduta" || x.stato === "non_registrata") && !x.riproposta,
    );
    if (!scadute.length) {
      await this.manda(null, "Non ci sono proposte scadute da riproporre.");
      return;
    }
    if (this.stato.giornata.traguardo) {
      await this.manda(null, "La giornata è già arrivata al traguardo: fino a domani non apro più niente.");
      return;
    }
    for (const vecchio of scadute) {
      vecchio.riproposta = true;
      const regola = regole.regole.find((r) => r.nome === vecchio.regola);
      if (!regola) {
        await this.manda(vecchio.id, `La regola «${vecchio.regola}» non è più in REGOLE.md: niente da riproporre.`);
        continue;
      }
      const { barre } = await this.prezzi.barre(vecchio.titolo, adesso);
      const { stato, segnale } = valeAdesso(vecchio.titolo, regola, barre, regole, adesso);
      const vuoto = this.prezzi.incompleto(vecchio.titolo, adesso);
      if (stato !== "ok") await this.manda(vecchio.id, `Adesso i prezzi di ${vecchio.titolo} non sono affidabili (${stato}): non ripropongo.`);
      else if (vuoto) await this.manda(vecchio.id, `Su ${vecchio.titolo} ${vuoto}: oggi non ripropongo ingressi su questo titolo.`);
      else if (!segnale) await this.manda(vecchio.id, `La regola «${regola.nome}» su ${vecchio.titolo} non vale più sui prezzi di adesso: niente da riproporre.`);
      else if (this.stato.giri[idOperazione(segnale.minuto, segnale.titolo, latoIngresso(versoDi(segnale)), segnale.regola, regole.orari.fuso)]) await this.manda(vecchio.id, `Su ${vecchio.titolo} c'è già un giro in questo minuto: riprova tra un minuto.`);
      else await this.giroIngresso(segnale);
    }
  }

  // ───────────────────────────── la sera

  /** Dopo l'ora di chiusura: quando non resta più niente da proporre, pagella e appunti. */
  private async forseFineGiornata(): Promise<void> {
    const g = this.stato.giornata;
    if (g.pagellaFatta) return;
    if (Object.values(this.stato.giri).some((x) => x.stato === "in_attesa" || x.stato === "in_registrazione")) return;
    let posizioni: Posizione[];
    try {
      posizioni = await this.p.esecutore.posizioni();
    } catch {
      return;
    }
    const ancoraDaProporre = posizioni.filter((x) => !g.lasciate.includes(`${x.titolo}:chiusura`) && !this.stato.bloccati[x.titolo] && !g.allarmi.includes(`fermo:${x.titolo}`) && !this.p.telegram.giu);
    if (ancoraDaProporre.length) return;
    g.pagellaFatta = true;
    if (posizioni.length) {
      await this.allarme("posizioni_aperte", null, `Dopo la chiusura restano aperte: ${posizioni.map((x) => `${x.quantita} ${x.titolo}`).join(", ")}. Non posso più proporle oggi: le ritrovi alla prossima apertura.`);
    }
    const pagella = calcolaPagella(g.giorno, this.registro.leggi(g.giorno));
    const testo = testoPagella(pagella);
    const file = join(dirPagelle(this.p.ambiente), `${g.giorno}.md`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${testo}\n`);
    this.evento("sistema", "pagella", null, testo, { pagella });
    await this.manda(null, testo);
    if (this.p.diario !== false) await this.appuntiDellaSera(testo);
    if (this.p.salvaBarreIn) {
      for (const [titolo, barre] of this.barreOggi) salvaBarre(this.p.salvaBarreIn, titolo, barre, this.p.regole.orari.fuso);
      this.evento("sistema", "barre_salvate", null, `Barre della giornata salvate per ${[...this.barreOggi.keys()].join(", ") || "nessun titolo"}.`);
    }
  }

  private async appuntiDellaSera(pagella: string): Promise<void> {
    const g = this.stato.giornata;
    const prima = this.appunti();
    const fatti = this.registro
      .leggi(g.giorno)
      .filter((e) => ["tecnico", "gestore", "controllore", "esecutore"].includes(e.ruolo))
      .map((e) => `${e.ts.slice(11, 16)}Z ${e.ruolo}/${e.tipo} ${e.titolo ?? ""}: ${e.testo}`);
    try {
      const giornate = [g.giorno, ...(prima.match(/\d{4}-\d{2}-\d{2}/g) ?? [])];
      const nuovi = await this.p.cervello.diario(`${pagella}\n\n${fatti.join("\n")}`, prima, giornate, this.p.regole.titoli);
      scriviAppunti(fileAppunti(this.p.ambiente), nuovi);
      this.evento("sistema", "appunti", null, `Quaderno aggiornato: ${nuovi.length} appunti.`, { appunti: nuovi });
    } catch (e) {
      const perche = e instanceof ErroreCervello ? e.message : "errore imprevisto";
      this.evento("sistema", "errore_appunti", null, `Il quaderno non è stato aggiornato: ${perche}.`);
      await this.allarme("cervello", null, `Errore del cervello: stasera il quaderno di appunti resta com'era (${perche}).`);
    }
  }
}

export function scriviAppunti(file: string, appunti: Appunto[]): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `# Appunti del desk\n\n${appunti.map(rigaAppunto).join("\n")}\n`);
}
