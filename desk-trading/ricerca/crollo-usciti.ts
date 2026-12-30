// I Crolli con chi c'era davvero: anche le aziende uscite dal Nasdaq 100, e solo nei giorni in cui erano nell'indice.
//
//   bun ricerca/crollo-usciti.ts        la prima volta scarica i minuti delle uscite (fino a 15.000 richieste: meglio a borse chiuse); poi qualche minuto
//
// È l'ultimo dubbio su «comprare dopo un crollo» (crollo-conto.ts): l'elenco era quello delle azioni di OGGI, cioè di chi è sopravvissuto ed è cresciuto. Chi compra
// i crolli di un elenco così ha un aiuto che nella realtà non c'è.
//
// Qui l'elenco è quello di ogni giorno, dal febbraio 2007 al 2023: github.com/louissll/nasdaq100-historical-constituents (CC BY-SA 4.0, dal registro di
// Wikipedia). Il 2024–2026 non si scarica e non si guarda. Delle aziende comprate da altre la fonte spesso non ha più i minuti: si dice quante mancano.
//
// Verdetto, fissato prima dei numeri, regola «6% in un'ora», costi 0,20%: REGGE se con chi c'era davvero il conto è sopra zero con forza almeno 2, sia entrando al
// minuto dopo sia due minuti dopo se è ancora giù, e se le sole aziende uscite rendono in media più di zero a operazione.
//
// I minuti stanno in ~/.desk-ricerca-usciti, separati da quelli di prima. Mai in git. Nessun desk toccato.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { leggiGiornaliere, type Scarica, scaricaVero } from "../src/eodhd.ts";
import { chiaveEodhd } from "../src/londra/fonte.ts";
import { istante } from "../src/orologio.ts";
import { CAPITALE, crolli, giornata, MODI, POSTI } from "./crollo-conto.ts";
import { forza, media, num, perc } from "./estremi.ts";
import { deskAccesi } from "./londra/audit.ts";
import { COSTO_MINUTI, type DeskAcceso, deskInSeduta, quota, riservaPerIDesk } from "./londra/scarico.ts";
import { calendario } from "./qqq-azioni.ts";
import { CONTROLLO, EXTRA, finestre, righe } from "./tutto-nasdaq.ts";
import { avvia, azioniSulPc, leggiAnno, M, perAnni, rispondi } from "./venti.ts";

const ELENCO = "https://raw.githubusercontent.com/louissll/nasdaq100-historical-constituents/main/nasdaq100_ticker_start_end.csv";
const FUSO = "America/New_York";
export const DAL = "2007-02-01";
const [SOGLIA, FINESTRA, COSTO] = [0.06, 60, 0.002];
const cartella = () => process.env.DESK_RICERCA_USCITI ?? join(homedir(), ".desk-ricerca-usciti");
const QUALI = [0, 2] as const;

export type Presenze = Map<string, [string, string][]>;
/** Da quando a quando ogni azienda è stata nell'indice, fino al 2023. Chi ha cambiato sigla sta sotto quella nuova. */
export function presenze(csv: string): Presenze {
  const out: Presenze = new Map();
  for (const r of csv.split("\n").slice(1)) {
    const [sigla, da, a, chi] = r.trim().split(",");
    if (!sigla || !/^\d{4}-\d\d-\d\d$/.test(da ?? "") || da! >= CONTROLLO) continue;
    const nome = chi?.replace(/^src:/, "") || sigla;
    out.set(nome, [...(out.get(nome) ?? []), [da!, a && a < CONTROLLO ? a : CONTROLLO]]);
  }
  return out;
}
export const cera = (p: [string, string][] | undefined, giorno: string) => Boolean(p?.some(([da, a]) => giorno >= da && giorno < a));

