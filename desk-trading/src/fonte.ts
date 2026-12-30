// La fonte dei prezzi dal vivo. Il contratto dice «dalla fonte che indico»: la indico io con «bun run fonte», dopo averne letto le condizioni.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { type Borsa, borsaChiusa, dentroIntervallo, type Intervallo } from "./calendario.ts";
import { chiaveCredibile, FonteEodhd } from "./eodhd.ts";
import { aggiungiGiorni, giornoLocale, hhmm, istante, minutiLocali, oraLocale } from "./orologio.ts";
import { casaDesk, fileSegreti } from "./percorsi.ts";
import { chiuse, ErroreFonte, ferma, type FonteConStorico, type FontePrezzi, FonteSalvata, salvaBarre, validaBarre } from "./prezzi.ts";
import { caricaRegole, ErroreRegole, type Regole } from "./regole.ts";
import { chiediNascosto, leggiChiaveFonte, salvaChiaveFonte } from "./segreti.ts";
import type { Barra } from "./tipi.ts";

const MINUTO = 60_000;
/** Quante giornate passate si attaccano davanti a quella di oggi: bastano alle medie più lunghe e alla chiusura di ieri. */
const GIORNI_DI_STORIA = 6;
/** Se i prezzi di oggi cominciano più tardi di così dopo l'apertura, la giornata non è intera. */
const TOLLERANZA_APERTURA_MS = 15 * MINUTO;
/** Un vuoto più lungo di così in mezzo alla giornata vuol dire che il desk non stava guardando. */
const BUCO_MS = 30 * MINUTO;
/** Quante richieste alla fonte partono insieme quando si provano tutti i titoli. */
const INSIEME = 8;

// ───────────────────────────── quale fonte

export interface FonteNota {
  chiave: string;
  nome: string;
  /** cosa c'è da sapere prima di sceglierla, detto com'è */
  cosa: string[];
  /** dove si leggono le condizioni d'uso e i prezzi */
  condizioni: string[];
  /** le borse di cui dà i minuti in tempo reale: sulle altre, dal vivo, il desk non parte */
  borse: Borsa[];
  crea: (chiaveSegreta: string) => FonteConStorico;
}

export const FONTI: FonteNota[] = [
  {
    chiave: "eodhd",
    nome: "EODHD",
    cosa: [
      "È un fornitore di dati a pagamento. I prezzi al minuto in tempo reale non sono nel piano gratuito: guarda sul loro listino quale piano li comprende («Real-time» per le azioni europee e «Intraday»).",
      "I prezzi europei vengono da Cboe Europe, un mercato dove si scambiano gli stessi titoli di Borsa Italiana: i prezzi sono quasi gli stessi, gli scambi sono meno. Un minuto senza scambi non ha barra.",
      "Per i titoli di Milano dà solo i minuti dal vivo (le ultime due ore): lo storico delle giornate passate non ce l'ha, quindi «bun run scarica» non trova niente e le giornate si accumulano una al giorno, salvate dal desk acceso.",
      "Le sigle sono le loro: il codice di Borsa Italiana più «.MI» (ENI.MI, ENEL.MI, ISP.MI); per l'America il codice più «.US» (AAPL.US, MSFT.US). In REGOLE.md i titoli vanno scritti così.",
      "Dei titoli americani ha anche lo storico al minuto degli ultimi 120 giorni: «bun run scarica» lo prende tutto. Tiene solo la seduta regolare, dalle 09:30 alle 16:00 di New York.",
      "Le loro condizioni lasciano a un privato tenere e analizzare i dati per sé, e vietano di passarli ad altri. Avvertono anche che i dati possono non essere esatti né sempre puntuali.",
      "Serve la chiave («API token») che trovi nella tua pagina personale sul loro sito: è un segreto come il token del bot.",
      "In tempo reale il desk ci legge solo le borse americane e quelle europee. Tokyo no: per quella borsa non c'è, tra le fonti che il desk sa leggere, nessuna che dia i minuti in tempo reale.",
    ],
    borse: ["NYSE", "NASDAQ", "MILANO", "XETRA"],
    condizioni: ["https://eodhd.com/financial-apis/terms-conditions", "https://eodhd.com/pricing"],
    crea: (chiaveSegreta) => new FonteEodhd(chiaveSegreta),
  },
];

