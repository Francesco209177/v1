// La prova automatica: i prezzi veri di oggi, il desk vero e, al posto mio, un utente finto che approva ogni proposta.
// È il replay fatto in diretta: il portafoglio è di prova, mai quello del desk, dove senza il mio tocco non si registra niente.
// Su Telegram arrivano i fatti, un riepilogo a ogni ora e la pagella. bun run automatico
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { type Borsa, borsaChiusa, inIntervallo } from "./calendario.ts";
import { Cervello, estrai, type Motore, motoreClaude, MotoreFinto } from "./cervello.ts";
import { Desk } from "./desk.ts";
import { conEtichetta, type OrologioMobile } from "./dimostrazione.ts";
import { PortafoglioSimulato } from "./esecutore.ts";
import { type DatiFoglio, didascaliaFoglio, fileFoglio, foglioOperazioni, giorniDaiMovimenti } from "./foglio.ts";
import { type DoveViva, fonteDalVivo, FonteViva, recuperaStoria, sedutaPrima, senzaFonte } from "./fonte.ts";
import { intestazione, nomeOperazione, soldi } from "./messaggi.ts";
import { giornoLocale, hhmm, istante, minutiLocali, oraLocale, OrologioSpostato } from "./orologio.ts";
import { type Ambiente, ambienteDi, casaDesk, dirBarre, dirBarreOggi, fileChiusuraChiesta, fileChiusuraUna, fileLucchetto, fileSegreti, fileSimulato } from "./percorsi.ts";
import { chiuse, type FonteConStorico, type FontePrezzi, FonteSalvata } from "./prezzi.ts";
import type { Regole } from "./regole.ts";
import { usaDinamica } from "./dinamica.ts";
import { usaSlancio } from "./slancio.ts";
import { regoleOppureEsci } from "./replay.ts";
import { leggiChiaveFonte, leggiSegreti } from "./segreti.ts";
import { daTenereSveglio, Sveglio } from "./sveglio.ts";
import { type FileDaMandare, mandaFile, Telegram, TelegramFinto, type Trasporto, trasportoVero } from "./telegram.ts";
import { apre, type Barra, centesimi, eShort, type Movimento, risultatoA, valoreA } from "./tipi.ts";
import { prendiLucchetto } from "./vivo.ts";

const MINUTO = 60_000;
const RITARDO_DOPO_IL_MINUTO_MS = 5000;
/** La prima riga di ogni messaggio: qui le proposte non aspettano me. */
export const ETICHETTA_AUTOMATICA = "🤖 PROVA AUTOMATICA · approvo tutto da solo, tu non devi toccare niente";
/** Le proposte della prova automatica partono da qui (P-50001): nei registri non si confondono con quelle del desk. */
export const PRIMA_PROPOSTA_AUTOMATICA = 50_000;
const CHAT_FINTA = "1";
/** Un prezzo arrivato entro tanto dalla fine del suo minuto è in tempo: il desk ne tollera 3. */
const IN_TEMPO_MS = 2.5 * MINUTO;
/** Con più ritardo di così non è una diretta: lo si dice e basta. */
const RITARDO_MASSIMO_MS = 45 * MINUTO;
/** Quanto si aspettano, dopo l'apertura, i primi prezzi della giornata. */
const ATTESA_PRIMI_PREZZI_MS = 45 * MINUTO;
/** Un riepilogo dell'ora si manda solo nei primi minuti dell'ora. */
const FINESTRA_RIEPILOGO_MIN = 5;
const RIGHE_OPERAZIONI = 12;
/** Quanti titoli al massimo si elencano in una riga del riepilogo. */
const TITOLI_IN_ELENCO = 12;
/** Quante richieste di prezzi partono insieme: una alla volta, con 40 titoli e una fonte lenta, il minuto non basterebbe. */
const RICHIESTE_INSIEME = 8;

const somma = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const conSegno = (x: number) => `${x >= 0 ? "+" : ""}${soldi(x)}`;
/** Guadagnato o perso, detto subito e in chiaro. */
export const esitoInChiaro = (x: number): string => (x > 0 ? `GUADAGNATO ${conSegno(x)}` : x < 0 ? `PERSO ${soldi(x)}` : "IN PARI (0.00)");

export interface OpzioniAutomatico {
  regole: Regole;
  /** l'orologio del desk: di norma segna l'ora vera, ma resta indietro se i prezzi arrivano in ritardo */
  orologio: OrologioMobile;
  /** l'ora vera, in millisecondi */
  vero: () => number;
  fonte: FontePrezzi;
  cervello: Cervello;
  /** come si presenta il gestore nel messaggio d'apertura */
  gestore: string;
  /** mai quello del desk */
  ambiente: Ambiente;
  /** manda un messaggio a me (dal vivo: il Telegram vero). false se non è partito: la prova va avanti lo stesso. */
  manda: (testo: string) => Promise<boolean>;
  /** consegna il foglio Excel con tutte le operazioni (dal vivo: lo salva sul computer e me lo manda su Telegram). true se mi è arrivato. */
  consegna?: (file: FileDaMandare) => Promise<boolean>;
  /** cose da dirmi subito all'avvio (per esempio: mancano le barre di ieri) */
  avvisi?: string[];
  salvaBarreIn?: string;
  /** il file della richiesta del tasto «Chiudi posizioni aperte» della piattaforma */
  chiusuraAMano?: string;
  /** il file della richiesta del sito di chiudere una posizione sola */
  chiusuraUna?: string;
  segreti?: string[];
  di?: (riga: string) => void;
}

