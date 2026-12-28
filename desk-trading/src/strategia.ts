// Cambiare le regole dal sito: le stesse scelte di «bun ricerca/metti.ts» (un ingresso, un'uscita e un modo dal menu
// dello studio), niente da scrivere a mano e nessun consiglio. Cambia solo la parte «Regole d'ingresso e d'uscita» del
// file delle regole: titoli, limiti e orari restano quelli che ci sono, salvo i tre limiti del profilo Slancio. Prima si salva una copia.
//
// Il desk legge le regole quando parte: il cambio si mette solo fuori dall'orario del desk (prima dell'apertura, dopo la
// pagella, o nei giorni di borsa chiusa), e poi la prova si riavvia. Se lo chiedi a borsa aperta resta in attesa fino
// alla sera, e fino ad allora lo puoi annullare.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { INGRESSI_MENU, testoRegole, USCITE_MENU } from "../ricerca/candidate.ts";
import { leggiRegole, type Regole } from "./regole.ts";
import { borsaChiusa } from "./calendario.ts";
import { giornoLocale, minutiLocali } from "./orologio.ts";
import { daTenereSveglio } from "./sveglio.ts";
import { DINAMICA, DINAMICA_IDEA, DINAMICA_INGRESSO, DINAMICA_OPERAZIONI, DINAMICA_PESO, DINAMICA_POSTI, DINAMICA_SCELTA, DINAMICA_USCITA, DINAMICA_USCITA_IDEA, usaDinamica } from "./dinamica.ts";
import { borsaSlancio, SLANCIO, SLANCIO_SCELTA, SLANCIO_IDEA, SLANCIO_IMPORTO, SLANCIO_INGRESSO, SLANCIO_POSTI, usaSlancio } from "./slancio.ts";
const slancioScelto = (s: Partial<Scelta>) => s.ingresso === SLANCIO && s.uscita === "S" && s.modo === "insieme";
const slancioBlocchi = () => testoRegole(SLANCIO_INGRESSO, USCITE_MENU.find(u => u.codice === "S")!, "insieme");

const dinamicaScelta = (s: Partial<Scelta>) => s.ingresso === DINAMICA && s.uscita === DINAMICA_SCELTA.uscita && s.modo === "insieme";
const dinamicaBlocchi = () => testoRegole(DINAMICA_INGRESSO, DINAMICA_USCITA, "insieme");
/** Le due strategie che si portano dietro i loro limiti, solo per Milano e la Germania. */
const specialeScelta = (s: Partial<Scelta>) => slancioScelto(s) || dinamicaScelta(s);

