// Il foglio Excel di una prova: tutte le operazioni una per riga, e intorno il riepilogo che serve a leggerle.
// Lo scrivono «bun run storico» alla fine e la prova automatica a ogni chiusura.
import { basename, dirname, join } from "node:path";
import { giornoLocale, lunediDi, oraLocale } from "./orologio.ts";
import { dirBarre, fileRegole } from "./percorsi.ts";
import type { Regole } from "./regole.ts";
import { centesimi, type Movimento } from "./tipi.ts";
import { type Cella, type Foglio, giornoExcel, type Riga, type Stile, type Valore, xlsx } from "./xlsx.ts";

/** Un acquisto con la sua vendita. Se la vendita non c'è ancora, la posizione è rimasta aperta. */
export interface Operazione {
  titolo: string;
  regola: string;
  compratoAlle: number;
  prezzoIngresso: number;
  pezzi: number;
  vendutoAlle: number | null;
  prezzoUscita: number | null;
  /** quello che ha registrato il portafoglio simulato alla vendita */
  risultato: number | null;
  /** perché si è venduto: stop, obiettivo, regola, chiusura, emergenza */
  uscita: string | null;
}

/** Mette insieme ogni vendita col suo acquisto. In coda restano le posizioni ancora aperte. */
export function operazioni(movimenti: Movimento[]): Operazione[] {
  const aperte = new Map<string, { ts: number; prezzo: number; pezzi: number; regola: string }>();
  const fatte: Operazione[] = [];
  for (const m of movimenti) {
    const p = aperte.get(m.titolo);
    if (m.lato === "compra") {
      if (p) {
        // Un secondo acquisto sullo stesso titolo si somma al primo, al prezzo medio: come fa il portafoglio.
        p.prezzo = (p.prezzo * p.pezzi + m.prezzo * m.quantita) / (p.pezzi + m.quantita);
        p.pezzi += m.quantita;
      } else aperte.set(m.titolo, { ts: m.ts, prezzo: m.prezzo, pezzi: m.quantita, regola: m.regola });
      continue;
    }
    // Una vendita senza il suo acquisto non dovrebbe capitare: nel caso, il prezzo d'ingresso si ricava dal risultato.
    const ingresso = p?.prezzo ?? (m.risultato === null ? m.prezzo : m.prezzo - m.risultato / m.quantita);
    fatte.push({
      titolo: m.titolo,
      regola: p?.regola ?? m.regola,
      compratoAlle: p?.ts ?? m.ts,
      prezzoIngresso: ingresso,
      pezzi: m.quantita,
      vendutoAlle: m.ts,
      prezzoUscita: m.prezzo,
      risultato: m.risultato ?? centesimi((m.prezzo - ingresso) * m.quantita),
      uscita: m.motivo,
    });
    if (p) {
      p.pezzi -= m.quantita;
      if (p.pezzi <= 0) aperte.delete(m.titolo);
    }
  }
  fatte.sort((a, b) => a.compratoAlle - b.compratoAlle);
  for (const [titolo, p] of aperte) fatte.push({ titolo, regola: p.regola, compratoAlle: p.ts, prezzoIngresso: p.prezzo, pezzi: p.pezzi, vendutoAlle: null, prezzoUscita: null, risultato: null, uscita: null });
  return fatte;
}

const USCITE: Record<string, string> = {
  stop: "stop",
  obiettivo: "obiettivo",
  regola: "uscita della regola",
  chiusura: "chiusura della giornata",
  emergenza: "/stop",
};
/** Come si legge nel foglio il motivo di una vendita. */
export const comeUscita = (motivo: string | null): string => (motivo === null ? "ancora aperta" : (USCITE[motivo] ?? motivo));

export interface GiornoFoglio {
  giorno: string;
  /** i segnali del tecnico e le proposte: li conosce solo chi ha la pagella della giornata */
  segnali?: number;
  proposte?: number;
  acquisti: number;
  vendite: number;
  incassato: number;
  /** saldo più posizioni aperte, alla fine di quel giorno */
  patrimonio?: number;
  note?: string;
}

