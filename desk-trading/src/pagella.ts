// La pagella: i conti della giornata, rifatti dal solo registro degli eventi.
import type { Evento } from "./registro.ts";
import { apre, centesimi, eShort, type Movimento, type Posizione } from "./tipi.ts";

export interface Pagella {
  giorno: string;
  segnali: number;
  proponi: number;
  scarta: number;
  erroriCervello: number;
  rifiuti: Record<string, number>;
  proposte: number;
  approvate: number;
  lasciate: number;
  scadute: number;
  /** i movimenti come sono scritti nel portafoglio: uno short si apre con una vendita e si chiude con un acquisto */
  acquisti: number;
  vendite: number;
  /** quante posizioni short sono state aperte, e quante richiuse: sono già contate tra vendite e acquisti */
  short: number;
  shortChiusi: number;
  risultato: number;
  saldo: number | null;
  aperte: string[];
  allarmi: number;
}

export interface Fotografia {
  saldo: number;
  posizioni: Posizione[];
}

/** Rifà il portafoglio partendo dalla fotografia d'inizio giornata e applicando solo le registrazioni scritte nel registro. */
export function ricostruisci(eventi: Evento[]): Fotografia | null {
  const inizio = eventi.find((e) => e.ruolo === "sistema" && e.tipo === "giornata");
  if (!inizio || typeof inizio.dati.saldo !== "number") return null;
  let saldo = inizio.dati.saldo;
  const posizioni = new Map<string, Posizione>((inizio.dati.posizioni as Posizione[]).map((p) => [p.titolo, { ...p }]));
  for (const e of eventi) {
    if (e.ruolo !== "esecutore" || (e.tipo !== "registrata" && e.tipo !== "riconciliata")) continue;
    const m = e.dati.movimento as Movimento;
    if (apre(m)) {
      saldo = centesimi(saldo - m.importo);
      posizioni.set(m.titolo, {
        titolo: m.titolo,
        quantita: m.quantita,
        prezzoCarico: m.prezzo,
        ...(eShort(m) ? { verso: "short" as const } : {}),
        stop: (e.dati.stop as number | null) ?? null,
        obiettivo: (e.dati.obiettivo as number | null) ?? null,
        regola: m.regola,
        apertaAlle: m.ts,
        idOperazione: m.idOperazione,
      });
    } else {
      const p = posizioni.get(m.titolo);
      // Come nel portafoglio: il long incassa la vendita, lo short riprende l'importo messo da parte più il suo risultato.
      const messoDaParte = p ? centesimi(p.prezzoCarico * m.quantita) : m.importo + (m.risultato ?? 0);
      saldo = centesimi(saldo + (eShort(m) ? messoDaParte + (m.risultato ?? 0) : m.importo));
      if (p && p.quantita > m.quantita) p.quantita -= m.quantita;
      else posizioni.delete(m.titolo);
    }
  }
  return { saldo, posizioni: [...posizioni.values()] };
}

export function calcolaPagella(giorno: string, eventi: Evento[]): Pagella {
  const conta = (ruolo: string, tipo: string) => eventi.filter((e) => e.ruolo === ruolo && e.tipo === tipo).length;
  const rifiuti: Record<string, number> = {};
  for (const e of eventi) {
    if (e.ruolo === "controllore" && e.tipo === "rifiuto") rifiuti[String(e.dati.codice)] = (rifiuti[String(e.dati.codice)] ?? 0) + 1;
  }
  const movimenti = eventi
    .filter((e) => e.ruolo === "esecutore" && (e.tipo === "registrata" || e.tipo === "riconciliata"))
    .map((e) => e.dati.movimento as Movimento);
  const foto = ricostruisci(eventi);
  // Un doppio tocco sulla stessa proposta conta una volta sola.
  const tocchi = (scelta: string) => new Set(eventi.filter((e) => e.ruolo === "io" && e.tipo === "tocco" && e.dati.scelta === scelta).map((e) => e.dati.idPreparazione)).size;
  return {
    giorno,
    segnali: conta("tecnico", "segnale"),
    proponi: eventi.filter((e) => e.ruolo === "gestore" && e.tipo === "parere" && e.dati.decisione === "proponi").length,
    scarta: eventi.filter((e) => e.ruolo === "gestore" && e.tipo === "parere" && e.dati.decisione === "scarta").length,
    erroriCervello: conta("gestore", "errore") + conta("analista", "errore"),
    rifiuti,
    proposte: conta("esecutore", "preparata"),
    approvate: tocchi("si"),
    lasciate: tocchi("no"),
    scadute: conta("sistema", "scaduta"),
    acquisti: movimenti.filter((m) => m.lato === "compra").length,
    vendite: movimenti.filter((m) => m.lato === "vendi").length,
    short: movimenti.filter((m) => eShort(m) && apre(m)).length,
    shortChiusi: movimenti.filter((m) => eShort(m) && !apre(m)).length,
    risultato: centesimi(movimenti.reduce((s, m) => s + (m.risultato ?? 0), 0)),
    saldo: foto?.saldo ?? null,
    aperte: foto?.posizioni.map((p) => p.titolo) ?? [],
    allarmi: conta("sistema", "allarme"),
  };
}

export function testoPagella(p: Pagella): string {
  const rifiuti = Object.entries(p.rifiuti)
    .map(([codice, n]) => `${codice} ${n}`)
    .join(", ");
  return [
    `📒 Pagella del ${p.giorno}`,
    `Segnali del tecnico: ${p.segnali}`,
    `Pareri del gestore: ${p.proponi} proponi, ${p.scarta} scarta${p.erroriCervello ? `, ${p.erroriCervello} errori del cervello` : ""}`,
    `Rifiuti del controllore: ${rifiuti || "nessuno"}`,
    `Proposte: ${p.proposte} (✅ ${p.approvate} · ❌ ${p.lasciate} · ⌛ ${p.scadute} scadute)`,
    `Operazioni registrate: ${p.acquisti} acquisti, ${p.vendite} vendite${p.short || p.shortChiusi ? ` (short: ${p.short} ${p.short === 1 ? "aperto" : "aperti"}, ${p.shortChiusi} ${p.shortChiusi === 1 ? "richiuso" : "richiusi"})` : ""}`,
    `Risultato incassato oggi: ${p.risultato >= 0 ? "+" : ""}${p.risultato.toFixed(2)}`,
    `Saldo simulato: ${p.saldo === null ? "n.d." : p.saldo.toFixed(2)}`,
    `Posizioni ancora aperte: ${p.aperte.join(", ") || "nessuna"}`,
    `Allarmi: ${p.allarmi}`,
  ].join("\n");
}
