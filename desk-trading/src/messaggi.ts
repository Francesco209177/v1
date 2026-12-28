// I testi che arrivano su Telegram. Tutti in un posto, così si leggono e si correggono insieme.
import type { Verdetto } from "./controllore.ts";
import { ingressiDelGiorno, patrimonio, perditeRealizzate, type Quadro, rischioAperto, valoreDi } from "./controllore.ts";
import { giornoLocale, lunediDi, oraLocale } from "./orologio.ts";
import type { Orari, Regola } from "./regole.ts";
import type { Giro, StatoDesk } from "./stato.ts";
import { apre, eShort, type Lato, type Posizione, type Preparazione, risultatoA, type Verso } from "./tipi.ts";

export const soldi = (x: number): string => x.toFixed(2);
const segno = (x: number): string => `${x >= 0 ? "+" : ""}${soldi(x)}`;

/** Ogni messaggio comincia così: la scritta SIMULAZIONE, l'id del giro, l'ora della borsa e tra parentesi la mia. */
export function intestazione(idGiro: string | null, adesso: Date, orari: Orari): string {
  return `🧪 SIMULAZIONE · ${idGiro ?? "desk"} · ${oraLocale(adesso, orari.fuso)} (${oraLocale(adesso, orari.mioFuso)} da te)`;
}

/** Il gesto in parole: un long si compra e si vende, uno short si vende allo scoperto e si ricompra. */
const gesto = (g: { lato: Lato; verso?: Verso }): string => (!eShort(g) ? (g.lato === "compra" ? "compra" : "vendi") : apre(g) ? "vendi allo scoperto" : "ricompra");

export const nomeOperazione = (g: Pick<Giro, "lato" | "verso" | "quantita" | "titolo" | "prezzo">): string =>
  `${gesto(g)} ${g.quantita ? `${g.quantita} ` : ""}${g.titolo} a ${soldi(g.prezzo)}`;

export const PERCHE_USCITA: Record<string, (p: Posizione) => string> = {
  stop: (p) => `il prezzo ha toccato lo stop a ${soldi(p.stop ?? 0)}`,
  obiettivo: (p) => `il prezzo ha raggiunto l'obiettivo a ${soldi(p.obiettivo ?? 0)}`,
  regola: (p) => `è scattata l'uscita della regola «${p.regola}»`,
  chiusura: () => "è l'ora di chiusura di REGOLE.md: si propone di chiudere tutto",
  emergenza: () => "hai scritto /stop: si propone di chiudere tutto",
  traguardo: () => "la giornata è arrivata al traguardo: si chiude tutto e per oggi basta",
  a_mano: () => "l'hai chiesto tu, col tasto della piattaforma o dal sito",
};