/** Una riga per ogni giorno in cui si è comprato o venduto, contando solo i movimenti: serve dove le pagelle non ci sono. */
export function giorniDaiMovimenti(movimenti: Movimento[], fuso: string): GiornoFoglio[] {
  const giorni = new Map<string, GiornoFoglio>();
  for (const m of movimenti) {
    const giorno = giornoLocale(m.ts, fuso);
    let g = giorni.get(giorno);
    if (!g) giorni.set(giorno, (g = { giorno, acquisti: 0, vendite: 0, incassato: 0 }));
    if (m.lato === "compra") g.acquisti++;
    else g.vendite++;
    g.incassato = centesimi(g.incassato + (m.risultato ?? 0));
  }
  return [...giorni.values()].sort((a, b) => a.giorno.localeCompare(b.giorno));
}

export interface DatiFoglio {
  /** che prova è, come va scritto nel titolo: «Prova storica», «Prova automatica» */
  prova: string;
  /** in due parole, come sono state decise le operazioni: finisce nella riga sotto il titolo */
  come: string;
  regole: Regole;
  movimenti: Movimento[];
  giornate: GiornoFoglio[];
  /** saldo più posizioni aperte all'ultimo prezzo, alla fine */
  patrimonio: number;
  /** l'ultimo prezzo dei titoli rimasti aperti */
  prezzi?: Record<string, number>;
  /** come si chiama il file delle regole (REGOLE.md, REGOLE.nasdaq.md) */
  fileRegole?: string;
}

const dataIt = (giorno: string): string => `${giorno.slice(8, 10)}/${giorno.slice(5, 7)}/${giorno.slice(0, 4)}`;
const TESTA: Stile = { carattere: "testa", sfondo: "scuro", aCapo: true, allinea: "centro" };
const TESTA_CALCOLATA: Stile = { ...TESTA, sfondo: "calcolata" };
const PICCOLO: Stile = { carattere: "piccolo" };
const NOTA: Stile = { carattere: "piccolo", rientro: true };
const GRASSO: Stile = { carattere: "grassetto" };
const esito = (x: number | null): Stile["sfondo"] => (x === null || x === 0 ? undefined : x > 0 ? "verde" : "rosso");
const data = (giorno: string, stile: Stile = {}): Cella => ({ v: giornoExcel(giorno), stile: { formato: "data", allinea: "centro", riga: true, ...stile } });
const testo = (v: Valore, stile: Stile = {}): Cella => ({ v, stile: { riga: true, ...stile } });
const numero = (v: number | null, formato: Stile["formato"], stile: Stile = {}): Cella => ({ v, stile: { formato, riga: true, ...stile } });
/** Un paragrafo che va a capo da solo: l'altezza della riga si stima dalla lunghezza, perché non tutti i programmi la calcolano. */
const paragrafo = (frase: string, larghezza: number, stile: Stile = {}): Riga => ({ celle: [{ v: frase, stile: { aCapo: true, ...stile } }], altezza: Math.max(15, Math.ceil(frase.length / (larghezza * 1.05)) * 13 + 4) });

const PRIMA_RIGA = 5;
/** Le colonne del foglio «Operazioni», nell'ordine in cui compaiono. */
const COLONNE_OPERAZIONI = ["Titolo", "Giorno", "Settimana del", "Comprata alle", "Prezzo d'ingresso", "Venduta alle", "Prezzo d'uscita", "Pezzi", "Importo comprato", "Risultato", "Risultato %", "Come è uscita", "Tenuta per (minuti)"];
const [C_TITOLO, C_INGRESSO, C_USCITA, C_PEZZI, C_RISULTATO, C_COME] = ["A", "E", "G", "H", "J", "L"] as const;

