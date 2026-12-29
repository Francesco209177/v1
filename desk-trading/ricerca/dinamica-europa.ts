// La strategia dinamica di Milano e della Germania (src/dinamica.ts) sugli ultimi sei anni della Germania. Nessun desk toccato.
//
//   bun ricerca/dinamica-europa.ts      un minuto o due; usa le barre da 5 minuti già scaricate da «slancio-germania.ts»
//
// Si prova la regola com'è stata dettata, senza cambiarne i numeri: per questo non c'è un periodo di scelta. Vale anche come indizio per
// Milano, di cui non abbiamo i minuti degli anni passati.
//
// Differenze dal desk: qui le barre sono da 5 minuti. Il segnale si guarda alla fine di ogni barra e si entra all'apertura di quella dopo;
// il mercato si guarda ogni 5 minuti invece di 3. Dentro una barra non si sa se è arrivato prima lo stop o l'obiettivo, quindi si fanno due
// conti: PRUDENTE (prima lo stop) e GENEROSO (prima l'obiettivo). Il vero sta in mezzo. Volume solito: la media delle 6 sedute prima.
//
// Verdetto, fissato prima dei numeri, coi costi d'accordo con l'utente (0,10% a operazione):
//   REGGE        se il conto prudente è sopra zero in tutti e tre i periodi, con forza almeno 2
//   NON REGGE    se anche il conto generoso è sotto zero su tutto
//   NON SI SA    negli altri casi: servirebbero i minuti
import { COSTO_EUROPA, DINAMICA_POSTI, NUMERI } from "../src/dinamica.ts";
import { forza, media, num, perc } from "./estremi.ts";
import { FUORI, leggiTutte, noto, type Seduta, type Vista, viste } from "./germania.ts";
import { type Momenti, momenti, TRAGUARDO } from "./momenti.ts";