export const fileFonte = (casa = casaDesk()) => join(casa, "fonte.json");

const NON_INDICATA = "La fonte dei prezzi al minuto non è ancora stata indicata. Va scelta da te, dopo averne letto le condizioni d'uso, e deve dare barre con meno di 3 minuti di ritardo: «bun run fonte» dice come.";

/** La fonte che ho indicato, oppure null. Un file che non si legge è un errore, non una fonte a caso. */
export function fonteIndicata(casa = casaDesk()): FonteNota | null {
  const file = fileFonte(casa);
  if (!existsSync(file)) return null;
  let scelta: unknown;
  try {
    scelta = (JSON.parse(readFileSync(file, "utf8")) as { fonte?: unknown })?.fonte;
  } catch {
    scelta = undefined;
  }
  const nota = FONTI.find((f) => f.chiave === scelta);
  if (!nota) throw new ErroreFonte(`${file} non dice una fonte che conosco: indicala di nuovo con «bun run fonte».`, "configurazione");
  return nota;
}

/**
 * Su un secondo desk la chiave della stessa fonte c'è già: è quella salvata per il desk di sempre, sullo stesso computer.
 * Vuota se questo è il desk di sempre, se lì la fonte è un'altra o se la chiave non c'è.
 */
export function chiaveDelDeskDiSempre(fonte: string, casaQui = casaDesk(), casaDiSempre = join(homedir(), ".desk-trading")): string {
  if (resolve(casaQui) === resolve(casaDiSempre)) return "";
  try {
    if (fonteIndicata(casaDiSempre)?.chiave !== fonte) return "";
    const chiave = leggiChiaveFonte(fileSegreti(casaDiSempre));
    return chiaveCredibile(chiave) ? chiave : "";
  } catch {
    return "";
  }
}

export function indicaFonte(chiave: string, casa = casaDesk(), adesso = new Date()): void {
  mkdirSync(casa, { recursive: true, mode: 0o700 });
  writeFileSync(fileFonte(casa), `${JSON.stringify({ fonte: chiave, indicata_il: adesso.toISOString().slice(0, 10) }, null, 2)}\n`);
}

/** Perché quella fonte non serve per quella borsa, oppure null. Di una borsa «CONTINUA» non si sa niente, e si lascia provare. */
export function nonCopre(nota: FonteNota, borsa: Borsa): string | null {
  if (borsa === "CONTINUA" || nota.borse.includes(borsa)) return null;
  return `${nota.nome} non dà i minuti in tempo reale della borsa ${borsa} (il desk ci legge solo ${nota.borse.join(", ")}). Con prezzi vecchi di più di 3 minuti il desk non propone niente: dal vivo, su ${borsa}, non parte. Le giornate già chiuse si possono rivedere con «bun run replay», se le barre sono in dati/barre.`;
}

/** Se nessuna delle fonti che il desk sa leggere copre quella borsa, lo dice subito: inutile preparare Telegram e chiavi per un desk che non può partire. */
export function senzaFonte(borsa: Borsa): string | null {
  if (borsa === "CONTINUA" || FONTI.some((f) => f.borse.includes(borsa))) return null;
  return `Nessuna delle fonti di prezzi che il desk sa leggere dà i minuti in tempo reale della borsa ${borsa}. Con prezzi vecchi di più di 3 minuti il desk non propone niente: dal vivo, su ${borsa}, non parte. Le giornate già chiuse si possono rivedere con il replay, se le barre al minuto sono nella cartella dei dati.`;
}