/** true se Claude Code su questo computer risponde: senza, il gestore non può dare pareri e ogni segnale verrebbe scartato. */
export async function gestoreRisponde(motore: Motore, tempoMs = 90_000): Promise<boolean> {
  try {
    estrai(await motore("gestore", 'Prova di collegamento. Rispondi solo con questo oggetto JSON: {"ok": true}', { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] }, tempoMs));
    return true;
  } catch {
    return false;
  }
}

/**
 * La rete di sicurezza per le regole che partono dalla chiusura di ieri: se di ieri non c'è nemmeno un minuto,
 * fa da ultimo prezzo di ieri la chiusura ufficiale di quel giorno. È un prezzo vero, ma è uno solo: resta in memoria,
 * non finisce mai tra le barre salvate, e chi guarda lo sa perché lo dico all'avvio.
 */
export class ConChiusuraDiIeri implements FontePrezzi {
  nome: string;

  constructor(
    private dentro: FontePrezzi,
    private ieri: string,
    private chiusure: Map<string, Barra>,
    private fuso: string,
    private borsa: Borsa,
  ) {
    this.nome = dentro.nome;
  }

  async barre(titolo: string, adesso: Date): Promise<Barra[]> {
    const barre = await this.dentro.barre(titolo, adesso);
    const chiusura = this.chiusure.get(titolo);
    // Vale solo finché «ieri» è quel giorno, e solo se di quel giorno non è arrivato nient'altro.
    if (!chiusura || sedutaPrima(giornoLocale(adesso, this.fuso), this.borsa) !== this.ieri || barre.some((b) => giornoLocale(b.t, this.fuso) === this.ieri)) return barre;
    const dopo = barre.findIndex((b) => b.t > chiusura.t);
    return dopo < 0 ? [...barre, chiusura] : [...barre.slice(0, dopo), chiusura, ...barre.slice(dopo)];
  }

  incompleto(titolo: string, adesso: Date): string | null {
    return this.dentro.incompleto?.(titolo, adesso) ?? null;
  }
}

export interface ChiusureDiIeri {
  ieri: string;
  /** per ogni titolo senza i minuti di ieri: la chiusura ufficiale, messa all'ultimo minuto della seduta */
  barre: Map<string, Barra>;
  /** i titoli per cui non c'è nemmeno quella */
  senza: string[];
}

/** Per i titoli che di ieri non hanno barre salvate, chiede alla fonte la chiusura ufficiale del giorno. */
export async function chiusureDiIeri(fonte: FonteConStorico, regole: Regole, cartella: string, adesso: Date): Promise<ChiusureDiIeri> {
  const { fuso, borsa, chiusura } = regole.orari;
  const ieri = sedutaPrima(giornoLocale(adesso, fuso), borsa);
  const esito: ChiusureDiIeri = { ieri, barre: new Map(), senza: [] };
  for (const titolo of regole.titoli) {
    if (new FonteSalvata(cartella).giorni(titolo, fuso).includes(ieri)) continue;
    const c = await fonte.chiusuraDelGiorno?.(titolo, ieri).catch(() => null);
    if (typeof c === "number" && c > 0) esito.barre.set(titolo, { t: +istante(ieri, chiusura, fuso) - MINUTO, o: c, h: c, l: c, c, v: 0 });
    else esito.senza.push(titolo);
  }
  return esito;
}

export class Automatico {
  readonly desk: Desk;
  readonly esecutore: PortafoglioSimulato;
  readonly finto: TelegramFinto;
  /** di quanti minuti il desk resta indietro rispetto all'ora vera (0: in diretta) */
  ritardoMin = 0;
  /** messaggi che non mi sono arrivati perché Telegram non rispondeva */
  nonConsegnati = 0;
  private viste = new Set<number>();
  private giornoVero = "";
  private tarato = false;
  private riepilogati = new Set<string>();
  private fineDetta = "";
  /** oggi, per titolo: quante volte i prezzi si sono fermati per più di 3 minuti */
  private fermi = new Map<string, number>();
  /** oggi: i titoli su cui il desk non propone più ingressi perché i prezzi hanno un vuoto */
  private senzaIngressi = new Set<string>();
  /** I segnali d'ingresso che il controllore ha rifiutato oggi: con cento titoli e tre posti sono tanti. */
  private rifiuti = { pieno: 0, altro: 0, caro: new Map<string, number>() };