export interface Scarico {
  chiave: string;
  casa: string;
  nomi: string[];
  chi: Presenze;
  desk: DeskAcceso[];
  scarica?: Scarica;
  adesso?: () => Date;
  aspetta?: (ms: number) => Promise<unknown>;
  di?: (r: string) => void;
}
/** Solo i pezzi che servono: quando l'azienda era nell'indice e in almeno un giorno è scesa del 6% dal massimo. Torna il motivo se si è fermato prima. */
export async function scaricaUsciti(o: Scarico): Promise<string | null> {
  const { scarica = scaricaVero, adesso = () => new Date(), aspetta = (ms: number) => Bun.sleep(ms), di = () => {} } = o;
  let [fermo, chieste, fatti] = [null as string | null, 0, 0];
  const chiedi = async (indirizzo: string): Promise<string | null> => {
    for (let volta = 0; volta < 5 && !fermo; volta++) {
      if (chieste++ % 40 === 0) {
        const q = await quota(o.chiave, scarica);
        if (q && q.limite - q.usate - riservaPerIDesk(o.desk, adesso()) < 100 * COSTO_MINUTI) fermo = "le richieste di oggi stanno per finire, e un po' vanno lasciate ai desk. Rilancia lo stesso comando domani: riprende da qui";
        if (fermo) break;
      }
      const r = await scarica(`${indirizzo}&api_token=${encodeURIComponent(o.chiave)}`, 180_000).catch(() => null);
      if (r?.stato === 200) return r.corpo;
      if (r?.stato === 404) return "";
      if (r?.stato === 402) fermo = "la fonte dice che le richieste di oggi sono finite. Rilancia lo stesso comando domani: riprende da qui";
      else if (r?.stato === 401 || r?.stato === 403) fermo = "la fonte non accetta la chiave, o l'abbonamento non comprende questi prezzi";
      else await aspetta(r?.stato === 429 ? 120_000 : 5000 * 2 ** volta);
    }
    return null;
  };
  const griglia = finestre("2023-12-31").filter((p) => p.dal < CONTROLLO);
  const una = async (nome: string) => {
    const dir = join(o.casa, "minuti", nome);
    // «fatto» c'è solo quando l'azienda è completa
    if (existsSync(join(dir, "fatto"))) return;
    mkdirSync(dir, { recursive: true });
    const giorni = await chiedi(`https://eodhd.com/api/eod/${encodeURIComponent(nome)}.US?from=${DAL}&to=2023-12-31&period=d&fmt=json`);
    if (giorni === null) return;
    const brutti = giorni ? leggiGiornaliere(giorni, nome).filter((g) => g.l <= g.h * (1 - SOGLIA) && cera(o.chi.get(nome), g.giorno)).map((g) => g.giorno) : [];
    for (const p of griglia.filter((x) => brutti.some((g) => g >= x.dal && g < x.al))) {
      const file = join(dir, `${p.dal}.csv.gz`);
      if (existsSync(file)) continue;
      const corpo = await chiedi(`https://eodhd.com/api/intraday/${encodeURIComponent(nome)}.US?interval=1m&fmt=csv&from=${+istante(p.dal, 0, FUSO) / 1000}&to=${+istante(p.al, 0, FUSO) / 1000 - 60}`);
      const testo = corpo === null ? null : corpo && righe(corpo);
      if (testo === null) return;
      writeFileSync(`${file}.tmp`, testo ? gzipSync(testo) : "");
      renameSync(`${file}.tmp`, file);
    }
    writeFileSync(join(dir, "fatto"), `${brutti.length}\n`);
    if (++fatti % 10 === 0) di(`  ${fatti} aziende fatte, ${chieste} richieste`);
  };
  const coda = [...o.nomi];
  await Promise.all([0, 1, 2, 3].map(async (quale) => {
    // a borse aperte si scarica una cosa alla volta: i desk hanno la precedenza
    while (coda.length && !fermo && !(quale > 0 && deskInSeduta(o.desk, adesso()))) await una(coda.shift()!);
  }));
  const mancano = o.nomi.filter((n) => !existsSync(join(o.casa, "minuti", n, "fatto"))).length;
  return fermo ?? (mancano ? `mancano ancora ${mancano} aziende (rete o fonte). Rilancia lo stesso comando: riprende da qui` : null);
}