/** La fonte indicata, pronta a rispondere. Se non è indicata, non copre la borsa di REGOLE.md o le manca la chiave, lo dice e non ne usa un'altra. */
export function fonteDalVivo(casa = casaDesk(), borsa?: Borsa): FonteConStorico {
  const nota = fonteIndicata(casa);
  if (!nota) throw new ErroreFonte(NON_INDICATA, "configurazione");
  const scoperta = borsa ? nonCopre(nota, borsa) : null;
  if (scoperta) throw new ErroreFonte(scoperta, "configurazione");
  const chiaveSegreta = leggiChiaveFonte(join(casa, "secrets.json"));
  if (!chiaveSegreta) throw new ErroreFonte(`Hai indicato ${nota.nome} come fonte dei prezzi, ma manca la sua chiave: salvala con «bun run fonte ${nota.chiave} --ho-letto», mai in chat.`, "configurazione");
  return nota.crea(chiaveSegreta);
}

// ───────────────────────────── la memoria: giornate passate + oggi

export interface DoveViva {
  /** le giornate salvate: dati/barre */
  cartella: string;
  /** i minuti di oggi che il desk scrive man mano: servono dopo un riavvio a metà giornata */
  cartellaOggi: string;
  fuso: string;
  borsa: Borsa;
  /** minuti dalla mezzanotte, nel fuso della borsa */
  apertura: number;
  /** l'intervallo di metà seduta della borsa, se ne ha uno: lì i minuti mancano per forza */
  intervallo?: Intervallo | null;
}

/** L'ultima giornata di borsa prima di quel giorno. */
export function sedutaPrima(giorno: string, borsa: Borsa): string {
  let g = aggiungiGiorni(giorno, -1);
  while (borsaChiusa(g, borsa)) g = aggiungiGiorni(g, -1);
  return g;
}

/**
 * Una fonte dal vivo dà solo gli ultimi minuti. Qui ci si attaccano davanti le giornate salvate e i minuti di oggi già visti,
 * ma solo se combaciano: una giornata mancante non si salta, perché «ieri» diventerebbe l'altro ieri senza che nessuno se ne accorga.
 */
export class FonteViva implements FontePrezzi {
  nome: string;
  private storia = new Map<string, { giorno: string; barre: Barra[] }>();
  private recenti = new Map<string, Map<number, Barra>>();
  private semi = new Set<string>();
  private oggi = new Map<string, { giorno: string; barre: Barra[] }>();

  constructor(
    private viva: FontePrezzi,
    private dove: DoveViva,
  ) {
    this.nome = viva.nome;
  }

  /** Le giornate salvate subito prima di oggi, andando indietro finché non ne manca una. */
  private storiaDi(titolo: string, giorno: string): Barra[] {
    const nota = this.storia.get(titolo);
    if (nota?.giorno === giorno) return nota.barre;
    const perGiorno = new Map<string, Barra[]>();
    for (const b of new FonteSalvata(this.dove.cartella).tutte(titolo)) {
      const g = giornoLocale(b.t, this.dove.fuso);
      if (g >= giorno) continue;
      if (!perGiorno.has(g)) perGiorno.set(g, []);
      perGiorno.get(g)!.push(b);
    }
    const barre: Barra[] = [];
    let g = sedutaPrima(giorno, this.dove.borsa);
    for (let n = 0; n < GIORNI_DI_STORIA && perGiorno.has(g); n++, g = sedutaPrima(g, this.dove.borsa)) barre.unshift(...perGiorno.get(g)!);
    this.storia.set(titolo, { giorno, barre });
    return barre;
  }

  /** I minuti di oggi scritti dal desk prima di un riavvio. */
  private seme(titolo: string, giorno: string): Barra[] {
    const file = join(this.dove.cartellaOggi, `${titolo}.json`);
    if (!existsSync(file)) return [];
    try {
      const letto = JSON.parse(readFileSync(file, "utf8")) as { giorno?: string; barre?: unknown };
      return letto.giorno === giorno ? validaBarre(letto.barre, titolo) : [];
    } catch {
      return [];
    }
  }

