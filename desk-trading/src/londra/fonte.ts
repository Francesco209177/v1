// Londra · D — Falsa rottura: la fonte dei minuti (EODHD, la stessa chiave dei desk, letta senza mai stamparla) e la
// composizione della seduta (lista dei componenti della Borsa di Londra e avvisi FTSE Russell).
//
// La chiave non finisce mai in un messaggio, in un file di Londra o nel registro. Le richieste di Londra si contano e,
// prima di cominciare, si lascia ai desk di Milano e del Nasdaq la loro riserva (vedi verifiche in servizio.ts).
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chiaveCredibile, leggiStoriche, leggiVive } from "../eodhd.ts";
import { aggiungiGiorni, istante } from "../orologio.ts";
import { fileSegreti } from "../percorsi.ts";
import { leggiChiaveFonte } from "../segreti.ts";
import type { Barra } from "../tipi.ts";
import { aperta } from "../../ricerca/londra/calendario.ts";
import { codiceEodhd, TOLLERANZA } from "../../ricerca/londra/composizione.ts";
import { avvisi, componentiLista, type Rete, revisioniTrimestrali, urlLista } from "../../ricerca/londra/fonti.ts";
import type { Componente } from "../../ricerca/londra/ricostruzione.ts";
import { leggiJson, scriviJson } from "./archivio.ts";
import { FUSO_LONDRA } from "./giornata.ts";
import type { ModoFonte } from "./nomi.ts";

const MINUTO = 60_000;

/** La chiave EODHD dei desk di sempre, solo letta: prima Milano, poi il Nasdaq. Vuota se non c'è. Mai stampata. */
export function chiaveEodhd(case_ = [join(homedir(), ".desk-trading"), join(homedir(), ".desk-trading-nasdaq")]): string {
  for (const casa of case_) {
    try {
      if (!existsSync(fileSegreti(casa))) continue;
      const k = leggiChiaveFonte(fileSegreti(casa));
      if (chiaveCredibile(k)) return k;
    } catch {}
  }
  return "";
}

export type { ModoFonte };

export interface UtenteFonte {
  stato: number;
  usate: number | null;
  limite: number | null;
  piano: string | null;
  /** l'ora del server (intestazione Date), per controllare l'orologio del PC */
  oraServer: number | null;
}

export interface SimboloValuta {
  codice: string;
  isin: string | null;
  valuta: string | null;
  tipo: string;
}

/** Quello che Londra chiede alla fonte. Nei test è finta. */
export interface FonteLondra {
  barre(codice: string, modo: ModoFonte, adesso: number): Promise<Barra[]>;
  utente(): Promise<UtenteFonte>;
  simboli(): Promise<SimboloValuta[]>;
  /** le richieste fatte da Londra da quando è partito il servizio */
  richieste: number;
}

class ErroreLondra extends Error {}

/** La fonte vera: EODHD. Gli indirizzi portano la chiave: non compaiono mai negli errori. */
export function fonteEodhdLondra(chiave: string, prendi: typeof fetch = fetch): FonteLondra {
  const fonte = {
    richieste: 0,
    async chiedi(indirizzo: string, quanti = 1, tempoMs = 20_000): Promise<{ stato: number; corpo: string; data: string | null }> {
      fonte.richieste += quanti;
      try {
        const r = await prendi(indirizzo, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(tempoMs) });
        return { stato: r.status, corpo: await r.text(), data: r.headers.get("date") };
      } catch {
        throw new ErroreLondra("la fonte dei prezzi non risponde");
      }
    },
    async barre(codice: string, modo: ModoFonte, adesso: number): Promise<Barra[]> {
      const simbolo = `${codice}.LSE`;
      const k = encodeURIComponent(chiave);
      if (modo === "vivo") {
        const r = await fonte.chiedi(`https://ws.eodhistoricaldata.com/history?market=eu&symbol=${encodeURIComponent(simbolo)}&api_token=${k}`);
        if (r.stato !== 200) throw new ErroreLondra(`la fonte dal vivo ha risposto ${r.stato}`);
        return leggiVive(r.corpo, simbolo);
      }
      const da = Math.floor((adesso - 3 * 60 * MINUTO) / 1000);
      const r = await fonte.chiedi(`https://eodhd.com/api/intraday/${encodeURIComponent(simbolo)}?interval=1m&fmt=json&from=${da}&to=${Math.ceil(adesso / 1000)}&api_token=${k}`, 5);
      if (r.stato !== 200) throw new ErroreLondra(`la fonte al minuto ha risposto ${r.stato}`);
      return leggiStoriche(r.corpo, simbolo);
    },
    async utente(): Promise<UtenteFonte> {
      const r = await fonte.chiedi(`https://eodhd.com/api/user?fmt=json&api_token=${encodeURIComponent(chiave)}`, 0);
      const oraServer = r.data ? Date.parse(r.data) : Number.NaN;
      if (r.stato !== 200) return { stato: r.stato, usate: null, limite: null, piano: null, oraServer: Number.isFinite(oraServer) ? oraServer : null };
      let u: Record<string, unknown> = {};
      try {
        u = JSON.parse(r.corpo) as Record<string, unknown>;
      } catch {}
      const usate = Number(u.apiRequests);
      const limite = Number(u.dailyRateLimit) + (Number(u.extraLimit) || 0);
      return {
        stato: r.stato,
        usate: Number.isFinite(usate) ? usate : null,
        limite: Number.isFinite(limite) ? limite : null,
        piano: typeof u.subscriptionType === "string" ? u.subscriptionType : null,
        oraServer: Number.isFinite(oraServer) ? oraServer : null,
      };
    },
    async simboli(): Promise<SimboloValuta[]> {
      const r = await fonte.chiedi(`https://eodhd.com/api/exchange-symbol-list/LSE?fmt=json&api_token=${encodeURIComponent(chiave)}`, 1, 120_000);
      if (r.stato !== 200) throw new ErroreLondra(`l'elenco dei simboli di Londra ha risposto ${r.stato}`);
      let dati: unknown;
      try {
        dati = JSON.parse(r.corpo);
      } catch {
        throw new ErroreLondra("l'elenco dei simboli di Londra non si legge");
      }
      if (!Array.isArray(dati)) throw new ErroreLondra("l'elenco dei simboli di Londra non si legge");
      return (dati as Record<string, unknown>[])
        .filter((x) => typeof x?.Code === "string" && x.Code)
        .map((x) => ({
          codice: String(x.Code).toUpperCase(),
          isin: typeof x.Isin === "string" && x.Isin ? x.Isin.toUpperCase() : null,
          valuta: typeof x.Currency === "string" && x.Currency ? x.Currency.toUpperCase() : null,
          tipo: typeof x.Type === "string" ? x.Type : "",
        }));
    },
  };
  return fonte;
}