  constructor(private o: OpzioniAutomatico) {
    if (o.ambiente.ambito === "vivo") throw new Error("La prova automatica non gira mai sul portafoglio del desk.");
    this.finto = new TelegramFinto(CHAT_FINTA, o.orologio);
    this.esecutore = new PortafoglioSimulato(fileSimulato(o.ambiente), o.regole.limiti.capitale, PRIMA_PROPOSTA_AUTOMATICA);
    // Quello che il desk dice senza chiedere niente arriva anche a me. Le domande coi tasti restano al gemello finto: risponde lui.
    const specchio: Trasporto = async (metodo, p) => {
      const esito = await this.finto.trasporto(metodo, p);
      if (metodo === "sendMessage" && !p.reply_markup) {
        if (this.daParte(String(p.text))) this.o.di?.(String(p.text));
        else await this.aMe(String(p.text));
      }
      return esito;
    };
    this.desk = new Desk({
      regole: o.regole,
      orologio: o.orologio,
      fonte: o.fonte,
      esecutore: this.esecutore,
      cervello: o.cervello,
      telegram: new Telegram(specchio, CHAT_FINTA, o.orologio),
      ambiente: o.ambiente,
      // Note del mattino e quaderno sono del desk vero: la prova non li scrive.
      analista: false,
      diario: false,
      segreti: o.segreti,
      salvaBarreIn: o.salvaBarreIn,
      chiusuraAMano: o.chiusuraAMano,
      chiusuraUna: o.chiusuraUna,
    });
    this.finto.prossimoAggiornamento = this.desk.stato.ultimoAggiornamento + 1;
  }

  /**
   * Con tanti titoli gli avvisi «prezzo fermo» e «giornata a metà» e i rifiuti del controllore riempirebbero Telegram: restano sul terminale,
   * si contano, e a me arrivano raccolti nel riepilogo dell'ora. true: questo messaggio è uno di quelli.
   */
  private daParte(testo: string): boolean {
    const fermo = /🚨 Prezzo fermo su (\S+)/.exec(testo);
    if (fermo) {
      this.fermi.set(fermo[1]!, (this.fermi.get(fermo[1]!) ?? 0) + 1);
      return true;
    }
    const vuoto = /🚨 Su (\S+) [^\n]*oggi non propongo ingressi su questo titolo/.exec(testo);
    if (vuoto) {
      this.senzaIngressi.add(vuoto[1]!);
      return true;
    }
    const rifiuto = /⛔ Rifiutata dal controllore: (?:compra|vendi allo scoperto) (?:\d+ )?(\S+) a [^\n]*\nMotivo: ([^\n]*)/.exec(testo);
    if (rifiuto) {
      const [, titolo, motivo] = rifiuto as unknown as [string, string, string];
      if (motivo.includes("posizioni aperte o in attesa")) this.rifiuti.pieno++;
      else if (motivo.includes("nemmeno un pezzo")) this.rifiuti.caro.set(titolo, (this.rifiuti.caro.get(titolo) ?? 0) + 1);
      else this.rifiuti.altro++;
      return true;
    }
    return false;
  }

  private async aMe(testo: string): Promise<void> {
    this.o.di?.(testo);
    const partito = await this.o.manda(testo).catch(() => false);
    if (!partito) this.nonConsegnati++;
  }

  private nota(corpo: string): Promise<void> {
    return this.aMe(`${intestazione("prova automatica", this.o.orologio.adesso(), this.o.regole.orari)}\n${corpo}`);
  }

  async avvia(): Promise<void> {
    const { titoli, orari } = this.o.regole;
    await this.desk.avvia();
    const [saldo, posizioni, movimenti] = await Promise.all([this.esecutore.saldo(), this.esecutore.posizioni(), this.esecutore.movimenti()]);
    const aperte = posizioni.length ? `, aperte ${posizioni.map((p) => p.titolo).join(", ")}` : "";
    const partenza = movimenti.length ? `continua dalle sedute di prima (saldo ${soldi(saldo)}${aperte})` : `parte da ${soldi(saldo)}`;
    await this.nota(
      [
        `▶️ Prova automatica partita. Seguo i prezzi veri di ${titoli.length > TITOLI_IN_ELENCO ? `${titoli.length} titoli (${titoli.slice(0, 3).join(", ")} e gli altri ${titoli.length - 3} di REGOLE.md)` : titoli.join(", ")} dalle ${hhmm(orari.apertura)} alle ${hhmm(orari.chiusura)}, ora della borsa, e ogni proposta la approvo io (il programma) al posto tuo: tu su Telegram non devi toccare niente.`,
        `Il portafoglio è di prova, separato da quello del desk: ${partenza}.`,
        `Gestore: ${this.o.gestore}.`,
        ...(this.o.avvisi ?? []).map((a) => `⚠️ ${a}`),
        `Ti scrivo le operazioni man mano, un riepilogo a ogni ora e la pagella alla chiusura${this.o.consegna ? ", insieme al foglio Excel con tutte le operazioni" : ""}. Gli avvisi sui prezzi fermi e i segnali rifiutati dai limiti li raccolgo nel riepilogo. Comandi: /stato (la situazione adesso), ${this.o.consegna ? "/excel (il foglio con le operazioni fatte finora), " : ""}/stop (mi fermo).`,
      ].join("\n"),
    );
  }

