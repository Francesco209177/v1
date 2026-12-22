// Londra: quanti minuti mancano nei prezzi dal vivo rispetto a quelli storici? Solo una misura dei dati: non calcola
// rendimenti, non prova strategie, non tocca il servizio di Londra né i desk.
//
//   bun ricerca/londra/vivo.ts
//
// La strategia D è nata sui minuti storici di EODHD; dal vivo legge un altro canale della stessa fonte. Alle 09:01 le
// servono 50 titoli con almeno 20 minuti validi tra le 08:31 e le 09:00: se il canale dal vivo ne ha di meno, non parte.
//   1. chiede i minuti dal vivo dei titoli del FTSE 100 (una richiesta a titolo) e li mette da parte sul PC;
//   2. per ogni giorno messo da parte chiede lo storico, quando è uscito (di solito la mattina dopo; 5 richieste a
//      titolo e a finestra), e confronta gli stessi minuti degli stessi titoli.
// Lanciato due volte, oggi e domani, dà il confronto completo di oggi. Lo stesso criterio di idoneità della strategia.
// Quanti titoli erano idonei dal vivo lo dice il servizio di Londra, che li conta alle 09:01 (la sua giornata si legge
// soltanto): la fonte tiene poche barre per titolo, e dei più scambiati perde la mattina dopo poche ore.
// Prima di chiedere si lascia ai desk la loro riserva di richieste. I minuti restano in ~/.desk-ricerca-londra/vivo/;
// a schermo solo conteggi: nessun prezzo e nessun titolo.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { casaLondra, fileGiornata, leggiJson } from "../../src/londra/archivio.ts";
import { type BarraGrezza, type BarraM, barreBuone, FINE_SEGNALI, FINESTRA_DA, idoneita, STRATEGIA, T } from "../../src/londra/d.ts";
import { abbina, chiaveEodhd, type FonteLondra, fonteEodhdLondra, type Membro } from "../../src/londra/fonte.ts";
import { barreDelGiorno, FUSO_LONDRA, type Giornata, inizioBarra } from "../../src/londra/giornata.ts";
import { giornoLocale } from "../../src/orologio.ts";
import { minutiAttesi } from "./calendario.ts";
import type { Barra } from "../../src/tipi.ts";
import { deskAccesi } from "./audit.ts";
import type { Componente } from "./ricostruzione.ts";
import { cartellaRicerca, riservaPerIDesk } from "./scarico.ts";

const MINUTO = 60_000;
/** l'ultima barra dei segnali e il primo minuto dello storico della fine seduta (13:30) */
const ULTIMO_SEGNALE = FINE_SEGNALI - 1;
const PRIMO_CODA = 330;
/** l'ultimo minuto delle negoziazioni continue: 16:29, in minuti dalle 08:00 */
const ULTIMO = 509;
/** la coda della seduta si confronta solo se dal vivo ne restano almeno questi minuti */
const CODA_MINIMA = 5;
const INSIEME = 8;

type PerTitolo = Record<string, Barra[]>;
export interface Giorno {
  giorno: string;
  /** quando si sono chiesti per l'ultima volta i minuti dal vivo */
  presoAlle: number;
  vivo: PerTitolo;
  /** i titoli di cui dal vivo si è avuta la seduta dall'inizio: la fonte tiene solo gli ultimi minuti */
  interi: string[];
  /** lo storico: la mattina (08:01–11:00) e la fine della seduta (13:30–16:30); null se non ancora uscito */
  mattina: PerTitolo | null;
  coda: PerTitolo | null;
}

export interface Fetta {
  titoli: number;
  /** minuti con un prezzo, in media per titolo, su «minuti» possibili */
  minuti: number;
  storico: number;
  vivo: number;
}
export interface Confronto {
  giorno: string;
  /** i titoli che alle 09:01 sarebbero idonei; null se manca la mattina */
  idoneiVivo: number | null;
  idoneiStorico: number | null;
  titoli: number;
  /** di quanti si ha la mattina dal vivo intera */
  interi: number;
  /** quanti titoli per numero di minuti dal vivo tra le 08:31 e le 09:00 */
  gradini: { nome: string; quanti: number }[] | null;
  scelta: Fetta | null;
  segnali: Fetta | null;
  coda: Fetta | null;
}

