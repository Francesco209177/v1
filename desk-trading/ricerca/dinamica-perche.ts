// Perché oggi la Dinamica ha fatto poche operazioni? Conta, sui prezzi di oggi già sul PC, quante volte le azioni hanno passato ogni condizione.
//
//   bun ricerca/dinamica-perche.ts            la Germania, oggi
//   bun ricerca/dinamica-perche.ts milano     Milano, coi suoi prezzi (anche se il desk usa un'altra strategia)
//
// Una «volta» è un'azione che comincia a rispettare la condizione: finché continua conta una sola. Le condizioni si aggiungono una all'altra,
// quindi i numeri scendono; dove scendono di più, è quella che ferma il desk. Legge soltanto; a schermo solo conteggi e percentuali.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NUMERI } from "../src/dinamica.ts";
import { ambienteGermania } from "../src/germania.ts";
import { giornoLocale, hhmm } from "../src/orologio.ts";
import { ambienteDi, casaDesk, dirBarre, dirBarreOggi } from "../src/percorsi.ts";
import { FonteSalvata, validaBarre } from "../src/prezzi.ts";
import { caricaRegole } from "../src/regole.ts";
import type { Barra } from "../src/tipi.ts";
import { mercato, type Seduta, sedute, segnale } from "./dinamica-minuti.ts";
import { num, perc } from "./estremi.ts";

const POSTO = 300;
export interface Passo {
  /** oltre lo 0,75% da ieri */
  ieri: boolean;
  /** … e 0,5% negli ultimi 5 minuti, nello stesso verso */
  mossa: boolean;
  /** … e il volume */
  volume: boolean;
  /** … e una azione sta in un posto */
  costa: boolean;
}
/** Una seduta senza la condizione sul volume: quella vera, col volume solito quasi a zero. */
const senzaVolume = (s: Seduta): Seduta => ({ ...s, solito: new Float64Array(1440).fill(1e-9) });
export function passo(s: Seduta, comoda: Seduta, m: number): Passo {
  const b = s.oggi;
  let i = b.length - 1;
  while (i >= 0 && b[i]!.m > m) i--;
  const fuori = { ieri: false, mossa: false, volume: false, costa: false };
  if (i < 0 || s.ieri === null || m - b[i]!.m >= 2) return fuori;
  const ieri = Math.abs(b[i]!.c / s.ieri - 1) >= NUMERI.ieri;
  const mossa = segnale(comoda, m) !== null;
  const x = segnale(s, m);
  return { ieri, mossa, volume: x !== null, costa: x !== null && x.prezzo <= POSTO };
}
const CHIAVI = ["ieri", "mossa", "volume", "costa"] as const;
export function conta(ss: Seduta[], fino: number) {
  const volte = { ieri: 0, mossa: 0, volume: 0, costa: 0 };
  const quali = { ieri: new Set<string>(), mossa: new Set<string>(), volume: new Set<string>(), costa: new Set<string>() };
  for (const s of ss) {
    const comoda = senzaVolume(s);
    let prima: Passo = { ieri: false, mossa: false, volume: false, costa: false };
    for (let m = NUMERI.minuti; m < Math.min(fino, NUMERI.ultima); m++) {
      const x = passo(s, comoda, m);
      for (const k of CHIAVI)
        if (x[k]) {
          if (!prima[k]) volte[k]++;
          quali[k].add(s.titolo);
        }
      prima = x;
    }
  }
  return { volte, quali };
}
export function testo(nome: string, ss: Seduta[], fino: number, apertura: number, sedutePrima: number): string {
  const vive = ss.filter((s) => s.oggi.length);
  const { volte, quali } = conta(vive, fino);
  const nomi = { ieri: "oltre 0,75% da ieri", mossa: "e 0,5% in 5 minuti, stesso verso", volume: `e volume ${num(NUMERI.volume)} volte il solito`, costa: `e costa meno di ${POSTO} €` };
  // quanto si muove di solito un'azione in 5 minuti, oggi: la metà delle volte meno di così
  const ampiezze = vive.flatMap((s) => {
    const x: number[] = [];
    for (let m = 5; m < fino; m += 5) {
      const bb = s.oggi.filter((b) => b.m > m - 5 && b.m <= m);
      if (bb.length) x.push((Math.max(...bb.map((b) => b.h)) - Math.min(...bb.map((b) => b.l))) / bb.at(-1)!.c);
    }
    return x;
  }).sort((a, b) => a - b);
  const quota = ampiezze.length ? ampiezze.filter((x) => x >= NUMERI.ampiezza).length / ampiezze.length : 0;
  const senza = vive.filter((s) => s.ieri === null || !s.solito.some((v) => v > 0)).length;
  let contro = 0;
  for (let m = 5; m < fino; m++) if (Math.abs(mercato(vive, m) ?? 0) >= NUMERI.mercato) contro++;
  return [
    `PERCHÉ POCHE OPERAZIONI — ${nome}, oggi fino alle ${hhmm(apertura + fino)}: ${vive.length} azioni coi prezzi`,
    "",
    `   ${"condizione, una dopo l'altra".padEnd(38)}${"volte".padStart(7)}${"azioni".padStart(8)}`,
    ...CHIAVI.map((k) => `   ${nomi[k].padEnd(38)}${String(volte[k]).padStart(7)}${String(quali[k].size).padStart(8)}`),
    "",
    `In 5 minuti un'azione oggi si muove di ${perc(ampiezze[Math.floor(ampiezze.length / 2)] ?? 0, 2).slice(1)} (a metà classifica); arriva allo 0,5% ${num(quota * 100)} volte su 100.`,
    `Il volume solito è calcolato su ${sedutePrima} ${sedutePrima === 1 ? "seduta sola" : "sedute"}.${senza ? ` Azioni senza la seduta prima, che non possono entrare: ${senza}.` : ""}`,
    `Minuti in cui il mercato si è mosso dello 0,1% in 3 minuti (chi è contro esce): ${contro}.`,
  ].join("\n");
}

if (import.meta.main) {
  try {
    const milano = process.argv[2] === "milano";
    if (!milano) Object.assign(process.env, ambienteGermania(process.env));
    const { titoli, orari } = caricaRegole();
    const oggi = giornoLocale(Date.now(), orari.fuso);
    const [salvate, cartella] = [new FonteSalvata(dirBarre()), dirBarreOggi(ambienteDi("replay", "automatica", casaDesk()))];
    let sedutePrima = 0;
    const ss = titoli.flatMap((t) => {
      const file = join(cartella, `${t}.json`);
      let nuove: Barra[] = [];
      if (existsSync(file)) {
        const letto = JSON.parse(readFileSync(file, "utf8")) as { giorno?: string; barre?: unknown };
        if (letto.giorno === oggi) nuove = validaBarre(letto.barre, t);
      }
      const vecchie = salvate.tutte(t).filter((b) => giornoLocale(b.t, orari.fuso) < oggi);
      sedutePrima = Math.max(sedutePrima, Math.min(6, new Set(vecchie.map((b) => giornoLocale(b.t, orari.fuso))).size));
      const s = sedute(t, [...vecchie, ...(nuove.length ? nuove : salvate.delGiorno(t, oggi, orari.fuso))], orari.fuso, orari.apertura, orari.chiusura).get(oggi);
      return s ? [s] : [];
    });
    const fino = Math.max(0, ...ss.map((s) => (s.oggi.at(-1)?.m ?? -1) + 1));
    console.log(fino ? testo(milano ? "Milano" : "Germania", ss, fino, orari.apertura, sedutePrima) : "Di oggi non ci sono ancora prezzi salvati.");
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