/** La scala dei prezzi: 100 per i pence (GBX, «GBp»), 1 per le sterline; null per le altre valute (il titolo resta fuori). */
export function scalaDi(valuta: string | null): number | null {
  if (!valuta) return null;
  const v = valuta.trim();
  if (v === "GBX" || v === "GBp" || v.toUpperCase() === "GBX") return 100;
  if (v.toUpperCase() === "GBP") return 1;
  return null;
}

// ───────────────────────────── la composizione della seduta

export interface Membro {
  /** il codice EODHD (senza «.LSE»); null se non si trova */
  codice: string | null;
  isin: string | null;
  sedol: string | null;
  valuta: string | null;
  scala: number | null;
}

export interface Universo {
  giorno: string;
  verificato: boolean;
  perche: string;
  membri: Membro[];
  /** quando è stata presa la lista */
  alle: number;
  revisione: string | null;
}

const dirListe = (casa: string) => join(casa, "liste");
const fileLista = (casa: string, giorno: string) => join(dirListe(casa), `${giorno}.json`);

/** L'ultima lista salvata prima di quel giorno (data e componenti). */
function listaPrima(casa: string, giorno: string): { giorno: string; componenti: Componente[] } | null {
  for (let g = aggiungiGiorni(giorno, -1), n = 0; n < 40; g = aggiungiGiorni(g, -1), n++) {
    const x = leggiJson<{ componenti: Componente[] }>(fileLista(casa, g));
    if (x?.componenti?.length) return { giorno: g, componenti: x.componenti };
  }
  return null;
}

const chiaveComponente = (c: Componente) => c.isin ?? c.sedol ?? c.tidm ?? c.nome;

/**
 * Il FTSE 100 della seduta, verificato: la lista dei componenti della Borsa presa oggi prima dell'apertura (LSEG), coi
 * membri nel numero giusto e ritrovati tra i simboli di EODHD con la loro valuta. Il giorno di una revisione trimestrale
 * serve anche l'avviso FTSE Russell con le entrate e le uscite, e la lista deve già riportarle; dopo una revisione
 * la lista deve risultare cambiata. Altrimenti non è verificata: non si trascina l'elenco di prima, e si resta in
 * osservazione.
 */