/** Il contenuto del file .xlsx: «In breve», «Operazioni», «Giorno per giorno», «Per titolo», «Come leggere». */
export function foglioOperazioni(d: DatiFoglio): Uint8Array {
  const { fuso, mioFuso } = d.regole.orari;
  const { capitale } = d.regole.limiti;
  const ops = operazioni(d.movimenti);
  const chiuse = ops.filter((o) => o.vendutoAlle !== null);
  const aperte = ops.filter((o) => o.vendutoAlle === null);
  const ultima = PRIMA_RIGA + Math.max(ops.length, 1) - 1;
  const zona = (c: string, fissa = false) => (fissa ? `Operazioni!$${c}$${PRIMA_RIGA}:$${c}$${ultima}` : `Operazioni!${c}${PRIMA_RIGA}:${c}${ultima}`);
  const regoleFile = d.fileRegole ?? basename(fileRegole());
  const ora = (t: number, giornoDiPartenza?: string): string => {
    const giorno = giornoLocale(t, fuso);
    const altroGiorno = giornoDiPartenza && giorno !== giornoDiPartenza ? `${giorno.slice(8, 10)}/${giorno.slice(5, 7)} ` : "";
    return `${altroGiorno}${oraLocale(t, fuso)}${mioFuso === fuso ? "" : ` (${oraLocale(t, mioFuso)} da te)`}`;
  };

  // ───────────── Operazioni
  const righeOperazioni: Riga[] = ops.map((o, n) => {
    const r = PRIMA_RIGA + n;
    const giorno = giornoLocale(o.compratoAlle, fuso);
    const aperta = o.vendutoAlle === null;
    const sfondo = aperta ? "giallo" : undefined;
    const prezzoAdesso = aperta ? (d.prezzi?.[o.titolo] ?? null) : o.prezzoUscita;
    return {
      celle: [
        testo(o.titolo, { carattere: "grassetto", sfondo }),
        data(giorno, { sfondo }),
        data(lunediDi(giorno), { sfondo }),
        testo(ora(o.compratoAlle), { allinea: "centro", sfondo }),
        numero(o.prezzoIngresso, "prezzo", { sfondo }),
        testo(aperta ? "ancora aperta" : ora(o.vendutoAlle!, giorno), { allinea: "centro", sfondo }),
        numero(aperta ? null : o.prezzoUscita, "prezzo", { sfondo }),
        numero(o.pezzi, "intero", { sfondo }),
        { v: centesimi(o.prezzoIngresso * o.pezzi), formula: `ROUND(${C_INGRESSO}${r}*${C_PEZZI}${r},2)`, stile: { formato: "soldi", riga: true, sfondo } },
        numero(o.risultato, "soldi", { carattere: "grassetto", sfondo: aperta ? sfondo : esito(o.risultato) }),
        aperta
          ? numero(null, "percento", { sfondo })
          : { v: o.prezzoIngresso > 0 ? o.prezzoUscita! / o.prezzoIngresso - 1 : null, formula: `IF(${C_INGRESSO}${r}>0,${C_USCITA}${r}/${C_INGRESSO}${r}-1,"")`, stile: { formato: "percento", riga: true } },
        testo(aperta ? `ancora aperta${prezzoAdesso === null ? "" : ` (ultimo prezzo ${+prezzoAdesso.toFixed(4)})`}` : comeUscita(o.uscita), { sfondo, rientro: true }),
        numero(aperta ? null : Math.round((o.vendutoAlle! - o.compratoAlle) / 60_000), "intero", { sfondo }),
      ],
    };
  });
  const fuoriFuso = mioFuso === fuso ? "" : ` Le ore sono quelle della borsa (${fuso}); tra parentesi le tue.`;
  const fOperazioni: Foglio = {
    nome: "Operazioni",
    larghezze: [13, 12, 12, mioFuso === fuso ? 12 : 22, 12, mioFuso === fuso ? 13 : 24, 12, 8, 12, 12, 11, 24, 11],
    ferme: PRIMA_RIGA - 1,
    filtro: { riga: PRIMA_RIGA - 1, colonne: COLONNE_OPERAZIONI.length, ultima: PRIMA_RIGA + ops.length - 1 },
    diTraverso: true,
    righe: [
      { celle: [{ v: `${d.prova} — tutte le operazioni, una per riga`, stile: { carattere: "titolo" } }], altezza: 22 },
      { celle: [{ v: `SIMULAZIONE: nessun ordine vero. Ogni riga è un acquisto con la sua vendita.${fuoriFuso} Le righe gialle sono posizioni non ancora vendute.`, stile: PICCOLO }] },
      { celle: [] },
      { celle: COLONNE_OPERAZIONI.map((c, i) => ({ v: c, stile: i === 8 || i === 10 ? TESTA_CALCOLATA : TESTA })), altezza: 30 },
      ...(ops.length ? righeOperazioni : [{ celle: [{ v: "Nessuna operazione: in questo periodo le regole non hanno mai fatto scattare un acquisto.", stile: PICCOLO } as Cella] }]),
    ],
  };

  // ───────────── Giorno per giorno
  const conPagella = d.giornate.some((g) => g.segnali !== undefined);
  const conPatrimonio = d.giornate.some((g) => g.patrimonio !== undefined);
  const colonneGiorni = ["Giorno", ...(conPagella ? ["Segnali d'acquisto", "Proposte"] : []), "Acquisti", "Vendite", "Incassato nel giorno", ...(conPatrimonio ? ["Patrimonio a fine giornata"] : []), "Note"];
  const fGiorni: Foglio = {
    nome: "Giorno per giorno",
    larghezze: [12, ...(conPagella ? [10, 10] : []), 10, 10, 13, ...(conPatrimonio ? [14] : []), 60],
    ferme: PRIMA_RIGA - 1,
    diTraverso: true,
    righe: [
      { celle: [{ v: `${d.prova} — giorno per giorno`, stile: { carattere: "titolo" } }], altezza: 22 },
      { celle: [{ v: conPagella ? "«Segnali» sono le volte che la regola d'acquisto è scattata; «Proposte» sono le proposte preparate, di acquisto e di vendita. «Incassato» conta le vendite fatte quel giorno." : "Ci sono solo i giorni in cui si è comprato o venduto. «Incassato» conta le vendite fatte quel giorno.", stile: PICCOLO }] },
      { celle: [] },
      { celle: colonneGiorni.map((c) => ({ v: c, stile: TESTA })), altezza: 30 },
      ...d.giornate.map((g) => ({
        celle: [
          data(g.giorno),
          ...(conPagella ? [numero(g.segnali ?? null, "intero"), numero(g.proposte ?? null, "intero")] : []),
          numero(g.acquisti, "intero"),
          numero(g.vendite, "intero"),
          numero(g.incassato, "soldi", { sfondo: esito(g.incassato) }),
          ...(conPatrimonio ? [numero(g.patrimonio ?? null, "soldi")] : []),
          testo(g.note ?? "", { rientro: true }),
        ],
      })),
    ],
  };

  // ───────────── Per titolo
  const perTitolo = new Map<string, { chiuse: number; vinte: number; perse: number; risultato: number }>();
  for (const o of chiuse) {
    let t = perTitolo.get(o.titolo);
    if (!t) perTitolo.set(o.titolo, (t = { chiuse: 0, vinte: 0, perse: 0, risultato: 0 }));
    t.chiuse++;
    if (o.risultato! > 0) t.vinte++;
    if (o.risultato! < 0) t.perse++;
    t.risultato = centesimi(t.risultato + o.risultato!);
  }
  const titoliInOrdine = [...perTitolo].sort((a, b) => b[1].risultato - a[1].risultato || a[0].localeCompare(b[0]));
  const maiVenduti = d.regole.titoli.length - new Set(ops.map((o) => o.titolo)).size;
  const fTitoli: Foglio = {
    nome: "Per titolo",
    larghezze: [14, 12, 12, 12, 14, 14],
    ferme: PRIMA_RIGA - 1,
    diTraverso: true,
    righe: [
      { celle: [{ v: `${d.prova} — titolo per titolo`, stile: { carattere: "titolo" } }], altezza: 22 },
      { celle: [{ v: "Dal titolo che ha reso di più a quello che ha perso di più. Contano le operazioni chiuse.", stile: PICCOLO }] },
      { celle: [{ v: maiVenduti === 1 ? `Un altro titolo di ${regoleFile} non è mai stato comprato.` : maiVenduti > 1 ? `Gli altri ${maiVenduti} titoli di ${regoleFile} non sono mai stati comprati.` : "", stile: PICCOLO }] },
      { celle: ["Titolo", "Operazioni chiuse", "In guadagno", "In perdita", "Risultato", "Media a operazione"].map((c, i) => ({ v: c, stile: i === 0 ? TESTA : TESTA_CALCOLATA })), altezza: 30 },
      ...titoliInOrdine.map(([titolo, t], n) => {
        const r = PRIMA_RIGA + n;
        const suoi = `${zona(C_TITOLO, true)},A${r}`;
        return {
          celle: [
            testo(titolo, { carattere: "grassetto" }),
            { v: t.chiuse, formula: `COUNTIFS(${suoi},${zona(C_RISULTATO, true)},"<>")`, stile: { formato: "intero", riga: true } },
            { v: t.vinte, formula: `COUNTIFS(${suoi},${zona(C_RISULTATO, true)},">0")`, stile: { formato: "intero", riga: true } },
            { v: t.perse, formula: `COUNTIFS(${suoi},${zona(C_RISULTATO, true)},"<0")`, stile: { formato: "intero", riga: true } },
            { v: t.risultato, formula: `SUMIF(${suoi},${zona(C_RISULTATO, true)})`, stile: { formato: "soldi", riga: true, carattere: "grassetto", sfondo: esito(t.risultato) } },
            { v: centesimi(t.risultato / t.chiuse), formula: `IF(B${r}>0,ROUND(E${r}/B${r},2),"")`, stile: { formato: "soldi", riga: true } },
          ] as Cella[],
        };
      }),
    ],
  };

  // ───────────── In breve
  const incassato = centesimi(chiuse.reduce((s, o) => s + o.risultato!, 0));
  const risultato = centesimi(d.patrimonio - capitale);
  const vinte = chiuse.filter((o) => o.risultato! > 0);
  const perse = chiuse.filter((o) => o.risultato! < 0);
  const media = (xs: Operazione[]) => (xs.length ? centesimi(xs.reduce((s, o) => s + o.risultato!, 0) / xs.length) : 0);
  const perGiorno = [...d.giornate].sort((a, b) => a.incassato - b.incassato);
  const migliore = perGiorno.at(-1);
  const peggiore = perGiorno[0];
  const verbo = risultato > 0 ? `GUADAGNATO ${risultato.toFixed(2)}` : risultato < 0 ? `PERSO ${Math.abs(risultato).toFixed(2)}` : "NÉ GUADAGNATO NÉ PERSO";
  const periodo = d.giornate.length ? (d.giornate.length === 1 ? `il ${dataIt(d.giornate[0]!.giorno)}` : `dal ${dataIt(d.giornate[0]!.giorno)} al ${dataIt(d.giornate.at(-1)!.giorno)}`) : "";
  const voci: { nome: string; cella: Cella | Valore; nota?: string }[] = [];
  // Sopra le voci ci sono tre righe (titolo, avviso, com'è andata): la voce numero n sta alla riga n + 3. Serve alle formule.
  const voce = (nome: string, cella: Cella | Valore, nota = ""): number => voci.push({ nome, cella, nota }) + 3;
  const rCapitale = voce("Capitale di partenza", { v: capitale, stile: { formato: "soldi" } }, `È il «capitale simulato» scritto in ${regoleFile}.`);
  const rPatrimonio = voce("Patrimonio alla fine", { v: d.patrimonio, stile: { formato: "soldi" } }, aperte.length ? "I soldi rimasti più le posizioni ancora aperte, contate all'ultimo prezzo." : "I soldi rimasti alla fine: non c'è niente di aperto.");
  voce("Risultato", { v: risultato, formula: `B${rPatrimonio}-B${rCapitale}`, stile: { formato: "soldi", carattere: "grassetto", sfondo: esito(risultato) } }, "Patrimonio alla fine meno capitale di partenza.");
  voce("Risultato in percentuale", { v: capitale ? risultato / capitale : null, formula: `IF(B${rCapitale}>0,B${rPatrimonio}/B${rCapitale}-1,"")`, stile: { formato: "percento" } });
  voce("", null);
  voce(conPagella ? "Giornate" : "Giornate con operazioni", { v: d.giornate.length, stile: { formato: "intero" } }, periodo);
  voce("Titoli seguiti", { v: d.regole.titoli.length, stile: { formato: "intero" } }, `Quelli elencati in ${regoleFile}.`);
  const rChiuse = voce("Operazioni chiuse", { v: chiuse.length, formula: `COUNT(${zona(C_RISULTATO)})`, stile: { formato: "intero" } }, "Un acquisto con la sua vendita conta per una.");
  const rVinte = voce("  chiuse in guadagno", { v: vinte.length, formula: `COUNTIF(${zona(C_RISULTATO)},">0")`, stile: { formato: "intero" } });
  const rPerse = voce("  chiuse in perdita", { v: perse.length, formula: `COUNTIF(${zona(C_RISULTATO)},"<0")`, stile: { formato: "intero" } });
  voce("  quante in guadagno, su cento", { v: chiuse.length ? vinte.length / chiuse.length : null, formula: `IF(B${rChiuse}>0,B${rVinte}/B${rChiuse},"")`, stile: { formato: "quota" } });
  voce("Guadagno medio di una chiusa in guadagno", { v: media(vinte), formula: `IF(B${rVinte}>0,ROUND(SUMIF(${zona(C_RISULTATO)},">0")/B${rVinte},2),0)`, stile: { formato: "soldi" } });
  voce("Perdita media di una chiusa in perdita", { v: media(perse), formula: `IF(B${rPerse}>0,ROUND(SUMIF(${zona(C_RISULTATO)},"<0")/B${rPerse},2),0)`, stile: { formato: "soldi" } }, "Se le perdite sono più grosse dei guadagni, servono molte più operazioni vinte che perse per andare in pari.");
  voce("Incassato dalle operazioni chiuse", { v: incassato, formula: `SUM(${zona(C_RISULTATO)})`, stile: { formato: "soldi" } }, "La somma della colonna «Risultato» del foglio «Operazioni».");
  if (aperte.length) {
    voce("Posizioni ancora aperte alla fine", { v: aperte.length, stile: { formato: "intero" } }, aperte.map((o) => o.titolo).join(", "));
    voce("  guadagno o perdita in sospeso su queste", { v: centesimi(risultato - incassato), stile: { formato: "soldi" } }, "Quanto valgono in più o in meno di quando sono state comprate, all'ultimo prezzo: non è ancora incassato.");
  }
  voce("", null);
  voce("Uscite per obiettivo raggiunto", { v: chiuse.filter((o) => o.uscita === "obiettivo").length, formula: `COUNTIF(${zona(C_COME)},"${comeUscita("obiettivo")}")`, stile: { formato: "intero" } }, "Il prezzo è salito fino all'obiettivo della regola.");
  voce("Uscite per stop", { v: chiuse.filter((o) => o.uscita === "stop").length, formula: `COUNTIF(${zona(C_COME)},"${comeUscita("stop")}")`, stile: { formato: "intero" } }, "Il prezzo è sceso fino al limite di perdita della regola.");
  voce("Uscite alla chiusura della giornata", { v: chiuse.filter((o) => o.uscita === "chiusura").length, formula: `COUNTIF(${zona(C_COME)},"${comeUscita("chiusura")}")`, stile: { formato: "intero" } }, `All'ora di chiusura di ${regoleFile} si vende quello che è rimasto.`);
  const altre = chiuse.filter((o) => !["obiettivo", "stop", "chiusura"].includes(o.uscita ?? "")).length;
  if (altre) voce("Altre uscite", { v: altre, stile: { formato: "intero" } }, "Uscita scritta nella regola, oppure /stop.");
  if (migliore && peggiore && d.giornate.length > 1) {
    voce("", null);
    voce("Giornata migliore", { v: giornoExcel(migliore.giorno), stile: { formato: "data", allinea: "destra" } }, `incassato ${migliore.incassato >= 0 ? "+" : ""}${migliore.incassato.toFixed(2)}`);
    voce("Giornata peggiore", { v: giornoExcel(peggiore.giorno), stile: { formato: "data", allinea: "destra" } }, `incassato ${peggiore.incassato >= 0 ? "+" : ""}${peggiore.incassato.toFixed(2)}`);
  }
  const fBreve: Foglio = {
    nome: "In breve",
    larghezze: [46, 16, 78],
    diTraverso: true,
    righe: [
      { celle: [{ v: `${d.prova}${periodo ? ` — ${periodo}` : ""}`, stile: { carattere: "titolo" } }], altezza: 22 },
      { celle: [{ v: `SIMULAZIONE: nessun ordine vero, nessun soldo vero. ${d.come}`, stile: PICCOLO }] },
      { celle: [{ v: risultato === 0 ? `Com'è andata: con le regole di ${regoleFile}, ${verbo} su ${capitale.toFixed(2)}.` : `Com'è andata: le regole di ${regoleFile} avrebbero ${verbo} su ${capitale.toFixed(2)}.`, stile: { carattere: "grassetto", sfondo: esito(risultato) ?? "grigio" } }, { v: null, stile: { sfondo: esito(risultato) ?? "grigio" } }, { v: null, stile: { sfondo: esito(risultato) ?? "grigio" } }], altezza: 20 },
      ...voci.map((v) => ({
        celle: v.nome === "" ? [] : [{ v: v.nome, stile: v.nome.startsWith("  ") ? {} : GRASSO } as Cella, v.cella, { v: v.nota ?? "", stile: NOTA } as Cella],
      })),
    ],
  };

  // ───────────── Come leggere
  const LARGO = 120;
  const note = [
    `Che cos'è. È il lavoro del desk rifatto con le regole di ${regoleFile}: ${d.come} Non c'è nessun ordine vero e nessun soldo vero: è una SIMULAZIONE.`,
    "Foglio «Operazioni». Ogni riga è un acquisto con la sua vendita: quando si è comprato e a che prezzo, quando si è venduto e a che prezzo, quanti pezzi, e quanto si è guadagnato o perso (verde o rosso). L'ultima colonna dice per quanti minuti si è tenuta. Con il filtro sulle intestazioni puoi guardare un solo titolo, un solo giorno o un solo tipo di uscita.",
    "«Come è uscita». «obiettivo»: il prezzo è salito fino all'obiettivo della regola e si è venduto in guadagno. «stop»: il prezzo è sceso fino al limite di perdita e si è venduto per non perdere di più. «chiusura della giornata»: all'ora di chiusura si vende quello che è rimasto, in guadagno o in perdita.",
    "Foglio «Giorno per giorno». Una riga per giornata. «Incassato nel giorno» è la somma dei risultati delle vendite di quel giorno.",
    "Foglio «Per titolo». Gli stessi risultati raggruppati per titolo, dal migliore al peggiore: serve a vedere se il risultato viene da pochi titoli o da tanti.",
    "Le intestazioni più chiare sono colonne che il foglio calcola da solo dalle altre: se cambi un numero, si aggiornano.",
    "Cosa manca rispetto al vero. Non ci sono commissioni, e si compra e si vende al prezzo dell'ultimo minuto: dal vero il prezzo che si ottiene è un po' peggiore, e il risultato anche. Dal vero, poi, le proposte le approvi tu una per una, e alcune le lasceresti stare.",
    "Quanto fidarsi. Un periodo andato bene o male non dice come andrà il prossimo: serve a capire come si comporta la regola (quante operazioni fa, quanto guadagna quando vince, quanto perde quando perde), non a prevedere il futuro.",
  ];
  const fLeggere: Foglio = {
    nome: "Come leggere",
    larghezze: [LARGO],
    diTraverso: true,
    righe: [{ celle: [{ v: "Come leggere questo file", stile: { carattere: "titolo" } }], altezza: 22 }, { celle: [] }, ...note.map((n) => paragrafo(n, LARGO))],
  };

  return xlsx([fBreve, fOperazioni, fGiorni, fTitoli, fLeggere]);
}

/** Dove finisce il file: accanto alla cartella delle barre, col nome del desk in coda (dati/storico.xlsx, dati/storico-nasdaq.xlsx). */
export const fileFoglio = (nome: "storico" | "prova-automatica", cartellaBarre = dirBarre()): string => join(dirname(cartellaBarre), `${nome}${basename(cartellaBarre).replace(/^barre/, "")}.xlsx`);

/** La didascalia che accompagna il file su Telegram: prima se si è guadagnato o perso. */
export function didascaliaFoglio(d: DatiFoglio): string {
  const risultato = centesimi(d.patrimonio - d.regole.limiti.capitale);
  const chiuse = d.movimenti.filter((m) => m.lato === "vendi").length;
  const verbo = risultato > 0 ? `GUADAGNATO ${risultato.toFixed(2)}` : risultato < 0 ? `PERSO ${Math.abs(risultato).toFixed(2)}` : "né guadagnato né perso";
  return `🧪 SIMULAZIONE · ${d.prova}: ${verbo}. Nel file Excel ci sono tutte le operazioni (${chiuse} ${chiuse === 1 ? "chiusa" : "chiuse"}), una per riga, e il riepilogo.`;
}
