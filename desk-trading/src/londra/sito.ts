// Dal 27/12/2026 il sito e la piattaforma non mostrano più Londra: questo riassunto lo usano solo i test del suo servizio.
// Londra sul sito (protetto da Telegram) e sulla piattaforma del PC: solo dati derivati. Risultati in sterline
// virtuali, percentuali, ore, stati e motivi; nessuna quotazione, nessuna barra, nessun livello di prezzo, nemmeno nei
// dati che la pagina riceve. Si legge soltanto: non si crea il conto, non si tocca il servizio.
import { existsSync } from "node:fs";
import { giornoLocale, minutiLocali } from "../orologio.ts";
import { aperta, corta } from "../../ricerca/londra/calendario.ts";
import { andamento, type Conto, fileConto, fileStatoLondra, type GiornoConto, giornateSalvate, leggiGiornata, leggiJson, leggiModello } from "./archivio.ts";
import { STRATEGIA } from "./d.ts";
import { type EsitoGiornata, type Fase, FUSO_LONDRA, type Giornata, type Modalita, risultato, type StatoTitolo, VECCHI_MS } from "./giornata.ts";
import { ETICHETTA, NOMI_VERIFICHE, type NomeVerifica, RIFERIMENTO, type StatoServizio } from "./nomi.ts";

/** Dopo quanto senza battito il servizio è «fermo». */
export const FERMO_MS = 3 * 60_000;
/** Quante giornate passate vanno nello storico del sito. */
export const GIORNATE_LONDRA = 60;

const cent = (x: number) => Math.round(x * 100) / 100;
const mille = (x: number) => Math.round(x * 1000) / 1000;

export interface VerificaSito {
  nome: NomeVerifica;
  etichetta: string;
  ok: boolean | null;
  perche: string;
  alle: number | null;
}

export interface TitoloLondraSito {
  codice: string;
  rango: number;
  /** il punteggio del modello, in percentuale (probabilità stimata di un movimento del 3%) */
  punteggio: number;
  stato: StatoTitolo;
  nota: string;
  /** l'inizio dell'ultima barra arrivata e quando è arrivata (solo ore) */
  ultimaBarra: number | null;
  ricevuta: number | null;
  decisione: { verso: 1 | -1; rottura: 1 | -1; rottaAlle: number; decisaAlle: number; approvazioneAlle: number; saputaDopo: number } | null;
}

export interface PosizioneLondraSito {
  codice: string;
  rango: number;
  verso: 1 | -1;
  dalle: number;
  /** quanto si è mosso a favore (+) o contro (−) dall'entrata, in percentuale */
  percento: number;
  /** quello che farebbe chiudendo adesso, costi compresi, in GBP virtuali */
  risultato: number;
  /** stop e obiettivo, in percentuale dall'entrata (mai in prezzo) */
  stop: number;
  obiettivo: number;
  motivoIngresso: string;
}

export interface OperazioneLondraSito {
  codice: string;
  rango: number;
  verso: 1 | -1;
  dalle: number;
  alle: number;
  motivo: "target" | "stop" | "tempo" | "stima";
  /** chiusura solo contabile e stimata (la barra delle 16:15 non è arrivata) */
  stimata: boolean;
  percento: number;
  costi: number;
  netto: number;
  motivoIngresso: string;
  motivoUscita: string;
}

export interface GiornataLondraSito {
  giorno: string;
  fase: Fase;
  modalita: Modalita | null;
  esito: EsitoGiornata | null;
  motivi: string[];
  avvisi: string[];
  /** il capitale d'inizio giornata e il rendimento del giorno su quello */
  inizio: number;
  risultato: { totale: number; incassato: number; inCorso: number; costi: number };
  rendimento: number;
  scelta: { alle: number; candidati: number; idonei: number; esclusi: Record<string, number> } | null;
  titoli: TitoloLondraSito[];
  posizioni: PosizioneLondraSito[];
  operazioni: OperazioneLondraSito[];
  saltati: { codice: string; rango: number; alle: number; perche: string }[];
  verifiche: VerificaSito[];
}

export type TipoQuadro = "mai" | "fermo" | "errore" | "chiuso" | "attesa" | "verifiche" | "osservazione" | "simulazione" | "chiusa";

