// La dimostrazione: il desk vero e il mio Telegram vero, ma prezzi e orario inventati e un portafoglio di prova.
// Serve a vedere come funziona prima di avere una fonte dei prezzi. bun run dimostrazione
import { rmSync } from "node:fs";
import { borsaChiusa } from "./calendario.ts";
import { Cervello, MotoreFinto } from "./cervello.ts";
import { Desk } from "./desk.ts";
import { PortafoglioSimulato } from "./esecutore.ts";
import { soldi } from "./messaggi.ts";
import { aggiungiGiorni, giornoLocale, hhmm, istante, oraLocale, type Orologio, OrologioSpostato } from "./orologio.ts";
import { calcolaPagella, type Pagella } from "./pagella.ts";
import { type Ambiente, ambienteDi, dirEventi, fileLucchetto, fileSimulato } from "./percorsi.ts";
import { chiuse, type FontePrezzi, segnaSospette } from "./prezzi.ts";
import { leggiEventi } from "./registro.ts";
import type { Regole } from "./regole.ts";
import { regoleOppureEsci } from "./replay.ts";
import { leggiSegreti } from "./segreti.ts";
import type { StatoDesk } from "./stato.ts";
import { esamina } from "./tecnico.ts";
import { type Segno, Telegram, type Trasporto, trasportoVero } from "./telegram.ts";
import { type Barra, centesimi, type Movimento, type Posizione } from "./tipi.ts";
import { prendiLucchetto } from "./vivo.ts";

const MINUTO = 60_000;
/** La prima riga di ogni messaggio della dimostrazione: nessuno deve poterla scambiare per il desk acceso sui prezzi veri. */
export const ETICHETTA = "🎭 DIMOSTRAZIONE · prezzi e orario inventati";
/** Le proposte della dimostrazione partono da qui (P-90001): un loro tasto toccato più tardi, a desk acceso, non trova niente da registrare. */
export const PRIMA_PROPOSTA = 90_000;
/** Prezzi di partenza tondi apposta: non somigliano a quelli di nessun titolo vero. */
const BASI = [10, 20, 5, 8, 15, 12, 25, 6];
/** I gradini in su che si provano per far scattare una regola d'ingresso: dal più piccolo, e mai tanto grandi da sembrare un minuto sbagliato. */
const GRADINI = [0.005, 0.01, 0.015, 0.02, 0.025];
/** Quanti minuti si aspetta una risposta prima di cominciare la storia del titolo dopo. */
const PAZIENZA_MIN = 3;
/** Dopo tanti minuti si salta comunque all'ora di chiusura. */
const MASSIMO_MIN = 20;
/** Dopo l'ora di chiusura si aspetta la pagella al massimo per tanti minuti. */
const DOPO_CHIUSURA_MIN = 12;

/** Mette l'etichetta in cima a ogni messaggio che parte, spostando i segni (i nomi di file) di quanto serve. */
export function conEtichetta(trasporto: Trasporto, etichetta = ETICHETTA): Trasporto {
  const sposta = etichetta.length + 1;
  return (metodo, p) => {
    if (metodo !== "sendMessage" || typeof p.text !== "string") return trasporto(metodo, p);
    const con: Record<string, unknown> = { ...p, text: `${etichetta}\n${p.text}` };
    if (Array.isArray(p.entities)) con.entities = (p.entities as Segno[]).map((e) => ({ ...e, offset: e.offset + sposta }));
    return trasporto(metodo, con);
  };
}

/** L'ultima seduta di borsa prima di quel giorno. */
export function sedutaPrima(giorno: string, regole: Regole): string {
  let g = aggiungiGiorni(giorno, -1);
  while (borsaChiusa(g, regole.orari.borsa)) g = aggiungiGiorni(g, -1);
  return g;
}