  /** Un giro: da chiamare una volta al minuto. */
  async giro(): Promise<void> {
    const { orari } = this.o.regole;
    const vero = this.o.vero();
    const giorno = giornoLocale(vero, orari.fuso);
    if (giorno !== this.giornoVero) {
      // Giornata nuova: si riparte dall'ora vera, e il ritardo dei prezzi si misura da capo.
      this.giornoVero = giorno;
      this.tarato = false;
      this.ritardoMin = 0;
      this.fermi.clear();
      this.senzaIngressi.clear();
      this.rifiuti = { pieno: 0, altro: 0, caro: new Map() };
      this.o.orologio.imposta(vero);
    }
    const ora = minutiLocali(vero, orari.fuso);
    const inSeduta = !borsaChiusa(giorno, orari.borsa) && ora >= orari.apertura && ora < orari.chiusura && !inIntervallo(ora, orari.intervallo);
    // Finché non si sa se i prezzi arrivano in tempo il desk aspetta: così non perde i minuti dell'apertura.
    if (!this.tarato && inSeduta && !(await this.tara(vero, giorno))) return;
    await this.scalda(this.o.orologio.adesso());
    await this.desk.minuto();
    await this.approva();
    await this.forseRiepilogo();
  }

  /**
   * Chiede i prezzi di tutti i titoli, pochi insieme: il desk poi li trova già pronti per quel minuto.
   * Resta una richiesta a titolo al minuto. Fuori dagli orari non chiede niente.
   */
  private async scalda(adesso: Date): Promise<void> {
    const { orari, titoli } = this.o.regole;
    const ora = minutiLocali(adesso, orari.fuso);
    if (borsaChiusa(giornoLocale(adesso, orari.fuso), orari.borsa) || ora < orari.apertura || ora >= orari.chiusura || inIntervallo(ora, orari.intervallo)) return;
    const coda = [...titoli];
    const uno = async () => {
      for (let t = coda.shift(); t !== undefined; t = coda.shift()) await this.desk.prezzi.barre(t, adesso);
    };
    await Promise.all(Array.from({ length: RICHIESTE_INSIEME }, uno));
  }

  /**
   * Misura il ritardo dei prezzi di oggi. true: il desk può fare il suo minuto adesso.
   * false: si aspetta il prossimo minuto (i prezzi non ci sono ancora, oppure l'orologio è appena stato messo indietro).
   */
  private async tara(vero: number, giorno: string): Promise<boolean> {
    const { titoli, orari } = this.o.regole;
    const apertura = +istante(giorno, orari.apertura, orari.fuso);
    const dallApertura = vero - apertura;
    const fini: number[] = [];
    await this.scalda(new Date(vero));
    for (const titolo of titoli) {
      const { barre } = await this.desk.prezzi.barre(titolo, new Date(vero));
      const ultima = chiuse(barre, new Date(vero)).at(-1);
      if (ultima && ultima.t >= apertura) fini.push(ultima.t + MINUTO);
    }
    fini.sort((a, b) => a - b);
    const eta = fini.length * 2 >= titoli.length ? vero - fini[fini.length >> 1]! : Number.POSITIVE_INFINITY;
    if (eta > RITARDO_MASSIMO_MS) {
      if (dallApertura < ATTESA_PRIMI_PREZZI_MS) return false;
      this.tarato = true;
      await this.nota(
        "⚠️ Da questa fonte i prezzi di oggi non stanno arrivando in tempo (niente, o vecchi di più di 45 minuti): in diretta non posso fare la prova. Resto acceso, ma senza prezzi freschi il desk non propone niente. La stessa giornata si può rigiocare stasera, a borsa chiusa, con «bun run sera».",
      );
      return true;
    }
    this.tarato = true;
    if (eta <= IN_TEMPO_MS) return true;
    let ritardo = (Math.ceil(eta / MINUTO) + 2) * MINUTO;
    // Se sono qui dall'apertura riparto dal primo minuto della seduta: i segnali dell'apertura non si perdono.
    if (dallApertura < ATTESA_PRIMI_PREZZI_MS) ritardo = Math.max(ritardo, Math.floor(dallApertura / MINUTO) * MINUTO);
    this.ritardoMin = ritardo / MINUTO;
    this.o.orologio.imposta(vero - ritardo);
    await this.nota(
      `⏳ I prezzi arrivano con circa ${Math.round(eta / MINUTO)} minuti di ritardo. Lavoro in differita di ${this.ritardoMin} minuti: vedo la borsa com'era ${this.ritardoMin} minuti fa, e le ore scritte nei messaggi sono quelle. Per questa prova non cambia niente; per il desk vero, dove decidi tu, una fonte così lenta non basta.`,
    );
    // Per questo minuto i prezzi sono già stati chiesti: il desk riparte dal prossimo, così resta una richiesta al minuto per titolo.
    return false;
  }

