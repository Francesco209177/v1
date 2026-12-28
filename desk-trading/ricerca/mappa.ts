// La mappa: dopo che un'azione è scattata, dove va il prezzo? Nessuna strategia, nessuno stop, nessun traguardo: si misura e basta, sulle
// 100 azioni del Nasdaq, coi minuti già scaricati. Il 2019–2023 non si legge: resta pulito per provare la regola che ne uscisse.
//
//   bun ricerca/mappa.ts        qualche minuto
//
// Scatto: di quanto si è mossa in 5 o in 30 minuti (da 0,5% a 1%, da 1% a 2%, da 2% a 3%, oltre 3%), dalle 9:35 in poi. La stessa azione
// conta una volta ogni mezz'ora. Si parte dall'apertura del minuto DOPO, e si guarda il prezzo dopo 5, 15, 30, 60 minuti e la sera.
// Segno: + vuol dire che continua nel verso dello scatto, − che torna indietro.
//
// Fissato prima dei numeri: una casella è un indizio se la media è almeno 0,15% (due volte e mezzo i costi soliti: quando un'azione
// scatta comprare e vendere costa di più), con lo stesso segno e forza almeno 3 sia nel 2004–2010 sia nel 2011–2018. Sono 40
// caselle: con forza 3 due volte, il caso non basta a spiegarla.
import { forza, num, perc } from "./estremi.ts";
import { avvia, type Azione, carica, M, perAnni, rispondi } from "./venti.ts";

export const FINESTRE = [5, 30];
export const SCATTI: [number, number][] = [[0.005, 0.01], [0.01, 0.02], [0.02, 0.03], [0.03, 0.25]];
export const DOPO = [5, 15, 30, 60, Number.POSITIVE_INFINITY];
const PAUSA = 30;
export const SOGLIA = 0.0015;
export const CASELLE = FINESTRE.flatMap((finestra, f) => SCATTI.flatMap((_, s) => DOPO.map((dopo, k) => ({ finestra, f, s, dopo, k }))));
export const casella = (f: number, s: number, k: number) => (f * SCATTI.length + s) * DOPO.length + k;

/** Somma e conteggio di ogni casella in una giornata. */
export function giornata(azioni: Azione[], d: number, minuti: number): { somme: number[]; quanti: number[] } {
  const [somme, quanti] = [CASELLE.map(() => 0), CASELLE.map(() => 0)];
  const base = d * M;
  FINESTRE.forEach((finestra, f) => {
    for (const a of azioni) {
      let libera = 0;
      for (let m = finestra; m < minuti - 10; m++) {
        if (m < libera) continue;
        const q = a.f[base + m]! / a.f[base + m - finestra]! - 1;
        const s = SCATTI.findIndex(([da, fino]) => Math.abs(q) >= da && Math.abs(q) < fino);
        const p = a.o[base + m + 1]!;
        if (s < 0 || p !== p) continue;
        libera = m + PAUSA;
        const verso = q > 0 ? 1 : -1;
        DOPO.forEach((dopo, k) => {
          const quando = Number.isFinite(dopo) ? m + dopo : minuti - 1;
          if (quando > minuti - 1) return;
          const x = verso * (a.f[base + quando]! / p - 1);
          if (Math.abs(x) > 0.25) return;
          somme[casella(f, s, k)]! += x;
          quanti[casella(f, s, k)]!++;
        });
      }
    }
  });
  return { somme, quanti };
}

export interface Anno {
  giorni: string[];
  somme: Float64Array;
  quanti: Uint32Array;
}
export function anno(cartella: string, titoli: string[], quale: number): Anno {
  if (quale >= 2019) return { giorni: [], somme: new Float64Array(), quanti: new Uint32Array() };
  const { cal, azioni, miei } = carica(cartella, titoli, quale);
  const e: Anno = { giorni: miei.map((d) => cal[d]!.giorno), somme: new Float64Array(miei.length * CASELLE.length), quanti: new Uint32Array(miei.length * CASELLE.length) };
  miei.forEach((d, g) => {
    const x = giornata(azioni, d, cal[d]!.minuti);
    e.somme.set(x.somme, g * CASELLE.length);
    e.quanti.set(x.quanti, g * CASELLE.length);
  });
  return e;
}

