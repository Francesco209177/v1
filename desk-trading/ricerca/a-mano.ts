// Il segnapunti: le operazioni del desk Nasdaq chiuse a mano, contro quello che avrebbe fatto la regola restando dentro.
//
//   bun ricerca/a-mano.ts        dopo la chiusura (dalle 21:45 italiane); legge soltanto il registro e le barre già sul PC
//
// L'entrata è la stessa: è del desk. Cambia solo l'uscita. Da quando la chiudi tu, si va avanti coi prezzi veri di quel giorno come avrebbe
// fatto la regola: fuori allo stop o all'obiettivo dell'operazione, se no all'ora di chiusura del desk. Stessi costi per tutti e due,
// 0,05% andata e ritorno più 0,02% per lo short. Una giornata ancora aperta non si conta. A schermo solo soldi finti e percentuali.
// Quando si può dire qualcosa, fissato prima: almeno 100 operazioni e forza 2 sulla differenza.
import { istante, minutiDi } from "../src/orologio.ts";
import { deskDiCasa, Piattaforma } from "../src/piattaforma.ts";
import { forza, num } from "./estremi.ts";

const [COSTO, SCOPERTO] = [0.0005, 0.0002];
export const SERVONO = 100;
export interface Chiusa {
  verso: "long" | "short";
  quantita: number;
  entrata: number;
  uscita: number;
  /** quando l'hai chiusa */
  alle: number;
  stop: number | null;
  obiettivo: number | null;
}
/** Dove sarebbe uscita la regola: barre [inizio, apertura, massimo, minimo, chiusura]. null se dopo non ci sono prezzi. */
export function regola(e: Chiusa, barre: number[][], chiude: number): number | null {
  const v = e.verso === "long" ? 1 : -1;
  let ultimo: number | null = null;
  for (const [t, o, h, l, c] of barre as [number, number, number, number, number][]) {
    if (t < e.alle) continue;
    if (t >= chiude) return ultimo === null ? null : o;
    // se nello stesso minuto si toccano tutti e due, vale lo stop
    if (e.stop !== null && (v > 0 ? l <= e.stop : h >= e.stop)) return v > 0 ? Math.min(o, e.stop) : Math.max(o, e.stop);
    if (e.obiettivo !== null && (v > 0 ? h >= e.obiettivo : l <= e.obiettivo)) return e.obiettivo;
    ultimo = c;
  }
  return ultimo;
}
export interface Punto {
  giorno: string;
  titolo: string;
  tuo: number;
  suo: number;
  /** la differenza in parti di quanto si è impiegato */
  scarto: number;
}
export function punto(giorno: string, titolo: string, e: Chiusa, fuori: number): Punto {
  const v = e.verso === "long" ? 1 : -1;
  const impiegato = e.quantita * e.entrata;
  const netto = (u: number) => impiegato * (v * (u / e.entrata - 1) - COSTO - (v < 0 ? SCOPERTO : 0));
  return { giorno, titolo, tuo: netto(e.uscita), suo: netto(fuori), scarto: (netto(e.uscita) - netto(fuori)) / impiegato };
}
const soldi = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(2).replace(".", ",")} $`;
export function testo(punti: Punto[], aspetta: string[]): string {
  const attesa = aspetta.length ? [`Ancora da contare: ${aspetta.join(", ")}. La regola sarebbe dentro fino alla chiusura del desk: si sa dopo le 21:45.`] : [];
  if (!punti.length) return [...attesa, "Nessuna operazione chiusa a mano da confrontare, per ora."].join("\n");
  const out = [`   ${"".padEnd(12)}${"operazioni".padStart(11)}${"tu".padStart(12)}${"la regola".padStart(12)}`];
  const riga = (nome: string, pp: Punto[]) => `   ${nome.padEnd(12)}${String(pp.length).padStart(11)}${soldi(pp.reduce((s, x) => s + x.tuo, 0)).padStart(12)}${soldi(pp.reduce((s, x) => s + x.suo, 0)).padStart(12)}`;
  for (const [g, pp] of Map.groupBy(punti, (x) => x.giorno)) {
    out.push(riga(`${g.slice(8)}/${g.slice(5, 7)}`, pp));
    for (const x of pp) out.push(`      ${x.titolo.padEnd(20)}${soldi(x.tuo).padStart(12)}${soldi(x.suo).padStart(12)}   ${x.scarto >= 0 ? "meglio tu" : "meglio la regola"}`);
  }
  const f = forza(punti.map((x) => x.scarto));
  const meglio = punti.filter((x) => x.scarto >= 0).length;
  out.push(riga("IN TUTTO", punti), "", `Hai fatto meglio tu ${meglio} volte su ${punti.length}.`);
  if (punti.length < SERVONO) out.push(`Troppo presto per dire chi è più bravo: servono almeno ${SERVONO} operazioni, ne mancano ${SERVONO - punti.length}.`);
  else out.push(f >= 2 ? `La tua uscita è meglio di quella della regola (forza ${num(f)}): vale la pena di scriverla come regola.` : f <= -2 ? `La regola esce meglio di te (forza ${num(f)}): conviene non toccarla.` : `Finora tu e la regola vi equivalete (forza ${num(f)}).`);
  return [...out, ...attesa].join("\n");
}

/** Legge il registro del desk Nasdaq e fa il punto. Le giornate in cui il desk non ha ancora chiuso restano da contare. */
export function segnapunti(p: Piattaforma, adesso: number): string {
  const d = p.panoramica().desk.find((x) => x.id === "nasdaq");
  const punti: Punto[] = [];
  const aspetta: string[] = [];
  for (const ambito of d?.ambiti ?? [])
    for (const giorno of ambito.giorni) {
      const v = p.azioni("nasdaq", ambito.id, giorno);
      if (!v) continue;
      const chiude = +istante(giorno, minutiDi(v.chiusura)!, v.fuso);
      for (const e of [...v.entrate].sort((a, b) => (a.alle ?? 0) - (b.alle ?? 0))) {
        if (e.motivo !== "a_mano" || e.entrata === null || e.uscita === null || e.alle === null) continue;
        if (adesso < chiude + 60_000) {
          aspetta.push(e.titolo);
          continue;
        }
        const chiusa: Chiusa = { verso: e.verso, quantita: e.quantita, entrata: e.entrata, uscita: e.uscita, alle: e.alle, stop: e.stop, obiettivo: e.obiettivo };
        const fuori = regola(chiusa, p.azioni("nasdaq", ambito.id, giorno, e.titolo)?.barre ?? [], chiude);
        if (fuori !== null) punti.push(punto(giorno, e.titolo, chiusa, fuori));
      }
    }
  return testo(punti, aspetta);
}

if (import.meta.main) {
  try {
    console.log(`TU CONTRO LA REGOLA — desk Nasdaq, soldi finti, costi tolti a tutti e due\n\n${segnapunti(new Piattaforma(deskDiCasa()), Date.now())}`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
