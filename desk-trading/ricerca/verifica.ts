// Cosa sarebbe successo se il gestore avesse detto sì a tutti i segnali di oggi. NON fa parte del desk e non lo cambia:
// legge soltanto il registro della prova automatica (i segnali) e i prezzi di oggi che la prova ha ricevuto.
// Si può lanciare mentre la prova gira: le posizioni ancora aperte si contano al prezzo di adesso.
//
//   bun ricerca/verifica.ts                    (prova automatica di Milano, oggi)
//   bun ricerca/verifica.ts nasdaq             (prova automatica del Nasdaq, oggi)
//   bun ricerca/verifica.ts [nasdaq] 2026-12-07
//
// Ogni segnale rifà la strada del desk, col sì del gestore al posto del suo parere:
//   - i limiti di REGOLE.md, come il controllore: un solo ingresso per titolo, posizioni aperte, operazioni del giorno,
//     tetto di perdita del giorno, costo e peso massimo di un'operazione;
//   - poi minuto per minuto, come il tecnico: prima lo stop, poi l'obiettivo, poi la riga «uscita» (su massimo e
//     minimo del minuto), e si esce al prezzo di chiusura di quel minuto; all'ora di chiusura di REGOLE.md si chiude tutto.
// Poi fa lo stesso con altre uscite sugli stessi segnali: quanto si guadagna e quanto si resta dentro.
// I prezzi sono contati come se fossero arrivati tutti in tempo: dal vivo, un minuto arrivato in ritardo il desk
// a volte non lo guarda. Una giornata sola non dimostra niente: serve a vedere da vicino, non a scegliere.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inIntervallo } from "../src/calendario.ts";
import { valoreDi } from "../src/controllore.ts";
import { leggiEspressione, type Nodo, Valutatore } from "../src/espressioni.ts";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { giornoLocale, istante, minutiLocali, oraLocale } from "../src/orologio.ts";
import { ambienteDi, dirBarre, dirBarreOggi, dirEventi } from "../src/percorsi.ts";
import { FonteSalvata, segnaSospette, validaBarre } from "../src/prezzi.ts";
import { leggiEventi } from "../src/registro.ts";
import { caricaRegole, type Regola } from "../src/regole.ts";
import type { Barra, Verso } from "../src/tipi.ts";
import { USCITE } from "./candidate.ts";

const MINUTO = 60_000;
/** Una stima MINIMA di quanto costa dal vero un'operazione (entrata più uscita): lo 0,1% dell'importo. Come nello studio. */
const COSTO_PER_OPERAZIONE = 0.001;

const argomenti = process.argv.slice(2);
const nasdaq = argomenti[0] === "nasdaq";
if (nasdaq) Object.assign(process.env, ambienteNasdaq(process.env));
const giornoChiesto = argomenti.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
if (argomenti.some((a) => a !== "nasdaq" && a !== giornoChiesto)) {
  console.error("Uso: bun ricerca/verifica.ts [nasdaq] [AAAA-MM-GG]");
  process.exit(1);
}

const regole = caricaRegole();
const { fuso, apertura, chiusura, intervallo } = regole.orari;
const { limiti } = regole;
const giorno = giornoChiesto ?? giornoLocale(new Date(), fuso);
const ambiente = ambienteDi("replay", "automatica");
const eventi = leggiEventi(dirEventi(ambiente), giorno);
const nome = nasdaq ? "del Nasdaq" : "di Milano";
if (!eventi.length) {
  console.log(`Nel registro della prova automatica ${nome} non c'è niente del ${giorno} (${dirEventi(ambiente)}).`);
  process.exit(0);
}

const cent = (x: number) => Math.round(x * 100) / 100;
const segno = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;
const virgola = (x: number, cifre = 1) => x.toFixed(cifre).replace(".", ",");
const ora = (t: number) => oraLocale(t, fuso);
const tickChiusura = +istante(giorno, chiusura, fuso);
const finito = Date.now() >= tickChiusura;

// ---------------------------------------------------------------------------------------------------------------
// I prezzi di oggi, minuto per minuto: senza i minuti sospetti, che il desk non guarda.