/** Per l'idoneità: le stesse barre che usa il servizio (dalle 08:31). */
const comeIlServizio = (giorno: string, barre: Barra[] | undefined): BarraM[] => barreDelGiorno(giorno, barre ?? [], Number.POSITIVE_INFINITY);
/** Per contare: le barre valide, con lo stesso criterio, su tutta la seduta. I minuti si contano dalle 08:00. */
function buone(giorno: string, barre: Barra[] | undefined): BarraM[] {
  const per = new Map<number, BarraGrezza[]>();
  for (const b of barre ?? []) {
    const m = (b.t - inizioBarra(giorno, 0)) / MINUTO;
    per.set(m, [...(per.get(m) ?? []), { o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }]);
  }
  return barreBuone(minutiAttesi(giorno, "FTSE100"), (m) => per.get(m - 480) ?? []);
}
const quanti = (b: BarraM[], da: number, a: number) => b.filter((x) => x.m >= da && x.m <= a).length;
const media = (x: number[]) => (x.length ? x.reduce((s, y) => s + y, 0) / x.length : Number.NaN);

/** «contati»: i titoli idonei contati dal servizio alle 09:01; null se quel giorno non ha fatto la scelta. */
export function confronta(g: Giorno, codici: string[], contati: number | null = null): Confronto {
  const mappa = (x: PerTitolo) => new Map(codici.map((c) => [c, buone(g.giorno, x[c])]));
  const vivo = mappa(g.vivo);
  const mattina = g.mattina && mappa(g.mattina);
  const coda = g.coda && mappa(g.coda);
  // I minuti della mattina si confrontano sui titoli che dal vivo si hanno dall'inizio, se sono almeno metà.
  const interi = codici.filter((c) => g.interi.includes(c));
  const daCapo = interi.length >= 0.5 * codici.length && g.presoAlle >= inizioBarra(g.giorno, T);
  const finiti = daCapo && g.presoAlle >= inizioBarra(g.giorno, ULTIMO_SEGNALE + 1);
  const idonei = (x: PerTitolo) => codici.filter((c) => "ok" in idoneita(comeIlServizio(g.giorno, x[c]))).length;
  const fetta = (storico: Map<string, BarraM[]>, da: number, a: number): Fetta => ({
    titoli: interi.length,
    minuti: a - da + 1,
    storico: media(interi.map((c) => quanti(storico.get(c)!, da, a))),
    vivo: media(interi.map((c) => quanti(vivo.get(c)!, da, a))),
  });
  // La coda: titolo per titolo, dal primo minuto che resta dal vivo (escluso) alla fine.
  let fine: Fetta | null = null;
  if (coda) {
    const righe = codici.flatMap((c) => {
      const primo = vivo.get(c)![0]?.m;
      const da = Math.max(primo ?? ULTIMO, PRIMO_CODA) + 1;
      if (primo === undefined || ULTIMO - da + 1 < CODA_MINIMA) return [];
      return [{ minuti: ULTIMO - da + 1, storico: quanti(coda.get(c)!, da, ULTIMO), vivo: quanti(vivo.get(c)!, da, ULTIMO) }];
    });
    if (righe.length) fine = { titoli: righe.length, minuti: media(righe.map((r) => r.minuti)), storico: media(righe.map((r) => r.storico)), vivo: media(righe.map((r) => r.vivo)) };
  }
  const n = interi.map((c) => quanti(vivo.get(c)!, FINESTRA_DA, T - 1));
  const gradini = [[0, 9], [10, 14], [15, 19], [20, 24], [25, 30]] as const;
  return {
    giorno: g.giorno,
    titoli: codici.length,
    interi: interi.length,
    idoneiVivo: contati ?? (interi.length >= 0.9 * codici.length && daCapo ? idonei(g.vivo) : null),
    idoneiStorico: g.mattina ? idonei(g.mattina) : null,
    gradini: daCapo ? gradini.map(([da, a]) => ({ nome: `${da}–${a}`, quanti: n.filter((x) => x >= da && x <= a).length })) : null,
    scelta: daCapo && mattina ? fetta(mattina, FINESTRA_DA, T - 1) : null,
    segnali: finiti && mattina ? fetta(mattina, T, ULTIMO_SEGNALE) : null,
    coda: fine,
  };
}

const num = (x: number) => x.toFixed(1).replace(".", ",");
const riga = (nome: string, f: Fetta) =>
  `  ${nome}: storico ${num(f.storico)} minuti su ${num(f.minuti)}, dal vivo ${num(f.vivo)} (${f.storico > 0 ? `il ${Math.round((f.vivo / f.storico) * 100)}% dello storico` : "niente nello storico"}; ${f.titoli} titoli)`;

