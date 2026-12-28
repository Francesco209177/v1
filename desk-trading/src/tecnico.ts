// Il tecnico: ogni minuto controlla le regole di REGOLE.md sui prezzi. Non decide niente, segnala.
import { NUMERI, usaDinamica } from "./dinamica.ts";
import { type Contesto, leggiEspressione, Valutatore } from "./espressioni.ts";
import { giornoLocale } from "./orologio.ts";
import { chiuse, ferma, segnaSospette } from "./prezzi.ts";
import { movimentoSlancio, regolaSlancio, usaSlancio } from "./slancio.ts";
import type { Regola, Regole } from "./regole.ts";
import { type Barra, eShort, type Posizione, type Verso } from "./tipi.ts";

const MINUTO = 60_000;

export interface SegnaleIngresso {
  titolo: string;
  regola: string;
  /** c'è solo quando la regola è short: senza, il segnale è long */
  verso?: Verso;
  /** il minuto della barra che ha fatto scattare la regola */
  minuto: number;
  prezzo: number;
  stop: number | null;
  obiettivo: number | null;
  /** ordine dei titoli nella selezione unica Slancio, e nella Dinamica: chi si è mosso di più */
  priorita?: number;
}

export interface SegnaleUscita {
  titolo: string;
  regola: string;
  motivo: "stop" | "obiettivo" | "regola";
  minuto: number;
  prezzo: number;
}

export interface Esame {
  /** fermo e sospetto: su quel titolo, in questo minuto, non si decide niente */
  stato: "ok" | "vuoto" | "fermo" | "sospetto";
  ultima: Barra | null;
  prezzo: number | null;
  ingressi: SegnaleIngresso[];
  uscita: SegnaleUscita | null;
}

interface Vista {
  stato: Esame["stato"];
  ultima: Barra | null;
  ctx: Contesto | null;
}

/** Chi si è mosso di più: vale per tutte e due le regole della Dinamica. */
const MOSSA = leggiEspressione(`ampiezza(${NUMERI.minuti})`);

function guarda(grezze: Barra[], fuso: string, adesso: Date, posizione: Posizione | null, paniere?: Contesto["paniere"]): Vista {
  const barre = chiuse(grezze, adesso);
  const ultima = barre.at(-1) ?? null;
  if (!ultima) return { stato: "vuoto", ultima, ctx: null };
  if (ferma(barre, adesso)) return { stato: "fermo", ultima, ctx: null };
  const giorni = barre.map((b) => giornoLocale(b.t, fuso));
  const sospette = segnaSospette(barre, giorni);
  if (sospette.at(-1)) return { stato: "sospetto", ultima, ctx: null };
  // I minuti sospetti escono anche dalla storia, così non sporcano le medie dei minuti dopo.
  const ctx: Contesto = {
    barre: barre.filter((_, i) => !sospette[i]),
    giorni: giorni.filter((_, i) => !sospette[i]),
    posizione: posizione ? { prezzo: posizione.prezzoCarico, dalle: posizione.apertaAlle } : undefined,
    paniere,
  };
  return { stato: "ok", ultima, ctx };
}

function segnale(titolo: string, regola: Regola, v: Valutatore, i: number, ultima: Barra): SegnaleIngresso {
  return {
    titolo,
    regola: regola.nome,
    ...(regola.verso === "short" ? { verso: "short" as const } : {}),
    minuto: ultima.t,
    prezzo: ultima.c,
    stop: v.numero(regola.stop, i),
    obiettivo: regola.obiettivo ? v.numero(regola.obiettivo, i) : null,
  };
}

export function esamina(titolo: string, grezze: Barra[], regole: Regole, adesso: Date, posizione: Posizione | null, paniere?: Contesto["paniere"]): Esame {
  const { stato, ultima, ctx } = guarda(grezze, regole.orari.fuso, adesso, posizione, paniere);
  const esame: Esame = { stato, ultima, prezzo: null, ingressi: [], uscita: null };
  if (!ctx || !ultima) return esame;
  esame.prezzo = ultima.c;
  const v = new Valutatore(ctx);
  const i = ctx.barre.length - 1;

  if (posizione) {
    // Una barra finita prima dell'ingresso non può far uscire.
    if (ultima.t + MINUTO <= posizione.apertaAlle) return esame;
    const regola = regole.regole.find((r) => r.nome === posizione.regola);
    // Uno short perde quando il prezzo sale e guadagna quando scende: stop e obiettivo si guardano a rovescio.
    const short = eShort(posizione);
    const motivo =
      posizione.stop !== null && (short ? ultima.h >= posizione.stop : ultima.l <= posizione.stop)
        ? "stop"
        : posizione.obiettivo !== null && (short ? ultima.l <= posizione.obiettivo : ultima.h >= posizione.obiettivo)
          ? "obiettivo"
          : regola?.uscita && v.vero(regola.uscita, i)
            ? "regola"
            : null;
    if (motivo) esame.uscita = { titolo, regola: posizione.regola, motivo, minuto: ultima.t, prezzo: ultima.c };
    return esame;
  }

  for (const regola of regole.regole) {
    if (usaSlancio(regole)) {
      const m = movimentoSlancio(ctx.barre, i, regole.orari);
      if (m !== null && +adesso >= ultima.t + MINUTO && +adesso < ultima.t + 2 * MINUTO &&
          (regola.verso === "short" ? m <= -0.005 + 1e-12 : m >= 0.005 - 1e-12)) {
        esame.ingressi.push({ ...segnale(titolo, regola, v, i, ultima), priorita: Math.abs(m) });
      }
      continue;
    }
    if (usaDinamica(regole)) {
      // Vale finché resta vera: se il posto si libera dopo, o si è appena usciti, si può entrare ancora. Mai su un prezzo vecchio.
      if (+adesso < ultima.t + 3 * MINUTO && v.vero(regola.ingresso, i)) esame.ingressi.push({ ...segnale(titolo, regola, v, i, ultima), priorita: v.numero(MOSSA, i) ?? 0 });
      continue;
    }
    // Un segnale nasce nel minuto in cui la condizione diventa vera, non in tutti quelli in cui resta vera.
    if (v.vero(regola.ingresso, i) && !v.vero(regola.ingresso, i - 1)) esame.ingressi.push(segnale(titolo, regola, v, i, ultima));
  }
  return esame;
}

/** Per /riproponi: la regola vale sui prezzi di adesso? Qui conta che sia vera, non che lo sia appena diventata. */
export function valeAdesso(titolo: string, regola: Regola, grezze: Barra[], regole: Regole, adesso: Date): { stato: Esame["stato"]; segnale: SegnaleIngresso | null } {
  if (regolaSlancio(regola.nome)) return { stato: "ok", segnale: null }; // la selezione unica non si ripropone
  const { stato, ultima, ctx } = guarda(grezze, regole.orari.fuso, adesso, null);
  if (!ctx || !ultima) return { stato, segnale: null };
  const v = new Valutatore(ctx);
  const i = ctx.barre.length - 1;
  return { stato, segnale: v.vero(regola.ingresso, i) ? segnale(titolo, regola, v, i, ultima) : null };
}