function barreDi(titolo: string): Barra[] {
  const file = join(dirBarreOggi(ambiente), `${titolo}.json`);
  if (existsSync(file)) {
    try {
      const letto = JSON.parse(readFileSync(file, "utf8")) as { giorno?: string; barre?: unknown };
      if (letto.giorno === giorno) return validaBarre(letto.barre, titolo);
    } catch {
      // un file a metà scrittura: si ripiega sui prezzi salvati
    }
  }
  return new FonteSalvata(dirBarre()).tutte(titolo).filter((b) => giornoLocale(b.t, fuso) === giorno);
}

interface Prezzi {
  barre: Barra[];
  giorni: string[];
  /** il valutatore senza posizione, per le uscite che non parlano della posizione */
  v: Valutatore;
}
const prezzi = new Map<string, Prezzi>();
function prezziDi(titolo: string): Prezzi {
  let p = prezzi.get(titolo);
  if (!p) {
    const grezze = barreDi(titolo);
    const sospette = segnaSospette(
      grezze,
      grezze.map(() => giorno),
    );
    const barre = grezze.filter((_, i) => !sospette[i]);
    const giorni = barre.map(() => giorno);
    p = { barre, giorni, v: new Valutatore({ barre, giorni }) };
    prezzi.set(titolo, p);
  }
  return p;
}

// ---------------------------------------------------------------------------------------------------------------
// I segnali di oggi, nell'ordine in cui il desk li ha visti.

interface Segnale {
  ts: number;
  titolo: string;
  regola: Regola | null;
  nomeRegola: string;
  verso: Verso;
  prezzo: number;
  stop: number | null;
  obiettivo: number | null;
}

const numeroO = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const segnali: Segnale[] = eventi
  .filter((e) => e.tipo === "segnale" && e.titolo && numeroO(e.dati?.prezzo) !== null)
  .map((e) => {
    const regola = regole.regole.find((r) => r.nome === e.dati.regola) ?? null;
    return {
      ts: +new Date(e.ts),
      titolo: e.titolo!,
      regola,
      nomeRegola: String(e.dati.regola ?? ""),
      verso: (e.dati.verso === "short" ? "short" : (regola?.verso ?? "long")) as Verso,
      prezzo: numeroO(e.dati.prezzo)!,
      stop: numeroO(e.dati.stop),
      obiettivo: numeroO(e.dati.obiettivo),
    };
  })
  .sort((a, b) => a.ts - b.ts);

// ---------------------------------------------------------------------------------------------------------------
// Le uscite da provare: quella di adesso (gli stessi livelli che il desk ha calcolato) e quelle dello studio.

interface Uscita {
  codice: string;
  nome: string;
  livelli: (s: Segnale) => { stop: number | null; obiettivo: number | null };
  minuti: number | null;
  /** la condizione d'uscita per quel segnale; `conPosizione`: va calcolata sapendo da quando e a che prezzo si è dentro */
  se: (s: Segnale) => { nodo: Nodo; conPosizione: boolean } | null;
}

const lette = new Map<string, Nodo>();
const letta = (formula: string) => {
  let n = lette.get(formula);
  if (!n) lette.set(formula, (n = leggiEspressione(formula)));
  return n;
};

const uscite: Uscita[] = [
  {
    codice: "adesso",
    nome: "quella usata oggi: stop e obiettivo come li ha calcolati il desk (e la riga «uscita» di REGOLE.md, se c'è)",
    livelli: (s) => ({ stop: s.stop, obiettivo: s.obiettivo }),
    minuti: null,
    se: (s) => (s.regola?.uscita ? { nodo: s.regola.uscita, conPosizione: true } : null),
  },
  ...USCITE.flatMap((u) => {
    const fatta = (codice: string, nomeUscita: string, minuti: number | null): Uscita => ({
      codice,
      nome: nomeUscita,
      livelli: (s) => {
        const short = s.verso === "short";
        const ob = short ? u.obiettivoShort : u.obiettivoLong;
        return { stop: s.prezzo * Number(short ? u.stopShort : u.stopLong), obiettivo: ob === null ? null : s.prezzo * Number(ob) };
      },
      minuti,
      se: (s) => {
        const formula = s.verso === "short" ? u.seShort : u.seLong;
        return formula ? { nodo: letta(formula), conPosizione: false } : null;
      },
    });
    // La tua idea (obiettivo piccolo, stop largo) con un tempo massimo più corto di quello della G.
    if (u.codice === "A") return [fatta("A", u.nome, null), fatta("A15", `${u.nome}, fuori comunque dopo 15 minuti`, 15), fatta("A30", `${u.nome}, fuori comunque dopo 30 minuti`, 30)];
    return [fatta(u.codice, u.nome, u.minuti)];
  }),
];

