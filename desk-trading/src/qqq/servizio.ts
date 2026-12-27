// I due desk QQQ in SIMULAZIONE: varianti 15 e 16, 10.000 € finti a testa. Nessun broker, nessun conto, nessun ordine vero.
//
//   bun run qqq accendi     controlla le formule e i dati, poi accende i DUE desk e apre la pagina. Basta questo
//   bun run qqq stato       come vanno, senza prezzi
//   bun run qqq spegni      li spegne tutti e due; i conti restano come sono
//   bun run qqq riavvia     dopo un «git pull»
//   bun run qqq verifica    le formule contro i risultati dei backtest di Codex su questo PC, giorno per giorno
//   bun run qqq chiudi 1    segna una chiusura a mano del Desk 1 nel registro a parte (c'è anche il tasto nella pagina)
//
// Un servizio solo suo («desk-qqq»), una cartella sola sua (~/.desk-trading-qqq), una pagina sola su questo computer. Gli
// altri desk non sono toccati. La chiave dei prezzi è la loro: si legge, non si copia.
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { chiaveEodhd } from "../londra/fonte.ts";
import { chiTieneIlLucchetto, partitoAlle } from "../lucchetto.ts";
import { giornoLocale } from "../orologio.ts";
import { percorsoServizio, type Sistema, sc, sistemaVero, testoServizio } from "../servizio.ts";
import { Sveglio } from "../sveglio.ts";
import type { Barra } from "../tipi.ts";
import { aperturaDi, casaQqq, dataItalia, euro, FUSO, fonteVera, type FonteQqq, minutiDi, Motore, nome, oraItalia, prossimaSeduta, sedutePrima, TITOLI } from "./motore.ts";
import { BANDA, contoNuovo, indicatori, type Mercato, type Riga, riga, rigioca, SGUARDI, VARIANTI } from "./regole.ts";

export const UNITA = "desk-qqq.service";
export const PORTA = Number(process.env.DESK_QQQ_PORTA) || 4190;
const MINUTO = 60_000;
const pct = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x * 100).toFixed(2).replace(".", ",")}%`;

// ───────────────────────────── la pagina, solo su questo computer

const TESTATE = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
export function servitore(motore: Pick<Motore, "quadro" | "chiudiAMano">, porta = PORTA, pagina = readFileSync(join(import.meta.dir, "pagina.html"), "utf8")) {
  const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { ...TESTATE, "content-type": "application/json; charset=utf-8" } });
  const nostri = [`127.0.0.1:${porta}`, `localhost:${porta}`];
  return (r: Request): Response => {
    const url = new URL(r.url);
    const host = r.headers.get("host") ?? "";
    if (!nostri.includes(host)) return json({ testo: "Risponde solo su questo computer." }, 403);
    if (url.pathname === "/api/chiudi") {
      // solo dal tasto della nostra pagina: un altro sito non può mettere questa testata
      if (r.method !== "POST" || r.headers.get("origin") !== `http://${host}` || r.headers.get("x-desk-tasto") !== "chiusura-simulata") return json({ testo: "Si chiede solo dalla pagina." }, 403);
      const v = VARIANTI.find((x) => String(x.id) === url.searchParams.get("desk"));
      if (!v) return json({ testo: "Desk sconosciuto." }, 400);
      const e = motore.chiudiAMano(v.id);
      return json(e, e.ok ? 200 : 409);
    }
    if (r.method !== "GET") return json({ testo: "Qui si guarda soltanto." }, 405);
    if (url.pathname === "/") return new Response(pagina, { headers: { ...TESTATE, "content-type": "text/html; charset=utf-8" } });
    if (url.pathname === "/api/quadro") return json(motore.quadro());
    return json({ testo: "Non c'è niente qui." }, 404);
  };
}

// ───────────────────────────── le formule contro i backtest di Codex, sui dati del PC

