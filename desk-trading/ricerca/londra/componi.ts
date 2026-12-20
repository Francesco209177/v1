// La composizione storica vera di FTSE 100 e FTSE 250 per l'audit, costruita sul PC dalle fonti ufficiali (fonti.ts):
// si parte dalla lista dei componenti della Borsa di un giorno e si torna indietro con le variazioni dello storico FTSE
// Russell e degli avvisi più recenti (ricostruzione.ts). Scrive in ~/.desk-ricerca-londra/composizione/ i file
// iniziale.csv, variazioni.csv, collegamenti.csv e periodi.csv (con la fonte di ogni riga) e, accanto, ricostruzione.txt
// con i dettagli (nomi compresi). A schermo: solo conteggi.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { aggiungiGiorni } from "../../src/orologio.ts";
import { type Indice, INDICI, NOME_INDICE, sedute } from "./calendario.ts";
import { FILE_COMPOSIZIONE, INTESTAZIONI, TOLLERANZA } from "./composizione.ts";
import { avvisi, chiaveNome, eventiDaStoria, listaBorsa, nomiDalRegistro, type Rete, storia, URL_STORIA, urlLista } from "./fonti.ts";
import { type EventoIndice, membriRicostruiti, NomiEodhd, paroleNome, type Ricostruzione, ricostruisci, righeComposizione, rigaCsv, type SimboloNominato, Vocabolario } from "./ricostruzione.ts";

export interface OpzioniComponi {
  cartella: string;
  rete: Rete;
  /** i simboli di Londra di EODHD con nome (attivi e delistati) */
  simboli: SimboloNominato[];
  adesso: Date;
  /** oggi a Londra */
  oggi: string;
  /** il primo giorno dell'audit */
  inizio: string;
  di: (riga: string) => void;
  pausaMs?: number;
  leggiPdf?: (pdf: string, txt: string) => void;
}

export interface EsitoComponi {
  dataLista: string;
  ricostruzione: Ricostruzione;
  /** righe per lo schermo: solo conteggi */
  righe: string[];
}