  /** L'utente finto: tocca «Procedi» su ogni domanda nuova, subito. */
  private async approva(): Promise<void> {
    for (const d of this.finto.domande()) {
      if (this.viste.has(d.message_id)) continue;
      this.viste.add(d.message_id);
      try {
        this.finto.tocca("si", d.message_id);
      } catch {
        // Una domanda senza il tasto «Procedi» non è una proposta: resta lì.
      }
    }
    await this.desk.ricevi();
    // Il gemello finto tiene tutto in memoria: dopo giorni di prova i messaggi vecchi non servono più.
    if (this.finto.messaggi.length > 600) this.finto.messaggi = this.finto.messaggi.slice(-300);
  }

  private async forseRiepilogo(): Promise<void> {
    const { orari } = this.o.regole;
    const adesso = this.o.orologio.adesso();
    const giorno = giornoLocale(adesso, orari.fuso);
    if (borsaChiusa(giorno, orari.borsa)) return;
    if (this.desk.stato.giornata.giorno === giorno && this.desk.stato.giornata.pagellaFatta) {
      if (this.fineDetta !== giorno) {
        this.fineDetta = giorno;
        await this.nota(await this.riepilogo("🏁 Fine giornata", null));
        await this.consegnaFoglio();
      }
      return;
    }
    const ora = minutiLocali(adesso, orari.fuso);
    const intera = Math.floor(ora / 60) * 60;
    if (intera <= orari.apertura || intera > orari.chiusura || ora - intera >= FINESTRA_RIEPILOGO_MIN) return;
    const chiave = `${giorno}-${intera}`;
    if (this.riepilogati.has(chiave)) return;
    this.riepilogati.add(chiave);
    await this.nota(await this.riepilogo(`⏱ Riepilogo delle ${hhmm(intera)}`, +adesso - 60 * MINUTO));
  }

