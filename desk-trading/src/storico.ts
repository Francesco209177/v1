// «bun run storico»: tutte le giornate scaricate rigiocate in fila sullo stesso portafoglio simulato, e una tabella di com'è andata.
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { borsaChiusa } from "./calendario.ts";
import { PortafoglioSimulato } from "./esecutore.ts";
import { giornoSettimana, istante } from "./orologio.ts";
import type { Pagella } from "./pagella.ts";
import { type Ambiente, ambienteDi, dirBarre, fileSimulato } from "./percorsi.ts";
import { FonteSalvata } from "./prezzi.ts";
import type { Regole } from "./regole.ts";
import { argomento, regoleOppureEsci, riproduci } from "./replay.ts";
import { centesimi, type Movimento } from "./tipi.ts";

export interface RigaStorico {
  giorno: string;
  pagella: Pagella;
  /** saldo più il valore delle posizioni rimaste aperte, all'ultimo prezzo della giornata */
  patrimonio: number;
}

export interface Riepilogo {
  giornate: number;
  dal: string;
  al: string;
  capitale: number;
  patrimonio: number;
  /** patrimonio finale meno capitale di partenza: il guadagno o la perdita di tutto il periodo */
  risultato: number;
  acquisti: number;
  inUtile: number;
  inPerdita: number;
  inPari: number;
  /** la giornata peggiore e la migliore, per quello che si è incassato */
  peggiore: { giorno: string; risultato: number } | null;
  migliore: { giorno: string; risultato: number } | null;
}

/** Le sedute finite per cui ci sono le barre di tutti i titoli, dalla più vecchia. Quella di oggi conta solo a borsa chiusa: rigiocata a metà darebbe numeri falsi. */
export function giornateComplete(fonte: FonteSalvata, regole: Regole, adesso: Date, da?: string, a?: string): string[] {
  const { fuso, borsa, chiusura } = regole.orari;
  const perTitolo = regole.titoli.map((t) => new Set(fonte.giorni(t, fuso)));
  return [...(perTitolo[0] ?? [])]
    .filter((g) => perTitolo.every((giorni) => giorni.has(g)))
    .filter((g) => giornoSettimana(g) <= 5 && !borsaChiusa(g, borsa))
    .filter((g) => +istante(g, chiusura, fuso) <= +adesso)
    .filter((g) => (!da || g >= da) && (!a || g <= a))
    .sort();
}

export interface OpzioniRigioca {
  giorni: string[];
  regole: Regole;
  cartellaBarre: string;
  ambiente: Ambiente;
  /** true: la prima giornata parte da un portafoglio nuovo. false: si continua da quello che c'è. */
  daCapo: boolean;
  fonte?: FonteSalvata;
  di?: (riga: RigaStorico) => void;
}

/** Rigioca le giornate una dopo l'altra sullo stesso portafoglio: quello che resta alla sera è il punto di partenza del giorno dopo. */
export async function rigioca(o: OpzioniRigioca): Promise<RigaStorico[]> {
  const fonte = o.fonte ?? new FonteSalvata(o.cartellaBarre);
  const { fuso } = o.regole.orari;
  const righe: RigaStorico[] = [];
  for (const [n, giorno] of o.giorni.entries()) {
    const esito = await riproduci({ giorno, regole: o.regole, cartellaBarre: o.cartellaBarre, ambiente: o.ambiente, daCapo: o.daCapo && n === 0, fonte });
    const posizioni = await new PortafoglioSimulato(fileSimulato(o.ambiente), o.regole.limiti.capitale).posizioni();
    const aperto = posizioni.reduce((somma, p) => somma + p.quantita * (fonte.delGiorno(p.titolo, giorno, fuso).at(-1)?.c ?? p.prezzoCarico), 0);
    const riga: RigaStorico = { giorno, pagella: esito.pagella, patrimonio: centesimi(esito.saldo + aperto) };
    righe.push(riga);
    o.di?.(riga);
  }
  return righe;
}

export function riepiloga(righe: RigaStorico[], movimenti: Movimento[], capitale: number): Riepilogo {
  const vendite = movimenti.filter((m) => m.lato === "vendi" && m.risultato !== null);
  const perIncasso = [...righe].sort((x, y) => x.pagella.risultato - y.pagella.risultato);
  const estremo = (r: RigaStorico | undefined) => (r ? { giorno: r.giorno, risultato: r.pagella.risultato } : null);
  const patrimonio = righe.at(-1)?.patrimonio ?? capitale;
  return {
    giornate: righe.length,
    dal: righe[0]?.giorno ?? "",
    al: righe.at(-1)?.giorno ?? "",
    capitale,
    patrimonio,
    risultato: centesimi(patrimonio - capitale),
    acquisti: movimenti.filter((m) => m.lato === "compra").length,
    inUtile: vendite.filter((m) => m.risultato! > 0).length,
    inPerdita: vendite.filter((m) => m.risultato! < 0).length,
    inPari: vendite.filter((m) => m.risultato === 0).length,
    peggiore: estremo(perIncasso[0]),
    migliore: estremo(perIncasso.at(-1)),
  };
}

const conSegno = (x: number): string => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;
const COLONNE = ["Giorno", "Segnali", "Proposte", "Acquisti", "Vendite", "Incassato", "Patrimonio", "Note"];
const LARGHEZZE = [10, 7, 8, 8, 7, 10, 10, 0];