export function testo(c: Confronto): string {
  const out = [`${c.giorno} — ${c.titoli} titoli del FTSE 100, ore di Londra`];
  const soglia = STRATEGIA.minimoIdonei;
  if (c.idoneiVivo === null) out.push(`  Dal vivo la mattina c'è solo per ${c.interi} titoli e il servizio non ha contato gli idonei.`);
  if (c.idoneiVivo !== null) out.push(`  Titoli idonei alle 09:01 dal vivo: ${c.idoneiVivo} (ne servono ${soglia}).`);
  if (c.idoneiStorico !== null) out.push(`  Titoli idonei alle 09:01 con lo storico: ${c.idoneiStorico} (ne servono ${soglia}).`);
  if (c.gradini) out.push(`  Minuti dal vivo tra le 08:31 e le 09:00 (ne servono 20 su 30): ${c.gradini.map((x) => `${x.nome}: ${x.quanti} titoli`).join(", ")}.${c.interi < c.titoli ? ` Mancano ${c.titoli - c.interi} titoli, di solito i più scambiati: la fonte non ne dà più la mattina.` : ""}`);
  if (c.scelta) out.push(riga("Scelta, 08:31–09:00", c.scelta));
  if (c.segnali) out.push(riga("Segnali, 09:01–11:00", c.segnali));
  if (c.coda) out.push(riga("Fine seduta, dal primo minuto rimasto dal vivo", c.coda));
  if (c.idoneiVivo !== null && c.idoneiStorico !== null) {
    const [v, s] = [c.idoneiVivo >= soglia, c.idoneiStorico >= soglia];
    out.push(
      v && s
        ? "  → Quel giorno bastavano tutti e due."
        : s
          ? "  → Con lo storico la strategia sarebbe partita, dal vivo no: la causa è il canale dal vivo."
          : v
            ? "  → Dal vivo bastava, con lo storico no."
            : "  → Non bastava nemmeno lo storico: quel giorno si è scambiato poco, il canale dal vivo non è l'unica causa.",
    );
  } else if (c.idoneiVivo !== null) out.push("  → Lo storico di questo giorno non è ancora uscito: rilancia lo stesso comando domani mattina.");
  return out.join("\n");
}

// ───────────────────────────── le richieste e i file (solo sul PC)

const dirVivo = (cartella: string) => join(cartella, "vivo");
const file = (cartella: string, giorno: string) => join(dirVivo(cartella), `${giorno}.json.gz`);
export function leggiGiorno(cartella: string, giorno: string): Giorno | null {
  try {
    return existsSync(file(cartella, giorno)) ? (JSON.parse(gunzipSync(readFileSync(file(cartella, giorno))).toString("utf8")) as Giorno) : null;
  } catch {
    return null;
  }
}
export function salvaGiorno(cartella: string, g: Giorno): void {
  mkdirSync(dirVivo(cartella), { recursive: true, mode: 0o700 });
  const f = file(cartella, g.giorno);
  writeFileSync(`${f}.tmp`, gzipSync(JSON.stringify(g)), { mode: 0o600 });
  renameSync(`${f}.tmp`, f);
}

/** Tutti i titoli, pochi alla volta; un errore ferma tutto: una misura a metà direbbe il falso. */
async function perTutti(codici: string[], chiedi: (c: string) => Promise<Barra[]>): Promise<PerTitolo> {
  const out: PerTitolo = {};
  for (let i = 0; i < codici.length; i += INSIEME)
    await Promise.all(
      codici.slice(i, i + INSIEME).map(async (c) => {
        try {
          out[c] = await chiedi(c);
        } catch {
          out[c] = await chiedi(c); // una seconda volta sola
        }
      }),
    );
  return out;
}

/** Aggiunge ai giorni messi da parte i minuti dal vivo appena presi. */
export function mettiDaParte(cartella: string, vive: PerTitolo, adesso: number): void {
  const perGiorno = new Map<string, PerTitolo>();
  const prime = new Map<string, number>();
  for (const [c, barre] of Object.entries(vive))
    for (const b of barre) {
      prime.set(c, Math.min(prime.get(c) ?? Number.POSITIVE_INFINITY, b.t));
      if (b.t + MINUTO > adesso) continue;
      const g = giornoLocale(b.t, FUSO_LONDRA);
      const x = perGiorno.get(g) ?? {};
      (x[c] ??= []).push(b);
      perGiorno.set(g, x);
    }
  for (const [giorno, nuovo] of perGiorno) {
    const g = leggiGiorno(cartella, giorno) ?? { giorno, presoAlle: adesso, vivo: {}, interi: [], mattina: null, coda: null };
    for (const [c, barre] of Object.entries(nuovo)) {
      const visti = new Set((g.vivo[c] ?? []).map((b) => b.t));
      g.vivo[c] = [...(g.vivo[c] ?? []), ...barre.filter((b) => !visti.has(b.t))].sort((a, b) => a.t - b.t);
    }
    // intero se la risposta comincia prima delle 08:31 di quel giorno (o da un giorno prima)
    g.interi = [...new Set([...g.interi, ...[...prime].filter(([, t]) => t < inizioBarra(giorno, FINESTRA_DA)).map(([c]) => c)])].sort();
    g.presoAlle = adesso;
    salvaGiorno(cartella, g);
  }
}