  /** Come sta andando: prima il risultato di oggi in chiaro, poi i conti. `da`: elenca le operazioni fatte da quel momento. */
  async riepilogo(titolo: string, da: number | null): Promise<string> {
    const { orari, limiti } = this.o.regole;
    const adesso = this.o.orologio.adesso();
    const giorno = giornoLocale(adesso, orari.fuso);
    const [saldo, posizioni, movimenti] = await Promise.all([this.esecutore.saldo(), this.esecutore.posizioni(), this.esecutore.movimenti()]);
    const oggi = movimenti.filter((m) => giornoLocale(m.ts, orari.fuso) === giorno);
    const prezzi: Record<string, number> = {};
    for (const p of posizioni) {
      const { barre } = await this.desk.prezzi.barre(p.titolo, adesso);
      prezzi[p.titolo] = chiuse(barre, adesso).at(-1)?.c ?? p.prezzoCarico;
    }
    const incassato = centesimi(somma(oggi.map((m) => m.risultato ?? 0)));
    const inSospeso = centesimi(somma(posizioni.map((p) => risultatoA(p, prezzi[p.titolo]!))));
    const patrimonio = centesimi(saldo + somma(posizioni.map((p) => valoreA(p, prezzi[p.titolo]!))));
    const quanti = (n: number, uno: string, tanti: string) => `${n} ${n === 1 ? uno : tanti}`;
    // Finché si lavora solo long si parla di acquisti e vendite. Con gli short in mezzo, di entrate e uscite: uno short entra vendendo.
    const conShort = this.o.regole.regole.some((r) => r.verso === "short") || posizioni.some(eShort);
    const conta = (ms: Movimento[]) => {
      const entrate = ms.filter(apre);
      const uscite = ms.length - entrate.length;
      if (!ms.some(eShort)) return `${quanti(entrate.length, "acquisto", "acquisti")}, ${quanti(uscite, "vendita", "vendite")}`;
      const short = entrate.filter(eShort).length;
      return `${quanti(entrate.length, "entrata", "entrate")} (${entrate.length - short} long, ${short} short), ${quanti(uscite, "uscita", "uscite")}`;
    };
    const righe = [`${titolo} — ${da === null && this.fineDetta === giorno ? "oggi" : "oggi finora"}: ${esitoInChiaro(centesimi(incassato + inSospeso))}`];
    if (da !== null) {
      const recenti = oggi.filter((m) => m.ts > da);
      righe.push(recenti.length ? `Nell'ultima ora: ${conta(recenti)}` : "Nell'ultima ora: nessuna operazione");
      for (const m of recenti.slice(-RIGHE_OPERAZIONI)) {
        righe.push(`  ${oraLocale(m.ts, orari.fuso)} ${nomeOperazione(m)}${m.risultato === null ? "" : ` → ${conSegno(m.risultato)}`}`);
      }
      if (recenti.length > RIGHE_OPERAZIONI) righe.push(`  (le ultime ${RIGHE_OPERAZIONI} di ${recenti.length})`);
    }
    righe.push(`Da stamattina: ${conta(oggi)} · incassato ${conSegno(incassato)}`);
    if (posizioni.length) {
      righe.push(`Ancora aperte (${conSegno(inSospeso)} se si ${posizioni.some(eShort) ? "chiudessero" : "vendessero"} adesso):`);
      for (const p of posizioni) {
        const come = eShort(p) ? `${p.quantita === 1 ? "venduta" : "vendute"} allo scoperto` : p.quantita === 1 ? "comprata" : "comprate";
        righe.push(`  ${p.quantita} ${p.titolo} ${come} a ${soldi(p.prezzoCarico)}, adesso ${soldi(prezzi[p.titolo]!)} (${conSegno(centesimi(risultatoA(p, prezzi[p.titolo]!)))})`);
      }
    } else righe.push("Ancora aperte: nessuna");
    if (this.fermi.size) {
      const elenco = [...this.fermi].sort((a, b) => b[1] - a[1]);
      const primi = elenco.slice(0, TITOLI_IN_ELENCO).map(([t, n]) => (n > 1 ? `${t} ×${n}` : t));
      righe.push(`Oggi prezzi fermi per più di 3 minuti (lì niente segnali finché non ripartono): ${primi.join(", ")}${elenco.length > primi.length ? ` e altri ${elenco.length - primi.length}` : ""}`);
    }
    if (this.senzaIngressi.size) {
      const elenco = [...this.senzaIngressi];
      righe.push(`Oggi senza nuovi ${conShort ? "ingressi" : "acquisti"}, perché i loro prezzi hanno un vuoto: ${elenco.slice(0, TITOLI_IN_ELENCO).join(", ")}${elenco.length > TITOLI_IN_ELENCO ? ` e altri ${elenco.length - TITOLI_IN_ELENCO}` : ""}`);
    }
    const { pieno, altro, caro } = this.rifiuti;
    const troppoCari = [...caro.values()].reduce((a, b) => a + b, 0);
    if (pieno + altro + troppoCari) {
      const totale = pieno + altro + troppoCari;
      const perche = [
        pieno ? `${pieno} perché le posizioni aperte erano già al massimo` : null,
        troppoCari ? `${troppoCari} perché nemmeno un pezzo stava nei limiti (${[...caro.keys()].slice(0, TITOLI_IN_ELENCO).join(", ")}${caro.size > TITOLI_IN_ELENCO ? ` e altri ${caro.size - TITOLI_IN_ELENCO}` : ""})` : null,
        altro ? `${altro} per gli altri limiti di REGOLE.md` : null,
      ].filter((x) => x !== null);
      righe.push(`Oggi il controllore ha rifiutato ${totale} ${totale === 1 ? "segnale" : "segnali"} ${conShort ? "d'ingresso" : "d'acquisto"}: ${perche.join(", ")}`);
    }
    righe.push(`Patrimonio di prova: ${soldi(patrimonio)} (partito da ${soldi(limiti.capitale)}: ${conSegno(centesimi(patrimonio - limiti.capitale))})`);
    if (this.ritardoMin) righe.push(`In differita di ${this.ritardoMin} minuti rispetto alla borsa.`);
    return righe.join("\n");
  }

  /** Il foglio Excel con tutte le operazioni della prova, dalla prima giornata a adesso. null finché non ce n'è nemmeno una. */
  async foglio(): Promise<FileDaMandare | null> {
    const adesso = this.o.orologio.adesso();
    const [saldo, posizioni, movimenti] = await Promise.all([this.esecutore.saldo(), this.esecutore.posizioni(), this.esecutore.movimenti()]);
    if (!movimenti.length) return null;
    const prezzi: Record<string, number> = {};
    for (const p of posizioni) {
      const { barre } = await this.desk.prezzi.barre(p.titolo, adesso);
      prezzi[p.titolo] = chiuse(barre, adesso).at(-1)?.c ?? p.prezzoCarico;
    }
    const dati: DatiFoglio = {
      prova: "Prova automatica",
      come: "Prezzi veri seguiti in diretta; ogni proposta è stata approvata in automatico dal programma, su un portafoglio di prova separato da quello del desk.",
      regole: this.o.regole,
      movimenti,
      giornate: giorniDaiMovimenti(movimenti, this.o.regole.orari.fuso),
      patrimonio: centesimi(saldo + somma(posizioni.map((p) => valoreA(p, prezzi[p.titolo]!)))),
      prezzi,
    };
    return { nome: basename(fileFoglio("prova-automatica")), contenuto: foglioOperazioni(dati), didascalia: didascaliaFoglio(dati) };
  }