export interface LondraSito {
  versione: 1;
  id: "londra";
  etichetta: string;
  strategia: string;
  valuta: "GBP";
  fuso: string;
  ora: number;
  /** oggi a Londra e la Borsa adesso (08:00–16:30, aste comprese; calendario della Borsa di Londra) */
  oggiLondra: string;
  mercato: { aperto: boolean; perche: string };
  /** il servizio è acceso (batte) — diverso dalla simulazione capace di operare */
  servizio: { acceso: boolean; battito: number | null; avviato: number | null; fase: StatoServizio["fase"] | null; testo: string };
  simulazione: { attiva: boolean; perche: string };
  /** una riga sola che distingue mercato chiuso, servizio fermo, dati insufficienti, zero segnali… */
  quadro: { tipo: TipoQuadro; titolo: string; testo: string };
  verifiche: VerificaSito[];
  feed: { modo: "vivo" | "intraday" | null; mediana: number | null; massima: number | null; ultimaOsservazione: number | null; vecchio: boolean; errore: string | null; richieste: number };
  modello: { versione: string; addestramento: { dal: string; al: string; sedute: number }; periodo: { dal: string; al: string; sedute: number }; datato: true } | null;
  regole: { margine: number; obiettivo: number; stop: number; mobile: boolean; quota: number; costoLato: number; bollo: number; titoli: number };
  /** la ricerca del 2023 da cui viene la strategia: solo percentuali, fuori dal conto */
  ricerca: typeof RIFERIMENTO;
  /** il conto virtuale; null se non è ancora stato creato */
  conto: {
    capitaleIniziale: number;
    capitale: number;
    cumulato: number;
    drawdown: number;
    costi: number;
    giornate: number;
    operazioni: number;
    vinte: number;
    stimate: number;
    creato: string;
  } | null;
  /** la giornata mostrata: quella di oggi se c'è, se no l'ultima salvata */
  oggi: GiornataLondraSito | null;
  /** le ultime giornate del conto, dalla più recente */
  giornate: GiornoConto[];
  /** il capitale a fine giornata, dalla prima */
  linea: [string, number][];
}

const verificheDa = (v: Partial<Record<string, { ok: boolean | null; perche: string; alle: number | null }>> | undefined): VerificaSito[] =>
  (Object.keys(NOMI_VERIFICHE) as NomeVerifica[]).map((nome) => {
    const x = v?.[nome];
    return { nome, etichetta: NOMI_VERIFICHE[nome], ok: x?.ok ?? null, perche: x?.perche ?? "non ancora fatta", alle: x?.alle ?? null };
  });

/** Una giornata di Londra per il sito: senza prezzi, senza massimi e minimi, senza livelli. */
export function giornataLondraSito(g: Giornata): GiornataLondraSito {
  const r = risultato(g);
  return {
    giorno: g.giorno,
    fase: g.fase,
    modalita: g.modalita,
    esito: g.esito,
    motivi: [...g.motivi],
    avvisi: [...g.avvisi],
    inizio: cent(g.inizio),
    risultato: { totale: cent(r.totale), incassato: cent(r.incassato), inCorso: cent(r.inCorso), costi: cent(r.costi) },
    rendimento: g.inizio > 0 ? mille((r.totale / g.inizio) * 100) : 0,
    scelta: g.scelta ? { alle: g.scelta.alle, candidati: g.scelta.candidati, idonei: g.scelta.idonei, esclusi: { ...(g.scelta.esclusi as Record<string, number>) } } : null,
    titoli: g.titoli.map((x) => ({
      codice: x.codice,
      rango: x.rango,
      punteggio: Math.round(x.punteggio * 1000) / 10,
      stato: x.stato,
      nota: x.nota,
      ultimaBarra: x.ultimaBarraT,
      ricevuta: x.ricevutaT,
      decisione: x.decisione
        ? {
            verso: x.decisione.verso,
            rottura: x.decisione.rottura,
            rottaAlle: x.decisione.decisaT - (x.decisione.quando - x.decisione.rottaM) * 60_000,
            decisaAlle: x.decisione.decisaT,
            approvazioneAlle: x.decisione.approvazioneT,
            saputaDopo: Math.round((x.decisione.sapputaT - x.decisione.decisaT) / 1000),
          }
        : null,
    })),
    posizioni: g.posizioni.map((p) => {
      const percento = p.verso * (p.ultimaC / p.p - 1) * 100;
      const inCorso = risultato({ ...g, operazioni: [], posizioni: [p] }).inCorso;
      return {
        codice: p.codice,
        rango: p.rango,
        verso: p.verso,
        dalle: p.entrataT,
        percento: mille(percento),
        risultato: cent(inCorso),
        stop: mille(-STRATEGIA.stop * 100),
        obiettivo: mille(STRATEGIA.obiettivo * 100),
        motivoIngresso: p.motivoIngresso,
      };
    }),
    operazioni: [...g.operazioni].reverse().map((o) => ({
      codice: o.codice,
      rango: o.rango,
      verso: o.verso,
      dalle: o.entrataT,
      alle: o.uscitaT,
      motivo: o.motivo,
      stimata: o.stimata,
      percento: mille(o.percento),
      costi: cent(o.costi),
      netto: cent(o.netto),
      motivoIngresso: o.motivoIngresso,
      motivoUscita: o.motivoUscita,
    })),
    saltati: g.saltati.map((s) => ({ codice: s.codice, rango: s.rango, alle: s.alle, perche: s.perche })),
    verifiche: verificheDa(g.verifiche),
  };
}

