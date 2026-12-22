// Quanto ritardano i prezzi: dalla fine di un minuto a quando la fonte lo dà. NON fa parte del desk e non lo cambia.
//
//   bun ricerca/latenza.ts            (Milano)
//   bun ricerca/latenza.ts nasdaq     (Nasdaq)
//
// Il desk chiede i prezzi una volta al minuto, 5 secondi dopo la fine del minuto. Qui si chiede lo stesso minuto più volte
// (dopo 2, 5, 8 … 45 secondi) finché arriva, per quattro minuti di fila, sulla stessa fonte e con la stessa strada del
// desk. Lanciato prima delle 09:29 aspetta da solo: così misura proprio il minuto delle 09:30, quello che decide Slancio.
//
// Richieste: un titolo già arrivato non si richiede più; in tutto da qualche centinaio a circa 1.300. Se la fonte dice di
// rallentare si ferma subito, per non togliere richieste ai desk accesi.
// Non salva niente. A schermo solo secondi, percentuali e conteggi: nessun prezzo.
import { borsaChiusa } from "../src/calendario.ts";
import { fonteDalVivo } from "../src/fonte.ts";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { giornoLocale, hhmm, istante, minutiLocali, oraLocale } from "../src/orologio.ts";
import { ErroreFonte } from "../src/prezzi.ts";
import { caricaRegole } from "../src/regole.ts";
import type { Barra } from "../src/tipi.ts";

const MINUTO = 60_000;
/** Il desk chiede qui (RITARDO_DOPO_IL_MINUTO_MS in automatico.ts). */
export const DESK_CHIEDE = 5;
export const ISTANTI = [2, DESK_CHIEDE, 8, 12, 16, 20, 30, 45];
export const CHIUSURE = 4;
/** Il minuto delle 09:30 finisce 31 minuti dopo l'apertura: è la seconda chiusura misurata. */
const PRIMA_CHIUSURA = 30;
/** Cento titoli sono troppi da chiedere tante volte: se ne prendono al massimo quaranta, sparsi nell'elenco. */
export const MASSIMO_TITOLI = 40;
const INSIEME = 8;

export interface Arrivo {
  titolo: string;
  /** quando finisce il minuto */
  chiusura: number;
  /** secondi dopo la fine del minuto: l'ultima richiesta senza e la prima con (null: mai arrivato) */
  senza: number;
  visto: number | null;
}
export interface Misura {
  arrivi: Arrivo[];
  /** minuti più vecchi di 3 minuti che alla prima richiesta mancavano e alla fine c'erano */
  tardivi: number;
  /** minuti il cui prezzo è cambiato dopo essere arrivato */
  corretti: number;
  rete: number[];
  errori: number;
  richieste: number;
}

export interface Strumenti {
  chiedi: (titolo: string) => Promise<Barra[]>;
  adesso: () => number;
  dormi: (ms: number) => Promise<void>;
}

/** Fino a «massimo» titoli, sparsi in tutto l'elenco. */
export function campione(titoli: string[], massimo = MASSIMO_TITOLI): string[] {
  if (titoli.length <= massimo) return [...titoli];
  return Array.from({ length: massimo }, (_, i) => titoli[Math.floor((i * titoli.length) / massimo)]!);
}

export async function misura(titoli: string[], primaChiusura: number, s: Strumenti): Promise<Misura> {
  const m: Misura = { arrivi: [], tardivi: 0, corretti: 0, rete: [], errori: 0, richieste: 0 };
  const chiusure = Array.from({ length: CHIUSURE }, (_, k) => primaChiusura + k * MINUTO);
  const ultima = chiusure.at(-1)!;
  const arrivi = new Map(titoli.map((t) => [t, chiusure.map((chiusura): Arrivo => ({ titolo: t, chiusura, senza: 0, visto: null }))]));
  const primi = new Map<string, { quando: number; minuti: Set<number> }>();
  const prezzi = new Map<string, number>();
  const giri = [...chiusure.flatMap((c) => ISTANTI.map((i) => ({ quando: c + i * 1000, chiusura: c }))), { quando: ultima + MINUTO, chiusura: null }];

  const uno = async (titolo: string, finale: boolean) => {
    const parte = s.adesso();
    m.richieste++;
    let barre: Barra[];
    try {
      barre = await s.chiedi(titolo);
    } catch (e) {
      // la fonte chiede di rallentare: si smette, i desk accesi vengono prima
      if (e instanceof ErroreFonte && e.tipo === "limite") throw e;
      m.errori++;
      return;
    }
    const arriva = s.adesso();
    m.rete.push(arriva - parte);
    const dentro = new Map(barre.map((b) => [b.t + MINUTO, b.c]));
    for (const a of arrivi.get(titolo)!) {
      if (a.chiusura > parte || a.visto !== null) continue;
      if (!dentro.has(a.chiusura)) {
        a.senza = (parte - a.chiusura) / 1000;
        continue;
      }
      a.visto = (arriva - a.chiusura) / 1000;
      prezzi.set(`${titolo} ${a.chiusura}`, dentro.get(a.chiusura)!);
    }
    if (!primi.has(titolo)) primi.set(titolo, { quando: parte, minuti: new Set(dentro.keys()) });
    if (!finale) return;
    const p = primi.get(titolo)!;
    // solo l'ultima ora e mezza: più indietro la fonte non tiene i minuti
    for (const t of dentro.keys()) if (t <= p.quando - 3 * MINUTO && t > p.quando - 90 * MINUTO && !p.minuti.has(t)) m.tardivi++;
    for (const a of arrivi.get(titolo)!) if (prezzi.has(`${titolo} ${a.chiusura}`) && dentro.has(a.chiusura) && dentro.get(a.chiusura) !== prezzi.get(`${titolo} ${a.chiusura}`)) m.corretti++;
  };

  for (const giro of giri) {
    const attesa = giro.quando - s.adesso();
    if (attesa > 0) await s.dormi(attesa);
    const coda = titoli.filter((t) => giro.chiusura === null || arrivi.get(t)!.find((a) => a.chiusura === giro.chiusura)!.visto === null);
    // otto alla volta, come il desk
    await Promise.all(
      Array.from({ length: INSIEME }, async () => {
        for (let t = coda.shift(); t !== undefined; t = coda.shift()) await uno(t, giro.chiusura === null);
      }),
    );
  }
  m.arrivi = [...arrivi.values()].flat();
  return m;
}