  async barre(titolo: string, adesso: Date): Promise<Barra[]> {
    const { fuso, borsa } = this.dove;
    const giorno = giornoLocale(adesso, fuso);
    const ieri = sedutaPrima(giorno, borsa);
    if (!this.recenti.has(titolo)) this.recenti.set(titolo, new Map());
    const recenti = this.recenti.get(titolo)!;
    if (!this.semi.has(`${titolo}:${giorno}`)) {
      this.semi.add(`${titolo}:${giorno}`);
      for (const b of this.seme(titolo, giorno)) recenti.set(b.t, b);
    }
    for (const b of await this.viva.barre(titolo, adesso)) recenti.set(b.t, b);
    // Dei minuti visti dal vivo valgono solo quelli di oggi e dell'ultima seduta: più indietro si va solo sulle giornate salvate.
    for (const t of recenti.keys()) {
      const g = giornoLocale(t, fuso);
      if (g !== giorno && g !== ieri) recenti.delete(t);
    }
    const storia = this.storiaDi(titolo, giorno);
    const finoA = storia.at(-1)?.t ?? Number.NEGATIVE_INFINITY;
    const dopo = [...recenti.values()].filter((b) => b.t > finoA).sort((x, y) => x.t - y.t);
    this.oggi.set(titolo, { giorno, barre: dopo.filter((b) => giornoLocale(b.t, fuso) === giorno) });
    return [...storia, ...dopo];
  }

  /** Perché i prezzi di oggi non bastano a decidere un ingresso, oppure null. Vale per l'ultima lettura di quel titolo. */
  incompleto(titolo: string, adesso: Date): string | null {
    const { fuso } = this.dove;
    const giorno = giornoLocale(adesso, fuso);
    const nota = this.oggi.get(titolo);
    const barre = nota?.giorno === giorno ? chiuse(nota.barre, adesso) : [];
    if (!barre.length) return null;
    const apertura = +istante(giorno, this.dove.apertura, fuso);
    if (barre[0]!.t - apertura > TOLLERANZA_APERTURA_MS) return `i prezzi di oggi cominciano alle ${oraLocale(barre[0]!.t, fuso)}, non dall'apertura`;
    const pausa = this.dove.intervallo ? ([+istante(giorno, this.dove.intervallo.da, fuso), +istante(giorno, this.dove.intervallo.a, fuso)] as const) : null;
    for (let i = 1; i < barre.length; i++) {
      // Il vuoto dell'intervallo di metà seduta non è un vuoto: lì la borsa non scambia.
      const vuoto = barre[i]!.t - barre[i - 1]!.t - (pausa ? dentroIntervallo(barre[i - 1]!.t + MINUTO, barre[i]!.t, pausa[0], pausa[1]) : 0);
      if (vuoto > BUCO_MS && barre[i]!.t > apertura) {
        return `oggi mancano i prezzi tra le ${oraLocale(barre[i - 1]!.t + MINUTO, fuso)} e le ${oraLocale(barre[i]!.t, fuso)}`;
      }
    }
    return null;
  }
}

/**
 * Quello che la fonte dal vivo ha ancora dell'ultima seduta finita (di solito le sue ultime due ore): si salva.
 * Serve dove lo storico non c'è: così la chiusura di ieri non manca. Restituisce la riga da mostrare, o null se non c'era niente.
 */
export async function salvaCodaDiIeri(fonte: FontePrezzi, titolo: string, dove: Pick<DoveViva, "cartella" | "fuso" | "borsa">, adesso: Date): Promise<string | null> {
  const ieri = sedutaPrima(giornoLocale(adesso, dove.fuso), dove.borsa);
  try {
    const coda = chiuse(await fonte.barre(titolo, adesso), adesso).filter((b) => giornoLocale(b.t, dove.fuso) === ieri);
    if (!coda.length) return null;
    salvaBarre(dove.cartella, titolo, coda, dove.fuso);
    return `${titolo}: lo storico della fonte non ha il ${ieri}, ma dal vivo c'erano ancora i suoi ultimi ${coda.length} minuti (fino alle ${oraLocale(coda.at(-1)!.t + MINUTO, dove.fuso)}): salvati, così la chiusura di ieri c'è.`;
  } catch {
    return null;
  }
}

/**
 * All'accensione: se dell'ultima seduta non ci sono le barre salvate, si chiedono alla fonte e si salvano.
 * Se lo storico non le ha, si prendono almeno gli ultimi minuti che la fonte dal vivo ha ancora.
 * Restituisce le righe da mostrare a chi guarda il terminale.
 */