// ---------------------------------------------------------------------------------------------------------------
// Un segnale con un'uscita: quando, a che prezzo e perché si sarebbe usciti.

type Motivo = "stop" | "obiettivo" | "regola" | "tempo" | "chiusura" | "aperta";
interface Esito {
  pezzi: number;
  stop: number | null;
  prezzoUscita: number;
  /** la fine del minuto in cui si esce (o l'ultimo minuto arrivato, per chi è ancora dentro) */
  quando: number;
  motivo: Motivo;
  risultato: number;
}

const base = limiti.capitale;
const costoMassimo = valoreDi(limiti.costoOperazione, base);
const pesoMassimo = valoreDi(limiti.pesoPosizione, base);
const tettoGiorno = valoreDi(limiti.perditaGiorno, base);

function esitoDi(s: Segnale, u: Uscita): Esito {
  const short = s.verso === "short";
  const { stop, obiettivo } = u.livelli(s);
  const valido = stop !== null && stop > 0 && (short ? stop > s.prezzo : stop < s.prezzo);
  const rischio = valido ? Math.abs(s.prezzo - stop!) : Number.NaN;
  const importo = s.regola?.importo ? Math.floor(valoreDi(s.regola.importo, base) / s.prezzo + 1e-9) : Number.POSITIVE_INFINITY;
  const pezzi = valido ? Math.min(Math.floor(costoMassimo / rischio + 1e-9), Math.floor(pesoMassimo / s.prezzo + 1e-9), importo) : 0;
  const { barre, giorni, v } = prezziDi(s.titolo);
  const se = u.se(s);
  const vPosizione = se?.conPosizione ? new Valutatore({ barre, giorni, posizione: { prezzo: s.prezzo, dalle: s.ts } }) : null;
  const esci = (x: Barra, motivo: Motivo): Esito => ({
    pezzi,
    stop,
    prezzoUscita: x.c,
    quando: x.t + MINUTO,
    motivo,
    risultato: cent((short ? s.prezzo - x.c : x.c - s.prezzo) * pezzi),
  });
  let ultima: Barra | null = null;
  for (let j = 0; j < barre.length; j++) {
    const x = barre[j]!;
    // Un minuto finito prima dell'ingresso non può far uscire; all'ora di chiusura si chiude e basta.
    if (x.t + MINUTO <= s.ts) continue;
    if (x.t + MINUTO > tickChiusura) break;
    ultima = x;
    if (x.t + MINUTO === tickChiusura) break;
    if (!valido) continue;
    if (short ? x.h >= stop! : x.l <= stop!) return esci(x, "stop");
    if (obiettivo !== null && (short ? x.l <= obiettivo : x.h >= obiettivo)) return esci(x, "obiettivo");
    if (u.minuti !== null && (x.t + MINUTO - s.ts) / MINUTO >= u.minuti) return esci(x, "tempo");
    if (se && (vPosizione ?? v).vero(se.nodo, j)) return esci(x, "regola");
  }
  if (!ultima) {
    // Nessun minuto dopo l'ingresso: si resta al prezzo d'ingresso.
    return { pezzi, stop, prezzoUscita: s.prezzo, quando: s.ts, motivo: finito ? "chiusura" : "aperta", risultato: 0 };
  }
  return { ...esci(ultima, finito || ultima.t + MINUTO >= tickChiusura ? "chiusura" : "aperta"), quando: finito ? tickChiusura : ultima.t + MINUTO };
}

// ---------------------------------------------------------------------------------------------------------------
// Tutti i segnali con un'uscita, coi limiti del controllore: chi arriva prima prende il posto.

interface Presa {
  s: Segnale;
  e: Esito;
  /** quando il posto torna libero: il giro dopo l'uscita */
  libera: number;
}
interface Giornata {
  prese: Presa[];
  /** per ogni segnale non preso, il perché */
  scartati: Map<Segnale, string>;
  /** ogni segnale da solo, senza limiti di posizioni (null: non ci sta nemmeno un pezzo) */
  tutti: (Esito | null)[];
}