/** I minuti già scaricati di un titolo tra due giorni compresi. Dal primo minuto dopo «al» non si legge più niente. */
function minutiSalvati(cartella: string, titolo: string, dal: string, al: string): Map<string, Barra[]> {
  const out = new Map<string, Barra[]>();
  const [da, a] = [aperturaDi(dal) - 60 * MINUTO, aperturaDi(al) + 600 * MINUTO];
  const dir = join(cartella, titolo);
  const file = existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.csv\.gz$/.test(f)).sort() : [];
  for (const [i, f] of file.entries()) {
    if (f.slice(0, 10) > al || (file[i + 1] && file[i + 1]!.slice(0, 10) <= dal)) continue;
    const grezzo = readFileSync(join(dir, f));
    if (!grezzo.length) continue;
    for (const x of gunzipSync(grezzo).toString().split("\n")) {
      const s = Number(x.slice(0, x.indexOf(","))) * 1000;
      if (!s || s < da) continue;
      if (s >= a) break;
      const [, o, h, l, c, v] = x.split(",").map(Number) as [number, number, number, number, number, number];
      const g = giornoLocale(s, FUSO);
      if (!out.has(g)) out.set(g, []);
      out.get(g)!.push({ t: s, o, h, l, c, v });
    }
  }
  return out;
}

