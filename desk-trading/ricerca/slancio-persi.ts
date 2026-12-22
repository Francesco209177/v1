// Slancio Milano: i titoli che alle 09:31 andavano presi e il desk non ha preso, col perché. NON fa parte del desk e non
// lo cambia: legge soltanto il registro della prova e i prezzi che ha salvato. Si può lanciare mentre la prova gira.
//
//   bun ricerca/slancio-persi.ts                 (tutte le sedute con Slancio acceso)
//   bun ricerca/slancio-persi.ts 2026-12-22      (quella seduta)
//
// Il desk sceglie una volta sola, alle 09:31 e pochi secondi, coi prezzi arrivati fino a lì: un titolo di cui il minuto
// delle 09:30 arriva dopo resta fuori per tutta la giornata. Coi prezzi salvati, che intanto si sono completati, si
// rifà la stessa scelta e si guarda nel registro che cosa è successo a ogni titolo.
// A schermo: titoli, movimenti in percento e motivi. Nessun prezzo.
import { readdirSync } from "node:fs";
import { classificaSlancio } from "../src/azioni.ts";
import { giornoLocale, istante } from "../src/orologio.ts";
import { ambienteDi, casaDesk, dirBarre, dirEventi } from "../src/percorsi.ts";
import { segnaSospette } from "../src/prezzi.ts";
import { type Evento, leggiEventi } from "../src/registro.ts";
import { caricaRegole, type Orari } from "../src/regole.ts";
import { barreDi } from "../src/report.ts";
import { regolaSlancio, SLANCIO_POSTI } from "../src/slancio.ts";
import type { Barra } from "../src/tipi.ts";

const MINUTO = 60_000;
const MINIMO = 0.005;

export type Motivo = "preso" | "rifiutato" | "a metà" | "prezzo fermo" | "minuto sospetto" | "giornata incompleta" | "in ritardo";
export interface Scelto {
  titolo: string;
  movimento: number;
  motivo: Motivo;
}

/** Slancio era acceso quel giorno? Lo dice un segnale delle sue regole nel registro. */
export const conSlancio = (eventi: Evento[]): boolean => eventi.some((e) => e.tipo === "segnale" && regolaSlancio(String(e.dati?.regola ?? "")));

/** I titoli da prendere alle 09:31 coi prezzi completi (al massimo i posti del desk), e che fine hanno fatto dal vivo. */
export function persi(eventi: Evento[], barre: (titolo: string) => Barra[], titoli: string[], orari: Pick<Orari, "fuso" | "apertura" | "chiusura">, giorno: string): Scelto[] {
  const tApertura = +istante(giorno, orari.apertura, orari.fuso);
  const scelta = tApertura + 31 * MINUTO;
  // come il desk: i minuti sospetti non contano
  const pulite = (titolo: string) => {
    const b = barre(titolo).filter((x) => giornoLocale(x.t, orari.fuso) === giorno);
    const s = segnaSospette(b, b.map(() => giorno));
    return b.filter((_, i) => !s[i]);
  };
  const fuori: Scelto[] = [];
  const classifica = [...classificaSlancio(pulite, titoli, { fuso: orari.fuso, apertura: orari.apertura, tInizio: tApertura, tApertura, tChiusura: +istante(giorno, orari.chiusura, orari.fuso) })]
    .filter(([, x]) => x.movimento !== null && Math.abs(x.movimento) >= MINIMO - 1e-12)
    .sort((a, b) => a[1].posto! - b[1].posto!)
    .slice(0, SLANCIO_POSTI);
  for (const [titolo, x] of classifica) {
    const suoi = eventi.filter((e) => e.titolo === titolo);
    const segnale = suoi.find((e) => e.tipo === "segnale" && regolaSlancio(String(e.dati?.regola ?? "")));
    let motivo: Motivo;
    if (segnale) {
      const passi = eventi.filter((e) => e.dati?.idGiro === segnale.dati.idGiro);
      motivo = passi.some((e) => e.tipo === "registrata") ? "preso" : passi.some((e) => e.tipo === "rifiuto") ? "rifiutato" : "a metà";
    } else {
      const prima = suoi.filter((e) => +new Date(e.ts) < scelta + MINUTO);
      const ultimoFermo = prima.filter((e) => e.tipo === "prezzo_fermo" || e.tipo === "prezzo_ripartito").at(-1);
      motivo = prima.some((e) => e.tipo === "minuto_sospetto" && Number(e.dati?.minuto) === scelta - MINUTO)
        ? "minuto sospetto"
        : prima.some((e) => e.tipo === "allarme" && e.dati?.tipo === "giornata_incompleta")
          ? "giornata incompleta"
          : ultimoFermo?.tipo === "prezzo_fermo"
            ? "prezzo fermo"
            : "in ritardo";
    }
    fuori.push({ titolo, movimento: x.movimento!, motivo });
  }
  return fuori;
}