export async function recuperaStoria(fonte: FonteConStorico, titoli: string[], dove: DoveViva, adesso: Date): Promise<string[]> {
  const giorno = giornoLocale(adesso, dove.fuso);
  const ieri = sedutaPrima(giorno, dove.borsa);
  let da = ieri;
  for (let n = 1; n < GIORNI_DI_STORIA; n++) da = sedutaPrima(da, dove.borsa);
  const righe: string[] = [];
  for (const titolo of titoli) {
    let riga: string;
    let presa = false;
    try {
      const salvate = new FonteSalvata(dove.cartella);
      if (salvate.giorni(titolo, dove.fuso).includes(ieri)) continue;
      const barre = (await fonte.storico(titolo, istante(da, 0, dove.fuso), istante(giorno, 0, dove.fuso))).filter((b) => giornoLocale(b.t, dove.fuso) < giorno);
      if (barre.length) salvaBarre(dove.cartella, titolo, barre, dove.fuso);
      presa = barre.some((b) => giornoLocale(b.t, dove.fuso) === ieri);
      riga = presa
        ? `${titolo}: recuperate dalla fonte le barre delle ultime sedute.`
        : `${titolo}: la fonte non ha dato le barre dell'ultima seduta (${ieri}). Oggi le regole che guardano a ieri su questo titolo restano mute.`;
    } catch (e) {
      riga = `${titolo}: non sono riuscito a recuperare le sedute passate (${e instanceof ErroreFonte ? e.message : "errore imprevisto"}).`;
    }
    righe.push((presa ? null : await salvaCodaDiIeri(fonte, titolo, dove, adesso)) ?? riga);
  }
  return righe;
}

// ───────────────────────────── il controllo: i prezzi arrivano in tempo?

export interface EsitoTitolo {
  titolo: string;
  /** fresco: il desk darebbe segnali. vecchio: l'ultimo minuto è fermo da più di 3 minuti. fuori: risponde, ma solo con minuti fuori dalla seduta regolare. */
  stato: "fresco" | "vecchio" | "vuoto" | "fuori" | "errore";
  ultimaAlle: number | null;
  minutiFa: number | null;
  errore: string;
}

/** Chiede alla fonte gli ultimi minuti di ogni titolo e li giudica con lo stesso metro del desk. */
export async function controllaFonte(fonte: FontePrezzi, titoli: string[], adesso: Date): Promise<EsitoTitolo[]> {
  const fa = (t: number) => Math.floor((+adesso - t - MINUTO) / MINUTO);
  const uno = async (titolo: string): Promise<EsitoTitolo> => {
    try {
      const barre = chiuse(await fonte.barre(titolo, adesso), adesso);
      const ultima = barre.at(-1);
      if (ultima) return { titolo, stato: ferma(barre, adesso) ? "vecchio" : "fresco", ultimaAlle: ultima.t + MINUTO, minutiFa: fa(ultima.t), errore: "" };
      const fuori = fonte.fuoriSeduta?.(titolo) ?? null;
      if (fuori !== null) return { titolo, stato: "fuori", ultimaAlle: fuori + MINUTO, minutiFa: fa(fuori), errore: "" };
      return { titolo, stato: "vuoto", ultimaAlle: null, minutiFa: null, errore: "" };
    } catch (e) {
      return { titolo, stato: "errore", ultimaAlle: null, minutiFa: null, errore: e instanceof ErroreFonte ? e.message : "la fonte dei prezzi non risponde" };
    }
  };
  // Pochi insieme: con cento titoli, uno alla volta, ci vorrebbe un minuto buono.
  const esiti: EsitoTitolo[] = [];
  for (let i = 0; i < titoli.length; i += INSIEME) esiti.push(...(await Promise.all(titoli.slice(i, i + INSIEME).map(uno))));
  return esiti;
}

const quanto = (minuti: number): string => (minuti < 1 ? "meno di un minuto fa" : minuti === 1 ? "1 minuto fa" : minuti < 120 ? `${minuti} minuti fa` : minuti < 48 * 60 ? `${Math.round(minuti / 60)} ore fa` : `${Math.round(minuti / 1440)} giorni fa`);