export async function componi(o: OpzioniComponi): Promise<EsitoComponi> {
  const dirComp = join(o.cartella, "composizione");
  mkdirSync(dirComp, { recursive: true, mode: 0o700 });
  const righe: string[] = [];
  const di = (r: string) => {
    righe.push(r);
    o.di(r);
  };

  // 1. Lo storico ufficiale.
  const storie = { FTSE100: await storia(o.cartella, "FTSE100", o.rete, o.adesso, o.leggiPdf), FTSE250: await storia(o.cartella, "FTSE250", o.rete, o.adesso, o.leggiPdf) };
  for (const indice of INDICI) di(`Storico FTSE Russell del ${NOME_INDICE[indice]} (${storie[indice].edizione ?? "edizione non letta"}): ${storie[indice].righe.length} righe, l'ultima del ${storie[indice].ultima}.`);
  const ultima = [storie.FTSE100.ultima, storie.FTSE250.ultima].sort()[0]!;

  // 2. La lista di partenza.
  const lista = await listaBorsa(o.cartella, o.rete, o.oggi, ultima, o.pausaMs);
  di(`Lista dei componenti della Borsa del ${lista.data}: ${lista.componenti.FTSE100.length} e ${lista.componenti.FTSE250.length} titoli.`);

  // 3. Gli avvisi dopo l'ultima data dello storico.
  const av = await avvisi(o.cartella, o.rete, aggiungiGiorni(ultima, -31), lista.data, o.pausaMs);
  const coda = av.eventi.filter((e) => e.data > storie[e.indice].ultima && e.data <= lista.data);
  di(`Avvisi FTSE Russell letti: ${av.letti}; variazioni dopo lo storico: ${coda.length}.`);
  for (const p of av.problemi) di(`  ! ${p}`);

  // 4. La ricostruzione, con i nomi di prima dal registro delle imprese per chi non si ritrova.
  const eventi: EventoIndice[] = [...eventiDaStoria(storie.FTSE100, 0), ...eventiDaStoria(storie.FTSE250, 100_000), ...coda];
  const registro = new Map<string, string[]>();
  const nomiDiOggi = (n: string) => registro.get(chiaveNome(n)) ?? [];
  let r = ricostruisci(lista.componenti, lista.data, eventi, { simboli: o.simboli, nomiDiOggi });
  const daQuando = aggiungiGiorni(o.inizio, -366);
  for (let giro = 0; giro < 3; giro++) {
    const cercare = [...new Set(r.anomalie.filter((a) => a.data >= daQuando && a.tipo === "entrata di chi dopo non risulta").map((a) => a.nome))].filter((n) => !registro.has(chiaveNome(n)));
    if (!cercare.length) break;
    const esito = await nomiDalRegistro(o.cartella, o.rete, cercare, registro, o.pausaMs === undefined ? 1000 : o.pausaMs);
    di(`Registro delle imprese: ${esito.nuovi} nomi cercati${esito.falliti ? `, ${esito.falliti} ricerche fallite` : ""}.`);
    if (!esito.nuovi) break;
    r = ricostruisci(lista.componenti, lista.data, eventi, { simboli: o.simboli, nomiDiOggi });
  }

  // 5. I controlli: quanti membri in ogni seduta, rispetto alla tolleranza.
  const fuori: Record<Indice, number> = { FTSE100: 0, FTSE250: 0 };
  const tutte = sedute(o.inizio, lista.data);
  const perAnno: string[] = [];
  for (const indice of INDICI) {
    const [min, max] = TOLLERANZA[indice];
    const anni = new Map<string, [number, number]>();
    for (const g of tutte) {
      const n = membriRicostruiti(r, indice, g).length;
      if (n < min || n > max) fuori[indice]++;
      const a = anni.get(g.slice(0, 4)) ?? [n, n];
      anni.set(g.slice(0, 4), [Math.min(a[0], n), Math.max(a[1], n)]);
    }
    perAnno.push(`${NOME_INDICE[indice]}: membri per seduta ${[...anni].map(([a, [x, y]]) => `${a} ${x === y ? x : `${x}–${y}`}`).join(", ")}.`);
  }
  const anomalie = r.anomalie.filter((a) => a.data >= o.inizio);
  const correzioni = r.correzioni.filter((c) => c.data >= o.inizio);
  for (const p of perAnno) di(p);
  di(`Sedute fuori tolleranza (lacune): ${NOME_INDICE.FTSE100} ${fuori.FTSE100}, ${NOME_INDICE.FTSE250} ${fuori.FTSE250}, su ${tutte.length}.`);
  di(`Dal ${o.inizio}: ${correzioni.length} correzioni di errori evidenti dello storico, ${anomalie.length} variazioni che non tornano (dettagli in ricostruzione.txt).`);

  // 6. I file per l'audit.
  const eod = new NomiEodhd(o.simboli, vocabolario(o.simboli));
  const fonte = `FTSE Russell, storico dei componenti (${storie.FTSE100.edizione ?? "?"}; ${URL_STORIA.FTSE100} e ${URL_STORIA.FTSE250}), lista dei componenti della Borsa di Londra del ${lista.data} (${urlLista("FTSE100")} e ${urlLista("FTSE250")}), avvisi FTSE Russell`;
  const f = righeComposizione(r, o.inizio, lista.data, { periodi: fonte, codiceDi: (n) => eod.codiceDi(n) });
  const copie = join(dirComp, "copie", o.adesso.toISOString().replace(/[:.]/g, "-"));
  for (const k of ["iniziale", "variazioni", "collegamenti", "periodi"] as const) {
    const file = join(dirComp, FILE_COMPOSIZIONE[k]);
    if (existsSync(file)) {
      mkdirSync(copie, { recursive: true, mode: 0o700 });
      copyFileSync(file, join(copie, FILE_COMPOSIZIONE[k]));
    }
    writeFileSync(file, `${[INTESTAZIONI[k], ...f[k].map(rigaCsv)].join("\n")}\n`, { mode: 0o600 });
  }
  const senzaId = new Set([...f.iniziale, ...f.variazioni].filter((x) => (x.length === 6 ? !x[2] && !x[3] : !x[3] && !x[4])).map((x) => (x.length === 6 ? x[4] : x[5])));
  di(`Scritti in ${dirComp}: ${f.iniziale.length} membri al ${o.inizio}, ${f.variazioni.length} variazioni, ${f.collegamenti.length} collegamenti; ${senzaId.size} titoli senza ISIN né codice (restano col nome).`);
  writeFileSync(join(o.cartella, "ricostruzione.txt"), rapporto(r, o.inizio, lista.data, righe, registro), { mode: 0o600 });
  return { dataLista: lista.data, ricostruzione: r, righe };
}

function vocabolario(simboli: SimboloNominato[]): Vocabolario {
  const v = new Vocabolario();
  for (const s of simboli) v.aggiungi(paroleNome(s.nome));
  return v;
}

/** Il rapporto per il PC (con i nomi): correzioni, variazioni che non tornano, nomi di prima usati. */
function rapporto(r: Ricostruzione, inizio: string, dataLista: string, righe: string[], registro: Map<string, string[]>): string {
  const dal = aggiungiGiorni(inizio, -366);
  const out = [`Ricostruzione della composizione di FTSE 100 e FTSE 250 (lista di partenza del ${dataLista}).`, "", ...righe, ""];
  out.push(`Correzioni dal ${dal} (errori evidenti dello storico, corretti con il motivo):`);
  for (const c of r.correzioni.filter((c) => c.data >= dal).sort((a, b) => (a.data < b.data ? -1 : 1))) out.push(`  ${c.data} ${c.indice} ${c.tipo}: ${c.nome}`);
  out.push("", `Variazioni che non tornano dal ${dal} (restano così; lì la composizione può avere un membro in più o in meno):`);
  for (const a of r.anomalie.filter((a) => a.data >= dal).sort((a, b) => (a.data < b.data ? -1 : 1))) out.push(`  ${a.data} ${a.indice} ${a.tipo}: ${a.nome}`);
  out.push("", "Nomi di prima trovati nel registro delle imprese:");
  for (const [k, v] of registro) if (v.length) out.push(`  ${k} → ${v.join(" · ")}`);
  return `${out.join("\n")}\n`;
}
