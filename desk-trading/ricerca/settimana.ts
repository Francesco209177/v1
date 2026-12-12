// La settimana delle prove automatiche, Milano e Nasdaq insieme: giorno per giorno quante operazioni, quante vinte e
// quanto ha fatto il desk, e se quel giorno è stato acceso in tempo. NON fa parte del desk e non lo cambia: legge
// soltanto i registri delle due prove. Si può lanciare quando si vuole, anche mentre le prove girano.
//
//   bun ricerca/settimana.ts                 (la settimana di oggi; se non c'è ancora niente, quella prima)
//   bun ricerca/settimana.ts 2026-12-09      (la settimana di quel giorno)
//
// I numeri sono quelli del desk vero, gli stessi della piattaforma: col parere del gestore, con le chiusure fatte a mano
// e senza costi. Quanto avrebbe fatto la regola da sola, col sì a tutto, lo dice «bun ricerca/verifica.ts».
import { borsaChiusa } from "../src/calendario.ts";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { aggiungiGiorni, giornoLocale, giornoSettimana, istante, lunediDi, minutiLocali, oraLocale } from "../src/orologio.ts";
import { ambienteDi, casaDesk, dirEventi, fileRegole } from "../src/percorsi.ts";
import { statisticheGiorno } from "../src/piattaforma.ts";
import { type Evento, giorniRegistrati, leggiEventi } from "../src/registro.ts";
import { caricaRegole, type Orari } from "../src/regole.ts";
import type { Movimento } from "../src/tipi.ts";

/** Acceso entro cinque minuti dall'apertura conta come acceso in tempo. */
const TOLLERANZA_MIN = 5;

export interface Giorno {
  giorno: string;
  /** null: quel giorno la borsa era aperta ma il desk non ha lasciato niente nel registro */
  operazioni: number | null;
  vinte: number;
  risultato: number;
  /** guardava i prezzi dall'apertura (o quasi) */
  inTempo: boolean;
  /** quello che c'è da sapere della giornata, in parole: acceso tardi, spento prima, chiuse a mano */
  note: string[];
}

const MESI = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const GIORNI = ["", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];

export const nomeGiorno = (g: string): string => `${GIORNI[giornoSettimana(g)]} ${Number(g.slice(8, 10))}`;
const data = (g: string) => `${Number(g.slice(8, 10))} ${MESI[Number(g.slice(5, 7)) - 1]} ${g.slice(0, 4)}`;
export const soldi = (x: number): string => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2).replace(".", ",")}`;

/** L'ora di un evento del registro, in quella della borsa e, se è un'altra, anche in quella di chi guarda. */
function oraDi(ts: string, orari: Pick<Orari, "fuso" | "mioFuso">): string {
  const borsa = oraLocale(new Date(ts), orari.fuso);
  if (orari.mioFuso === orari.fuso) return borsa;
  return `${borsa} della borsa (${oraLocale(new Date(ts), orari.mioFuso)} da te)`;
}

/**
 * Una giornata della prova, letta dal suo registro. «adesso» serve a non dire «spento prima della chiusura» di una
 * giornata che è ancora in corso.
 */
export function giornoDellaProva(giorno: string, eventi: Evento[], orari: Orari, adesso: number): Giorno {
  const chiusa = borsaChiusa(giorno, orari.borsa);
  if (chiusa) return { giorno, operazioni: null, vinte: 0, risultato: 0, inTempo: true, note: [`borsa chiusa (${chiusa})`] };
  const s = statisticheGiorno(giorno, eventi);
  const sistema = (tipo: string) => eventi.filter((e) => e.ruolo === "sistema" && e.tipo === tipo);
  const apertura = sistema("apertura")[0];
  const fine = +istante(giorno, orari.chiusura, orari.fuso);
  const note: string[] = [];
  if (!eventi.length) return { giorno, operazioni: null, vinte: 0, risultato: 0, inTempo: false, note: ["desk spento tutto il giorno"] };
  let inTempo = true;
  if (!apertura) {
    inTempo = false;
    note.push(adesso < +istante(giorno, orari.apertura, orari.fuso) ? "la borsa non ha ancora aperto" : "acceso solo dopo la chiusura: non ha guardato la seduta");
  } else {
    const da = minutiLocali(new Date(apertura.ts), orari.fuso);
    if (da > orari.apertura + TOLLERANZA_MIN) {
      inTempo = false;
      note.push(`acceso tardi, alle ${oraDi(apertura.ts, orari)}: i segnali di prima non li ha visti`);
    }
    // Un riavvio a seduta aperta lascia un buco: i minuti in cui era spento non li ha guardati.
    for (const e of sistema("avvio")) {
      const t = Date.parse(e.ts);
      if (t > Date.parse(apertura.ts) && t < fine) note.push(`riavviato alle ${oraDi(e.ts, orari)}`);
    }
    if (!sistema("ora_di_chiusura").length) {
      if (adesso < fine) note.push("giornata in corso");
      else note.push(`spento prima della chiusura (l'ultimo segno alle ${oraDi(eventi.at(-1)!.ts, orari)})`);
    }
  }
  const aMano = eventi.filter((e) => e.ruolo === "esecutore" && e.tipo === "registrata" && (e.dati?.movimento as Movimento | undefined)?.motivo === "a_mano").length;
  if (aMano) note.push(`${aMano} ${aMano === 1 ? "chiusa" : "chiuse"} a mano dalla piattaforma`);
  return { giorno, operazioni: s.chiuse, vinte: s.vinte, risultato: s.risultato, inTempo, note };
}

