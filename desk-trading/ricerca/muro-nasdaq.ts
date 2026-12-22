// Il muro dei costi sul Nasdaq: la stessa misura di ricerca/londra/muro.ts, coi titoli e i costi del desk del Nasdaq
// (0,1% per lato, 0,2% il giro: niente bollo). Solo ricerca: legge le barre già salvate (dati/barre-nasdaq), nessuna
// fonte esterna, nessun desk toccato, nessuna regola scelta. A schermo solo conteggi e percentuali.
//
//   bun ricerca/muro-nasdaq.ts
//
// Dice quanto si muovono in media i titoli tra entrata e uscita, quante volte su 100 bisognerebbe indovinare la
// direzione per il 25% l'anno netto, e quanto si farebbe in un anno indovinando 53 o 55 volte su 100. È il conto più
// favorevole: capitale sempre tutto investito, a parità di movimento. I titoli sono quelli di oggi nella lista del desk.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { hhmm } from "../src/orologio.ts";
import { dirBarre } from "../src/percorsi.ts";
import { FonteSalvata } from "../src/prezzi.ts";
import { fabbisogno, precisioneNecessaria, QUOTA_PIU_MOSSI, TETTO } from "./londra/muro.ts";
import { COSTO_LATO, type Seduta, sedute } from "./uno-per-cento.ts";

export const COSTO_GIRO = 2 * COSTO_LATO;
export const SEDUTE_ANNO = 252;
/** minuti di New York: 9:31, 10:00, 11:00, 12:00, 14:00; si esce alle 15:45 */
export const ENTRATE = [571, 600, 660, 720, 840];
export const USCITA = 945;
const AVANTI = [1, 5, 20] as const;
const FINESTRA = 10;
const VOL_SEDUTE = 20;

export type Gruppo = "tutti" | "più mossi";
export interface Riga {
  tenuta: string;
  gruppo: Gruppo;
  casi: number;
  scartati: number;
  movimento: number;
  serve: number;
  precisione: number | null;
  giriAnno: number;
}

/** L'ultima chiusura prima del minuto «m», al massimo 10 minuti prima. */
export function prezzoPrima(s: Seduta, m: number): number {
  for (let k = s.minuto.length - 1; k >= 0; k--) if (s.minuto[k]! < m) return s.minuto[k]! >= m - FINESTRA ? s.c[k]! : Number.NaN;
  return Number.NaN;
}

/** Il rendimento annuo netto indovinando la direzione «p» volte su 1, a parità di movimento. */
export const annuo = (movimento: number, p: number, giriAnno: number, costo = COSTO_GIRO) => Math.max(0, 1 + (2 * p - 1) * movimento - costo) ** giriAnno - 1;

function volatilita(chiusure: number[], i: number): number {
  const r: number[] = [];
  for (let t = Math.max(1, i - VOL_SEDUTE + 1); t < i; t++) {
    const x = chiusure[t]! / chiusure[t - 1]! - 1;
    if (Math.abs(x) <= TETTO[1]) r.push(x);
  }
  if (r.length < 15) return Number.NaN;
  const m = r.reduce((s, x) => s + x, 0) / r.length;
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1));
}