/** Chiede lo storico che manca a un giorno, solo se serve al confronto; niente se non è ancora uscito. */
export async function completa(cartella: string, g: Giorno, codici: string[], fonte: FonteLondra, posso: (quante: number) => Promise<boolean>, adesso: number, contati: number | null): Promise<"fatto" | "non ancora" | "quota"> {
  for (const parte of ["mattina", "coda"] as const) {
    if (g[parte]) continue;
    const fine = inizioBarra(g.giorno, parte === "mattina" ? ULTIMO_SEGNALE + 1 : ULTIMO + 1);
    // la mattina serve se c'è qualcosa con cui confrontarla; la fine della seduta solo se è l'unica rimasta
    const c = confronta(g, codici, contati);
    const mattina = c.idoneiVivo !== null || c.gradini !== null;
    if (parte === "mattina" ? !mattina : mattina || Object.keys(g.vivo).length < codici.length / 2) continue;
    if (adesso < fine) return "non ancora";
    const spia = codici.reduce((a, b) => ((g.vivo[b]?.length ?? 0) > (g.vivo[a]?.length ?? 0) ? b : a));
    if (!buone(g.giorno, await fonte.barre(spia, "intraday", fine)).length) return "non ancora";
    if (!(await posso(5 * codici.length))) return "quota";
    g[parte] = await perTutti(codici, (c) => fonte.barre(c, "intraday", fine));
    salvaGiorno(cartella, g);
  }
  return "fatto";
}

export async function misura(d: { cartella: string; casa: string; fonte: FonteLondra; riserva: (adesso: Date) => number; adesso: () => number; di: (r: string) => void }): Promise<void> {
  const liste = join(d.casa, "liste");
  const ultima = existsSync(liste) ? readdirSync(liste).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1) : undefined;
  const componenti = ultima ? leggiJson<{ componenti: Componente[] }>(join(liste, ultima))?.componenti : undefined;
  if (!componenti?.length) throw new Error("Non trovo la lista del FTSE 100 che il servizio di Londra salva ogni mattina.");
  const posso = async (quante: number) => {
    const u = await d.fonte.utente();
    return u.stato === 200 && u.usate !== null && u.limite !== null && u.limite - u.usate - d.riserva(new Date(d.adesso())) >= quante;
  };
  const poche = "Oggi le richieste libere, lasciata la riserva ai desk, non bastano: riprova domani mattina.";
  if (!(await posso(componenti.length + 1))) throw new Error(poche);
  const membri: Membro[] = abbina(componenti, await d.fonte.simboli());
  const codici = [...new Set(membri.filter((m) => m.codice && m.scala !== null).map((m) => m.codice!))].sort();
  if (!codici.length) throw new Error("Non ritrovo i titoli del FTSE 100 tra i simboli della fonte.");
  d.di(`Chiedo i minuti dal vivo di ${codici.length} titoli…`);
  mettiDaParte(d.cartella, await perTutti(codici, (c) => d.fonte.barre(c, "vivo", d.adesso())), d.adesso());
  const giorni = readdirSync(dirVivo(d.cartella)).map((f) => /^(\d{4}-\d{2}-\d{2})\.json\.gz$/.exec(f)?.[1]).filter((g): g is string => !!g).sort().slice(-5);
  for (const giorno of giorni) {
    const g = leggiGiorno(d.cartella, giorno);
    if (!g) continue;
    const contati = leggiJson<Giornata>(fileGiornata(giorno, d.casa))?.scelta?.idonei ?? null;
    if (!g.mattina) d.di(`Cerco lo storico del ${giorno}…`);
    if ((await completa(d.cartella, g, codici, d.fonte, posso, d.adesso(), contati)) === "quota") d.di(poche);
    const c = confronta(g, codici, contati);
    // i giorni di cui resta solo qualche titolo poco scambiato non dicono niente
    if (c.idoneiVivo !== null || c.idoneiStorico !== null || Object.keys(g.vivo).length >= codici.length / 2) d.di(`\n${testo(c)}`);
  }
}

if (import.meta.main) {
  try {
    const chiave = chiaveEodhd();
    if (!chiave) throw new Error("Manca la chiave EODHD dei desk su questo PC.");
    await misura({ cartella: cartellaRicerca(), casa: casaLondra(), fonte: fonteEodhdLondra(chiave), riserva: (adesso) => riservaPerIDesk(deskAccesi().desk, adesso), adesso: () => Date.now(), di: (r) => console.log(r) });
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