export interface Desk {
  nome: string;
  valuta: string;
  orari: Orari;
  dirEventi: string;
}

/** Il lunedì della settimana da mostrare: quella del giorno chiesto, oppure quella di oggi, o la precedente se in questa non c'è ancora niente. */
export function lunediDaMostrare(desks: Desk[], chiesto: string | null, adesso: number): string {
  if (chiesto) return lunediDi(chiesto);
  const oggi = giornoLocale(adesso, desks[0]!.orari.mioFuso);
  const lunedi = lunediDi(oggi);
  const venerdi = aggiungiGiorni(lunedi, 4);
  const qualcosa = desks.some((d) => giorniRegistrati(d.dirEventi).some((g) => g >= lunedi && g <= venerdi && !borsaChiusa(g, d.orari.borsa)));
  return qualcosa ? lunedi : aggiungiGiorni(lunedi, -7);
}

const colonna = (testo: string, larghezza: number) => testo.padStart(larghezza);

/** Il testo di un desk: una riga per giorno, il totale della settimana e quello dall'inizio della prova. */
export function testoDesk(d: Desk, lunedi: string, adesso: number): string[] {
  const righe: string[] = [];
  const oggi = giornoLocale(adesso, d.orari.fuso);
  const giorni = [0, 1, 2, 3, 4].map((n) => aggiungiGiorni(lunedi, n)).filter((g) => g <= oggi);
  righe.push(`${d.nome.toUpperCase()} (in ${d.valuta})`);
  if (!giorni.length) {
    righe.push("  questa settimana non è ancora cominciata");
    return righe;
  }
  righe.push(`  ${"giorno".padEnd(14)}${colonna("operazioni", 11)}${colonna("vinte", 7)}${colonna("risultato", 11)}   com'è andata`);
  let operazioni = 0;
  let vinte = 0;
  let risultato = 0;
  for (const g of giorni) {
    const r = giornoDellaProva(g, leggiEventi(d.dirEventi, g), d.orari, adesso);
    const note = r.note.length ? r.note.join("; ") : "regolare: acceso dall'apertura alla chiusura";
    if (r.operazioni === null) {
      righe.push(`  ${nomeGiorno(g).padEnd(14)}${colonna("—", 11)}${colonna("—", 7)}${colonna("—", 11)}   ${note}`);
      continue;
    }
    operazioni += r.operazioni;
    vinte += r.vinte;
    risultato += r.risultato;
    righe.push(`  ${nomeGiorno(g).padEnd(14)}${colonna(String(r.operazioni), 11)}${colonna(String(r.vinte), 7)}${colonna(soldi(r.risultato), 11)}   ${note}`);
  }
  righe.push(`  ${"settimana".padEnd(14)}${colonna(String(operazioni), 11)}${colonna(String(vinte), 7)}${colonna(soldi(risultato), 11)}`);

  // Dall'inizio: tutte le giornate del registro in cui il desk ha guardato la seduta.
  let tot = { giornate: 0, operazioni: 0, vinte: 0, risultato: 0 };
  for (const g of giorniRegistrati(d.dirEventi)) {
    if (borsaChiusa(g, d.orari.borsa)) continue;
    const eventi = leggiEventi(d.dirEventi, g);
    const s = statisticheGiorno(g, eventi);
    const guardata = eventi.some((e) => e.ruolo === "sistema" && e.tipo === "apertura");
    tot = { giornate: tot.giornate + (guardata ? 1 : 0), operazioni: tot.operazioni + s.chiuse, vinte: tot.vinte + s.vinte, risultato: tot.risultato + s.risultato };
  }
  righe.push(
    `  dall'inizio della prova: ${tot.giornate} ${tot.giornate === 1 ? "giornata" : "giornate"}, ${tot.operazioni} operazioni, ${tot.vinte} vinte, ${soldi(Math.round(tot.risultato * 100) / 100)} ${d.valuta}`,
  );
  return righe;
}