  /** Prepara il foglio e lo consegna. "vuoto": non c'è ancora nessuna operazione da metterci. */
  private async consegnaFoglio(): Promise<"arrivato" | "non_arrivato" | "vuoto"> {
    const file = this.o.consegna ? await this.foglio() : null;
    if (!file) return "vuoto";
    const arrivato = await this.o.consegna!(file).catch(() => false);
    if (!arrivato) this.nonConsegnati++;
    return arrivato ? "arrivato" : "non_arrivato";
  }

  /** Quello che scrivo io al bot mentre la prova gira. «ferma»: ho chiesto di fermarla. */
  async comando(testo: string): Promise<"continua" | "ferma"> {
    const nome = (testo.trim().split(/\s+/)[0] ?? "").toLowerCase().replace(/@.*$/, "");
    if (nome === "/stato") {
      await this.nota(await this.riepilogo("📍 Situazione adesso", null));
      return "continua";
    }
    if (nome === "/stop") {
      const aperte = (await this.esecutore.posizioni()).map((p) => p.titolo);
      await this.nota(`🛑 Prova automatica fermata. ${aperte.length ? `Nel portafoglio di prova restano aperte: ${aperte.join(", ")}.` : "Nel portafoglio di prova non resta niente di aperto."} Per ripartire: «bun run automatico» nel terminale.`);
      return "ferma";
    }
    if (nome === "/excel" && this.o.consegna) {
      const esito = await this.consegnaFoglio();
      if (esito === "vuoto") await this.nota("Non c'è ancora nessuna operazione: il foglio Excel sarebbe vuoto.");
      if (esito === "non_arrivato") await this.nota("Il foglio Excel l'ho preparato, ma Telegram non l'ha preso: lo trovi sul computer, nella cartella «dati» del progetto.");
      return "continua";
    }
    await this.nota(`In prova automatica capisco solo /stato${this.o.consegna ? ", /excel" : ""} e /stop.`);
    return "continua";
  }
}