export function misura(titoli: Seduta[][]): Riga[] {
  const dati = titoli.map((ss) => {
    const chiusure = ss.map((s) => prezzoPrima(s, USCITA));
    return { ss, chiusure, vol: ss.map((_, i) => volatilita(chiusure, i)) };
  });
  // i più mossi di ogni giorno: il quinto con la volatilità più alta delle 20 sedute prima
  const perGiorno = new Map<string, { n: number; v: number }[]>();
  dati.forEach((d, n) => d.ss.forEach((s, i) => Number.isFinite(d.vol[i]!) && perGiorno.set(s.giorno, [...(perGiorno.get(s.giorno) ?? []), { n, v: d.vol[i]! }])));
  const mossi = new Map([...perGiorno].map(([g, x]) => [g, new Set(x.sort((a, b) => b.v - a.v || a.n - b.n).slice(0, Math.ceil(x.length * QUOTA_PIU_MOSSI)).map((y) => y.n))]));
  const tenute = [...ENTRATE.map((m) => ({ nome: `${hhmm(m)}→15:45`, m, avanti: 0, tetto: TETTO.giornata as number })), ...AVANTI.map((h) => ({ nome: h === 1 ? "1 seduta" : `${h} sedute`, m: USCITA, avanti: h as number, tetto: TETTO[h] as number }))];
  return tenute.flatMap((o) => {
    const acc = { tutti: { n: 0, somma: 0, scartati: 0 }, "più mossi": { n: 0, somma: 0, scartati: 0 } };
    dati.forEach((d, n) =>
      d.ss.forEach((s, i) => {
        const r = Math.abs((d.chiusure[i + o.avanti] ?? Number.NaN) / prezzoPrima(s, o.m) - 1);
        if (!Number.isFinite(r)) return;
        for (const g of (mossi.get(s.giorno)?.has(n) ? ["tutti", "più mossi"] : ["tutti"]) as Gruppo[]) {
          if (r > o.tetto) acc[g].scartati++;
          else {
            acc[g].n++;
            acc[g].somma += r;
          }
        }
      }),
    );
    const giriAnno = SEDUTE_ANNO / Math.max(1, o.avanti);
    const serve = fabbisogno(giriAnno, COSTO_GIRO);
    return (["tutti", "più mossi"] as Gruppo[]).map((gruppo) => {
      const a = acc[gruppo];
      const movimento = a.n ? a.somma / a.n : Number.NaN;
      return { tenuta: o.nome, gruppo, casi: a.n, scartati: a.scartati, movimento, serve, precisione: precisioneNecessaria(serve, movimento), giriAnno };
    });
  });
}

const pc = (x: number, d = 2) => (Number.isFinite(x) ? `${(x * 100).toFixed(d).replace(".", ",")}%` : "ND");

export function testo(righe: Riga[], giorni: string[], titoli: number): string {
  const t = [
    ["Tenuta", "Titoli", "Casi", "Movimento medio", "Serve", "Indovinare per il 25%", "Annuo con 53 su 100", "Annuo con 55 su 100"],
    ...righe.map((r) => [
      r.tenuta,
      r.gruppo,
      String(r.casi),
      pc(r.movimento),
      pc(r.serve),
      !r.casi ? "ND" : r.precisione === null ? "impossibile" : `${Math.ceil(r.precisione * 100)} su 100`,
      pc(annuo(r.movimento, 0.53, r.giriAnno), 1),
      pc(annuo(r.movimento, 0.55, r.giriAnno), 1),
    ]),
  ];
  const w = t[0]!.map((_, i) => Math.max(...t.map((r) => r[i]!.length)));
  return [
    `Nasdaq, il 25% l'anno netto: ${titoli} titoli, ${giorni.length} sedute complete dal ${giorni[0]} al ${giorni.at(-1)}. Costi ${pc(COSTO_GIRO)} il giro.`,
    "Conto più favorevole: capitale sempre tutto investito, a parità di movimento. Una moneta indovina 50 su 100.",
    "",
    ...t.map((r) => r.map((x, i) => (i < 2 ? x.padEnd(w[i]!) : x.padStart(w[i]!))).join("  ")),
    "",
    `Limiti: ${giorni.length < 200 ? `solo ${giorni.length} sedute, quindi un periodo solo di mercato (a 5 e 20 sedute i casi si accavallano molto); ` : ""}i titoli sono quelli di oggi, non quelli di allora; per gli short non c'è il costo del prestito.`,
    `Scartati ${righe.filter((r) => r.gruppo === "tutti").reduce((s, r) => s + r.scartati, 0)} movimenti troppo grandi per essere veri. Non è una strategia: dice solo quanto è alto il muro.`,
  ].join("\n");
}

if (import.meta.main) {
  Object.assign(process.env, ambienteNasdaq(process.env));
  const cartella = dirBarre();
  const fonte = new FonteSalvata(cartella);
  const nomi = [...new Set(fonte.settimane().flatMap((w) => readdirSync(join(cartella, w)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5))))].sort();
  if (!nomi.length) {
    console.error("Non ci sono barre del Nasdaq salvate. Prima «bun run nasdaq scarica».");
    process.exit(1);
  }
  console.log(`Leggo le barre salvate di ${nomi.length} titoli…\n`);
  const titoli = nomi.map((n) => sedute(new FonteSalvata(cartella).tutte(n))).filter((s) => s.length);
  const giorni = [...new Set(titoli.flatMap((s) => s.map((x) => x.giorno)))].sort();
  if (!giorni.length) {
    console.error("Nelle barre salvate non c'è nessuna seduta completa.");
    process.exit(1);
  }
  console.log(testo(misura(titoli), giorni, titoli.length));
}