export function testoSettimana(desks: Desk[], lunedi: string, adesso: number): string {
  const venerdi = aggiungiGiorni(lunedi, 4);
  const righe = [
    `LA SETTIMANA DELLE PROVE AUTOMATICHE — da lunedì ${data(lunedi)} a venerdì ${data(venerdi)} — SIMULAZIONE`,
    "I numeri sono quelli del desk, gli stessi della piattaforma: col parere del gestore, con le chiusure a mano e senza costi.",
    "",
  ];
  for (const d of desks) righe.push(...testoDesk(d, lunedi, adesso), "");
  righe.push(
    "Se il desk si accende dopo l'apertura, i segnali arrivati prima non li vede: con poche posizioni, che si riempiono nei primi",
    "minuti, una giornata così non è una prova pulita della regola.",
    "Quanto avrebbe fatto la regola da sola, col sì a tutto: bun ricerca/verifica.ts [nasdaq] AAAA-MM-GG",
    "È una SIMULAZIONE: prezzi veri, operazioni finte.",
  );
  return righe.join("\n");
}

function deskDi(nome: string, valuta: string, casa: string, regole: string): Desk | string {
  try {
    return { nome, valuta, orari: caricaRegole(regole).orari, dirEventi: dirEventi(ambienteDi("replay", "automatica", casa)) };
  } catch (e) {
    const perche = (e as { problemi?: string[] }).problemi?.[0] ?? (e instanceof Error ? e.message.split("\n")[0] : "errore");
    return `${nome}: non riesco a leggere ${regole} (${perche}), quindi lo salto.`;
  }
}

if (import.meta.main) {
  const argomenti = process.argv.slice(2);
  const chiesto = argomenti.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) ?? null;
  if (argomenti.some((a) => a !== chiesto)) {
    console.error("Uso: bun ricerca/settimana.ts [AAAA-MM-GG]");
    process.exit(1);
  }
  // Il Nasdaq ha i suoi file: le variabili del desk di Milano (DESK_HOME, DESK_REGOLE) non valgono per lui.
  const nasdaq = ambienteNasdaq({});
  const letti = [deskDi("Milano", "euro", casaDesk(), fileRegole()), deskDi("Nasdaq", "dollari", nasdaq.DESK_HOME!, nasdaq.DESK_REGOLE!)];
  for (const l of letti) if (typeof l === "string") console.error(l);
  const desks = letti.filter((d): d is Desk => typeof d !== "string");
  if (!desks.length) process.exit(1);
  const adesso = Date.now();
  console.log(testoSettimana(desks, lunediDaMostrare(desks, chiesto, adesso), adesso));
}

