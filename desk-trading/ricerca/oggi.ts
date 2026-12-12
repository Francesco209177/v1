// Che fine hanno fatto i segnali di oggi nella prova automatica. NON fa parte del desk e non lo cambia: legge soltanto
// il registro della prova. Si può lanciare mentre la prova gira.
//
//   bun ricerca/oggi.ts                    (prova automatica di Milano, oggi)
//   bun ricerca/oggi.ts nasdaq             (prova automatica del Nasdaq, oggi)
//   bun ricerca/oggi.ts [nasdaq] 2026-12-07
//
// Ogni segnale d'ingresso fa una strada: il controllore guarda i limiti, il gestore (Claude) dà il suo parere, poi la
// proposta e la registrazione. Il riepilogo dell'ora su Telegram conta le operazioni e i rifiuti del controllore, ma
// non i segnali che il gestore ha scartato: qui si vedono tutti, uno per riga.
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { oraLocale } from "../src/orologio.ts";
import { ambienteDi, dirEventi } from "../src/percorsi.ts";
import { type Evento, leggiEventi } from "../src/registro.ts";
import { caricaRegole } from "../src/regole.ts";
import { giornoDaGuardare } from "./giorno.ts";

const argomenti = process.argv.slice(2);
const nasdaq = argomenti[0] === "nasdaq";
if (nasdaq) Object.assign(process.env, ambienteNasdaq(process.env));
const giornoChiesto = argomenti.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
if (argomenti.some((a) => a !== "nasdaq" && a !== giornoChiesto)) {
  console.error("Uso: bun ricerca/oggi.ts [nasdaq] [AAAA-MM-GG]");
  process.exit(1);
}

const regole = caricaRegole();
const { fuso } = regole.orari;
const scelto = giornoChiesto ? { giorno: giornoChiesto, nota: null } : giornoDaGuardare(fuso, regole.orari.borsa);
const giorno = scelto.giorno;
if (scelto.nota) console.log(scelto.nota);
const cartella = dirEventi(ambienteDi("replay", "automatica"));
const eventi = leggiEventi(cartella, giorno);
const nome = nasdaq ? "del Nasdaq" : "di Milano";
if (!eventi.length) {
  console.log(`Nel registro della prova automatica ${nome} non c'è niente del ${giorno} (${cartella}).`);
  process.exit(0);
}

/** Che fine ha fatto un segnale: si guarda l'ultimo passo registrato col suo idGiro. */
interface Strada {
  segnale: Evento;
  esito: string;
  gruppo: "limiti" | "gestore" | "errore" | "proposta" | "registrata" | "in corso";
}

const perGiro = new Map<string, Evento[]>();
for (const e of eventi) {
  const id = e.dati?.idGiro;
  if (typeof id !== "string") continue;
  if (!perGiro.has(id)) perGiro.set(id, []);
  perGiro.get(id)!.push(e);
}
const corto = (testo: string, quanto = 110) => (testo.length > quanto ? `${testo.slice(0, quanto - 1)}…` : testo);

function stradaDi(segnale: Evento): Strada {
  const passi = perGiro.get(String(segnale.dati.idGiro)) ?? [];
  const tipo = (t: string) => passi.find((p) => p.tipo === t);
  const registrata = tipo("registrata");
  if (registrata) return { segnale, esito: "registrata: operazione fatta", gruppo: "registrata" };
  const rifiuto = tipo("rifiuto");
  if (rifiuto) return { segnale, esito: `rifiutata dai limiti: ${corto(rifiuto.testo.replace(/^Rifiutata [^:]*: /, ""))}`, gruppo: "limiti" };
  const errore = passi.find((p) => p.ruolo === "gestore" && p.tipo === "errore");
  if (errore) return { segnale, esito: `il gestore non ha risposto: ${corto(errore.testo)}`, gruppo: "errore" };
  const parere = tipo("parere");
  if (parere?.dati.decisione === "scarta") return { segnale, esito: `scartata dal gestore: ${corto(String(parere.dati.perche ?? ""))}`, gruppo: "gestore" };
  const altro = passi.find((p) => ["preparata", "scaduta", "annullata", "non_registrata"].includes(p.tipo));
  if (altro) return { segnale, esito: `proposta (${altro.tipo.replace("_", " ")})`, gruppo: "proposta" };
  return { segnale, esito: "ancora in corso", gruppo: "in corso" };
}

const segnali = eventi.filter((e) => e.tipo === "segnale").map(stradaDi);
const uscite = eventi.filter((e) => e.tipo === "segnale_uscita" || (e.tipo === "chiusura" && typeof e.dati?.idGiro === "string"));
const registrate = eventi.filter((e) => e.tipo === "registrata");
const quanti = (g: Strada["gruppo"]) => segnali.filter((s) => s.gruppo === g).length;
const short = segnali.filter((s) => s.segnale.dati.verso === "short").length;
const fino = oraLocale(new Date(eventi.at(-1)!.ts), fuso);

console.log(`OGGI NELLA PROVA AUTOMATICA ${nome.toUpperCase()} — ${giorno}, fino alle ${fino} (ora della borsa) — SIMULAZIONE`);
console.log();
if (!segnali.length) {
  console.log("Segnali d'ingresso: nessuno. Nessun titolo ha fatto, a prezzi freschi, il movimento che le regole aspettano.");
} else {
  console.log(`Segnali d'ingresso: ${segnali.length}${short ? ` (${segnali.length - short} long, ${short} short)` : ""}. Che fine hanno fatto:`);
  console.log(`  ${String(quanti("limiti")).padStart(4)}  rifiutati dal controllore (i limiti di REGOLE.md: posizioni, importo, costo)`);
  console.log(`  ${String(quanti("gestore")).padStart(4)}  scartati dal gestore (Claude ha detto di no)`);
  if (quanti("errore")) console.log(`  ${String(quanti("errore")).padStart(4)}  persi perché il gestore non ha risposto`);
  console.log(`  ${String(quanti("proposta")).padStart(4)}  diventati proposte, ma non registrati`);
  console.log(`  ${String(quanti("registrata")).padStart(4)}  diventati operazioni`);
  if (quanti("in corso")) console.log(`  ${String(quanti("in corso")).padStart(4)}  ancora in corso`);
}
console.log(`Uscite: ${uscite.length} segnali d'uscita. Operazioni registrate in tutto (entrate e uscite): ${registrate.length}.`);
if (segnali.length) {
  console.log();
  console.log("Uno per uno:");
  for (const s of segnali) {
    const d = s.segnale.dati;
    const verso = d.verso === "short" ? "short" : "long ";
    const prezzo = typeof d.prezzo === "number" ? d.prezzo.toFixed(d.prezzo < 10 ? 3 : 2) : "?";
    console.log(`  ${oraLocale(new Date(s.segnale.ts), fuso)}  ${String(s.segnale.titolo).padEnd(10)} ${verso} a ${prezzo.padStart(8)}  → ${s.esito}`);
  }
}
const allarmi = eventi.filter((e) => e.tipo === "allarme" && e.dati?.tipo !== "prezzo_fermo");
if (allarmi.length) {
  console.log();
  console.log(`Altri allarmi di oggi (${allarmi.length}):`);
  for (const a of allarmi.slice(-10)) console.log(`  ${oraLocale(new Date(a.ts), fuso)}  ${corto(a.testo, 130)}`);
}