export function dettagliIngresso(prep: Preparazione, regola: Regola | undefined, giro: Giro, v: Extract<Verdetto, { ok: true }>, q: Quadro): string {
  const { limiti, orari } = q.regole;
  const base = patrimonio(q);
  const oggi = giornoLocale(q.adesso, orari.fuso);
  const inGioco = perditeRealizzate(q.movimenti, orari.fuso, oggi, oggi) + rischioAperto(q.posizioni, q.preparazioni) + v.costo;
  return [
    `📋 Proposta ${prep.id} — ${gesto(prep).toUpperCase()} ${prep.quantita} ${prep.titolo} a ${soldi(prep.prezzo)}`,
    eShort(prep) ? "Short: guadagna se il prezzo scende, perde se sale. L'importo resta da parte finché non si ricompra." : null,
    `Regola «${prep.regola}»: ${regola?.testo.ingresso ?? "?"}`,
    `Importo ${soldi(v.importo)} (${((v.importo / base) * 100).toFixed(1)}% del patrimonio)`,
    `Stop ${soldi(prep.stop ?? 0)} → se va male costa al massimo ${soldi(v.costo)}`,
    prep.obiettivo === null ? null : `Obiettivo ${soldi(prep.obiettivo)}`,
    v.ridotta ? `Quantità ${v.ridotta}` : null,
    giro.parere ? `Gestore: ${giro.parere.decisione}, fiducia ${giro.parere.fiducia}` : null,
    `Dopo: posizioni ${q.posizioni.length + q.preparazioni.filter(apre).length + 1}/${limiti.posizioniAperte} · operazioni oggi ${ingressiDelGiorno(q) + 1}/${limiti.operazioniGiorno} · budget del giorno ${soldi(inGioco)}/${soldi(valoreDi(limiti.perditaGiorno, base))}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function dettagliUscita(prep: Preparazione, pos: Posizione, perche: string): string {
  return [
    `📋 Proposta ${prep.id} — ${gesto(prep).toUpperCase()} ${prep.quantita} ${prep.titolo} a ${soldi(prep.prezzo)}`,
    `Motivo: ${perche}`,
    `${eShort(pos) ? "Venduti allo scoperto" : "Comprati"} a ${soldi(pos.prezzoCarico)} → risultato ${segno(risultatoA({ ...pos, quantita: prep.quantita }, prep.prezzo))}`,
  ].join("\n");
}

export function domanda(prep: Preparazione, perche: string, orari: Orari): string {
  const verbo = !eShort(prep) ? (prep.lato === "compra" ? "Compro" : "Vendo") : apre(prep) ? "Vendo allo scoperto" : "Ricompro";
  return [
    `${verbo} ${prep.quantita} ${prep.titolo} a ${soldi(prep.prezzo)}?`,
    `Rispondi entro le ${oraLocale(prep.scadeAlle, orari.fuso)} (${oraLocale(prep.scadeAlle, orari.mioFuso)} da te).`,
    `Perché: ${perche}`,
  ].join("\n");
}

export function testoStato(q: Quadro, stato: StatoDesk, telegramGiu: boolean): string {
  const { limiti, orari } = q.regole;
  const base = patrimonio(q);
  const oggi = giornoLocale(q.adesso, orari.fuso);
  const perseOggi = perditeRealizzate(q.movimenti, orari.fuso, oggi, oggi);
  const perseSettimana = perditeRealizzate(q.movimenti, orari.fuso, lunediDi(oggi), oggi);
  const posizioni = q.posizioni.map((p) => {
    const ora = q.prezzi[p.titolo] ?? p.prezzoCarico;
    return `• ${p.titolo}: ${p.quantita}${eShort(p) ? " short" : ""} a ${soldi(p.prezzoCarico)}, ora ${soldi(ora)} (${segno(risultatoA(p, ora))}), stop ${p.stop === null ? "—" : soldi(p.stop)}`;
  });
  const attese = q.preparazioni.map((p) => `• ${p.id}: ${nomeOperazione(p)}, scade alle ${oraLocale(p.scadeAlle, orari.fuso)}`);
  const bloccati = Object.keys(stato.bloccati);
  return [
    "📊 Stato del desk",
    stato.fermo ? "🛑 /stop attivo: niente operazioni nuove (/riprendi per ripartire)" : null,
    stato.inPausa ? "⏸ In pausa perché non rispondevi (/riprendi per ripartire)" : null,
    telegramGiu ? "⚠️ Telegram ha avuto problemi di recente" : null,
    `Saldo ${soldi(q.saldo)} · patrimonio ${soldi(base)}`,
    `Posizioni ${q.posizioni.length}/${limiti.posizioniAperte}${posizioni.length ? `\n${posizioni.join("\n")}` : ""}`,
    attese.length ? `In attesa del tuo tocco:\n${attese.join("\n")}` : "Nessuna proposta in attesa",
    `Oggi: operazioni ${ingressiDelGiorno(q)}/${limiti.operazioniGiorno} · perdite ${soldi(perseOggi)}/${soldi(valoreDi(limiti.perditaGiorno, base))} · ancora in gioco ${soldi(rischioAperto(q.posizioni, q.preparazioni))}`,
    `Settimana: perdite ${soldi(perseSettimana)}/${soldi(valoreDi(limiti.perditaSettimana, base))}`,
    bloccati.length ? `Titoli bloccati: ${bloccati.join(", ")} (/sblocca TITOLO)` : null,
  ]
    .filter(Boolean)
    .join("\n");
}
