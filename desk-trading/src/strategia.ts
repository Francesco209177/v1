// Cambiare le regole dal sito: le stesse scelte di «bun ricerca/metti.ts» (un ingresso, un'uscita e un modo dal menu
// dello studio), niente da scrivere a mano e nessun consiglio. Cambia solo la parte «Regole d'ingresso e d'uscita» del
// file delle regole: titoli, limiti e orari restano quelli che ci sono, e prima si salva una copia.
//
// Il desk legge le regole quando parte: il cambio si mette solo fuori dall'orario del desk (prima dell'apertura, dopo la
// pagella, o nei giorni di borsa chiusa), e poi la prova si riavvia. Se lo chiedi a borsa aperta resta in attesa fino
// alla sera, e fino ad allora lo puoi annullare.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { INGRESSI, testoRegole, USCITE } from "../ricerca/candidate.ts";
import { leggiRegole, type Regole } from "./regole.ts";
import { daTenereSveglio } from "./sveglio.ts";

export type Modo = "long" | "short" | "insieme";
export const MODI: Modo[] = ["long", "short", "insieme"];

export interface Scelta {
  ingresso: string;
  uscita: string;
  modo: Modo;
}

export type Cambio = ({ tipo: "scelta" } & Scelta) | { tipo: "indietro" };

/** Il menu del sito: le stesse voci di metti.ts, con le loro parole. */
export const MENU = {
  ingressi: INGRESSI.map(({ nome, idea }) => ({ nome, idea })),
  uscite: USCITE.map(({ codice, nome }) => ({ codice, nome })),
};

export const modoInParole = (m: Modo) => (m === "insieme" ? "long e short insieme" : m === "long" ? "solo long" : "solo short");

/** Una scelta in parole, come la scrive metti.ts. */
export function inParole(s: Scelta): string {
  const ingresso = INGRESSI.find((i) => i.nome === s.ingresso);
  const uscita = USCITE.find((u) => u.codice === s.uscita);
  return `${ingresso?.idea ?? s.ingresso}; uscita: ${uscita?.nome ?? s.uscita}; ${modoInParole(s.modo)}`;
}

export function sceltaValida(s: Partial<Scelta>): s is Scelta {
  return INGRESSI.some((i) => i.nome === s.ingresso) && USCITE.some((u) => u.codice === s.uscita) && MODI.includes(s.modo as Modo);
}