const TITOLI_ESITO: Record<EsitoGiornata, string> = {
  operativa: "Giornata operativa",
  "zero segnali": "Zero segnali",
  "dati insufficienti": "Dati insufficienti",
  osservazione: "Solo osservazione",
  "servizio avviato tardi": "Servizio avviato tardi",
  "seduta corta": "Seduta corta: niente ingressi",
};

function quadroDi(st: StatoServizio | null, acceso: boolean, oggi: GiornataLondraSito | null, adesso: number): LondraSito["quadro"] {
  if (!st) return { tipo: "mai", titolo: "Servizio mai acceso", testo: "Londra non ha ancora scritto il suo stato: sul PC si accende con «bun run desk-londra accendi»." };
  if (!acceso) {
    const da = Math.round((adesso - st.battito) / 60_000);
    return { tipo: "fermo", titolo: "Servizio fermo", testo: `Nessun segno di vita da ${da < 120 ? `${da} minut${da === 1 ? "o" : "i"}` : da < 48 * 60 ? `${Math.floor(da / 60)} ore` : `${Math.floor(da / 1440)} giorni`}: la simulazione non opera.` };
  }
  if (st.fase === "errore") return { tipo: "errore", titolo: "Errore del servizio", testo: st.testo };
  if (st.fase === "mercato chiuso") return { tipo: "chiuso", titolo: "Mercato chiuso · verifica in attesa", testo: st.testo };
  if (st.fase === "in attesa") return { tipo: "attesa", titolo: "In attesa delle verifiche", testo: st.testo };
  if (st.fase === "verifiche" || st.fase === "scelta") return { tipo: "verifiche", titolo: st.fase === "scelta" ? "Scelta delle 09:01" : "Verifiche del mattino", testo: st.testo };
  if (st.fase === "segnali") return st.modalita === "simulazione" ? { tipo: "simulazione", titolo: "Simulazione attiva", testo: st.testo } : { tipo: "osservazione", titolo: "In osservazione", testo: st.testo };
  const esito = oggi?.esito ?? null;
  return { tipo: "chiusa", titolo: esito ? TITOLI_ESITO[esito] : "Giornata chiusa", testo: st.testo };
}