export interface EsitoVerifica {
  anno: number;
  id: number;
  giornate: number;
  operazioni: number;
  diverse: string[];
  patrimonio: number;
  loro: number;
}
/** Rigioca un anno con le formule dei desk e lo confronta con «sedute_15.csv» e «sedute_16.csv» dei programmi di Codex. */
export function verificaAnno(anno: number, risultati: string, minuti: string): EsitoVerifica[] {
  const inizio = prossimaSeduta(`${anno}-01-01`);
  const giorni: string[] = [];
  for (let g = inizio; g < `${anno + 1}-01-01`; g = prossimaSeduta(new Date(Date.parse(`${g}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10))) giorni.push(g);
  const tutti = [...sedutePrima(inizio, BANDA), ...giorni];
  const barre = Object.fromEntries(TITOLI.map((t) => [t, minutiSalvati(minuti, t, t === "QQQ" ? tutti[0]! : inizio, giorni.at(-1)!)])) as Record<(typeof TITOLI)[number], Map<string, Barra[]>>;
  const righe = (t: (typeof TITOLI)[number]) => tutti.map((g): Riga => riga(barre[t].get(g) ?? [], aperturaDi(g), minutiDi(g)));
  const mercato = { QQQ: righe("QQQ"), TQQQ: righe("TQQQ"), SQQQ: righe("SQQQ") };
  const ind = giorni.map((_, i) => indicatori(mercato.QQQ.slice(i, i + BANDA).map((r) => ({ riga: r }))));
  return VARIANTI.flatMap((v) => {
    const file = join(risultati, `sedute_${v.id}.csv`);
    if (!existsSync(file)) return [];
    const [testa, ...corpo] = readFileSync(file, "utf8").replace(/^\ufeff/, "").trim().split(/\r?\n/).map((x) => x.split(","));
    const loro = new Map(corpo.map((x) => [x[testa!.indexOf("data")]!, Object.fromEntries(testa!.map((k, i) => [k, x[i]!]))]));
    const c = contoNuovo(v);
    const diverse: string[] = [];
    giorni.forEach((g, i) => {
      const m: Mercato = { QQQ: mercato.QQQ[i + BANDA]!, TQQQ: mercato.TQQQ[i + BANDA]!, SQQQ: mercato.SQQQ[i + BANDA]! };
      const mia = rigioca(c, v, g, minutiDi(g), m, ind[i]!);
      const l = loro.get(g);
      const op = c.operazioni.at(-1)?.giorno === g ? c.operazioni.at(-1)! : null;
      const soldi = { patrimonio: mia.patrimonio, operativo: mia.operativo, riserva: mia.riserva, utile_netto_eur: mia.netto, costi_eur: op?.costi ?? 0 };
      const uguale = l && Object.entries(soldi).every(([k, x]) => Math.abs(Number(l[k]) - x) < 0.011) && (l.direzione === "nessuna" ? !op : op?.verso === (l.direzione === "long" ? 1 : -1) && op.uscitaM - op.m === Number(l.durata_min) && (op.perche === "stop") === (l.stop === "True"));
      if (!uguale) diverse.push(g);
    });
    if (loro.size !== giorni.length) diverse.push(`sedute: ${giorni.length} contro ${loro.size}`);
    return [{ anno, id: v.id, giornate: giorni.length, operazioni: c.operazioni.length, diverse, patrimonio: c.operativo + c.riserva, loro: Number(corpo.at(-1)?.[testa!.indexOf("patrimonio")]) }];
  });
}

/** true: uguali, o non c'è niente con cui confrontare. false: i numeri non tornano. */
function verifica(di: (r: string) => void): boolean {
  const minuti = join(process.env.DESK_RICERCA_NASDAQ ?? join(homedir(), ".desk-ricerca-nasdaq"), "minuti");
  let [visti, buoni] = [0, true];
  for (const anno of [2024, 2025]) {
    const dir = join(homedir(), `risultati-nasdaq-chatgpt-controllo-${anno}-perdite`);
    if (!existsSync(dir) || !existsSync(join(minuti, "QQQ"))) continue;
    for (const e of verificaAnno(anno, dir, minuti)) {
      visti++;
      if (e.diverse.length) buoni = false;
      di(`Variante ${e.id}, ${anno}: ${e.giornate} giornate, ${e.operazioni} operazioni. ${e.diverse.length ? `NON TORNA in ${e.diverse.length} giornate, la prima ${e.diverse[0]}. Qui ${euro(e.patrimonio)}, Codex ${euro(e.loro)}.` : `Uguale a Codex giorno per giorno: ${euro(e.patrimonio)}.`}`);
    }
  }
  if (!visti) di("Su questo PC non trovo i risultati di Codex da confrontare: le formule sono state provate uguali al suo codice con i test del progetto.");
  return buoni;
}

/** I dati ci sono? Lo storico per gli indicatori della prossima seduta e la fonte dal vivo. */
export async function controllaDati(fonte: FonteQqq, adesso: number, di: (r: string) => void): Promise<boolean> {
  const oggi = giornoLocale(adesso, FUSO);
  const g = prossimaSeduta(minutiDi(oggi) && adesso > aperturaDi(oggi) + minutiDi(oggi) * MINUTO ? new Date(Date.parse(`${oggi}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : oggi);
  const prima = sedutePrima(g, BANDA);
  const barre = await fonte.storia("QQQ", prima[0]!, prima.at(-1)!);
  const perGiorno = Map.groupBy(barre, (b) => giornoLocale(b.t, FUSO));
  const sedute = prima.map((x) => ({ riga: riga(perGiorno.get(x) ?? [], aperturaDi(x), minutiDi(x)) }));
  const ci = sedute.filter((s) => s.riga.some(Boolean)).length;
  const ind = indicatori(sedute);
  const utili = SGUARDI.filter((m, k) => minutiDi(g) - (m + 1) >= 60 && ind.media[k] !== null).map((m) => oraItalia(aperturaDi(g) + (m + 1) * MINUTO));
  di(`Storico: ${ci} sedute su ${BANDA}, da ${dataItalia(prima[0]!)} a ${dataItalia(prima.at(-1)!)}.`);
  if (ci < BANDA) return false;
  di(`Prossima seduta: ${dataItalia(g)}, dalle ${oraItalia(aperturaDi(g))} alle ${oraItalia(aperturaDi(g) + minutiDi(g) * MINUTO)}. Segnali possibili ${utili.length ? `alle ${utili.join(", ")}` : "in nessun momento: mancano dati"}.`);
  if (sedute.some((s) => s.riga.length < 390)) di(`  Dopo no: tra le 28 sedute ce ne sono di corte, che dopo le ${oraItalia(aperturaDi(g) + 210 * MINUTO)} non hanno prezzi. Nei backtest succede lo stesso.`);
  const vive = await Promise.all(TITOLI.map((t) => fonte.vive(t)));
  const aperta = adesso > aperturaDi(oggi) + 2 * MINUTO && adesso < aperturaDi(oggi) + minutiDi(oggi) * MINUTO;
  const ultime = vive.map((b) => b.at(-1)?.t);
  if (aperta) di(`Prezzi dal vivo: ${TITOLI.map((t, i) => `${t} ${ultime[i] ? `fermo da ${Math.max(0, Math.round((adesso - ultime[i]! - MINUTO) / 1000))} s` : "NIENTE"}`).join(", ")}.`);
  else di("Prezzi dal vivo: la fonte risponde per tutti e tre. A borsa chiusa il ritardo non si può misurare: da domani lo dice la pagina, minuto per minuto.".replace("da domani", `da ${dataItalia(g)}`));
  return !aperta || ultime.every(Boolean);
}

// ───────────────────────────── a parole

export function righeStato(m: Motore, acceso: boolean | null): string[] {
  const q = m.quadro();
  const righe = ["DUE DESK QQQ · SIMULAZIONE, nessun ordine vero", `Servizio: ${acceso === null ? "systemd non disponibile" : acceso ? "ACCESO" : "SPENTO"}${q.vivo || !acceso ? "" : " · non si muove da un po'"}. ${q.vivo ? q.testo : ""}`.trim()];
  if (q.latenza.minuti) righe.push(`Prezzi: arrivano dopo ${q.latenza.mediana} s di solito, ${q.latenza.massima} s al massimo (${q.latenza.minuti} minuti misurati).`);
  for (const d of q.desk) {
    righe.push("", `${d.nome} · variante ${d.id} · rischio ${String(d.rischio * 100).replace(".", ",")}%${d.errore ? ` · FERMO: ${d.errore}` : ""}`);
    righe.push(`  Patrimonio ${euro(d.patrimonio)} (${pct(d.patrimonio / 10_000 - 1)}): operativo ${euro(d.operativo)}, riserva ${euro(d.riserva)}.`);
    righe.push(`  Operazioni ${d.operazioni.length}: vinte ${d.vinte}, perse ${d.perse}. Calo massimo ${(d.calo.giornate * 100).toFixed(2).replace(".", ",")}% a fine giornata, ${(d.calo.minuto * 100).toFixed(2).replace(".", ",")}% minuto per minuto.`);
    if (d.posizione) righe.push(`  Dentro ${nome(d.posizione.verso)} con ${d.posizione.pezzi} ${d.posizione.fondo} dalle ${oraItalia(d.posizione.entrata)}: ${d.posizione.netto === null ? "in attesa del prezzo" : euro(d.posizione.netto)}.`);
    for (const o of d.operazioni.slice(-5)) righe.push(`  ${o.giorno.slice(8)}/${o.giorno.slice(5, 7)}  ${nome(o.verso).padEnd(5)} ${oraItalia(o.entrata)}–${oraItalia(o.uscita)}  ${o.perche.padEnd(8)} ${euro(o.netto)}`);
  }
  return [...righe, "", `Pagina: http://127.0.0.1:${PORTA}`];
}

// ───────────────────────────── il servizio utente di systemd

export const fileUnitaQqq = (a: Record<string, string | undefined>) => join(a.XDG_CONFIG_HOME || join(a.HOME || homedir(), ".config"), "systemd", "user", UNITA);
export const testoUnitaQqq = (s: Pick<Sistema, "bun" | "progetto" | "dove" | "ambiente">) =>
  testoServizio(
    { bun: s.bun, progetto: s.progetto, percorso: percorsoServizio(s), variabili: Object.fromEntries(["DESK_QQQ_CASA", "DESK_QQQ_PORTA"].filter((k) => s.ambiente[k]).map((k) => [k, s.ambiente[k]!])) },
    { nota: "Scritto da «bun run qqq accendi». Solo i due desk QQQ: gli altri desk hanno i loro servizi.", descrizione: "Due desk QQQ in SIMULAZIONE (conti finti, nessun broker)", comando: "src/qqq/servizio.ts gira", senzaLimite: true, attesaSec: 30 },
  );
function pronto(s: Sistema): boolean {
  if (s.piattaforma === "linux" && s.dove("systemctl") && s.esegui(sc("show-environment")).codice === 0) return true;
  s.di("Qui non c'è il systemd dell'utente: si accendono a mano con «bun run qqq gira» (Ctrl-C per fermarli).");
  return false;
}
const attivo = (s: Sistema) => s.esegui(sc("is-active", UNITA)).uscita.trim() === "active";

export function accendiServizio(s: Sistema, attesaMs = 4000): boolean {
  if (!pronto(s)) return false;
  const file = fileUnitaQqq(s.ambiente);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, testoUnitaQqq(s));
  s.esegui(sc("daemon-reload"));
  const avvio = s.esegui(sc("enable", "--now", UNITA));
  if (attesaMs) Bun.sleepSync(attesaMs);
  if (avvio.codice !== 0 || !attivo(s)) {
    s.di(`I desk non restano accesi. ${avvio.codice ? avvio.uscita : s.esegui(["journalctl", "--user", "-u", UNITA, "-n", "6", "--no-pager", "-o", "cat"]).uscita}`.trim());
    return false;
  }
  s.di("");
  for (const v of VARIANTI) s.di(`${v.nome} ACCESO: 10.000 € finti, stop ${v.stop * 100}%, rischio ${String(v.rischio * 100).replace(".", ",")}%.`);
  s.di(`Ripartono da soli a ogni avvio del computer. Pagina: http://127.0.0.1:${PORTA}`);
  s.di("Il computer deve restare acceso dalle 15:30 alle 22:00. Gli altri desk non sono toccati.");
  return true;
}
export function comanda(s: Sistema, azione: "spegni" | "riavvia"): boolean {
  if (!pronto(s)) return false;
  const e = s.esegui(azione === "spegni" ? sc("disable", "--now", UNITA) : sc("restart", UNITA));
  s.di(e.codice !== 0 ? `Non ci riesco: ${e.uscita}` : azione === "spegni" ? "I due desk QQQ sono spenti. I conti restano come sono; gli altri desk non sono toccati." : "I due desk QQQ sono ripartiti.");
  return e.codice === 0;
}

const chiaveOppureErrore = (): string => {
  const k = chiaveEodhd();
  if (!k) throw new Error("Non trovo la chiave della fonte dei prezzi dei desk: si salva con «bun run fonte eodhd --ho-letto» (mai in chat).");
  return k;
};

async function gira(casa: string): Promise<never> {
  const chiave = chiaveOppureErrore();
  mkdirSync(casa, { recursive: true, mode: 0o700 });
  const lucchetto = join(casa, "lucchetto");
  const chi = chiTieneIlLucchetto(lucchetto);
  if (chi !== null && chi !== process.pid) throw new Error(`I due desk sono già accesi (processo ${chi}): non ne parte una seconda copia.`);
  rmSync(lucchetto, { force: true });
  const fd = openSync(lucchetto, "wx", 0o600);
  writeSync(fd, JSON.stringify({ pid: process.pid, partito: partitoAlle(process.pid) ?? undefined }));
  closeSync(fd);
  const sveglio = new Sveglio();
  for (const segnale of ["SIGTERM", "SIGINT"] as const)
    process.on(segnale, () => {
      sveglio.imposta(false);
      rmSync(lucchetto, { force: true });
      process.exit(0);
    });
  const m = new Motore({ casa, adesso: () => Date.now(), fonte: fonteVera(chiave), di: (r) => console.log(r) });
  Bun.serve({ hostname: "127.0.0.1", port: PORTA, fetch: servitore(m) });
  console.log(`Due desk QQQ, SIMULAZIONE. Pagina: http://127.0.0.1:${PORTA}`);
  for (;;) {
    const fra = await m.giro();
    const [adesso, g] = [Date.now(), giornoLocale(Date.now(), FUSO)];
    sveglio.imposta(minutiDi(g) > 0 && adesso > aperturaDi(g) - 45 * MINUTO && adesso < aperturaDi(g) + (minutiDi(g) + 15) * MINUTO);
    await Bun.sleep(fra);
  }
}

if (import.meta.main) {
  const [azione = "stato", argomento] = process.argv.slice(2);
  const s = sistemaVero();
  const di = (r: string) => console.log(r);
  const esci = (ok: boolean): never => process.exit(ok ? 0 : 1);
  try {
    if (azione === "gira") await gira(casaQqq());
    else if (azione === "accendi") {
      const chiave = chiaveOppureErrore();
      di("1. Le formule");
      if (!verifica(di)) throw new Error("Le formule non danno i numeri dei backtest: non accendo niente.");
      di("2. I dati");
      if (!(await controllaDati(fonteVera(chiave), Date.now(), di))) throw new Error("I dati non bastano: non accendo niente. Riprova tra qualche minuto.");
      di("3. I desk");
      if (!accendiServizio(s)) esci(false);
      if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) Bun.spawn(["xdg-open", `http://127.0.0.1:${PORTA}`], { stdout: "ignore", stderr: "ignore" }).unref();
      esci(true);
    } else if (azione === "verifica") esci(verifica(di));
    else if (azione === "spegni" || azione === "riavvia") esci(comanda(s, azione));
    else if (azione === "stato") for (const r of righeStato(new Motore({ casa: casaQqq(), adesso: () => Date.now(), fonte: null as never }), s.piattaforma === "linux" && s.dove("systemctl") ? attivo(s) : null)) di(r);
    else if (azione === "chiudi" && (argomento === "1" || argomento === "2")) {
      const base = `http://127.0.0.1:${PORTA}`;
      const r = await fetch(`${base}/api/chiudi?desk=${VARIANTI[Number(argomento) - 1]!.id}`, { method: "POST", headers: { origin: base, "x-desk-tasto": "chiusura-simulata" } }).catch(() => null);
      if (!r) throw new Error("I desk non rispondono: sono accesi? «bun run qqq stato».");
      di(((await r.json()) as { testo: string }).testo);
      esci(r.ok);
    } else {
      console.error("Uso: bun run qqq accendi | stato | spegni | riavvia | verifica | chiudi 1 | chiudi 2");
      process.exit(1);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