/** Quanto vale un posto: il 10% di 3.000 €. */
const POSTO = 300;
const [PASSO, SEDUTE] = [5, 6];
const ULTIMA = NUMERI.ultima / PASSO - 1;
export const PERIODI: [string, string, string][] = [["2020–2022", "2020", "2023"], ["2023–2024", "2023", "2025"], ["2025–2026", "2025", "2027"]];
export type Fine = "obiettivo" | "stop" | "mercato" | "tempo" | "sera";
export interface Giro {
  titolo: string;
  verso: 1 | -1;
  da: number;
  a: number;
  lordo: number;
  fine: Fine;
}
/** La media di quanto si sono mosse le azioni in ogni barra; null se di più di metà non si sa. */
export function mercato(vv: Vista[]): (number | null)[] {
  return Array.from({ length: FUORI }, (_, k) => {
    let [somma, n] = [0, 0];
    for (const { s } of vv) {
      const [prima, ora] = [k ? noto(s, k) : s.o[0]!, noto(s, k + 1)];
      if (prima === null || ora === null || !(prima > 0)) continue;
      somma += ora / prima - 1;
      n++;
    }
    return n * 2 >= vv.length && n ? somma / n : null;
  });
}
/** Alla fine della barra k, il verso in cui si entrerebbe e quanto si è mossa; null se non è il momento. */
export function segnale({ s, ieri, passate }: Vista, k: number): { verso: 1 | -1; mossa: number } | null {
  const c = s.c[k]!;
  const prima = k ? noto(s, k) : s.o[0]!;
  if (!(c > 0) || ieri === null || prima === null || !(prima > 0)) return null;
  const daIeri = c / ieri - 1;
  const verso = daIeri >= NUMERI.ieri - 1e-12 && c > prima ? 1 : daIeri <= -NUMERI.ieri + 1e-12 && c < prima ? -1 : 0;
  const mossa = (s.h[k]! - s.l[k]!) / c;
  if (!verso || mossa < NUMERI.ampiezza - 1e-12) return null;
  const vicine = passate.slice(-SEDUTE);
  const solito = vicine.reduce((x, p) => x + (p.s.v[k]! > 0 ? p.s.v[k]! * p.f : 0), 0) / Math.max(1, vicine.length);
  return solito > 0 && s.v[k]! >= NUMERI.volume * solito ? { verso, mossa } : null;
}
/** Le stesse entrate con qualcosa di diverso: girate al contrario, solo da una certa mossa in su, o con altri numeri d'uscita (contro-germania.ts). */
export interface Variante {
  contro?: boolean;
  soglia?: number;
  guadagno?: number;
  perdita?: number;
}
/** Come finisce un'operazione entrata all'apertura della barra «da». */
export function esito(s: Seduta, verso: 1 | -1, da: number, mm: (number | null)[], generoso: boolean, { guadagno = NUMERI.guadagno, perdita = NUMERI.perdita }: Variante = {}): { a: number; lordo: number; fine: Fine } | null {
  const p = s.o[da]!;
  if (!(p > 0)) return null;
  const [su, giu] = [p * (1 + verso * guadagno), p * (1 - verso * perdita)];
  const chiudi = (a: number, q: number, fine: Fine) => ({ a, lordo: verso * (q / p - 1), fine });
  let esce: Fine | null = null;
  for (let k = da; k < FUORI; k++) {
    const o = s.o[k]!;
    if (o > 0) {
      if (!esce && (k - da) * PASSO >= NUMERI.tempo) esce = "tempo";
      if (esce) return chiudi(k, o, esce);
      const [h, l] = [s.h[k]!, s.l[k]!];
      const preso = verso > 0 ? h >= su : l <= su;
      const perso = verso > 0 ? l <= giu : h >= giu;
      // se apre già oltre, si esce a quel prezzo
      if (preso && (generoso || !perso)) return chiudi(k, verso > 0 ? Math.max(o, su) : Math.min(o, su), "obiettivo");
      if (perso) return chiudi(k, verso > 0 ? Math.min(o, giu) : Math.max(o, giu), "stop");
    }
    const m = mm[k] ?? null;
    if (m !== null && verso * m <= -NUMERI.mercato) esce = "mercato";
  }
  const q = s.o[FUORI]! > 0 ? s.o[FUORI]! : noto(s, FUORI);
  return q === null ? null : chiudi(FUORI, q, "sera");
}
/** Una giornata: 4 posti, i più mossi per primi, si rientra subito. «verso»: per la prova a caso, tirato a sorte. */
export function giornata(vv: Vista[], generoso: boolean, sorte?: () => number, altro: Variante = {}): Giro[] {
  const mm = mercato(vv);
  const out: Giro[] = [];
  let aperte: Giro[] = [];
  for (let k = 0; k <= ULTIMA; k++) {
    // chi esce durante la barra k libera il posto per la fine di quella barra
    aperte = aperte.filter((g) => g.a > k);
    if (aperte.length >= DINAMICA_POSTI) continue;
    const pronti = vv.flatMap((v) => { const x = aperte.some((g) => g.titolo === v.titolo) ? null : segnale(v, k); return x && x.mossa >= (altro.soglia ?? 0) ? [{ v, ...x }] : []; }).sort((a, b) => b.mossa - a.mossa || (a.v.titolo < b.v.titolo ? -1 : 1));
    for (const x of pronti) {
      if (aperte.length >= DINAMICA_POSTI) break;
      const verso = sorte ? (sorte() < 0.5 ? 1 : -1) : altro.contro ? (-x.verso as 1 | -1) : x.verso;
      const e = esito(x.v.s, verso, k + 1, mm, generoso, altro);
      if (!e) continue;
      const g = { titolo: x.v.titolo, verso, da: k + 1, ...e };
      aperte.push(g);
      out.push(g);
    }
  }
  return out;
}
/** Il conto della giornata alla fine di ogni barra. */
export function attimi(vv: Vista[], giri: Giro[]): Momenti {
  const di = new Map(vv.map((v) => [v.titolo, v.s]));
  // un'operazione uscita durante la barra «a» è già chiusa quando la barra finisce; chi esce all'apertura anche
  return momenti(giri.map((g) => { const s = di.get(g.titolo)!; const p = s.o[g.da]!; return { da: g.da, a: g.a, lordo: g.lordo, vale: (k: number) => g.verso * ((noto(s, k + 1) ?? p) / p - 1) }; }), FUORI + 1);
}
/** Quante giornate hanno avuto un momento buono, e che cosa cambia andando a casa lì. */
export function testoMomenti(tutte: { nome: string; mm: Momenti[] }[]): string {
  const euro = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(2).replace(".", ",")}`;
  const su100 = (mm: Momenti[], si: (m: Momenti) => boolean) => `${mm.length ? Math.round((mm.filter(si).length / mm.length) * 100) : 0} su 100`;
  const medio = (mm: Momenti[], quale: "fine" | "casa" | "casaDue") => euro(mm.length ? media(mm.map((m) => m[quale])) : 0);
  return [
    "4) DURANTE LA GIORNATA: quante hanno avuto un momento buono, contando anche le posizioni aperte",
    `   ${"".padEnd(24)}${"+0,2% lordo".padStart(13)}${"+0,2% netto".padStart(13)}${"sopra zero netto".padStart(18)}`,
    ...tutte.map(({ nome, mm }) => `   ${nome.padEnd(24)}${su100(mm, (m) => m.lordo.euro >= TRAGUARDO).padStart(13)}${su100(mm, (m) => m.netto.euro >= TRAGUARDO).padStart(13)}${su100(mm, (m) => m.netto.t !== null).padStart(18)}`),
    "",
    "   In media al giorno, in euro, tolti i costi:",
    `   ${"".padEnd(24)}${"arrivando a sera".padStart(18)}${"a casa a +0,2%".padStart(17)}${"a casa a +0,2% o −0,2%".padStart(25)}`,
    ...tutte.map(({ nome, mm }) => `   ${nome.padEnd(24)}${medio(mm, "fine").padStart(18)}${medio(mm, "casa").padStart(17)}${medio(mm, "casaDue").padStart(25)}`),
  ].join("\n");
}
export interface Giorno {
  giorno: string;
  prudente: Giro[];
  generoso: Giro[];
  caso: Giro[];
}
export function testo(gg: Giorno[]): { testo: string; verdetto: "REGGE" | "NON REGGE" | "NON SI SA" } {
  const conto = (q: Giorno[], quale: "prudente" | "generoso" | "caso") => {
    const op = q.flatMap((g) => g[quale]);
    const euro = q.map((g) => POSTO * g[quale].reduce((s, x) => s + x.lordo - COSTO_EUROPA, 0));
    const lordo = op.length ? media(op.map((x) => x.lordo)) : 0;
    return { op, lordo, netto: op.length ? lordo - COSTO_EUROPA : 0, euro: euro.length ? media(euro) : 0, forza: euro.length > 1 ? forza(euro) : 0, vinte: op.length ? op.filter((x) => x.lordo > COSTO_EUROPA).length / op.length : 0, alGiorno: op.length / Math.max(1, q.length) };
  };
  const testa = `   ${"".padEnd(24)}${"operazioni".padStart(11)}${"al giorno".padStart(11)}${"vinte".padStart(8)}${"lordo/op".padStart(11)}${"netto/op".padStart(11)}${"€ al giorno".padStart(13)}${"forza".padStart(8)}`;
  const riga = (nome: string, q: Giorno[], quale: "prudente" | "generoso" | "caso") => {
    const x = conto(q, quale);
    return `   ${nome.padEnd(24)}${x.op.length.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions).padStart(11)}${num(x.alGiorno).padStart(11)}${`${Math.round(x.vinte * 100)}%`.padStart(8)}${perc(x.lordo).padStart(11)}${perc(x.netto).padStart(11)}${num(x.euro, 2).replace("-", "−").padStart(13)}${num(x.forza).replace("-", "−").padStart(8)}`;
  };
  const tra = (da: string, a: string) => gg.filter((g) => g.giorno >= da && g.giorno < a);
  const [prudente, generoso] = [conto(gg, "prudente"), conto(gg, "generoso")];
  const buoni = PERIODI.map(([, da, a]) => conto(tra(da, a), "prudente")).every((x) => x.op.length > 0 && x.netto > 0);
  const verdetto = buoni && prudente.forza >= 2 ? "REGGE" : generoso.netto < 0 ? "NON REGGE" : "NON SI SA";
  const nomi: Record<Fine, string> = { obiettivo: "a +0,2%", stop: "a −0,4%", mercato: "mercato contro", tempo: "20 minuti", sera: "17:15" };
  const uscite = (Object.keys(nomi) as Fine[]).map((f) => { const x = prudente.op.filter((g) => g.fine === f); return `   ${nomi[f].padEnd(16)}${`${prudente.op.length ? Math.round((x.length / prudente.op.length) * 100) : 0}%`.padStart(5)}${(x.length ? perc(media(x.map((g) => g.lordo))) : "").padStart(11)}`; });
  // con obiettivo e stop pieni, quante bisogna vincerne per andare in pari
  const pari = (NUMERI.perdita + COSTO_EUROPA) / (NUMERI.guadagno + NUMERI.perdita);
  const out = [
    `LA DINAMICA — conto finto da 3.000 €, ${POSTO} € a posto, costi 0,10% a operazione`,
    "",
    "1) SU TUTTO",
    testa,
    riga("prudente", gg, "prudente"),
    riga("generoso", gg, "generoso"),
    riga("verso a caso, prudente", gg, "caso"),
    "",
    "2) PERIODO PER PERIODO, conto prudente",
    testa,
    ...PERIODI.map(([nome, da, a]) => riga(nome, tra(da, a), "prudente")),
    "",
    "3) COME ESCE, conto prudente: quante volte, e quanto fa in media prima dei costi",
    ...uscite,
    "",
    `Con +0,2% e −0,4%, e lo 0,10% di costi, per andare in pari bisogna vincerne ${Math.round(pari * 100)} su 100.`,
    `VERDETTO: ${verdetto}. ${verdetto === "REGGE" ? "Prima di fidarsi va seguita dal vivo in simulazione." : verdetto === "NON REGGE" ? "Anche col conto generoso, dopo i costi, perde." : "Dipende da che cosa arriva prima dentro i 5 minuti: lo può dire solo la prova dal vivo."}`,
  ];
  return { testo: out.join("\n"), verdetto };
}
/** Numeri a sorte sempre uguali: la prova si può rifare. */
export function sorte(seme: number): () => number {
  let x = seme;
  return () => (x = (x * 48271) % 2147483647) / 2147483647;
}

if (import.meta.main) {
  try {
    const { titoli, storie, stacchi } = await leggiTutte();
    const [gg, caso]: [Giorno[], () => number] = [[], sorte(20261228)];
    const mm: Momenti[][] = [[], [], []];
    for (const { giorno, vv } of viste(storie, stacchi)) {
      if (!vv.some((v) => v.passate.length)) continue;
      const g = { giorno, prudente: giornata(vv, false), generoso: giornata(vv, true), caso: giornata(vv, false, caso) };
      gg.push(g);
      [g.prudente, g.generoso, g.caso].forEach((x, i) => mm[i]!.push(attimi(vv, x)));
    }
    console.log(`\nSIMULAZIONE sul passato, nessun desk toccato — ${titoli.length} azioni tedesche, ${gg.length} giornate dal ${gg[0]!.giorno} al ${gg.at(-1)!.giorno}\n`);
    console.log(`${testo(gg).testo}\n\n${testoMomenti(["prudente", "generoso", "verso a caso, prudente"].map((nome, i) => ({ nome, mm: mm[i]! })))}`);
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