/** Il file delle regole con la sola parte delle regole d'ingresso e d'uscita cambiata. */
export function conRegole(testo: string, blocchi: string): string {
  const righe = testo.split("\n");
  const da = righe.findIndex((r) => /^##\s+Regole/i.test(r));
  if (da < 0) throw new Error("Nel file delle regole non trovo il titolo «## Regole d'ingresso e d'uscita».");
  let a = righe.findIndex((r, i) => i > da && /^##\s/.test(r));
  if (a < 0) a = righe.length;
  return [...righe.slice(0, da + 1), "", blocchi, "", ...righe.slice(a)].join("\n");
}

/** Dove stanno le copie delle regole di prima: accanto al desk, come fa metti.ts. */
export const cartellaCopie = (casa: string) => join(casa, "regole-di-prima");

export const copieDi = (casa: string): string[] => (existsSync(cartellaCopie(casa)) ? readdirSync(cartellaCopie(casa)).filter((f) => f.endsWith(".md")).sort() : []);

/** Mette la scelta nel file delle regole, dopo averne salvato una copia. Se il desk non le capisce non scrive niente. */
export function metti(file: string, casa: string, s: Scelta, adesso = new Date()): { copia: string; lette: Regole; blocchi: string } {
  const ingresso = INGRESSI.find((i) => i.nome === s.ingresso);
  const uscita = USCITE.find((u) => u.codice === s.uscita);
  if (!ingresso || !uscita || !MODI.includes(s.modo)) throw new Error("Questa scelta non è nel menu: non cambio niente.");
  const prima = readFileSync(file, "utf8");
  const blocchi = testoRegole(ingresso, uscita, s.modo);
  const dopo = conRegole(prima, blocchi);
  const lette = leggiRegole(dopo);
  mkdirSync(cartellaCopie(casa), { recursive: true });
  // Le copie si mettono in ordine col nome: due nello stesso millesimo non si coprono, la seconda va un millesimo dopo.
  let t = adesso.getTime();
  const nome = (ms: number) => join(cartellaCopie(casa), `${new Date(ms).toISOString().replace(/[:.]/g, "-")}.md`);
  while (existsSync(nome(t))) t++;
  const copia = nome(t);
  writeFileSync(copia, prima);
  scriviAccanto(file, dopo);
  return { copia, lette, blocchi };
}

/** Rimette l'ultima copia salvata, come «metti.ts indietro». */
export function rimettiPrima(file: string, casa: string): string {
  const copie = copieDi(casa);
  if (!copie.length) throw new Error("Non c'è nessuna copia delle regole di prima: non ho niente da rimettere.");
  copyFileSync(join(cartellaCopie(casa), copie.at(-1)!), `${file}.tmp`);
  renameSync(`${file}.tmp`, file);
  return copie.at(-1)!;
}

function scriviAccanto(file: string, testo: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const accanto = `${file}.${process.pid}.tmp`;
  writeFileSync(accanto, testo);
  renameSync(accanto, file);
}

const impronta = (r: Regole) => JSON.stringify(r.regole.map((x) => [x.nome, x.verso, x.testo]));

/** Quale voce del menu c'è adesso nel file delle regole; null se le regole sono altre (scritte a mano, o di prima). */
export function sceltaDi(testo: string): Scelta | null {
  let lette: Regole;
  try {
    lette = leggiRegole(testo);
  } catch {
    return null;
  }
  const adesso = impronta(lette);
  // I nomi come sono scritti nel file: il desk li ripulisce («segue-1.5» diventa «segue-1-5»), il menu no.
  const nomi = new Set([...testo.matchAll(/^###\s+(\S+?)-(?:long|short)\s*$/gm)].map((m) => m[1]));
  for (const ingresso of INGRESSI.filter((i) => nomi.has(i.nome))) {
    for (const modo of MODI) {
      for (const uscita of USCITE) {
        try {
          if (impronta(leggiRegole(conRegole(testo, testoRegole(ingresso, uscita, modo)))) === adesso) return { ingresso: ingresso.nome, uscita: uscita.codice, modo };
        } catch {
          // questa combinazione il desk non la legge: non è quella
        }
      }
    }
  }
  return null;
}

// ───────────────────────────── i cambi chiesti dal sito

export interface DeskRegole {
  id: string;
  nome: string;
  /** ~/.desk-trading o ~/.desk-trading-nasdaq: lì stanno le copie delle regole di prima */
  casa: string;
  /** il file delle regole */
  regole: string;
}

export type CambioInAttesa = Cambio & { chiesta: number };

/** Quello che il sito mostra della strategia di un desk. */
export interface StrategiaSito {
  /** la voce del menu che c'è adesso; null se le regole nel file non sono una del menu */
  attuale: Scelta | null;
  /** i nomi delle regole che ci sono adesso nel file */
  nomi: string[];
  /** il file delle regole non si legge */
  errore: string | null;
  inAttesa: CambioInAttesa | null;
  /** c'è una copia delle regole di prima da rimettere */
  indietro: boolean;
}

export interface OpzioniCambi {
  desk: DeskRegole[];
  /** dove resta il cambio chiesto finché non si può mettere */
  file: string;
  adesso: () => number;
  /** riavvia la prova del desk, se gira come servizio; il testo dice com'è andata */
  riavvia: (d: DeskRegole) => string;
}

export class CambiRegole {
  /** l'ultima lettura di ogni file delle regole: la scelta si cerca solo quando il file cambia */
  private letti = new Map<string, { testo: string; stato: Pick<StrategiaSito, "attuale" | "nomi" | "errore"> }>();

  constructor(private o: OpzioniCambi) {}

  private desk = (id: string) => this.o.desk.find((d) => d.id === id) ?? null;

  private tutti(): Record<string, CambioInAttesa> {
    try {
      const letti = JSON.parse(readFileSync(this.o.file, "utf8")) as Record<string, CambioInAttesa>;
      const buoni: Record<string, CambioInAttesa> = {};
      for (const [id, c] of Object.entries(letti)) {
        if (!this.desk(id) || typeof c?.chiesta !== "number") continue;
        if (c.tipo === "indietro" || (c.tipo === "scelta" && sceltaValida(c))) buoni[id] = c;
      }
      return buoni;
    } catch {
      return {};
    }
  }

  private salva(tutti: Record<string, CambioInAttesa>): void {
    if (!Object.keys(tutti).length) {
      rmSync(this.o.file, { force: true });
      return;
    }
    scriviAccanto(this.o.file, JSON.stringify(tutti));
  }

  inAttesa(id: string): CambioInAttesa | null {
    return this.tutti()[id] ?? null;
  }

  /** Fuori dall'orario del desk: prima dell'apertura, dopo la coda della chiusura, o nei giorni di borsa chiusa. */
  private siPuo(d: DeskRegole): { si: boolean; regole: Regole | null } {
    try {
      const regole = leggiRegole(readFileSync(d.regole, "utf8"));
      return { si: !daTenereSveglio(new Date(this.o.adesso()), regole, false), regole };
    } catch {
      // Un file che il desk non legge non tiene acceso nessuno: si può rimettere a posto subito.
      return { si: true, regole: null };
    }
  }

  stato(id: string): StrategiaSito | null {
    const d = this.desk(id);
    if (!d) return null;
    let testo = "";
    try {
      testo = readFileSync(d.regole, "utf8");
    } catch {
      testo = "";
    }
    let letto = this.letti.get(id);
    if (!letto || letto.testo !== testo) {
      let stato: Pick<StrategiaSito, "attuale" | "nomi" | "errore">;
      if (!testo) stato = { attuale: null, nomi: [], errore: "il file delle regole non c'è" };
      else {
        try {
          stato = { attuale: sceltaDi(testo), nomi: leggiRegole(testo).regole.map((r) => r.nome), errore: null };
        } catch (e) {
          stato = { attuale: null, nomi: [], errore: String((e as Error).message).split("\n")[0]! };
        }
      }
      letto = { testo, stato };
      this.letti.set(id, letto);
    }
    return { ...letto.stato, inAttesa: this.inAttesa(id), indietro: copieDi(d.casa).length > 0 };
  }

  /** Dal sito: un cambio da mettere appena si può. Il testo è la risposta da mandare su Telegram. */
  chiedi(id: string, cambio: Cambio): string {
    const d = this.desk(id);
    if (!d) return "Questo desk non lo conosco: non cambio niente.";
    if (cambio.tipo === "scelta" && !sceltaValida(cambio)) return "Questa scelta non è nel menu: non cambio niente.";
    if (cambio.tipo === "indietro" && !copieDi(d.casa).length) return `Di ${d.nome} non c'è nessuna copia delle regole di prima: non ho niente da rimettere.`;
    if (cambio.tipo === "scelta") {
      const attuale = this.stato(id)?.attuale;
      if (attuale && attuale.ingresso === cambio.ingresso && attuale.uscita === cambio.uscita && attuale.modo === cambio.modo) {
        const tutti = this.tutti();
        const aspettava = tutti[id];
        delete tutti[id];
        this.salva(tutti);
        return `${d.nome} ha già queste regole: non cambio niente.${aspettava ? " Il cambio che aspettava l'ho tolto." : ""}`;
      }
    }
    const tutti = this.tutti();
    tutti[id] = { ...cambio, chiesta: this.o.adesso() };
    this.salva(tutti);
    const cosa = cambio.tipo === "scelta" ? `regole nuove: ${inParole(cambio)}.` : "rimettere le regole di prima.";
    if (this.siPuo(d).si) return [`📝 ${d.nome}, ${cosa}`, ...this.applica(id)].join("\n");
    return `📝 ${d.nome}, ${cosa}\nIl desk adesso è al lavoro: le metto quando ha finito la giornata, e poi riavvio la prova. Fino ad allora puoi annullare dal sito.`;
  }

  annulla(id: string): string {
    const d = this.desk(id);
    if (!d) return "Questo desk non lo conosco.";
    const tutti = this.tutti();
    if (!tutti[id]) return `Per ${d.nome} non c'era nessun cambio in attesa: le regole restano quelle di adesso.`;
    delete tutti[id];
    this.salva(tutti);
    return `↩️ Annullato: ${d.nome} tiene le regole di adesso.`;
  }

  /** Mette i cambi in attesa che adesso si possono mettere (o solo quello di un desk). I testi da mandare su Telegram. */
  applica(solo: string | null = null): string[] {
    const testi: string[] = [];
    const tutti = this.tutti();
    for (const [id, c] of Object.entries(tutti)) {
      if (solo !== null && id !== solo) continue;
      const d = this.desk(id)!;
      if (!this.siPuo(d).si) continue;
      delete tutti[id];
      this.salva(tutti);
      try {
        if (c.tipo === "scelta") {
          const { lette } = metti(d.regole, d.casa, c, new Date(this.o.adesso()));
          testi.push(`✅ ${d.nome}: regole cambiate (${lette.regole.map((r) => r.nome).join(", ")}). Titoli, limiti e orari sono quelli di prima; le regole di prima sono salvate. ${this.o.riavvia(d)}`);
        } else {
          rimettiPrima(d.regole, d.casa);
          const attuale = sceltaDi(readFileSync(d.regole, "utf8"));
          testi.push(`↩️ ${d.nome}: rimesse le regole di prima${attuale ? ` (${inParole(attuale)})` : ""}. ${this.o.riavvia(d)}`);
        }
      } catch (e) {
        testi.push(`⚠️ ${d.nome}: le regole non le ho cambiate (${e instanceof Error ? e.message.split("\n")[0] : "errore imprevisto"}). Restano quelle di prima.`);
      }
    }
    return testi;
  }
}
