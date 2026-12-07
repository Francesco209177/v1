// Gli avvisi «prezzo fermo» della prova automatica: perché sono arrivati. NON fa parte del desk e non lo cambia: legge
// soltanto il registro della prova e i prezzi che ha salvato. Si può lanciare mentre la prova gira.
//
//   bun ricerca/prezzi-fermi.ts                    (prova automatica di Milano, oggi)
//   bun ricerca/prezzi-fermi.ts nasdaq             (prova automatica del Nasdaq, oggi)
//   bun ricerca/prezzi-fermi.ts [nasdaq] 2026-12-07
//
// Un avviso vuol dire: in quel minuto l'ultimo prezzo arrivato era vecchio di più di 3 minuti, e il desk non ha deciso
// niente su quel titolo. Le ragioni possibili sono due, e qui si separano guardando i prezzi salvati dopo:
//   - IN RITARDO: i minuti che mancavano c'erano davvero, la fonte li ha dati dopo;
//   - SENZA SCAMBI: quei minuti non sono mai arrivati, quindi in quei minuti il titolo non si è scambiato.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { giornoLocale, istante, minutiLocali, oraLocale } from "../src/orologio.ts";
import { ambienteDi, dirBarre, dirBarreOggi, dirEventi } from "../src/percorsi.ts";
import { FERMA_DOPO_MS, FonteSalvata, validaBarre } from "../src/prezzi.ts";
import { leggiEventi } from "../src/registro.ts";
import { caricaRegole } from "../src/regole.ts";
import type { Barra } from "../src/tipi.ts";

const MINUTO = 60_000;

const argomenti = process.argv.slice(2);
const nasdaq = argomenti[0] === "nasdaq";
if (nasdaq) Object.assign(process.env, ambienteNasdaq(process.env));
const giornoChiesto = argomenti.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
if (argomenti.some((a) => a !== "nasdaq" && a !== giornoChiesto)) {
  console.error("Uso: bun ricerca/prezzi-fermi.ts [nasdaq] [AAAA-MM-GG]");
  process.exit(1);
}

const regole = caricaRegole();
const { fuso, apertura, chiusura } = regole.orari;
const giorno = giornoChiesto ?? giornoLocale(new Date(), fuso);
const ambiente = ambienteDi("replay", "automatica");
const eventi = leggiEventi(dirEventi(ambiente), giorno);
if (!eventi.length) {
  console.log(`Nel registro della prova automatica${nasdaq ? " del Nasdaq" : " di Milano"} non c'è niente del ${giorno} (${dirEventi(ambiente)}).`);
  process.exit(0);
}

// Fin dove guardare: la chiusura, oppure adesso se la giornata è ancora in corso.
const inizio = +istante(giorno, apertura, fuso);
const fine = Math.min(+istante(giorno, chiusura, fuso), Math.max(Date.now(), +new Date(eventi.at(-1)!.ts)));
const minutiDiSeduta = Math.max(1, Math.round((fine - inizio) / MINUTO));

/** I minuti di oggi che la prova ha ricevuto finora (anche quelli arrivati tardi), oppure quelli salvati a fine giornata. */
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

interface Riga {
  titolo: string;
  conPrezzo: number;
  avvisi: number;
  ritardo: number;
  senzaScambi: number;
  primaDelPrimo: number;
  minutiFermi: number;
}

const righe: Riga[] = [];
for (const titolo of regole.titoli) {
  const barre = barreDi(titolo).filter((b) => b.t >= inizio && b.t < fine);
  const suo = eventi.filter((e) => e.titolo === titolo && (e.tipo === "prezzo_fermo" || e.tipo === "prezzo_ripartito"));
  const riga: Riga = { titolo, conPrezzo: new Set(barre.map((b) => b.t)).size, avvisi: 0, ritardo: 0, senzaScambi: 0, primaDelPrimo: 0, minutiFermi: 0 };
  for (let k = 0; k < suo.length; k++) {
    const e = suo[k]!;
    if (e.tipo !== "prezzo_fermo") continue;
    const quando = +new Date(e.ts);
    riga.avvisi++;
    // Quanto è durato: fino a quando i prezzi sono ripartiti, o fino alla fine.
    const ripartito = suo.slice(k + 1).find((x) => x.tipo === "prezzo_ripartito");
    riga.minutiFermi += Math.max(1, Math.round(((ripartito ? +new Date(ripartito.ts) : fine) - quando) / MINUTO));
    // Se adesso ci sono minuti che a quell'ora avrebbero tenuto fresco il prezzo, la fonte li ha dati in ritardo.
    const cerano = barre.some((b) => b.t + MINUTO <= quando && quando - (b.t + MINUTO) <= FERMA_DOPO_MS);
    if (cerano) riga.ritardo++;
    else if (!barre.some((b) => b.t + MINUTO <= quando)) riga.primaDelPrimo++;
    else riga.senzaScambi++;
  }
  righe.push(riga);
}