/** Il giorno finto: l'ultima seduta già finita, così non coincide mai con la giornata vera del desk. */
export const giornoDimostrazione = (regole: Regole, adesso: Date): string => sedutaPrima(giornoLocale(adesso, regole.orari.fuso), regole);

/** L'ora finta da cui si parte: a seduta ben avviata, lontano dalla chiusura e fuori dall'intervallo di metà seduta. */
export function inizioDimostrazione(regole: Regole, giorno: string): number {
  const { apertura, chiusura, intervallo, fuso } = regole.orari;
  let minuti = apertura + Math.min(60, Math.floor((chiusura - apertura) / 3));
  if (intervallo && minuti < intervallo.a && minuti + MASSIMO_MIN > intervallo.da) minuti = intervallo.a + 15;
  return +istante(giorno, minuti, fuso);
}

/** I prezzi inventati: ogni titolo fermo al suo prezzo tondo, due sedute di storia, poi quello che decide il regista. */
export class Copione implements FontePrezzi {
  nome = "prezzi inventati";
  private serie = new Map<string, Barra[]>();

  constructor(regole: Regole, giorno: string, inizio: number) {
    const { apertura, chiusura, fuso } = regole.orari;
    const ieri = sedutaPrima(giorno, regole);
    const sedute = [sedutaPrima(ieri, regole), ieri].map((g) => [+istante(g, apertura, fuso), +istante(g, chiusura, fuso)] as const);
    sedute.push([+istante(giorno, apertura, fuso), inizio]);
    regole.titoli.forEach((titolo, i) => {
      const base = BASI[i % BASI.length]!;
      const barre: Barra[] = [];
      for (const [da, a] of sedute) for (let t = da; t < a; t += MINUTO) barre.push({ t, o: base, h: base, l: base, c: base, v: 1000 });
      this.serie.set(titolo, barre);
    });
  }

  tutte(titolo: string): Barra[] {
    return this.serie.get(titolo) ?? [];
  }

  prezzo(titolo: string): number {
    return this.tutte(titolo).at(-1)?.c ?? 0;
  }

  aggiungi(titolo: string, t: number, c: number): void {
    this.tutte(titolo).push({ t, o: c, h: c, l: c, c, v: 1000 });
  }

  /** Il prezzo resta dov'è per tutti i minuti fino a quello che comincia a `fino`, compreso. */
  riempi(fino: number): void {
    for (const [titolo, barre] of this.serie) {
      for (let t = (barre.at(-1)?.t ?? fino) + MINUTO; t <= fino; t += MINUTO) this.aggiungi(titolo, t, this.prezzo(titolo));
    }
  }

  async barre(titolo: string, adesso: Date): Promise<Barra[]> {
    return [...chiuse(this.tutte(titolo), adesso)];
  }
}

type Ruolo = "sale" | "scende" | "resta";
const RUOLI: Ruolo[] = ["sale", "scende", "resta"];

interface Parte {
  titolo: string;
  ruolo: Ruolo;
  /** il minuto della dimostrazione in cui il titolo ha fatto il gradino d'ingresso */
  entrataAl: number | null;
}

export interface Passo {
  /** cosa dire a chi guarda, prima che il desk veda i prezzi di questo minuto */
  note: string[];
  /** true: il copione è finito, si salta all'ora di chiusura */
  chiusura: boolean;
}

/**
 * Il regista: una storia alla volta. Il primo titolo sale fino all'obiettivo, il secondo scende fino allo stop,
 * il terzo resta lì per provare «Lascia stare». I prezzi seguono quello che faccio io: l'obiettivo arriva dopo che ho comprato.
 */
export class Regista {
  readonly copione: Copione;
  private parti: Parte[];
  private corrente = 0;
  private giro = 0;
  private finito = false;

  constructor(
    private regole: Regole,
    giorno: string,
    inizio: number,
  ) {
    this.copione = new Copione(regole, giorno, inizio);
    this.parti = regole.titoli.slice(0, RUOLI.length).map((titolo, i) => ({ titolo, ruolo: RUOLI[i]!, entrataAl: null }));
  }