/** Perché il controllore avrebbe detto di no, nello stesso ordine dei suoi controlli; null: avrebbe detto sì. */
function rifiuto(s: Segnale, e: Esito, prese: Presa[]): string | null {
  const minuti = minutiLocali(s.ts, fuso);
  if (minuti < apertura || minuti >= chiusura || inIntervallo(minuti, intervallo)) return "fuori dagli orari di REGOLE.md";
  const aperte = prese.filter((p) => p.libera > s.ts);
  if (aperte.some((p) => p.s.titolo === s.titolo)) return "c'era già una posizione su questo titolo";
  if (e.stop === null || (s.verso === "short" ? e.stop <= s.prezzo : e.stop >= s.prezzo)) return "stop non valido";
  if (aperte.length >= limiti.posizioniAperte) return `posti pieni (${limiti.posizioniAperte} posizioni aperte)`;
  if (prese.length >= limiti.operazioniGiorno) return `operazioni del giorno finite (${limiti.operazioniGiorno})`;
  // Le perdite del giorno le conta il desk sulle operazioni chiuse, senza costi.
  const perse = Math.max(0, -prese.filter((p) => p.libera <= s.ts).reduce((t, p) => t + p.e.risultato, 0));
  if (perse >= tettoGiorno) return "tetto di perdita del giorno raggiunto";
  if (e.pezzi < 1) return "costa troppo: nemmeno un pezzo sta nei limiti";
  const inGioco = aperte.reduce((t, p) => t + p.e.pezzi * Math.abs(p.s.prezzo - p.e.stop!), 0);
  if (perse + inGioco + e.pezzi * Math.abs(s.prezzo - e.stop) > tettoGiorno + 1e-9) return "budget di perdita del giorno";
  return null;
}

function giornata(u: Uscita): Giornata {
  const prese: Presa[] = [];
  const scartati = new Map<Segnale, string>();
  const tutti: (Esito | null)[] = [];
  for (const s of segnali) {
    const e = esitoDi(s, u);
    const perche = rifiuto(s, e, prese);
    // «Da solo» vuol dire senza il limite di posizioni: gli orari e il prezzo valgono comunque.
    tutti.push(e.pezzi >= 1 && perche !== "fuori dagli orari di REGOLE.md" && perche !== "stop non valido" ? e : null);
    if (perche) scartati.set(s, perche);
    // Il posto si libera al giro dopo l'uscita: il sì all'uscita arriva dopo che il desk ha guardato tutti i titoli.
    else prese.push({ s, e, libera: e.motivo === "aperta" ? Number.POSITIVE_INFINITY : e.quando + MINUTO });
  }
  return { prese, scartati, tutti };
}

const costoDi = (e: Esito, s: Segnale) => e.pezzi * s.prezzo * COSTO_PER_OPERAZIONE;
const minutiDentro = (p: { s: Segnale; e: Esito }) => Math.max(0, (p.e.quando - p.s.ts) / MINUTO);

// ---------------------------------------------------------------------------------------------------------------
// Il racconto.

console.log(`SE IL GESTORE AVESSE DETTO SÌ — prova automatica ${nome}, ${giorno} — SIMULAZIONE`);
console.log();
if (!segnali.length) {
  console.log("Oggi nessun segnale d'ingresso: non c'è niente da rifare.");
  process.exit(0);
}

// Com'è andato il mercato oggi: da dove ha aperto ogni titolo a dove è adesso (o alla chiusura).
const mosse = regole.titoli
  .map((t) => prezziDi(t).barre)
  .filter((b) => b.length > 1)
  .map((b) => {
    const dentro = b.filter((x) => x.t + MINUTO <= tickChiusura);
    return dentro.length ? dentro.at(-1)!.c / dentro[0]!.o - 1 : Number.NaN;
  })
  .filter(Number.isFinite);