export interface Misura {
  casi: number;
  media: number;
  forza: number;
}
/** La media è su tutti i casi; la forza sulle giornate, perché i casi dello stesso giorno si muovono insieme. */
export function misura(anni: Anno[], c: number, dal: string, al: string): Misura {
  let [casi, somma] = [0, 0];
  const giorni: number[] = [];
  for (const a of anni)
    a.giorni.forEach((g, i) => {
      const n = a.quanti[i * CASELLE.length + c]!;
      if (!n || g < dal || g >= al) return;
      casi += n;
      somma += a.somme[i * CASELLE.length + c]!;
      giorni.push(a.somme[i * CASELLE.length + c]! / n);
    });
  return { casi, media: casi ? somma / casi : 0, forza: forza(giorni) };
}
export function studio(anni: Anno[]): { testo: string; indizi: number[] } {
  const indizi: number[] = [];
  const out: string[] = [];
  const nomeScatto = ([da, a]: [number, number]) => (a > 0.1 ? `oltre ${num(da * 100, 0)}%` : `${num(da * 100)}–${num(a * 100)}%`);
  FINESTRE.forEach((finestra, f) => {
    out.push(`SCATTO IN ${finestra} MINUTI — quanto fa in media dopo (+ continua, − torna indietro); tra parentesi la forza`, `   ${"".padEnd(12)}${"casi".padStart(10)}${DOPO.map((x) => (Number.isFinite(x) ? `dopo ${x} min` : "la sera").padStart(18)).join("")}`);
    SCATTI.forEach((scatto, s) => {
      const celle = DOPO.map((_, k) => {
        const c = casella(f, s, k);
        const [tutto, a, b] = [misura(anni, c, "2004", "2019"), misura(anni, c, "2004", "2011"), misura(anni, c, "2011", "2019")];
        const buono = Math.abs(tutto.media) >= SOGLIA && a.media * b.media > 0 && Math.sign(a.media) === Math.sign(tutto.media) && Math.min(Math.abs(a.forza), Math.abs(b.forza)) >= 3 && Math.sign(a.forza) === Math.sign(b.forza);
        if (buono) indizi.push(c);
        return `${perc(tutto.media, 2)} (${num(tutto.forza)})${buono ? "*" : " "}`.padStart(18);
      });
      out.push(`   ${nomeScatto(scatto).padEnd(12)}${misura(anni, casella(f, s, 0), "2004", "2019").casi.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions).padStart(10)}${celle.join("")}`);
    });
    out.push("");
  });
  if (!indizi.length) out.push("Nessuna casella supera l'esame (almeno 0,15%, stesso segno e forza 3 in tutti e due i periodi): dopo uno scatto, dal solo prezzo non si sa dove va abbastanza da pagare i costi.");
  else {
    out.push("INDIZI (*), nei due periodi separati:");
    for (const c of indizi) {
      const { finestra, s, dopo } = CASELLE[c]!;
      const [a, b] = [misura(anni, c, "2004", "2011"), misura(anni, c, "2011", "2019")];
      out.push(`   scatto ${nomeScatto(SCATTI[s]!)} in ${finestra} min, ${Number.isFinite(dopo) ? `dopo ${dopo} min` : "la sera"}: 2004–2010 ${perc(a.media, 2)} (${a.casi} casi), 2011–2018 ${perc(b.media, 2)} (${b.casi} casi)`);
    }
    out.push("Un indizio non è una strategia: va provato coi costi veri di quei momenti, e verificato sul 2019–2023, che qui non è stato letto.");
  }
  return { testo: out.join("\n"), indizi };
}

if (import.meta.main && Bun.isMainThread) await avvia(async () => `\nLA MAPPA DEGLI SCATTI — 2004–2018, solo una misura, nessun desk toccato\n\n${studio(await perAnni<Anno>(import.meta.url)).testo}`);
else if (import.meta.main) rispondi((l, a) => anno(l.cartella, l.titoli, a));