  private conCandidata(titolo: string, t: number, c: number): Barra[] {
    return [...this.copione.tutte(titolo).slice(-600), { t, o: c, h: c, l: c, c, v: 1000 }];
  }

  /** Il più piccolo gradino in su che, nel minuto che comincia a `t`, fa scattare una regola d'ingresso su quel titolo. */
  gradino(titolo: string, t: number): number | null {
    const ora = this.copione.prezzo(titolo);
    const scatta = (c: number): boolean => {
      const esame = esamina(titolo, this.conCandidata(titolo, t, c), this.regole, new Date(t + MINUTO), null);
      return esame.stato === "ok" && esame.ingressi.length > 0;
    };
    for (const g of GRADINI) {
      const c = centesimi(ora * (1 + g));
      // Deve scattare anche un centesimo più sotto: una soglia superata al pelo, a guardarla, non sembrerebbe superata.
      if (scatta(c) && scatta(centesimi(c - 0.01))) return c;
    }
    return null;
  }

  /** Avvicina il prezzo alla meta senza fare un minuto «sospetto», che il desk scarterebbe. */
  private verso(titolo: string, t: number, meta: number): number {
    const ora = this.copione.prezzo(titolo);
    const { fuso } = this.regole.orari;
    for (const quanto of [1, 0.75, 0.5, 0.25]) {
      const c = centesimi(ora + (meta - ora) * quanto);
      const barre = this.conCandidata(titolo, t, c).slice(-15);
      if (
        !segnaSospette(
          barre,
          barre.map((b) => giornoLocale(b.t, fuso)),
        ).at(-1)
      )
        return c;
    }
    return ora;
  }

  /** Il minuto che finisce a `t` si è chiuso: decide il prezzo di ogni titolo. */
  minuto(t: number, posizioni: Posizione[], stato: StatoDesk): Passo {
    const inizioBarra = t - MINUTO;
    if (this.finito) {
      this.copione.riempi(inizioBarra);
      return { note: [], chiusura: false };
    }
    this.giro++;
    const inSospeso = (titolo: string) => Object.values(stato.giri).some((g) => g.titolo === titolo && (g.stato === "in_attesa" || g.stato === "in_registrazione"));
    const meta = (p: Parte, pos: Posizione): number | null => {
      if (p.ruolo === "sale" && pos.obiettivo !== null) return Math.ceil(pos.obiettivo * 1.001 * 100) / 100;
      if (p.ruolo === "scende" && pos.stop !== null) return Math.floor(pos.stop * 0.999 * 100) / 100;
      return null;
    };
    const finita = (p: Parte): boolean => {
      if (p.entrataAl === null || inSospeso(p.titolo)) return false;
      const pos = posizioni.find((x) => x.titolo === p.titolo);
      if (!pos || meta(p, pos) === null) return true;
      // L'uscita che ho lasciato stare non si ripropone: quella storia è finita, la posizione si chiude a fine giornata.
      return stato.giornata.lasciate.includes(`${p.titolo}:${p.ruolo === "sale" ? "obiettivo" : "stop"}`);
    };
    while (this.corrente < this.parti.length) {
      const p = this.parti[this.corrente]!;
      if (p.entrataAl === null || !(finita(p) || this.giro - p.entrataAl >= PAZIENZA_MIN)) break;
      this.corrente++;
    }
    if ((this.corrente >= this.parti.length && this.parti.every(finita)) || this.giro >= MASSIMO_MIN) {
      this.finito = true;
      return { note: [], chiusura: true };
    }

    const note: string[] = [];
    for (const titolo of this.regole.titoli) {
      const p = this.parti.find((x) => x.titolo === titolo);
      const ora = this.copione.prezzo(titolo);
      const pos = posizioni.find((x) => x.titolo === titolo);
      let c = ora;
      if (p && p === this.parti[this.corrente] && p.entrataAl === null) {
        p.entrataAl = this.giro;
        const su = this.gradino(titolo, inizioBarra);
        if (su === null) note.push(`Su ${titolo} le regole di REGOLE.md non scattano coi prezzi inventati: passo oltre.`);
        else {
          c = su;
          note.push(ENTRATA[p.ruolo](titolo, soldi(c)));
        }
      } else if (p && pos && pos.apertaAlle <= inizioBarra) {
        // Il prezzo si muove solo nel minuto dopo l'acquisto: prima si vede la registrazione, poi succede qualcosa.
        const dove = meta(p, pos);
        if (dove !== null) {
          c = this.verso(titolo, inizioBarra, dove);
          const arrivato = p.ruolo === "sale" ? c >= dove : c <= dove;
          if (c !== ora) note.push(arrivato ? ARRIVO[p.ruolo as "sale" | "scende"](titolo, soldi(c)) : `${titolo} ${p.ruolo === "sale" ? "sale" : "scende"}: adesso è a ${soldi(c)}.`);
        }
      }
      this.copione.aggiungi(titolo, inizioBarra, c);
    }
    return { note, chiusura: false };
  }
}