if (import.meta.main) {
  const regole = regoleOppureEsci();
  // Il lucchetto si toglie solo se l'ha messo la prova: quello di un desk acceso non si tocca mai.
  let mio = false;
  try {
    const scoperta = senzaFonte(regole.orari.borsa);
    if (scoperta) throw new Error(scoperta);
    // «--senza-telegram»: non scrive e non ascolta nessun bot, i messaggi restano nel registro di questo programma (il desk della Germania).
    const segreti = process.argv.includes("--senza-telegram") ? null : leggiSegreti();
    // La fonte e la sua chiave sono di questo desk, o di quello che dice DESK_FONTE.
    const casaFonte = process.env.DESK_FONTE || casaDesk();
    const indicata = fonteDalVivo(casaFonte, regole.orari.borsa);
    if (!prendiLucchetto()) throw new Error("Il desk è acceso: la prova automatica usa lo stesso bot e la stessa fonte, quindi si fa a desk spento. Se è questa stessa prova accesa come servizio, va già da sola: non serve rilanciarla («bun run prove stato»). Se è il desk dal vivo, spegnilo con «bun run spegni» e rilancia.");
    mio = true;
    const ambiente = ambienteDi("replay", "automatica");
    if (process.argv.includes("--da-capo")) rmSync(ambiente.base, { recursive: true, force: true });
    const orologio = new OrologioSpostato(Date.now());
    const dove: DoveViva = { cartella: dirBarre(), cartellaOggi: dirBarreOggi(ambiente), fuso: regole.orari.fuso, borsa: regole.orari.borsa, apertura: regole.orari.apertura, intervallo: regole.orari.intervallo };
    for (const riga of await recuperaStoria(indicata, regole.titoli, dove, new Date())) console.log(riga);
    // Se di ieri non c'è proprio niente, la regola che parte dalla chiusura di ieri resterebbe muta: si ripiega sulla chiusura ufficiale.
    const ripiego = await chiusureDiIeri(indicata, regole, dove.cartella, new Date());
    const avvisi: string[] = [];
    if (ripiego.barre.size) {
      avvisi.push(`Del ${ripiego.ieri} non ho i prezzi al minuto. Come «chiusura di ieri» uso la chiusura ufficiale di quel giorno: ${[...ripiego.barre].map(([titolo, b]) => `${titolo} ${soldi(b.c)}`).join(", ")}.`);
    }
    if (ripiego.senza.length) {
      avvisi.push(`Del ${ripiego.ieri} non ho nessun prezzo per ${ripiego.senza.join(", ")}: se la fonte non manda più nemmeno gli ultimi minuti di quel giorno, oggi su questi titoli la regola che parte dalla chiusura di ieri resta muta.`);
    }
    for (const riga of avvisi) console.log(riga);

    let cervello: Cervello;
    let gestore: string;
    if (!usaSlancio(regole) && !usaDinamica(regole) && !process.argv.includes("--senza-gestore") && (console.log("Controllo che Claude Code risponda (serve al parere del gestore)…"), await gestoreRisponde(motoreClaude()))) {
      cervello = new Cervello(motoreClaude());
      gestore = "Claude, su questo computer: ogni segnale passa dal suo parere";
    } else {
      const finto = new MotoreFinto();
      finto.gestore = () => ({ decisione: "proponi", perche: "prova con le regole da sole, senza il parere del gestore", fiducia: "media" });
      cervello = new Cervello(finto.motore);
      gestore = usaSlancio(regole) ? "regole matematiche Slancio, come nello studio; approvazione simulata" : usaDinamica(regole) ? "regole matematiche della Dinamica; approvazione simulata" : process.argv.includes("--senza-gestore") ? "nessuno, come hai chiesto: valgono le regole da sole" : "nessuno: Claude Code su questo computer non risponde, quindi valgono le regole da sole (ogni segnale diventa una proposta)";
    }

    const telegram = segreti && new Telegram(conEtichetta(trasportoVero(segreti.token), ETICHETTA_AUTOMATICA), segreti.chat, orologio);
    const prova = new Automatico({
      regole,
      orologio,
      vero: Date.now,
      fonte: new ConChiusuraDiIeri(new FonteViva(indicata, dove), ripiego.ieri, ripiego.barre, regole.orari.fuso, regole.orari.borsa),
      cervello,
      gestore,
      ambiente,
      manda: async (testo) => !telegram || (await telegram.manda(testo)) !== null,
      consegna: async (file) => {
        // Il foglio resta anche sul computer, accanto alle barre: a ogni chiusura quello nuovo prende il posto del vecchio.
        const dove = fileFoglio("prova-automatica");
        mkdirSync(dirname(dove), { recursive: true });
        writeFileSync(dove, file.contenuto);
        console.log(`\nFoglio Excel con tutte le operazioni: ${dove}`);
        if (!segreti) return true;
        const esito = await mandaFile(segreti.token, segreti.chat, { ...file, didascalia: `${ETICHETTA_AUTOMATICA}\n${file.didascalia}` });
        if (!esito.partito) console.log(`Su Telegram il foglio non è partito: ${esito.perche}.`);
        return esito.partito;
      },
      avvisi,
      salvaBarreIn: dirBarre(),
      chiusuraAMano: fileChiusuraChiesta(),
      chiusuraUna: fileChiusuraUna(),
      segreti: [segreti?.token ?? "", segreti?.chat ?? "", leggiChiaveFonte(fileSegreti(casaFonte))].filter(Boolean),
      di: (riga) => console.log(`\n${riga}`),
    });

    let acceso = true;
    const sveglio = new Sveglio();
    const chiudi = () => {
      acceso = false;
      sveglio.imposta(false);
      rmSync(fileLucchetto(), { force: true });
    };
    process.on("SIGINT", () => {
      chiudi();
      console.log("\nProva automatica fermata. Il portafoglio di prova resta com'è; quello del desk non è stato toccato.");
      process.exit(0);
    });
    process.on("SIGTERM", () => {
      chiudi();
      process.exit(0);
    });

    // Quello che è arrivato al bot prima d'ora non riguarda la prova: si salta.
    let dopo = 0;
    while (telegram) {
      const lista = await telegram.aggiornamenti(dopo, 0);
      if (lista === null) throw new Error(`Telegram non risponde (${telegram.ultimoErrore}): la prova automatica non parte.`);
      if (lista.length === 0) break;
      dopo = Math.max(dopo, ...lista.map((a) => a.id));
    }
    console.log("PROVA AUTOMATICA: prezzi veri, portafoglio di prova, approvazione automatica. Lascia aperto questo terminale; per fermarla: Ctrl-C" + (telegram ? ", oppure /stop su Telegram." : "."));
    await prova.avvia();
    // Telegram in long polling: /stato e /stop arrivano subito.
    (async () => {
      while (acceso && telegram) {
        const lista = await telegram.aggiornamenti(dopo, 25);
        if (!lista?.length) {
          if (lista === null) await Bun.sleep(3000);
          continue;
        }
        for (const a of lista) {
          dopo = Math.max(dopo, a.id);
          if (a.tipo === "tocco") await telegram.conferma(a.idRichiamo, "Prova automatica: i tasti non servono.");
          else if (a.tipo === "messaggio" && (await prova.comando(a.testo)) === "ferma") {
            // Un'ultima lettura: così a Telegram lo /stop risulta consegnato, e il desk non se lo ritrova alla prossima accensione.
            await telegram.aggiornamenti(dopo, 0);
            chiudi();
            console.log("\nProva automatica fermata da Telegram.");
            process.exit(0);
          }
        }
      }
    })();
    while (acceso) {
      sveglio.imposta(daTenereSveglio(orologio.adesso(), regole, prova.desk.stato.giornata.pagellaFatta));
      await prova.giro().catch((e) => console.error("Errore nel giro del minuto:", e instanceof Error ? e.message : "imprevisto"));
      await Bun.sleep(MINUTO - (Date.now() % MINUTO) + RITARDO_DOPO_IL_MINUTO_MS);
    }
  } catch (e) {
    if (mio) rmSync(fileLucchetto(), { force: true });
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