/** Londra per il sito, da ~/.desk-trading-londra: si legge e basta. */
export function londraSito(casa: string, adesso = Date.now(), quanteGiornate = 30): LondraSito {
  const st = leggiJson<StatoServizio>(fileStatoLondra(casa));
  const acceso = !!st && adesso - st.battito < FERMO_MS && st.simulazione?.perche !== "servizio fermo";
  const conto = existsSync(fileConto(casa)) ? leggiJson<Conto>(fileConto(casa)) : null;
  const salvate = giornateSalvate(casa);
  const ultimo = salvate.at(-1) ?? null;
  const g = ultimo ? leggiGiornata(st?.giorno && salvate.includes(st.giorno) ? st.giorno : ultimo, casa) : null;
  const oggi = g ? giornataLondraSito(g) : null;
  const a = conto ? andamento(conto, oggi && oggi.fase !== "chiusa" ? oggi.risultato.inCorso : 0) : null;
  const giornate = conto ? [...conto.giornate].reverse().slice(0, quanteGiornate) : [];
  const oggiLondra = giornoLocale(adesso, FUSO_LONDRA);
  const mm = minutiLocali(adesso, FUSO_LONDRA);
  const seduta = aperta(oggiLondra);
  const fineSeduta = corta(oggiLondra) ? 12 * 60 + 30 : 16 * 60 + 30;
  const mercato = !seduta
    ? { aperto: false, perche: "oggi la Borsa di Londra è chiusa" }
    : mm < 8 * 60
      ? { aperto: false, perche: "apre alle 08:00 di Londra" + (corta(oggiLondra) ? " (seduta corta)" : "") }
      : mm >= fineSeduta
        ? { aperto: false, perche: "chiusa alle " + (corta(oggiLondra) ? "12:30" : "16:30") + " di Londra" }
        : { aperto: true, perche: "aperta fino alle " + (corta(oggiLondra) ? "12:30" : "16:30") + " di Londra" + (corta(oggiLondra) ? " (seduta corta: niente ingressi)" : "") };
  const vecchio = !!st && st.fase === "segnali" && (st.feed.ultimaOsservazione === null || adesso - st.feed.ultimaOsservazione >= VECCHI_MS);
  return {
    versione: 1,
    id: "londra",
    etichetta: st?.etichetta ?? ETICHETTA,
    strategia: "D — Falsa rottura",
    valuta: "GBP",
    fuso: FUSO_LONDRA,
    ora: adesso,
    oggiLondra,
    mercato,
    servizio: { acceso, battito: st?.battito ?? null, avviato: st?.avviato ?? null, fase: st?.fase ?? null, testo: st?.testo ?? "Servizio mai acceso." },
    simulazione: acceso && st ? st.simulazione : { attiva: false, perche: st ? "servizio fermo" : "servizio mai acceso" },
    quadro: quadroDi(st, acceso, oggi, adesso),
    verifiche: verificheDa(st?.verifiche),
    feed: {
      modo: st?.feed.modo ?? null,
      mediana: st?.feed.mediana ?? null,
      massima: st?.feed.massima ?? null,
      ultimaOsservazione: st?.feed.ultimaOsservazione ?? null,
      vecchio,
      errore: st?.feed.errore ?? null,
      richieste: st?.feed.richieste ?? 0,
    },
    // il file congelato fa fede (appena «bun run desk-londra modello» l'ha scritto); se no, quello visto dal servizio
    modello: (() => {
      const m = leggiModello(casa);
      const x = "modello" in m ? m.modello : st?.modello;
      return x ? { versione: x.versione, addestramento: x.addestramento, periodo: x.periodo, datato: true as const } : null;
    })(),
    regole: {
      margine: mille(STRATEGIA.margine * 100),
      obiettivo: mille(STRATEGIA.obiettivo * 100),
      stop: mille(STRATEGIA.stop * 100),
      mobile: STRATEGIA.mobile,
      quota: mille(STRATEGIA.quota * 100),
      costoLato: mille(STRATEGIA.costoLato * 100),
      bollo: mille(STRATEGIA.bollo * 100),
      titoli: STRATEGIA.titoli,
    },
    ricerca: { ...RIFERIMENTO },
    conto:
      conto && a
        ? {
            capitaleIniziale: conto.capitaleIniziale,
            capitale: cent(a.capitale),
            cumulato: mille(a.cumulato),
            drawdown: mille(a.drawdown),
            costi: cent(a.costi),
            giornate: conto.giornate.length,
            operazioni: conto.giornate.reduce((s, x) => s + x.operazioni, 0),
            vinte: conto.giornate.reduce((s, x) => s + x.vinte, 0),
            stimate: conto.giornate.reduce((s, x) => s + x.stimate, 0),
            creato: conto.creato,
          }
        : null,
    oggi,
    giornate: giornate.map((x) => ({ ...x, inizio: cent(x.inizio), risultato: cent(x.risultato), fine: cent(x.fine), costi: cent(x.costi) })),
    linea: conto ? conto.giornate.map((x): [string, number] => [x.giorno, cent(x.fine)]) : [],
  };
}

/** Le giornate passate di Londra per lo storico del sito (dalla più recente), e la firma che cambia quando cambiano. */
export function storicoLondra(casa: string, quante = GIORNATE_LONDRA): { firma: string; leggi: () => GiornataLondraSito[] } {
  const giorni = giornateSalvate(casa).slice(-quante).reverse();
  const firma = giorni.map((d) => `${d}:${leggiGiornata(d, casa)?.aggiornata ?? 0}`).join(",");
  return {
    firma,
    leggi: () =>
      giorni
        .map((d) => leggiGiornata(d, casa))
        .filter((g): g is Giornata => g !== null && g.fase === "chiusa")
        .map(giornataLondraSito),
  };
}

/** Lo storico dei desk con in più le giornate di Londra (un campo a parte: i desk di prima restano come sono). */
export function conStoricoLondra<S extends object>(desk: { firma: string; leggi: () => S }, casa: string): { firma: string; leggi: () => S & { londra: GiornataLondraSito[] } } {
  const l = storicoLondra(casa);
  return { firma: `${desk.firma}|londra:${l.firma}`, leggi: () => ({ ...desk.leggi(), londra: l.leggi() }) };
}

// ───────────────────────────── /londra nel bot del sito