const ENTRATA: Record<Ruolo, (titolo: string, prezzo: string) => string> = {
  sale: (t, p) => `Faccio salire ${t} a ${p}: la regola d'ingresso scatta e ti arriva una proposta di acquisto. Tocca ✅ Procedi.`,
  scende: (t, p) => `Adesso ${t} sale a ${p}: un'altra proposta di acquisto. Tocca ✅ Procedi anche qui: poi lo faccio scendere, per farti vedere lo stop.`,
  resta: (t, p) => `Ultima proposta di acquisto: ${t} a ${p}. Decidi tu: con ✅ Procedi lo compri e lo vedrai richiudere all'ora di chiusura; con ❌ Lascia stare non succede niente.`,
};

const ARRIVO: Record<"sale" | "scende", (titolo: string, prezzo: string) => string> = {
  sale: (t, p) => `${t} sale a ${p}: ha raggiunto l'obiettivo. Ti arriva la proposta di vendere in guadagno.`,
  scende: (t, p) => `${t} scende a ${p}: ha toccato lo stop. Ti arriva la proposta di vendere per fermare la perdita.`,
};

/** L'orologio della dimostrazione: si legge e si sposta (il salto all'ora di chiusura). */
export type OrologioMobile = Orologio & { imposta(t: Date | number): void };

export interface OpzioniDimostrazione {
  regole: Regole;
  /** la Bot API: quella vera, oppure il gemello finto nei test. L'etichetta la mette la dimostrazione. */
  trasporto: Trasporto;
  chat: string;
  /** mai quello del desk: la dimostrazione lo svuota a ogni partenza */
  ambiente: Ambiente;
  orologio: OrologioMobile;
  giorno: string;
  inizio: number;
  /** aspetta fino a quell'istante dell'orologio della dimostrazione, sentendo intanto Telegram */
  aspetta: (desk: Desk, finoA: number) => Promise<void>;
  /** si richiama a ogni minuto: quando dice false la dimostrazione si ferma */
  continua?: () => boolean;
  /** le righe per chi guarda il terminale */
  di?: (riga: string) => void;
}

export interface EsitoDimostrazione {
  giorno: string;
  /** false: interrotta, oppure la pagella non è arrivata in tempo */
  finita: boolean;
  minuti: number;
  movimenti: Movimento[];
  pagella: Pagella;
}

/** true se con queste regole il copione ha qualcosa da far vedere: un gradino in su fa scattare un ingresso. */
export function scatta(regole: Regole, giorno: string, inizio: number): boolean {
  const titolo = regole.titoli[0];
  return titolo !== undefined && new Regista(regole, giorno, inizio).gradino(titolo, inizio) !== null;
}