export interface Anno {
  giorni: string[];
  /** ogni crollo comprato, senza limite di posti: giorno, gruppo (0 azioni di oggi ma allora fuori dall'indice, 1 di oggi e già dentro, 2 uscite), resa nei due modi */
  casi: { g: number; gruppo: number; rese: (number | null)[] }[];
  /** il conto con 3 posti e chi c'era davvero: per giorno e modo, quante operazioni e la somma delle rese */
  conto: number[][];
}
const conMinuti = (casa: string) => {
  const dir = join(casa, "minuti");
  return existsSync(dir) ? readdirSync(dir).filter((n) => readdirSync(join(dir, n)).some((f) => f.endsWith(".csv.gz") && statSync(join(dir, n, f)).size)).sort() : [];
};
export function anno(qui: string, titoli: string[], casa: string, quale: number): Anno {
  const vuoto: Anno = { giorni: [], casi: [], conto: [] };
  if (quale < 2007) return vuoto;
  const chi = presenze(readFileSync(join(casa, "elenco.csv"), "utf8"));
  const [dal, al] = [`${quale}-01-01`, `${quale + 1}-01-01`];
  const cal = calendario(dal, al);
  const una = (dove: string, nome: string, uscita: boolean) => leggiAnno(dove, [nome], cal, dal, al).map((a) => ({ a, p: chi.get(nome), uscita }));
  const tutte = [...titoli.flatMap((t) => una(qui, t, false)), ...conMinuti(casa).filter((n) => !titoli.includes(n) && chi.get(n)?.some(([da, a]) => da < al && a > dal)).flatMap((n) => una(join(casa, "minuti"), n, true))];
  const out = vuoto;
  cal.forEach(({ giorno, minuti }, d) => {
    if (giorno < DAL || !tutte.some(({ a }) => a.f[d * M + 29] === a.f[d * M + 29])) return;
    const g = out.giorni.push(giorno) - 1;
    const dentro: typeof tutte = [];
    for (const x of tutte) {
      const era = cera(x.p, giorno);
      if (era) dentro.push(x);
      if (x.uscita && !era) continue;
      const cc = crolli([x.a], d, minuti, FINESTRA, SOGLIA);
      if (!cc.length) continue;
      const [primo, dopo] = QUALI.map((i) => giornata([x.a], d, minuti, cc, SOGLIA, MODI[i]!));
      for (const r of primo!) out.casi.push({ g, gruppo: x.uscita ? 2 : era ? 1 : 0, rese: [r.lordo, dopo!.find((y) => y.entra === r.entra + 2)?.lordo ?? null] });
    }
    const azioni = dentro.map((x) => x.a);
    const cc = crolli(azioni, d, minuti, FINESTRA, SOGLIA);
    out.conto.push(QUALI.flatMap((i) => { const gg = giornata(azioni, d, minuti, cc, SOGLIA, MODI[i]!); return [gg.length, gg.reduce((s, x) => s + x.lordo, 0)]; }));
  });
  return out;
}