const gbp = (x: number) => `${x < 0 ? "−" : x > 0 ? "+" : ""}${Math.abs(x).toFixed(2).replace(".", ",")} GBP`;
const pc = (x: number) => `${x < 0 ? "−" : x > 0 ? "+" : ""}${Math.abs(x).toFixed(3).replace(".", ",")}%`;
const verso = (v: 1 | -1) => (v === 1 ? "LONG" : "SHORT");
const USCITE: Record<OperazioneLondraSito["motivo"], string> = { target: "obiettivo", stop: "stop", tempo: "16:15", stima: "chiusura stimata" };

/**
 * La risposta a /londra del bot del sito (il bot che c'è già: nessun bot nuovo in ascolto). Gli stessi dati derivati
 * della pagina: stato, verifiche, risultati in GBP virtuali e percentuali, ore di Londra. Nessun prezzo.
 */
export function testoLondraTelegram(l: LondraSito | null | undefined): string {
  if (!l) return "Londra non è collegata a questo sito: sul PC non trovo la sua cartella.";
  const ora = (t: number | null) => (t === null ? "–" : new Date(t).toLocaleTimeString("it-IT", { timeZone: FUSO_LONDRA, hour: "2-digit", minute: "2-digit" }));
  const r: string[] = [l.etichetta, "", l.quadro.testo.startsWith(l.quadro.titolo) ? l.quadro.testo : `${l.quadro.titolo}. ${l.quadro.testo}`.replace(/\.\.$/, ".")];
  r.push(
    `Servizio: ${l.servizio.acceso ? `acceso (ultimo segno alle ${ora(l.servizio.battito)} di Londra)` : l.servizio.battito ? `fermo dal${giornoLocale(l.servizio.battito, FUSO_LONDRA) === l.oggiLondra ? "le" : ` ${giornoLocale(l.servizio.battito, FUSO_LONDRA).slice(8, 10)}/${giornoLocale(l.servizio.battito, FUSO_LONDRA).slice(5, 7)} alle`} ${ora(l.servizio.battito)} di Londra` : "mai acceso"} · simulazione: ${l.simulazione.attiva ? "può operare" : `no (${l.simulazione.perche})`}.`,
  );
  const f = l.feed;
  if (f.modo || f.ultimaOsservazione) r.push(`Feed: ${f.modo === "vivo" ? "dal vivo" : f.modo === "intraday" ? "intraday" : "non ancora scelto"}${f.ultimaOsservazione ? `, ultima osservazione ${ora(f.ultimaOsservazione)}` : ""}${f.vecchio ? " ⚠️ dati vecchi di 3 minuti o più: niente ingressi" : ""}${f.errore ? ` · ${f.errore}` : ""}.`);
  const no = l.verifiche.filter((v) => v.ok === false);
  if (no.length) r.push(`Verifiche non passate: ${no.map((v) => `${v.etichetta} (${v.perche})`).join("; ")}.`);
  const g = l.oggi;
  if (g) {
    const quando = g.giorno === l.oggiLondra ? "Oggi" : `Ultima giornata (${g.giorno})`;
    r.push("", `${quando}: ${gbp(g.risultato.totale)} (${pc(g.rendimento)}) · ${g.posizioni.length} aperte, ${g.operazioni.length} chiuse${g.risultato.costi ? ` · costi ${g.risultato.costi.toFixed(2).replace(".", ",")} GBP` : ""}.`);
    for (const p of g.posizioni) r.push(`• ${verso(p.verso)} ${p.codice} dalle ${ora(p.dalle)}: ${gbp(p.risultato)} adesso (${pc(p.percento)}), stop ${pc(p.stop)}, obiettivo ${pc(p.obiettivo)}`);
    for (const o of [...g.operazioni].reverse()) r.push(`• ${verso(o.verso)} ${o.codice} ${ora(o.dalle)}→${ora(o.alle)}, uscita ${USCITE[o.motivo]}${o.stimata ? " (stimata)" : ""}: ${gbp(o.netto)} netto`);
    for (const s of g.saltati) r.push(`• ${s.codice} saltato alle ${ora(s.alle)}: ${s.perche}`);
  }
  const c = l.conto;
  r.push("", c ? `Conto virtuale: ${c.capitale.toFixed(2).replace(".", ",")} GBP · cumulato ${pc(c.cumulato)} · calo massimo ${Math.abs(c.drawdown).toFixed(3).replace(".", ",")}% · ${c.operazioni} operazioni in ${c.giornate} giornate.` : "Conto virtuale: non ancora creato (lo crea il servizio, una volta sola, con 10.000 GBP).");
  r.push("Sterline virtuali, mai sommate a euro o dollari. Nessun ordine vero, nessun conto.");
  return r.join("\n");
}