/** Di quanto l'orologio di qui è avanti (+) su quello di un server, in secondi, e il margine. L'ora del server è al secondo: più richieste stringono il margine. */
export async function orologio(s: { oraServer: () => Promise<number>; adesso: () => number; dormi: (ms: number) => Promise<void> }): Promise<{ avanti: number; margine: number } | null> {
  let [da, a] = [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
  for (let i = 0; i < 6; i++) {
    const parte = s.adesso();
    const ora = await s.oraServer().catch(() => Number.NaN);
    const arriva = s.adesso();
    if (Number.isFinite(ora)) {
      da = Math.max(da, parte - ora - 1000);
      a = Math.min(a, arriva - ora);
    }
    await s.dormi(170);
  }
  if (!Number.isFinite(da) || a < da) return null;
  return { avanti: (da + a) / 2000, margine: (a - da) / 2000 };
}

const num = (x: number, cifre = 0) => x.toFixed(cifre).replace(".", ",");
const quantile = (x: number[], q: number) => [...x].sort((a, b) => a - b)[Math.min(x.length - 1, Math.ceil(q * x.length) - 1)]!;

/** «decisivo» è la fine del minuto delle 09:30, se è tra quelli misurati. */
export function testo(m: Misura, titoli: number, ora: { avanti: number; margine: number } | null, decisivo: number | null, fuso: string): string {
  const arrivati = m.arrivi.filter((a) => a.visto !== null);
  const out: string[] = [];
  out.push(
    ora === null
      ? "Orologio del PC: non sono riuscito a confrontarlo."
      : Math.abs(ora.avanti) <= Math.max(1, ora.margine)
        ? `Orologio del PC: giusto (differenza ${num(Math.abs(ora.avanti), 1)} secondi).`
        : `Orologio del PC: ${ora.avanti > 0 ? "AVANTI" : "INDIETRO"} di ${num(Math.abs(ora.avanti), 1)} secondi. Le latenze qui sotto ne risentono: ${ora.avanti > 0 ? "quelle vere sono più basse" : "quelle vere sono più alte"}.`,
  );
  if (m.rete.length) out.push(`Una richiesta dal PC alla fonte e ritorno: ${num(quantile(m.rete, 0.5) / 1000, 1)} secondi.`);
  if (!arrivati.length) return [...out, "", "Nessun minuto nuovo arrivato: la latenza non si può misurare."].join("\n");
  const visti = arrivati.map((a) => a.visto!);
  // ogni giro dura un po': un prezzo preso dalla richiesta «dopo 5 secondi» si conta lì anche se la risposta è arrivata a 5,8
  const entro = (i: number) => arrivati.filter((a) => a.senza < ISTANTI[i]! - 0.5 && a.visto! < (ISTANTI[i + 1] ?? 60)).length;
  out.push("", `LATENZA: quanti prezzi erano arrivati, contando dalla fine del minuto (${arrivati.length} minuti di ${titoli} titoli)`);
  ISTANTI.forEach((s, i) => out.push(`  dopo ${String(s).padStart(2)} secondi ${`${Math.floor((entro(i) / arrivati.length) * 100)}%`.padStart(5)}${s === DESK_CHIEDE ? "   ← qui il desk chiede, una volta sola" : ""}`));
  out.push(`  Metà entro ${num(quantile(visti, 0.5))} secondi, nove su dieci entro ${num(quantile(visti, 0.9))}, il più lento ${num(Math.max(...visti))}.`);
  if (decisivo !== null) {
    const suoi = arrivati.filter((a) => a.chiusura === decisivo);
    const tardi = suoi.filter((a) => a.senza >= DESK_CHIEDE - 0.5).map((a) => a.visto!).sort((a, b) => a - b);
    out.push(
      "",
      `IL MINUTO CHE DECIDE SLANCIO (finito alle ${oraLocale(decisivo, fuso)}): ${suoi.length} titoli arrivati, ${tardi.length} dopo che il desk aveva già chiesto${tardi.length ? `: a ${tardi.map((x) => num(x)).join(", ")} secondi` : ""}.`,
    );
  }
  const mai = m.arrivi.length - arrivati.length;
  out.push(
    "",
    `Minuti mai arrivati finché ho guardato: ${mai} (di solito nessuno ha scambiato quel titolo).`,
    `Minuti vecchi riempiti dopo più di 3 minuti: ${m.tardivi}. Prezzi corretti dopo essere arrivati: ${m.corretti}. Richieste: ${m.richieste}, senza risposta ${m.errori}.`,
  );
  return out.join("\n");
}

if (import.meta.main) {
  const argomenti = process.argv.slice(2);
  const nasdaq = argomenti[0] === "nasdaq";
  if (argomenti.length > (nasdaq ? 1 : 0)) {
    console.error("Uso: bun ricerca/latenza.ts [nasdaq]");
    process.exit(1);
  }
  if (nasdaq) Object.assign(process.env, ambienteNasdaq(process.env));
  const ferma = (perche: string): never => {
    console.error(perche);
    process.exit(1);
  };
  const regole = caricaRegole();
  const { fuso, borsa, apertura, chiusura } = regole.orari;
  const oggi = giornoLocale(Date.now(), fuso);
  const da = hhmm(apertura + PRIMA_CHIUSURA - 1);
  const quando = `Lancialo in un giorno di borsa: se è prima delle ${da} (ora di ${nasdaq ? "New York" : "Milano"}) aspetta da solo.`;
  const festa = borsaChiusa(oggi, borsa);
  if (festa) ferma(`Oggi la borsa è chiusa (${festa}): la latenza si misura solo a borsa aperta. ${quando}`);
  if (minutiLocali(Date.now(), fuso) >= chiusura - CHIUSURE - 1) ferma(`La seduta di oggi è finita: la latenza si misura solo a borsa aperta. ${quando}`);
  const adesso = () => Date.now();
  const dormi = (ms: number) => Bun.sleep(ms);
  const prepara = (): ReturnType<typeof fonteDalVivo> => {
    try {
      return fonteDalVivo(undefined, borsa);
    } catch (e) {
      return ferma(e instanceof Error ? e.message : "la fonte dei prezzi non è pronta");
    }
  };
  const fonte = prepara();
  const titoli = campione(regole.titoli);
  const apre = +istante(oggi, apertura, fuso);
  const mattina = apre + PRIMA_CHIUSURA * MINUTO;
  const aspetta = adesso() < mattina - MINUTO;
  // dopo quell'ora si parte dalla prossima fine di minuto
  const primaChiusura = Math.max(mattina, Math.ceil((adesso() + 5000) / MINUTO) * MINUTO);
  console.log(`LATENZA DEI PREZZI — desk ${nasdaq ? "del Nasdaq" : "di Milano"} — ${oggi} — ${titoli.length} titoli${titoli.length < regole.titoli.length ? ` su ${regole.titoli.length}` : ""}`);
  console.log(`${aspetta ? `Aspetto le ${oraLocale(primaChiusura, fuso)}: lascia aperta questa finestra e il PC acceso. ` : ""}Finisco alle ${oraLocale(primaChiusura + CHIUSURE * MINUTO, fuso)}${nasdaq ? " di New York" : ""}.\n`);
  if (aspetta) await dormi(mattina - MINUTO + 20_000 - adesso());
  const ora = await orologio({ adesso, dormi, oraServer: async () => Date.parse((await fetch("https://eodhd.com/", { method: "HEAD", signal: AbortSignal.timeout(5000) })).headers.get("date") ?? "") });
  try {
    const m = await misura(titoli, primaChiusura, { chiedi: (t) => fonte.barre(t, new Date()), adesso, dormi });
    const decisivo = apre + 31 * MINUTO;
    console.log(testo(m, titoli.length, ora, !nasdaq && decisivo >= primaChiusura && decisivo < primaChiusura + CHIUSURE * MINUTO ? decisivo : null, fuso));
  } catch (e) {
    ferma(e instanceof ErroreFonte ? `Mi sono fermato: ${e.message}. Non ho toccato i desk.` : "Mi sono fermato per un errore imprevisto. Non ho toccato i desk.");
  }
}