function celle(r: RigaStorico): string[] {
  const { pagella: p } = r;
  const note = [p.aperte.length ? `restano aperte ${p.aperte.join(", ")}` : "", p.allarmi ? `allarmi ${p.allarmi}` : ""].filter(Boolean).join("; ");
  return [r.giorno, String(p.segnali), String(p.proposte), String(p.acquisti), String(p.vendite), conSegno(p.risultato), r.patrimonio.toFixed(2), note];
}

const inColonna = (valori: string[]): string => valori.map((v, i) => (i === 0 || i === valori.length - 1 ? v.padEnd(LARGHEZZE[i]!) : v.padStart(LARGHEZZE[i]!))).join("  ").trimEnd();

export const testataStorico = (): string => inColonna(COLONNE);
export const rigaStorico = (r: RigaStorico): string => inColonna(celle(r));

/** La prima riga dice subito se si è guadagnato o perso, e quanto. */
export function testoRiepilogo(r: Riepilogo): string {
  const verbo = r.risultato > 0 ? "GUADAGNATO" : r.risultato < 0 ? "PERSO" : "né guadagnato né perso";
  const quanto = r.risultato === 0 ? "" : ` ${Math.abs(r.risultato).toFixed(2)}`;
  const percento = r.capitale ? ` (${conSegno((r.risultato / r.capitale) * 100)}%)` : "";
  return [
    `In ${r.giornate} ${r.giornate === 1 ? "giornata" : "giornate"} (dal ${r.dal} al ${r.al}) le regole di REGOLE.md avrebbero ${verbo}${quanto} su ${r.capitale.toFixed(2)}${r.risultato === 0 ? "" : percento}.`,
    `Patrimonio simulato: da ${r.capitale.toFixed(2)} a ${r.patrimonio.toFixed(2)}.`,
    `Acquisti ${r.acquisti}. Vendite chiuse in utile ${r.inUtile}, in perdita ${r.inPerdita}${r.inPari ? `, in pari ${r.inPari}` : ""}.`,
    r.migliore && r.peggiore ? `Giornata migliore ${r.migliore.giorno} (${conSegno(r.migliore.risultato)}), peggiore ${r.peggiore.giorno} (${conSegno(r.peggiore.risultato)}).` : null,
    "",
    "Come leggere questi numeri: è la regola da sola. Ogni proposta è stata approvata in automatico e il gestore non ha scartato niente;",
    "non ci sono commissioni né differenza tra prezzo di acquisto e di vendita, quindi dal vero il risultato sarebbe un po' peggiore.",
    "È una SIMULAZIONE sul passato: non dice come andrà domani.",
  ]
    .filter((riga) => riga !== null)
    .join("\n");
}

/** La stessa tabella in un file che si apre con LibreOffice o Excel: punto e virgola tra le colonne, virgola nei decimali. */
export function csvStorico(righe: RigaStorico[]): string {
  const numero = (x: string) => x.replace("+", "").replace(".", ",");
  return [COLONNE, ...righe.map(celle)].map((riga, n) => riga.map((cella, i) => (n > 0 && (i === 5 || i === 6) ? numero(cella) : cella)).join(";")).join("\r\n");
}

/** Accanto alla cartella delle barre: dati/storico.csv (dati/storico-tokyo.csv per la borsa di Tokyo). */
export const fileCsvStorico = (cartellaBarre = dirBarre()): string => join(dirname(cartellaBarre), `storico${basename(cartellaBarre).replace(/^barre/, "")}.csv`);

if (import.meta.main) {
  const da = argomento("da");
  const a = argomento("a");
  if ([da, a].some((g) => g !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(g))) {
    console.error("Uso: bun run storico [--da AAAA-MM-GG] [--a AAAA-MM-GG]");
    process.exit(1);
  }
  const regole = regoleOppureEsci();
  try {
    const fonte = new FonteSalvata(dirBarre());
    const giorni = giornateComplete(fonte, regole, new Date(), da, a);
    if (!giorni.length) throw new Error(`In ${dirBarre()} non c'è nessuna seduta finita con le barre di tutti i titoli${da || a ? " in quel periodo" : ""}: prima vanno scaricate con «bun run scarica».`);
    const ambiente = ambienteDi("replay", "storico");
    console.log(`Rigioco ${giorni.length} ${giorni.length === 1 ? "giornata" : "giornate"}, dal ${giorni[0]} al ${giorni.at(-1)}, in fila sullo stesso portafoglio simulato (parte da ${regole.limiti.capitale.toFixed(2)}). Ci vuole un paio di secondi a giornata.\n`);
    console.log(testataStorico());
    const righe = await rigioca({ giorni, regole, cartellaBarre: dirBarre(), ambiente, daCapo: true, fonte, di: (riga) => console.log(rigaStorico(riga)) });
    const movimenti = await new PortafoglioSimulato(fileSimulato(ambiente), regole.limiti.capitale).movimenti();
    console.log(`\n${testoRiepilogo(riepiloga(righe, movimenti, regole.limiti.capitale))}`);
    const csv = fileCsvStorico();
    mkdirSync(dirname(csv), { recursive: true });
    writeFileSync(csv, `${csvStorico(righe)}\r\n`);
    console.log(`\nLa tabella è anche in ${csv} (si apre con LibreOffice o Excel).`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