export async function universoDelGiorno(o: { giorno: string; adesso: number; casa: string; rete: Rete; simboli: SimboloValuta[]; pausaMs?: number }): Promise<Universo> {
  const { giorno, adesso, casa } = o;
  const no = (perche: string, membri: Membro[] = [], revisione: string | null = null): Universo => ({ giorno, verificato: false, perche, membri, alle: adesso, revisione });
  const apertura = +istante(giorno, 8 * 60, FUSO_LONDRA);
  if (aperta(giorno) && adesso >= apertura + 61 * MINUTO) return no("la lista dei componenti va presa prima della scelta delle 09:01");
  const r = await o.rete(urlLista("FTSE100"), { tempoMs: 30_000 });
  let dati: unknown = null;
  try {
    dati = JSON.parse(new TextDecoder().decode(r.corpo));
  } catch {}
  const componenti = r.stato === 200 ? componentiLista(dati) : [];
  if (!componenti.length) return no(`la lista dei componenti della Borsa non si legge (risposta ${r.stato})`);
  scriviJson(fileLista(casa, giorno), { giorno, alle: new Date(adesso).toISOString(), fonte: "Borsa di Londra, componenti del FTSE 100", componenti });
  const membri = abbina(componenti, o.simboli);
  const [min, max] = TOLLERANZA.FTSE100;
  if (componenti.length < min || componenti.length > max) return no(`la lista ha ${componenti.length} componenti, fuori dalla tolleranza ${min}–${max}`, membri);
  const senza = membri.filter((m) => !m.codice).length;
  const senzaValuta = membri.filter((m) => m.codice && m.scala === null).length;
  if (senza + senzaValuta > 5) return no(`${senza} componenti senza codice EODHD e ${senzaValuta} senza valuta GBX/GBP verificata`, membri);

  // la revisione trimestrale: oggi, o tra l'ultima lista vista e oggi
  const prima = listaPrima(casa, giorno);
  const oggi = revisioniTrimestrali(aggiungiGiorni(giorno, -1), giorno)[0] ?? null;
  const inMezzo = prima ? revisioniTrimestrali(prima.giorno, aggiungiGiorni(giorno, -1))[0] ?? null : null;
  const revisione = oggi ?? inMezzo;
  if (oggi) {
    let eventi: Awaited<ReturnType<typeof avvisi>>["eventi"] = [];
    try {
      eventi = (await avvisi(casa, o.rete, aggiungiGiorni(giorno, -45), giorno, o.pausaMs)).eventi.filter((e) => e.indice === "FTSE100" && e.data === giorno);
    } catch (e) {
      return no(`revisione trimestrale effettiva oggi (${giorno}): gli avvisi FTSE Russell non si leggono (${e instanceof Error ? e.message : "errore"}); composizione non verificata`, membri, giorno);
    }
    if (!eventi.length)
      return no(`revisione trimestrale effettiva oggi (${giorno}): le variazioni non risultano negli avvisi FTSE Russell pubblici, quindi la composizione non si può verificare`, membri, giorno);
    const sedol = new Set(componenti.map((c) => c.sedol).filter(Boolean));
    const mancano = eventi.filter((e) => e.azione === "entra" && e.sedol && !sedol.has(e.sedol)).length;
    const restano = eventi.filter((e) => e.azione === "esce" && e.sedol && sedol.has(e.sedol)).length;
    const senzaSedol = eventi.filter((e) => !e.sedol).length;
    if (mancano || restano || senzaSedol)
      return no(`revisione trimestrale effettiva oggi (${giorno}): la lista della Borsa non riporta ancora tutte le variazioni dell'avviso FTSE Russell (${mancano} entrate mancanti, ${restano} uscite ancora presenti${senzaSedol ? `, ${senzaSedol} senza SEDOL` : ""})`, membri, giorno);
  } else if (inMezzo && prima) {
    const a = new Set(prima.componenti.map(chiaveComponente));
    const b = new Set(componenti.map(chiaveComponente));
    const uguali = a.size === b.size && [...a].every((k) => b.has(k));
    if (uguali) return no(`dopo la revisione trimestrale del ${inMezzo} la lista della Borsa non risulta cambiata: potrebbe non essere aggiornata`, membri, inMezzo);
  }
  return {
    giorno,
    verificato: true,
    perche: `FTSE 100 della seduta: ${componenti.length} componenti dalla lista della Borsa di Londra di stamattina${revisione ? ` (revisione del ${revisione} verificata)` : ""}; ${membri.filter((m) => m.codice && m.scala).length} con codice e valuta verificati.`,
    membri,
    alle: adesso,
    revisione,
  };
}

/** Ogni componente col suo codice EODHD (prima per ISIN, poi per codice di Borsa) e la valuta. */
export function abbina(componenti: Componente[], simboli: SimboloValuta[]): Membro[] {
  const perIsin = new Map<string, SimboloValuta[]>();
  const perCodice = new Map<string, SimboloValuta>();
  for (const s of simboli) {
    if (s.isin) perIsin.set(s.isin, [...(perIsin.get(s.isin) ?? []), s]);
    perCodice.set(s.codice, s);
  }
  const buono = (s: SimboloValuta) => scalaDi(s.valuta) !== null;
  return componenti.map((c) => {
    const tidm = c.tidm ? codiceEodhd(c.tidm) : null;
    const perC = tidm ? perCodice.get(tidm) : undefined;
    const lista = c.isin ? perIsin.get(c.isin) ?? [] : [];
    const s = (perC && (!c.isin || perC.isin === c.isin || !perC.isin) ? perC : null) ?? lista.find((x) => buono(x) && /stock/i.test(x.tipo)) ?? lista.find(buono) ?? perC ?? null;
    return { codice: s?.codice ?? null, isin: c.isin, sedol: c.sedol, valuta: s?.valuta ?? null, scala: s ? scalaDi(s.valuta) : null };
  });
}