const fino = finito ? "giornata finita" : `fino alle ${ora(Math.max(0, ...[...prezzi.values()].map((p) => p.barre.at(-1)?.t ?? 0)) + MINUTO)}`;
if (mosse.length) {
  const media = (mosse.reduce((t, x) => t + x, 0) / mosse.length) * 100;
  const su = mosse.filter((x) => x > 0).length;
  console.log(`Il mercato oggi (${fino}): dall'apertura i ${mosse.length} titoli hanno fatto in media ${media >= 0 ? "+" : ""}${virgola(media, 2)}%; ${su} sono saliti, ${mosse.length - su} scesi.`);
}
const long = segnali.filter((s) => s.verso === "long").length;
console.log(`Segnali di oggi: ${segnali.length} (${long} long, ${segnali.length - long} short). Limiti di REGOLE.md: ${limiti.posizioniAperte} posizioni alla volta, ${pesoMassimo.toFixed(0)} per posizione, al massimo ${costoMassimo.toFixed(0)} di perdita per operazione, ${limiti.operazioniGiorno} operazioni al giorno, tetto di perdita del giorno ${tettoGiorno.toFixed(0)}.`);
console.log(`Costi: tolgo lo 0,1% dell'importo di ogni operazione (circa ${(pesoMassimo * COSTO_PER_OPERAZIONE).toFixed(2)} su ${pesoMassimo.toFixed(0)}): è una stima minima, le commissioni della banca sono in più.`);
console.log();

const adesso = giornata(uscite[0]!);
const lordo = (g: Giornata) => cent(g.prese.reduce((t, p) => t + p.e.risultato, 0));
const netto = (g: Giornata) => cent(g.prese.reduce((t, p) => t + p.e.risultato - costoDi(p.e, p.s), 0));
const nettoTutti = (g: Giornata) => cent(g.tutti.reduce((t, e, i) => (e ? t + e.risultato - costoDi(e, segnali[i]!) : t), 0));
const quanti = (g: Giornata, m: Motivo) => g.prese.filter((p) => p.e.motivo === m).length;
const MOTIVI: Record<Motivo, string> = { obiettivo: "obiettivo", stop: "stop", regola: "uscita della regola", tempo: "tempo scaduto", chiusura: "chiusura", aperta: "ancora dentro" };

const esempio = segnali.find((s) => s.stop !== null);
const percento = (x: number | null, s: Segnale) => (x === null ? "nessuno" : `${virgola(Math.abs(x / s.prezzo - 1) * 100)}%`);
console.log(`1) LA REGOLA DI ADESSO, COL SÌ A TUTTO${esempio ? ` (stop ${percento(esempio.stop, esempio)}, obiettivo ${percento(esempio.obiettivo, esempio)}${esempio.regola?.uscita ? `, uscita: ${esempio.regola.testo.uscita ?? "sì"}` : ""})` : ""}`);
const n = adesso.prese.length;
console.log(`   Operazioni: ${n} su ${segnali.length} segnali (gli altri restano fuori per i limiti: vedi sotto).`);
if (n) {
  const parti = (["obiettivo", "stop", "regola", "chiusura", "aperta"] as Motivo[]).filter((m) => quanti(adesso, m)).map((m) => `${MOTIVI[m]} ${quanti(adesso, m)}`);
  console.log(`   Come sono finite: ${parti.join(" · ")}.`);
  console.log(`   Risultato: lordo ${segno(lordo(adesso))}, netto dei costi ${segno(netto(adesso))}.`);
  const tempi = adesso.prese.map(minutiDentro).sort((a, b) => a - b);
  console.log(`   Tempo dentro al mercato: in media ${Math.round(tempi.reduce((t, x) => t + x, 0) / tempi.length)} minuti; il più corto ${Math.round(tempi[0]!)}, il più lungo ${Math.round(tempi.at(-1)!)}.`);
}
console.log();
console.log("   Uno per uno:");
for (const s of segnali) {
  const presa = adesso.prese.find((p) => p.s === s);
  const testa = `   ${ora(s.ts)}  ${s.titolo.padEnd(9)} ${s.verso.padEnd(5)} a ${s.prezzo.toFixed(2).padStart(8)}`;
  if (!presa) {
    console.log(`${testa}  → non presa: ${adesso.scartati.get(s) ?? "?"}`);
    continue;
  }
  const e = presa.e;
  const come = e.motivo === "aperta" ? `ancora dentro (adesso a ${e.prezzoUscita.toFixed(2)})` : `${MOTIVI[e.motivo]} alle ${ora(e.quando)} a ${e.prezzoUscita.toFixed(2)}`;
  console.log(`${testa}  → ${e.pezzi} pezzi, ${come} dopo ${Math.round(minutiDentro(presa))} min: ${segno(e.risultato)} (netto ${segno(e.risultato - costoDi(e, s))})`);
}
console.log();