const somma = (f: (r: Riga) => number) => righe.reduce((t, r) => t + f(r), 0);
const avvisi = somma((r) => r.avvisi);
const ritardo = somma((r) => r.ritardo);
const senzaScambi = somma((r) => r.senzaScambi);
const primaDelPrimo = somma((r) => r.primaDelPrimo);
const fermi = somma((r) => r.minutiFermi);
const percento = (a: number, b: number) => `${b ? Math.round((a / b) * 100) : 0}%`;
const minutiTutti = minutiDiSeduta * regole.titoli.length;

console.log(`PREZZI FERMI — prova automatica ${nasdaq ? "del Nasdaq" : "di Milano"} — ${giorno}, dalle ${oraLocale(inizio, fuso)} alle ${oraLocale(fine, fuso)} (ora della borsa)`);
console.log();
console.log(`Avvisi «prezzo fermo»: ${avvisi}, su ${righe.filter((r) => r.avvisi).length} titoli dei ${regole.titoli.length}.`);
console.log(`  ${String(ritardo).padStart(5)}  (${percento(ritardo, avvisi)}) IN RITARDO: i minuti mancanti c'erano, la fonte li ha dati dopo più di 3 minuti;`);
console.log(`  ${String(senzaScambi).padStart(5)}  (${percento(senzaScambi, avvisi)}) SENZA SCAMBI: in quei minuti il titolo non si è scambiato;`);
if (primaDelPrimo) console.log(`  ${String(primaDelPrimo).padStart(5)}  (${percento(primaDelPrimo, avvisi)}) prima del primo scambio della giornata.`);
console.log(`Minuti in cui il desk non ha potuto decidere: ${fermi} su ${minutiTutti} (${percento(fermi, minutiTutti)}).`);
console.log();
console.log(`titolo        minuti con un prezzo   avvisi  in ritardo  senza scambi  minuti fermi`);
for (const r of [...righe].sort((x, y) => y.minutiFermi - x.minutiFermi || y.avvisi - x.avvisi)) {
  console.log(
    `${r.titolo.padEnd(12)} ${`${r.conPrezzo} su ${minutiDiSeduta}`.padStart(15)} ${percento(r.conPrezzo, minutiDiSeduta).padStart(5)}  ${String(r.avvisi).padStart(6)}  ${String(r.ritardo).padStart(10)}  ${String(r.senzaScambi + r.primaDelPrimo).padStart(12)}  ${String(r.minutiFermi).padStart(12)}`,
  );
}
console.log();
console.log("«Minuti con un prezzo»: quanti minuti della seduta hanno avuto almeno uno scambio sulla fonte.");
const quandoFermi = new Map<number, number>();
for (const e of eventi) {
  if (e.tipo !== "prezzo_fermo") continue;
  const ora = minutiLocali(new Date(e.ts), fuso);
  quandoFermi.set(ora - (ora % 30), (quandoFermi.get(ora - (ora % 30)) ?? 0) + 1);
}
if (quandoFermi.size) {
  console.log();
  console.log("Avvisi per mezz'ora:");
  for (const [mezz, n] of [...quandoFermi].sort((a, b) => a[0] - b[0])) {
    console.log(`  ${String(Math.floor(mezz / 60)).padStart(2, "0")}:${String(mezz % 60).padStart(2, "0")}  ${String(n).padStart(4)}  ${"#".repeat(Math.min(60, n))}`);
  }
}