const IN_PAROLE: Record<Motivo, string> = {
  preso: "preso",
  rifiutato: "segnale rifiutato da un limite",
  "a metà": "segnale rimasto a metà",
  "prezzo fermo": "il prezzo era fermo da più di 3 minuti",
  "minuto sospetto": "il minuto delle 09:30 era sospetto",
  "giornata incompleta": "mancavano dei minuti dall'apertura",
  "in ritardo": "alle 09:31 i suoi prezzi non erano ancora tutti arrivati: sono arrivati dopo",
};

export function testo(giorni: { giorno: string; scelti: Scelto[] }[], dettaglio: boolean): string {
  const out = ["SLANCIO MILANO — i titoli da prendere alle 09:31 e quelli presi davvero — SIMULAZIONE", ""];
  for (const g of giorni) {
    out.push(`${g.giorno}: da prendere ${g.scelti.length}, presi ${g.scelti.filter((x) => x.motivo === "preso").length}`);
    if (dettaglio || giorni.length === 1)
      for (const x of g.scelti) out.push(`  ${x.titolo.padEnd(10)} ${`${x.movimento >= 0 ? "+" : "−"}${(Math.abs(x.movimento) * 100).toFixed(2).replace(".", ",")}%`.padStart(8)}  ${IN_PAROLE[x.motivo]}`);
  }
  const tutti = giorni.flatMap((g) => g.scelti);
  const mancati = tutti.filter((x) => x.motivo !== "preso");
  out.push("", `In tutto: da prendere ${tutti.length}, presi ${tutti.length - mancati.length}, persi ${mancati.length}.`);
  for (const m of Object.keys(IN_PAROLE) as Motivo[]) {
    const n = mancati.filter((x) => x.motivo === m).length;
    if (n) out.push(`  ${String(n).padStart(3)}  ${IN_PAROLE[m]}`);
  }
  return out.join("\n");
}

if (import.meta.main) {
  const chiesto = process.argv.slice(2);
  if (chiesto.some((a) => !/^\d{4}-\d{2}-\d{2}$/.test(a))) {
    console.error("Uso: bun ricerca/slancio-persi.ts [AAAA-MM-GG]");
    process.exit(1);
  }
  const regole = caricaRegole();
  const cartella = dirEventi(ambienteDi("replay", "automatica"));
  let giorni = chiesto;
  if (!giorni.length)
    try {
      giorni = [...new Set(readdirSync(cartella).map((f) => /\d{4}-\d{2}-\d{2}/.exec(f)?.[0]).filter((g): g is string => !!g))].sort().slice(-20);
    } catch {}
  const letti = giorni.map((giorno) => ({ giorno, eventi: leggiEventi(cartella, giorno) }));
  // dal primo giorno con un segnale di Slancio in poi: un giorno senza segnali può averli persi tutti
  const primo = letti.findIndex((x) => conSlancio(x.eventi));
  const visti = (primo < 0 ? [] : letti.slice(primo))
    .map(({ giorno, eventi }) => ({ giorno, scelti: persi(eventi, (t) => barreDi({ casa: casaDesk(), barre: dirBarre() }, t, [giorno], regole.orari.fuso), regole.titoli, regole.orari, giorno) }))
    .filter((x) => x.scelti.length);
  if (!visti.length) console.log("Nel registro della prova di Milano non trovo segnali di Slancio in questi giorni.");
  else console.log(testo(visti, true));
}