export async function dimostra(o: OpzioniDimostrazione): Promise<EsitoDimostrazione> {
  const { regole, ambiente, orologio, giorno } = o;
  const { orari } = regole;
  if (ambiente.ambito === "vivo") throw new Error("La dimostrazione non gira mai sul portafoglio del desk.");
  const di = o.di ?? (() => {});
  const continua = o.continua ?? (() => true);
  rmSync(ambiente.base, { recursive: true, force: true });
  orologio.imposta(o.inizio);

  const telegram = new Telegram(conEtichetta(o.trasporto), o.chat, orologio);
  const nota = async (testo: string): Promise<boolean> => {
    di(testo);
    return (await telegram.manda(`👉 ${testo}`)) !== null;
  };
  // Quello che è arrivato al bot prima d'ora (un vecchio /stop, un tasto di ieri) non riguarda la dimostrazione: si salta.
  let arretrati = 0;
  for (;;) {
    const lista = await telegram.aggiornamenti(arretrati, 0);
    if (lista === null) throw new Error(`Telegram non risponde (${telegram.ultimoErrore}): la dimostrazione non parte.`);
    if (lista.length === 0) break;
    arretrati = Math.max(arretrati, ...lista.map((a) => a.id));
  }

  const regista = new Regista(regole, giorno, o.inizio);
  const esecutore = new PortafoglioSimulato(fileSimulato(ambiente), regole.limiti.capitale, PRIMA_PROPOSTA);
  const motore = new MotoreFinto();
  motore.gestore = () => ({ decisione: "proponi", perche: "nella dimostrazione il parere è finto; nel desk acceso lo scrive Claude guardando il segnale", fiducia: "media" });
  const desk = new Desk({ regole, orologio, fonte: regista.copione, esecutore, cervello: new Cervello(motore.motore), telegram, ambiente, analista: false, diario: false });
  desk.stato.ultimoAggiornamento = arretrati;

  const consegnato = await nota(
    `Dimostrazione: il desk è quello vero, ma prezzi e orario li invento io e il portafoglio è uno di prova, separato dal tuo. Faccio finta che siano le ${oraLocale(o.inizio, orari.fuso)} di un giorno di borsa. Dura una decina di minuti: ti arrivano delle proposte, rispondi coi tasti. Tra un messaggio e l'altro può passare un minuto o due: il desk guarda i prezzi una volta al minuto.`,
  );
  if (!consegnato) throw new Error(`Il primo messaggio non è partito (${telegram.ultimoErrore || "Telegram non risponde"}): la dimostrazione non parte.`);
  await desk.avvia();
  await desk.apri();
  await desk.minuto();

  let t = o.inizio;
  let minuti = 0;
  let dopoChiusura = -1;
  while (continua() && !desk.stato.giornata.pagellaFatta && dopoChiusura < DOPO_CHIUSURA_MIN) {
    await o.aspetta(desk, t + MINUTO);
    if (!continua()) break;
    t += MINUTO;
    minuti++;
    const posizioni = await esecutore.posizioni();
    const passo = regista.minuto(t, posizioni, desk.stato);
    if (passo.chiusura) {
      const fine = +istante(giorno, orari.chiusura, orari.fuso);
      const poi = posizioni.length ? "il desk ti propone di chiudere quello che è rimasto aperto, poi manda la pagella" : "non è rimasto niente di aperto, quindi il desk manda subito la pagella della giornata";
      await nota(`Salto all'ora di chiusura (${hhmm(orari.chiusura)}): ${poi}.`);
      if (fine > t) {
        t = fine;
        orologio.imposta(t);
      }
      regista.minuto(t, [], desk.stato);
    }
    if (dopoChiusura >= 0 || passo.chiusura) dopoChiusura++;
    for (const riga of passo.note) await nota(riga);
    await desk.minuto();
  }

  const finita = desk.stato.giornata.pagellaFatta;
  if (finita) await nota("Dimostrazione finita. Il risultato della pagella viene dai prezzi che ho inventato io: non dice niente su come va la tua regola. Niente di quello che hai visto è entrato nel portafoglio simulato del desk, e i tasti qui sopra non valgono più.");
  else await nota("Dimostrazione interrotta prima della pagella. Niente di quello che hai visto è entrato nel portafoglio simulato del desk.");
  // Un'ultima lettura: così a Telegram risulta consegnato anche l'ultimo tocco, e il desk non se lo ritrova alla prossima accensione.
  await desk.ricevi(0).catch(() => 0);
  return { giorno, finita, minuti, movimenti: await esecutore.movimenti(), pagella: calcolaPagella(giorno, leggiEventi(dirEventi(ambiente), giorno)) };
}