// Lo stesso con ogni segnale da solo, senza limite di posizioni: dice della regola, non di chi è arrivato prima.
const soli = adesso.tutti.flatMap((e, i) => (e ? [{ s: segnali[i]!, e }] : []));
if (soli.length) {
  const arrivati = (m: Motivo) => soli.filter((x) => x.e.motivo === m).length;
  const parti = (["obiettivo", "stop", "regola", "chiusura", "aperta"] as Motivo[]).filter((m) => arrivati(m)).map((m) => `${MOTIVI[m]} ${arrivati(m)}`);
  const tempi = soli.map(minutiDentro);
  console.log(`2) OGNI SEGNALE DA SOLO (senza il limite di ${limiti.posizioniAperte} posizioni: come se ognuno avesse il suo posto)`);
  console.log(`   ${soli.length} segnali: ${parti.join(" · ")}. Netto in tutto ${segno(nettoTutti(adesso))}; tempo dentro in media ${Math.round(tempi.reduce((t, x) => t + x, 0) / tempi.length)} minuti.`);
  const vinte = soli.filter((x) => x.e.risultato - costoDi(x.e, x.s) > 0).length;
  const ob = segnali.find((s) => s.stop !== null && s.obiettivo !== null);
  if (ob) {
    const guadagno = Math.abs(ob.obiettivo! / ob.prezzo - 1);
    const perdita = Math.abs(ob.stop! / ob.prezzo - 1);
    const pareggio = (perdita + COSTO_PER_OPERAZIONE) / (guadagno + perdita) * 100;
    console.log(`   Vinte (al netto dei costi): ${vinte} su ${soli.length}, cioè il ${Math.round((vinte / soli.length) * 100)}%. Con obiettivo ${virgola(guadagno * 100)}% e stop ${virgola(perdita * 100)}%, per andare in pari servirebbe vincerne circa il ${Math.round(pareggio)}% (se finissero tutte a obiettivo o a stop).`);
  }
  console.log();
}

console.log("3) LE ALTRE USCITE SUGLI STESSI SEGNALI (stessi ingressi, stessi limiti; ordinate per netto)");
console.log("   «senza limiti»: ogni segnale col suo posto. «minuti dentro»: in media, col limite di posizioni.");
console.log("   uscita  oper. obiet. stop tempo/regola chius.    lordo    netto  minuti dentro   senza limiti");
const righe = uscite.map((u) => ({ u, g: giornata(u) }));
for (const { u, g } of [...righe].sort((a, b) => netto(b.g) - netto(a.g))) {
  const tempi = g.prese.map(minutiDentro);
  const media = tempi.length ? Math.round(tempi.reduce((t, x) => t + x, 0) / tempi.length) : 0;
  const nomeCorto = u.codice === "adesso" ? "adesso" : u.codice;
  console.log(
    `   ${nomeCorto.padEnd(6)} ${String(g.prese.length).padStart(5)} ${String(quanti(g, "obiettivo")).padStart(6)} ${String(quanti(g, "stop")).padStart(4)} ${String(quanti(g, "tempo") + quanti(g, "regola")).padStart(12)} ${String(quanti(g, "chiusura") + quanti(g, "aperta")).padStart(6)} ${segno(lordo(g)).padStart(8)} ${segno(netto(g)).padStart(8)} ${String(media).padStart(14)} ${segno(nettoTutti(g)).padStart(14)}`,
  );
}
console.log();
console.log("   Le uscite:");
for (const u of uscite) console.log(`   ${(u.codice === "adesso" ? "adesso" : u.codice).padEnd(6)} ${u.nome}`);
console.log();
console.log("Come leggere: è UNA giornata sola, e una giornata dipende dal mercato di quel giorno più che dalla regola.");
console.log("Per giudicare una regola servono tante giornate: per quello c'è lo studio (bun ricerca/studio.ts).");
console.log("È una SIMULAZIONE: prezzi veri di oggi, operazioni finte.");