export function studio(anni: Anno[], uscite: { con: number; tutte: number }): { testo: string; regge: boolean } {
  const nomi = ["entra al minuto dopo", "2 min dopo, se è ancora giù"];
  const dollari = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(0)}`;
  const f = (x: number) => num(x).replace("-", "−");
  const gruppo = (quali: number[], modo: number) => {
    const rese = anni.flatMap((a) => a.casi.filter((c) => quali.includes(c.gruppo)).flatMap((c) => (c.rese[modo] == null ? [] : [c.rese[modo]!])));
    const giorni = anni.flatMap((a) => { const x = new Float64Array(a.giorni.length); for (const c of a.casi) if (quali.includes(c.gruppo) && c.rese[modo] != null) x[c.g]! += c.rese[modo]! - COSTO; return [...x]; });
    return { q: rese.length, vinte: rese.filter((x) => x > COSTO).length, lordo: rese.length ? media(rese) : 0, forza: rese.length ? forza(giorni) : 0, peggiore: rese.reduce((s, x) => Math.min(s, x), 0) };
  };
  const conto = (modo: number, dal = "", al = "9999") => {
    const x = anni.flatMap((a) => a.conto.filter((_, g) => a.giorni[g]! >= dal && a.giorni[g]! < al));
    const s = x.map((c) => (CAPITALE / POSTI) * (c[modo * 2 + 1]! - COSTO * c[modo * 2]!));
    return { q: x.reduce((t, c) => t + c[modo * 2]!, 0), annuo: s.length ? media(s) * 252 : 0, forza: s.length > 1 && s.some((y) => y) ? forza(s) : 0, anni: s.length / 252 };
  };
  const out = [
    `Aziende uscite dall'indice: ${uscite.con} su ${uscite.tutte} hanno i minuti di quando sono crollate; le altre non sono mai crollate del 6% in un giorno, o la fonte non le ha più.`,
    "",
    "1) OGNI CROLLO DEL 6% IN UN'ORA, SENZA LIMITE DI POSTI — 2007–2023",
    `   ${"".padEnd(44)}${"casi".padStart(8)}${"vinte".padStart(7)}${"senza costi".padStart(13)}${"dopo 0,20%".padStart(12)}${"forza".padStart(8)}${"peggiore".padStart(10)}`,
  ];
  ([["azioni di oggi, com'era la prova di prima", [0, 1]], ["  di oggi, quando NON erano nell'indice", [0]], ["  di oggi, quando erano già nell'indice", [1]], ["USCITE, quando erano nell'indice", [2]], ["CHI C'ERA DAVVERO", [1, 2]]] as [string, number[]][]).forEach(([nome, quali]) => {
    nomi.forEach((modo, i) => {
      const x = gruppo(quali, i);
      out.push(`   ${(i ? `     ${modo}` : nome).padEnd(44)}${num(x.q, 0).padStart(8)}${(x.q ? `${Math.round((x.vinte / x.q) * 100)}%` : "").padStart(7)}${perc(x.lordo).padStart(13)}${perc(x.q ? x.lordo - COSTO : 0).padStart(12)}${f(x.forza).padStart(8)}${perc(x.peggiore, 1).padStart(10)}`);
    });
  });
  out.push("", "2) IL CONTO DA 10.000 $, 3 POSTI, SOLO CHI C'ERA DAVVERO, COSTI 0,20% — $ all'anno", `   ${"".padEnd(44)}${"operaz./anno".padStart(13)}${"all'anno".padStart(10)}${"forza".padStart(8)}${"2007–2010".padStart(12)}${"2011–2018".padStart(12)}${"2019–2023".padStart(12)}`);
  const [a, b] = nomi.map((modo, i) => {
    const x = conto(i);
    out.push(`   ${modo.padEnd(44)}${num(x.anni ? x.q / x.anni : 0, 0).padStart(13)}${dollari(x.annuo).padStart(10)}${f(x.forza).padStart(8)}${[["", "2011"], ["2011", "2019"], ["2019", "9999"]].map(([d, e]) => dollari(conto(i, d, e).annuo).padStart(12)).join("")}`);
    return x;
  });
  const u = gruppo([2], 0);
  const regge = [a!, b!].every((x) => x.annuo > 0 && x.forza >= 2) && u.q > 0 && u.lordo > COSTO;
  out.push("", regge ? "VERDETTO: REGGE anche con chi c'era davvero. I Crolli restano in prova coi soldi finti." : "VERDETTO: con chi c'era davvero NON regge: una parte del guadagno veniva dall'elenco di oggi. I Crolli non vanno presi sul serio.");
  return { testo: out.join("\n"), regge };
}

if (import.meta.main)
  await avvia(async () => {
    const casa = cartella();
    const { titoli } = azioniSulPc();
    mkdirSync(casa, { recursive: true, mode: 0o700 });
    const elenco = join(casa, "elenco.csv");
    if (!existsSync(elenco)) {
      const r = await fetch(ELENCO, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
      if (!r?.ok) throw new Error("Non riesco a prendere l'elenco delle aziende uscite dall'indice: riprova tra poco.");
      writeFileSync(elenco, await r.text());
    }
    const chi = presenze(readFileSync(elenco, "utf8"));
    const nomi = [...chi.keys()].filter((n) => !titoli.includes(n) && !EXTRA.includes(n)).sort();
    if (nomi.some((n) => !existsSync(join(casa, "minuti", n, "fatto")))) {
      const chiave = chiaveEodhd();
      if (!chiave) throw new Error("Non trovo la chiave della fonte dei prezzi dei desk.");
      console.log(`Scarico i minuti di ${nomi.length} aziende uscite dal Nasdaq 100, solo dove servono. Può volerci da mezz'ora a un'ora: puoi lasciarlo andare.`);
      const fermo = await scaricaUsciti({ chiave, casa, nomi, chi, desk: deskAccesi().desk, di: (r) => console.log(r) });
      if (fermo) throw new Error(`Mi fermo: ${fermo}.`);
    }
    const con = conMinuti(casa).filter((n) => nomi.includes(n)).length;
    return `\nI CROLLI CON CHI C'ERA DAVVERO — SIMULAZIONE sul passato, nessun desk toccato\n\n${studio(await perAnni<Anno>(import.meta.url), { con, tutte: nomi.length }).testo}`;
  });
rispondi(import.meta.path, (l, a) => anno(l.cartella, l.titoli, cartella(), a));