/** Il controllo detto a parole. A borsa chiusa non si può giudicare il ritardo, e lo dice. */
export function raccontaControllo(esiti: EsitoTitolo[], regole: Regole, adesso: Date): string[] {
  const { fuso, borsa, apertura, chiusura } = regole.orari;
  const giorno = giornoLocale(adesso, fuso);
  const ora = minutiLocali(adesso, fuso);
  const { intervallo } = regole.orari;
  // Nei primi minuti dopo l'intervallo, come nei primi dopo l'apertura, un prezzo vecchio non dice niente sulla fonte.
  const inPausa = intervallo !== null && ora >= intervallo.da && ora < intervallo.a + 5;
  const chiusa =
    borsaChiusa(giorno, borsa) ?? (ora < apertura + 5 ? "non ha ancora aperto" : ora >= chiusura ? "ha già chiuso" : inPausa ? "è nell'intervallo di metà seduta" : null);
  const righe = esiti.map((e) => {
    if (e.stato === "errore") return `✋ ${e.titolo}: ${e.errore}`;
    if (e.stato === "vuoto") return `✋ ${e.titolo}: la fonte non ha dato nessun prezzo. La sigla è scritta come la vuole la fonte?`;
    const quando = `ultimo prezzo delle ${oraLocale(e.ultimaAlle!, fuso)}${giornoLocale(e.ultimaAlle!, fuso) === giorno ? "" : ` del ${giornoLocale(e.ultimaAlle!, fuso)}`}, ${quanto(e.minutiFa!)}`;
    if (e.stato === "fuori") return `·  ${e.titolo}: risponde, ${quando}. È un prezzo di fuori seduta (prima dell'apertura o dopo la chiusura): il desk quei minuti non li guarda`;
    if (chiusa) return `·  ${e.titolo}: ${quando}`;
    return e.stato === "fresco" ? `✅ ${e.titolo}: ${quando}` : `✋ ${e.titolo}: ${quando}: è troppo vecchio`;
  });
  const rispondono = esiti.filter((e) => e.stato === "fresco" || e.stato === "vecchio" || e.stato === "fuori").length;
  righe.push("");
  if (chiusa) {
    righe.push(`Adesso la borsa è chiusa (${chiusa}): che i prezzi siano vecchi è normale.`);
    if (rispondono) righe.push(`La fonte risponde. Se arrivano in tempo si vede solo a borsa aperta: rilancia «bun run fonte» tra le ${hhmm(apertura + 5)} e le ${hhmm(chiusura)} (ora di ${borsa}) di un giorno di borsa.`);
  } else if (esiti.every((e) => e.stato === "fresco")) {
    righe.push("I prezzi arrivano in tempo: con questa fonte il desk può dare segnali.");
  } else {
    righe.push("Il desk dà segnali solo sui titoli col ✅: un prezzo fermo da più di 3 minuti non lo usa.");
  }
  return righe;
}

// ───────────────────────────── bun run fonte

async function controllaAdesso(fonte: FontePrezzi, nota: FonteNota): Promise<void> {
  let regole: Regole;
  try {
    regole = caricaRegole();
  } catch (e) {
    if (!(e instanceof ErroreRegole)) throw e;
    console.log("REGOLE.md non è ancora completo: non so su quali titoli provare la fonte. Sistemalo («bun run regole») e rilancia «bun run fonte».");
    return;
  }
  const scoperta = nonCopre(nota, regole.orari.borsa);
  if (scoperta) {
    console.log(`✋ ${scoperta}`);
    return;
  }
  const adesso = new Date();
  console.log(`Chiedo a ${fonte.nome} gli ultimi prezzi dei titoli di REGOLE.md…\n`);
  console.log(raccontaControllo(await controllaFonte(fonte, regole.titoli, adesso), regole, adesso).join("\n"));
}