const limitiSlancio = (testo: string) => conLimiti(testo, String(SLANCIO_IMPORTO).replace(".", ","), SLANCIO_POSTI, SLANCIO_POSTI);
const limitiDinamica = (testo: string) => conLimiti(testo, DINAMICA_PESO, DINAMICA_POSTI, DINAMICA_OPERAZIONI);
function conLimiti(testo: string, peso: string, posti: number, operazioni: number): string {
  const campi = new Map([
    ["peso massimo posizione", peso],
    ["posizioni aperte", String(posti)],
    ["operazioni al giorno", String(operazioni)],
  ]);
  let limiti = false;
  const righe = testo.split("\n").map(r => {
    if (/^##\s/.test(r)) limiti = /^##\s+Limiti\b/i.test(r);
    if (!limiti) return r;
    const m = /^(\s*[-*•]?\s*)([^:]+):.*$/.exec(r);
    if (!m) return r;
    const valore = campi.get(m[2]!.trim().toLowerCase());
    return valore === undefined ? r : m[1] + m[2] + ": " + valore;
  });
  return righe.join("\n");
}

export type Modo = "long" | "short" | "insieme";
export const MODI: Modo[] = ["long", "short", "insieme"];

export interface Scelta {
  ingresso: string;
  uscita: string;
  modo: Modo;
}

/** «copia»: rimettere una delle copie salvate, col suo nome (l'ora in cui è stata salvata, senza «.md»). */
export type Cambio = ({ tipo: "scelta" } & Scelta) | { tipo: "indietro" } | { tipo: "copia"; nome: string };

/** Il menu del sito: le stesse voci di metti.ts, con le loro parole. */
export const MENU = {
  ingressi: INGRESSI_MENU.map(({ nome, idea }) => ({ nome, idea })),
  uscite: USCITE_MENU.map(({ codice, nome }) => ({ codice, nome })),
  slancio: { ...SLANCIO_SCELTA, idea: SLANCIO_IDEA },
  dinamica: { ...DINAMICA_SCELTA, idea: DINAMICA_IDEA, uscitaIdea: DINAMICA_USCITA_IDEA },
};

export const modoInParole = (m: Modo) => (m === "insieme" ? "long e short insieme" : m === "long" ? "solo long" : "solo short");

/** Una scelta in parole, come la scrive metti.ts. */
export function inParole(s: Scelta): string {
  if (slancioScelto(s)) return SLANCIO_IDEA + "; uscita: obiettivo 1%, stop 1%, fuori dopo 60 minuti; long e short insieme";
  if (dinamicaScelta(s)) return `${DINAMICA_IDEA} Uscita: ${DINAMICA_USCITA_IDEA}; long e short insieme`;
  const ingresso = INGRESSI_MENU.find((i) => i.nome === s.ingresso);
  const uscita = USCITE_MENU.find((u) => u.codice === s.uscita);
  return `${ingresso?.idea ?? s.ingresso}; uscita: ${uscita?.nome ?? s.uscita}; ${modoInParole(s.modo)}`;
}

export function sceltaValida(s: Partial<Scelta>): s is Scelta {
  return specialeScelta(s) || INGRESSI_MENU.some((i) => i.nome === s.ingresso) && USCITE_MENU.some((u) => u.codice === s.uscita) && MODI.includes(s.modo as Modo);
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

/** Il nome di una copia è l'ora in cui è stata salvata: «2026-12-13T21-05-00-000Z». */
export const NOME_COPIA = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/;

/** Quando è stata salvata una copia (cioè fino a quando sono valse quelle regole); null se il nome non è di una copia. */
export function quandoCopia(nome: string): number | null {
  const m = NOME_COPIA.exec(nome);
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`) : null;
}

/** Salva quel testo tra le copie, con l'ora come nome: due nello stesso millesimo non si coprono, la seconda va un millesimo dopo. */
function salvaCopia(casa: string, testo: string, adesso: Date): string {
  mkdirSync(cartellaCopie(casa), { recursive: true });
  let t = adesso.getTime();
  const nome = (ms: number) => join(cartellaCopie(casa), `${new Date(ms).toISOString().replace(/[:.]/g, "-")}.md`);
  while (existsSync(nome(t))) t++;
  writeFileSync(nome(t), testo);
  return nome(t);
}

/** Mette la scelta nel file delle regole, dopo averne salvato una copia. Se il desk non le capisce non scrive niente. */
export function metti(file: string, casa: string, s: Scelta, adesso = new Date()): { copia: string; lette: Regole; blocchi: string } {
  const speciale = specialeScelta(s);
  const nome = dinamicaScelta(s) ? "La Dinamica" : "Slancio";
  const ingresso = INGRESSI_MENU.find((i) => i.nome === s.ingresso);
  const uscita = USCITE_MENU.find((u) => u.codice === s.uscita);
  if (!sceltaValida(s)) throw new Error("Questa scelta non è nel menu: non cambio niente.");
  const prima = readFileSync(file, "utf8");
  if (speciale) {
    const vecchie = leggiRegole(prima);
    if (!borsaSlancio(vecchie.orari.borsa) || vecchie.limiti.capitale !== 3000 || vecchie.orari.apertura !== 540 || vecchie.orari.chiusura !== 1035)
      throw new Error(`${nome} è solo per Milano e la Germania, capitale 3000, orari 09:00–17:15.`);
    if (daTenereSveglio(adesso, vecchie, false)) throw new Error(`${nome} si mette solo a desk fuori orario.`);
  }
  const blocchi = dinamicaScelta(s) ? dinamicaBlocchi() : speciale ? slancioBlocchi() : testoRegole(ingresso!, uscita!, s.modo);
  const regoleNuove = conRegole(prima, blocchi);
  const dopo = dinamicaScelta(s) ? limitiDinamica(regoleNuove) : speciale ? limitiSlancio(regoleNuove) : regoleNuove;
  const lette = leggiRegole(dopo);
  if (speciale && !(dinamicaScelta(s) ? usaDinamica(lette) && limitiDinamicaValidi(lette) : usaSlancio(lette) && limitiSlancioValidi(lette))) throw new Error(`Non posso impostare i limiti: ${nome} non si mette.`);
  const copia = salvaCopia(casa, prima, adesso);
  scriviAccanto(file, dopo);
  return { copia, lette, blocchi };
}

/** Mette, cambia o toglie (null) il traguardo del giorno. Il resto del file non si tocca; prima si salva una copia. */
export function mettiTraguardo(file: string, casa: string, valore: string | null, adesso = new Date()): { copia: string; lette: Regole } {
  const prima = readFileSync(file, "utf8");
  const righe = prima.split("\n").filter((r) => !/^\s*[-*•]?\s*traguardo giorno\s*:/i.test(r));
  if (valore !== null) {
    const da = righe.findIndex((r) => /^##\s+Limiti\b/i.test(r));
    if (da < 0) throw new Error("Nel file delle regole non trovo il titolo «## Limiti».");
    let a = righe.findIndex((r, i) => i > da && /^##\s/.test(r));
    if (a < 0) a = righe.length;
    while (a > da + 1 && !righe[a - 1]!.trim()) a--;
    righe.splice(a, 0, `- traguardo giorno: ${valore}`);
  }
  const dopo = righe.join("\n");
  const lette = leggiRegole(dopo);
  const copia = salvaCopia(casa, prima, adesso);
  scriviAccanto(file, dopo);
  return { copia, lette };
}

/**
 * Rimette una copia scelta, intera: anche titoli, limiti e orari sono quelli che c'erano allora. Prima salva una copia
 * delle regole di adesso, così si può tornare indietro anche da qui. Se il desk non capisce la copia non scrive niente.
 */
export function rimettiCopia(file: string, casa: string, nome: string, adesso = new Date()): { copia: string | null; lette: Regole } {
  if (!NOME_COPIA.test(nome) || !copieDi(casa).includes(`${nome}.md`)) throw new Error("Questa copia non c'è: non cambio niente.");
  const testo = readFileSync(join(cartellaCopie(casa), `${nome}.md`), "utf8");
  const lette = leggiRegole(testo);
  const prima = readFileSync(file, "utf8");
  if (prima === testo) return { copia: null, lette };
  const copia = salvaCopia(casa, prima, adesso);
  scriviAccanto(file, testo);
  return { copia, lette };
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

const limitiSlancioValidi = (r: Regole) => r.limiti.capitale === 3000 && r.orari.apertura === 540 && r.orari.chiusura === 1035 &&
  r.limiti.posizioniAperte === SLANCIO_POSTI && r.limiti.operazioniGiorno === SLANCIO_POSTI &&
  !r.limiti.pesoPosizione.percento && r.limiti.pesoPosizione.valore === SLANCIO_IMPORTO;

const limitiDinamicaValidi = (r: Regole) => r.limiti.posizioniAperte === DINAMICA_POSTI && r.limiti.operazioniGiorno === DINAMICA_OPERAZIONI && r.limiti.pesoPosizione.percento && r.limiti.pesoPosizione.valore === 0.1;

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
  if (usaSlancio(lette) && limitiSlancioValidi(lette) && impronta(leggiRegole(conRegole(testo, slancioBlocchi()))) === adesso) return { ...SLANCIO_SCELTA };
  if (usaDinamica(lette) && limitiDinamicaValidi(lette) && impronta(leggiRegole(conRegole(testo, dinamicaBlocchi()))) === adesso) return { ...DINAMICA_SCELTA };
  // I nomi come sono scritti nel file: il desk li ripulisce («segue-1.5» diventa «segue-1-5»), il menu no.
  const nomi = new Set([...testo.matchAll(/^###\s+(\S+?)-(?:long|short)\s*$/gm)].map((m) => m[1]));
  for (const ingresso of INGRESSI_MENU.filter((i) => nomi.has(i.nome))) {
    for (const modo of MODI) {
      for (const uscita of USCITE_MENU) {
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
  /** le ultime copie salvate, dalla più recente: ognuna dice fino a quando sono valse quelle regole */
  copie?: CopiaSito[];
}

export interface CopiaSito {
  nome: string;
  quando: number;
  scelta: Scelta | null;
  nomi: string[];
}

/** Quante copie si possono scegliere dal sito: le più recenti. */
export const COPIE_SUL_SITO = 12;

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
  /** le copie non cambiano più: lette una volta sola */
  private copieLette = new Map<string, CopiaSito>();

  constructor(private o: OpzioniCambi) {}

  private desk = (id: string) => this.o.desk.find((d) => d.id === id) ?? null;

  private tutti(): Record<string, CambioInAttesa> {
    try {
      const letti = JSON.parse(readFileSync(this.o.file, "utf8")) as Record<string, CambioInAttesa>;
      const buoni: Record<string, CambioInAttesa> = {};
      for (const [id, c] of Object.entries(letti)) {
        if (!this.desk(id) || typeof c?.chiesta !== "number") continue;
        if (c.tipo === "indietro" || (c.tipo === "scelta" && sceltaValida(c)) || (c.tipo === "copia" && typeof c.nome === "string" && NOME_COPIA.test(c.nome))) buoni[id] = c;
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
    const copie = copieDi(d.casa);
    return { ...letto.stato, inAttesa: this.inAttesa(id), indietro: copie.length > 0, copie: this.copie(d, copie) };
  }

  /** Le ultime copie, dalla più recente, con la strategia che c'era dentro. */
  private copie(d: DeskRegole, nomi: string[]): CopiaSito[] {
    return nomi
      .map((f) => f.replace(/\.md$/, ""))
      .filter((nome) => NOME_COPIA.test(nome))
      .slice(-COPIE_SUL_SITO)
      .reverse()
      .map((nome) => {
        const chiave = `${d.casa}/${nome}`;
        let c = this.copieLette.get(chiave);
        if (!c) {
          let testo = "";
          try {
            testo = readFileSync(join(cartellaCopie(d.casa), `${nome}.md`), "utf8");
          } catch {
            testo = "";
          }
          let nomiRegole: string[] = [];
          try {
            nomiRegole = leggiRegole(testo).regole.map((r) => r.nome);
          } catch {
            nomiRegole = [];
          }
          c = { nome, quando: quandoCopia(nome)!, scelta: testo ? sceltaDi(testo) : null, nomi: nomiRegole };
          this.copieLette.set(chiave, c);
        }
        return c;
      });
  }

  /** Dal sito: un cambio da mettere appena si può. Il testo è la risposta da mandare su Telegram. */
  chiedi(id: string, cambio: Cambio): string {
    const d = this.desk(id);
    if (!d) return "Questo desk non lo conosco: non cambio niente.";
    if (cambio.tipo === "scelta" && (!sceltaValida(cambio) || (specialeScelta(cambio) && id !== "milano" && id !== "germania"))) return "Questa scelta non è nel menu: non cambio niente.";
    if (cambio.tipo === "indietro" && !copieDi(d.casa).length) return `Di ${d.nome} non c'è nessuna copia delle regole di prima: non ho niente da rimettere.`;
    if (cambio.tipo === "copia" && (!NOME_COPIA.test(cambio.nome) || !copieDi(d.casa).includes(`${cambio.nome}.md`))) return `Di ${d.nome} questa copia delle regole non c'è (forse è stata tolta): non cambio niente.`;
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
    const cosa = cambio.tipo === "scelta" ? `regole nuove: ${inParole(cambio)}.` : cambio.tipo === "copia" ? `rimettere le regole salvate ${this.quando(cambio.nome)}${this.sceltaCopia(d, cambio.nome)}.` : "rimettere le regole di prima.";
    if (this.siPuo(d).si) return [`📝 ${d.nome}, ${cosa}`, ...this.applica(id)].join("\n");
    return `📝 ${d.nome}, ${cosa}\nIl desk adesso è al lavoro: le metto quando ha finito la giornata, e poi riavvio la prova. Fino ad allora puoi annullare dal sito.`;
  }

  /** «il 13/12 alle 21:05» nell'ora del PC */
  private quando(nome: string): string {
    const t = new Date(quandoCopia(nome) ?? 0);
    const due = (x: number) => String(x).padStart(2, "0");
    return `${t.getDate() === 8 || t.getDate() === 11 ? "l'" : "il "}${due(t.getDate())}/${due(t.getMonth() + 1)} alle ${due(t.getHours())}:${due(t.getMinutes())}`;
  }

  private sceltaCopia(d: DeskRegole, nome: string): string {
    const c = this.copie(d, [`${nome}.md`])[0];
    return c?.scelta ? ` (${inParole(c.scelta)})` : c?.nomi.length ? ` (regole scritte a mano: ${c.nomi.join(", ")})` : "";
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
          testi.push(`✅ ${d.nome}: regole cambiate (${lette.regole.map((r) => r.nome).join(", ")}). ${slancioScelto(c) ? "7 posizioni e massimo 7 ingressi, 427,71 € per titolo; le regole e i limiti di prima sono salvati." : dinamicaScelta(c) ? "4 posizioni, 10% del capitale l'una; le regole e i limiti di prima sono salvati." : "Titoli, limiti e orari sono quelli di prima; le regole di prima sono salvate."} ${this.o.riavvia(d)}`);
        } else if (c.tipo === "copia") {
          const { copia } = rimettiCopia(d.regole, d.casa, c.nome, new Date(this.o.adesso()));
          testi.push(
            copia === null
              ? `${d.nome}: le regole salvate ${this.quando(c.nome)} sono già quelle di adesso: non cambio niente.`
              : `↩️ ${d.nome}: rimesse le regole salvate ${this.quando(c.nome)}${this.sceltaCopia(d, c.nome)}. Quelle di prima sono salvate. ${this.o.riavvia(d)}`,
          );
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

// ───────────────────────────── la strategia di ogni giorno

/** Che strategia c'era un giorno: la voce del menu (null se scritta a mano) e i nomi delle regole. */
export interface StrategiaGiorno {
  scelta: Scelta | null;
  nomi: string[];
}

/** «segue-1.5 · D · long e short», oppure i nomi delle regole scritte a mano. */
export function etichettaStrategia(s: StrategiaGiorno): string {
  if (s.scelta) return `${s.scelta.ingresso} · ${s.scelta.uscita} · ${s.scelta.modo === "insieme" ? "long e short" : `solo ${s.scelta.modo}`}`;
  return s.nomi.length ? `a mano: ${s.nomi.join(", ")}` : "—";
}

/**
 * I desk che adesso sono nell'orario di lavoro (dall'apertura alla chiusura di REGOLE.md, in un giorno di borsa aperta)
 * col loro giorno. Le regole si cambiano solo fuori da quell'orario: quelle di adesso sono le regole del giorno.
 */
export function alLavoro(desk: DeskRegole[], adesso: number): { d: DeskRegole; giorno: string }[] {
  const fuori: { d: DeskRegole; giorno: string }[] = [];
  for (const d of desk) {
    let regole: Regole;
    try {
      regole = leggiRegole(readFileSync(d.regole, "utf8"));
    } catch {
      continue;
    }
    const { fuso, borsa, apertura, chiusura } = regole.orari;
    const giorno = giornoLocale(adesso, fuso);
    const m = minutiLocali(adesso, fuso);
    if (!borsaChiusa(giorno, borsa) && m >= apertura && m < chiusura) fuori.push({ d, giorno });
  }
  return fuori;
}

/**
 * Il registro della strategia di ogni giorno: il sito ci scrive, nell'orario del desk, quella che c'è. Un giorno si
 * scrive una volta sola. Serve alla tabella delle giornate e al report di fine giornata.
 */
export class RegistroStrategie {
  constructor(private file: string) {}

  leggi(): Record<string, Record<string, StrategiaGiorno>> {
    try {
      const x = JSON.parse(readFileSync(this.file, "utf8")) as unknown;
      return x && typeof x === "object" ? (x as Record<string, Record<string, StrategiaGiorno>>) : {};
    } catch {
      return {};
    }
  }

  di(desk: string, giorno: string): StrategiaGiorno | undefined {
    const s = this.leggi()[desk]?.[giorno];
    return s && Array.isArray(s.nomi) && (s.scelta === null || sceltaValida(s.scelta)) ? s : undefined;
  }

  /** true se l'ha scritta adesso */
  segna(desk: string, giorno: string, s: StrategiaGiorno): boolean {
    const tutto = this.leggi();
    if (tutto[desk]?.[giorno]) return false;
    tutto[desk] = { ...(tutto[desk] ?? {}), [giorno]: { scelta: s.scelta ? { ingresso: s.scelta.ingresso, uscita: s.scelta.uscita, modo: s.scelta.modo } : null, nomi: s.nomi } };
    scriviAccanto(this.file, JSON.stringify(tutto));
    return true;
  }
}