/** Dal vivo si aspetta davvero: un minuto dell'orologio della dimostrazione è un minuto vero, e intanto si sentono i tasti. */
export function aspettaDavvero(orologio: Orologio, continua: () => boolean): OpzioniDimostrazione["aspetta"] {
  return async (desk, finoA) => {
    while (continua()) {
      const resto = finoA - +orologio.adesso();
      if (resto <= 0) return;
      const arrivati = await desk.ricevi(Math.min(20, Math.max(1, Math.floor(resto / 1000)))).catch(() => 0);
      if (!arrivati) await Bun.sleep(Math.min(1000, Math.max(0, finoA - +orologio.adesso())));
    }
  };
}

if (import.meta.main) {
  const regole = regoleOppureEsci();
  // Il lucchetto si toglie solo se l'ha messo la dimostrazione: quello di un desk acceso non si tocca mai.
  let mio = false;
  try {
    const segreti = leggiSegreti();
    const giorno = giornoDimostrazione(regole, new Date());
    const inizio = inizioDimostrazione(regole, giorno);
    if (!scatta(regole, giorno, inizio)) {
      throw new Error("Coi prezzi inventati della dimostrazione (un titolo fermo che fa un gradino in su fino al 2,5%) le regole d'ingresso di REGOLE.md non scattano: con queste regole la dimostrazione non ha niente da far vedere.");
    }
    // Un bot ha un solo ascoltatore alla volta: a desk acceso la dimostrazione gli ruberebbe i tasti.
    if (!prendiLucchetto()) throw new Error("Il desk è acceso: la dimostrazione usa lo stesso bot, quindi si fa a desk spento. Spegnilo con «bun run spegni» e rilancia.");
    mio = true;
    let acceso = true;
    const chiudi = () => rmSync(fileLucchetto(), { force: true });
    process.on("SIGINT", () => {
      acceso = false;
      chiudi();
      console.log("\nDimostrazione interrotta. Il portafoglio simulato del desk non è stato toccato.");
      process.exit(0);
    });
    const orologio = new OrologioSpostato(inizio);
    console.log("DIMOSTRAZIONE: prezzi e orario inventati, portafoglio di prova. Tieni aperto Telegram; per interrompere: Ctrl-C.\n");
    const esito = await dimostra({
      regole,
      trasporto: trasportoVero(segreti.token),
      chat: segreti.chat,
      ambiente: ambienteDi("replay", "dimostrazione"),
      orologio,
      giorno,
      inizio,
      aspetta: aspettaDavvero(orologio, () => acceso),
      continua: () => acceso,
      di: (riga) => console.log(`· ${riga}\n`),
    });
    chiudi();
    const { pagella } = esito;
    console.log(`Operazioni registrate nel portafoglio di prova: ${esito.movimenti.length}. Risultato della giornata inventata: ${pagella.risultato >= 0 ? "+" : ""}${soldi(pagella.risultato)}.`);
    console.log("Il portafoglio simulato del desk non è stato toccato. Per rifarla: bun run dimostrazione");
    process.exit(0);
  } catch (e) {
    if (mio) rmSync(fileLucchetto(), { force: true });
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