if (import.meta.main) {
  const [azione, ...resto] = process.argv.slice(2);
  try {
    const nota = FONTI.find((f) => f.chiave === azione);
    if (!azione) {
      const indicata = fonteIndicata();
      let scoperta: string | null = null;
      try {
        scoperta = senzaFonte(caricaRegole().orari.borsa);
      } catch (e) {
        if (!(e instanceof ErroreRegole)) throw e;
      }
      if (scoperta) console.log(`✋ ${scoperta}`);
      else if (!indicata) {
        console.log("Nessuna fonte dei prezzi indicata: il desk dal vivo non parte.\n");
        console.log("Fonti che il desk sa leggere:");
        for (const f of FONTI) console.log(`  ${f.chiave}  →  ${f.nome}. Per saperne di più e indicarla: «bun run fonte ${f.chiave}»`);
        console.log("\nUna fonte va bene se dà le barre da un minuto con meno di 3 minuti di ritardo e se le sue condizioni permettono a un programma di leggerle.");
      } else {
        console.log(`Fonte dei prezzi indicata: ${indicata.nome}.`);
        await controllaAdesso(fonteDalVivo(), indicata);
      }
    } else if (azione === "togli") {
      rmSync(fileFonte(), { force: true });
      salvaChiaveFonte("");
      console.log("Fatto: nessuna fonte dei prezzi indicata, e la sua chiave non è più nel file dei segreti.");
    } else if (nota && !resto.includes("--ho-letto")) {
      console.log(`${nota.nome}: cosa c'è da sapere prima di sceglierla\n`);
      for (const riga of nota.cosa) console.log(`- ${riga}`);
      console.log("\nCondizioni d'uso e prezzi, da leggere tu:");
      for (const riga of nota.condizioni) console.log(`  ${riga}`);
      console.log(`\nSe le hai lette e ti vanno bene, indicala così (ti chiederà la chiave, senza mostrarla):\n  bun run fonte ${nota.chiave} --ho-letto`);
    } else if (nota) {
      let chiaveSegreta = chiaveDelDeskDiSempre(nota.chiave);
      if (chiaveSegreta) console.log(`Uso la chiave di ${nota.nome} che hai già salvato per il desk di sempre (non la mostro).`);
      else {
        const incollata = await chiediNascosto(`Incolla qui la chiave di ${nota.nome} e premi Invio (mentre incolli non compare niente): `);
        if (incollata === null) throw new Error(process.platform === "win32" ? "Su Windows la chiave si passa dagli appunti, così non compare: copiala dalla pagina di EODHD e scrivi «Get-Clipboard | desk chiave»." : "Questo terminale non mi lascia nascondere quello che scrivi: non chiedo la chiave.");
        chiaveSegreta = incollata.replace(/\x1b\[20[01]~/g, "").trim();
      }
      if (!chiaveCredibile(chiaveSegreta)) throw new Error("Non ho salvato niente: quello che hai incollato non ha la forma di una chiave (lettere e cifre tutte attaccate). Copiala di nuovo dalla tua pagina sul sito della fonte e rilancia.");
      const fonte = nota.crea(chiaveSegreta);
      let titoloDiProva = "ENI.MI";
      try {
        titoloDiProva = caricaRegole().titoli[0] ?? titoloDiProva;
      } catch {
        // senza regole si prova su un titolo qualunque
      }
      let verificata = true;
      try {
        await fonte.barre(titoloDiProva, new Date());
      } catch (e) {
        if (e instanceof ErroreFonte && e.tipo === "configurazione") throw new Error(`Non ho salvato niente: ${e.message}. Controlla la chiave e il piano dell'abbonamento, poi rilancia.`);
        verificata = false;
      }
      salvaChiaveFonte(chiaveSegreta);
      indicaFonte(nota.chiave);
      console.log(verificata ? `Fatto: la fonte dei prezzi è ${nota.nome}, e la chiave funziona (non la mostro).\n` : `Fatto: la fonte dei prezzi è ${nota.nome}. La chiave è salvata ma non ho potuto provarla: la fonte adesso non risponde.\n`);
      await controllaAdesso(fonte, nota);
    } else {
      console.error(`Non conosco «${azione}». Uso: bun run fonte            (dice quale fonte è indicata e prova i prezzi)\n     bun run fonte ${FONTI[0]!.chiave}      (cosa c'è da sapere, poi come indicarla)\n     bun run fonte togli      (toglie la fonte e la sua chiave)`);
      process.exit(1);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
