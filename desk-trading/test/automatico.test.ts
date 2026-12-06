// La prova automatica: prezzi che arrivano minuto per minuto, il desk vero e un utente finto che approva tutto.
// Qui la fonte è finta (ma passa da FonteViva, come dal vivo) e l'ora vera si sposta a mano.
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Automatico, chiusureDiIeri, ConChiusuraDiIeri, esitoInChiaro, ETICHETTA_AUTOMATICA, gestoreRisponde, type OpzioniAutomatico } from "../src/automatico.ts";
import { Cervello, MotoreFinto } from "../src/cervello.ts";
import { conEtichetta, Copione } from "../src/dimostrazione.ts";
import { FonteEodhd } from "../src/eodhd.ts";
import { type DoveViva, FonteViva } from "../src/fonte.ts";
import { istante, oraLocale, OrologioSpostato } from "../src/orologio.ts";
import { ambienteDi, dirBarreOggi, fileSimulato } from "../src/percorsi.ts";
import { type FonteConStorico, type FontePrezzi, salvaBarre } from "../src/prezzi.ts";
import { leggiRegole } from "../src/regole.ts";
import { type FileDaMandare, Telegram, TelegramFinto } from "../src/telegram.ts";
import type { Barra } from "../src/tipi.ts";
import { cartellaNuova, CHAT } from "./aiuti.ts";

const MINUTO = 60_000;
const FUSO = "Europe/Rome";
/** Un lunedì di borsa aperta a Milano. */
const GIORNO = "2026-12-07";
const DOMANI = "2026-12-08";
const VENERDI = "2026-12-04";

const REGOLE_AUTOMATICA = `# Regole finte per la prova automatica

## Titoli
- ALFA
- BETA
- GAMMA
- DELTA

## Regole d'ingresso e d'uscita
### gradino-su-ieri
- ingresso: incrocia_sopra(chiusura, chiusura_ieri * 1.01)
- stop: chiusura * 0.98
- obiettivo: chiusura * 1.01

## Limiti
- capitale simulato: 5000
- costo massimo operazione: 50
- peso massimo posizione: 1000
- posizioni aperte: 3
- operazioni al giorno: 20
- perdita massima giorno: 500
- perdita massima settimana: 800
- silenzio massimo: 30 minuti

## Orari
- borsa: MILANO
- mio fuso: Europe/Rome
- note del mattino: 08:30
- apertura: 09:00
- chiusura: 17:15
`;

const alle = (ora: string, giorno = GIORNO): number => {
  const [h, m] = ora.split(":").map(Number);
  return +istante(giorno, h! * 60 + m!, FUSO);
};

/** Come la fonte vera dal vivo: ignora l'ora che le si chiede e dà gli ultimi minuti chiusi (due ore), magari in ritardo. */
class FonteLenta implements FontePrezzi {
  nome = "fonte finta dal vivo";
  /** di quanto arrivano in ritardo i prezzi */
  ritardoMs = 0;
  /** true: oggi non arriva niente */
  muta = false;
  richieste: number[] = [];
  /** quante richieste sono state aperte insieme, al massimo */
  insieme = 0;
  private aperte = 0;

  constructor(
    private copione: Copione,
    private vero: () => number,
  ) {}

  async barre(titolo: string, _adesso: Date): Promise<Barra[]> {
    this.richieste.push(this.vero());
    this.insieme = Math.max(this.insieme, ++this.aperte);
    // La risposta non è immediata, come sulla rete vera.
    await Promise.resolve();
    this.aperte--;
    if (this.muta) return [];
    const fino = this.vero() - this.ritardoMs;
    return this.copione.tutte(titolo).filter((b) => b.t + MINUTO <= fino && b.t >= fino - 120 * MINUTO);
  }
}

interface Scena {
  inizio?: string;
  /** false: come se «bun run scarica» non avesse trovato i minuti delle sedute passate */
  storia?: boolean;
  /** le chiusure ufficiali di ieri che la fonte sa dare, per titolo */
  chiusure?: Record<string, number>;
  /** altre regole al posto di quelle solite */
  regole?: string;
}

async function palco(scena: Scena = {}) {
  const [casa, cartella] = [cartellaNuova(), cartellaNuova()];
  const regole = leggiRegole(scena.regole ?? REGOLE_AUTOMATICA);
  let adesso = alle(scena.inizio ?? "08:58") + 5000;
  const vero = () => adesso;
  const orologio = new OrologioSpostato(adesso, vero);
  // Due sedute di storia già salvate, come dopo «bun run scarica»; i minuti di oggi si scrivono man mano.
  const copione = new Copione(regole, GIORNO, alle("09:00"));
  if (scena.storia !== false) for (const titolo of regole.titoli) salvaBarre(cartella, titolo, copione.tutte(titolo), FUSO);
  const fonte = new FonteLenta(copione, vero);
  const ambiente = ambienteDi("replay", "automatica", casa);
  const dove: DoveViva = { cartella, cartellaOggi: dirBarreOggi(ambiente), fuso: FUSO, borsa: "MILANO", apertura: regole.orari.apertura, intervallo: regole.orari.intervallo };
  const conStorico: FonteConStorico = Object.assign(fonte, {
    giorniDiStorico: 0,
    storico: async () => [],
    chiusuraDelGiorno: async (titolo: string, giorno: string) => (giorno === VENERDI ? (scena.chiusure?.[titolo] ?? null) : null),
  });
  const ripiego = await chiusureDiIeri(conStorico, regole, cartella, new Date(adesso));
  const aMe: string[] = [];
  /** i fogli Excel che mi sono stati consegnati */
  const fogli: FileDaMandare[] = [];
  const stato = { telegramGiu: false };
  const prezzi = new Map<string, number>();
  const muti: { titolo: string; da: number; a: number }[] = [];
  const opzioni: OpzioniAutomatico = {
    regole,
    orologio,
    vero,
    fonte: new ConChiusuraDiIeri(new FonteViva(fonte, dove), ripiego.ieri, ripiego.barre, FUSO, "MILANO"),
    cervello: new Cervello(new MotoreFinto().motore),
    gestore: "finto",
    ambiente,
    manda: async (testo) => {
      if (stato.telegramGiu) return false;
      aMe.push(testo);
      return true;
    },
    consegna: async (file) => {
      if (stato.telegramGiu) return false;
      fogli.push(file);
      return true;
    },
    salvaBarreIn: cartella,
  };
  const prova = new Automatico(opzioni);

  /** Da questo minuto della borsa il titolo vale così. */
  const prezzo = (titolo: string, ora: string, c: number, giorno = GIORNO) => prezzi.set(`${titolo}@${alle(ora, giorno)}`, c);
  /** Passa il tempo vero, un minuto alla volta, fino a quell'ora: la borsa scrive i suoi minuti e la prova fa il suo giro. */
  const fino = async (ora: string, giorno = GIORNO, chi = prova) => {
    const meta = alle(ora, giorno) + 5000;
    const [apre, chiude] = [alle("09:00", giorno), alle("17:15", giorno)];
    while (adesso < meta) {
      adesso += MINUTO;
      const t = Math.floor(adesso / MINUTO) * MINUTO - MINUTO;
      if (t >= apre && t < chiude) {
        for (const titolo of regole.titoli) {
          // Un minuto senza scambi non ha barra, come sulla fonte vera.
          if (muti.some((m) => m.titolo === titolo && t >= m.da && t < m.a)) continue;
          copione.aggiungi(titolo, t, prezzi.get(`${titolo}@${t}`) ?? copione.prezzo(titolo));
        }
      }
      await chi.giro();
    }
  };
  /** Tra quelle due ore quel titolo non scambia: niente barre. */
  const senzaScambi = (titolo: string, da: string, a: string) => void muti.push({ titolo, da: alle(da), a: alle(a) });
  return { regole, casa, cartella, ambiente, orologio, copione, fonte, opzioni, prova, aMe, fogli, stato, prezzo, fino, ripiego, senzaScambi, salta: (ms: number) => void (adesso += ms) };
}

const operazioni = (movimenti: { lato: string; titolo: string }[]) => movimenti.map((m) => `${m.lato} ${m.titolo}`);

describe("la prova automatica", () => {
  test("prezzi in tempo: compra e vende da sola, mi scrive i fatti e un riepilogo a ogni ora", async () => {
    const p = await palco();
    await p.prova.avvia();
    expect(p.aMe[0]).toContain("▶️ Prova automatica partita");
    expect(p.aMe[0]).toContain("parte da 5000.00");
    p.prezzo("ALFA", "09:10", 10.2);
    p.prezzo("ALFA", "09:20", 10.31);
    p.prezzo("BETA", "09:30", 20.4);
    p.prezzo("BETA", "09:50", 20.5);
    await p.fino("10:01");

    const movimenti = await p.prova.esecutore.movimenti();
    expect(operazioni(movimenti)).toEqual(["compra ALFA", "vendi ALFA", "compra BETA"]);
    expect(movimenti.map((m) => oraLocale(m.ts, FUSO))).toEqual(["09:11", "09:21", "09:31"]);
    expect(movimenti[1]!.motivo).toBe("obiettivo");
    expect(p.prova.ritardoMin).toBe(0);
    // Le proposte partono da P-50001: non si confondono con quelle del desk.
    expect(p.aMe.some((t) => t.includes("Proposta P-50001") && t.includes("ALFA"))).toBe(true);
    expect(p.aMe.filter((t) => t.includes("✅ Registrata")).length).toBe(3);
    // Le domande coi tasti restano al gemello finto: a me non arriva niente da toccare.
    expect(p.prova.finto.domande().length).toBe(3);
    for (const d of p.prova.finto.domande()) expect(p.aMe).not.toContain(d.text);
    // Ogni messaggio dice che è una simulazione.
    for (const t of p.aMe) expect(t).toContain("SIMULAZIONE");

    const riepiloghi = p.aMe.filter((t) => t.includes("⏱ Riepilogo delle"));
    expect(riepiloghi.length).toBe(1);
    const r = riepiloghi[0]!;
    const guadagno = movimenti[1]!.risultato! + (20.5 - 20.4) * movimenti[2]!.quantita;
    expect(r).toContain(`⏱ Riepilogo delle 10:00 — oggi finora: GUADAGNATO +${guadagno.toFixed(2)}`);
    expect(r).toContain("Nell'ultima ora: 2 acquisti, 1 vendita");
    expect(r).toContain("09:21 vendi");
    expect(r).toContain(`Da stamattina: 2 acquisti, 1 vendita · incassato +${movimenti[1]!.risultato!.toFixed(2)}`);
    expect(r).toContain(`${movimenti[2]!.quantita} BETA comprate a 20.40, adesso 20.50`);
    expect(r).toContain("Patrimonio di prova:");
    expect(r).not.toContain("differita");
    // Una richiesta al minuto per titolo, non di più.
    const perMinuto = new Map<number, number>();
    for (const t of p.fonte.richieste) perMinuto.set(Math.floor(t / MINUTO), (perMinuto.get(Math.floor(t / MINUTO)) ?? 0) + 1);
    expect(Math.max(...perMinuto.values())).toBeLessThanOrEqual(p.regole.titoli.length);
  });

  test("con una regola short entra anche vendendo allo scoperto, e nel riepilogo long e short si leggono separati", async () => {
    const giu = ["### gradino-giu-ieri", "- verso: short", "- ingresso: incrocia_sotto(chiusura, chiusura_ieri * 0.99)", "- stop: chiusura * 1.02", "- obiettivo: chiusura * 0.99"].join("\n");
    const p = await palco({ regole: REGOLE_AUTOMATICA.replace("## Limiti", `${giu}\n\n## Limiti`) });
    await p.prova.avvia();
    // ALFA scende sotto il −1% da ieri: short. Poi scende ancora fino all'obiettivo: si ricompra in guadagno.
    p.prezzo("ALFA", "09:10", 9.8);
    p.prezzo("ALFA", "09:20", 9.7);
    // BETA sale sopra il +1%: long, e resta aperta. GAMMA scende: un altro short, che resta aperto.
    p.prezzo("BETA", "09:30", 20.4);
    p.prezzo("GAMMA", "09:40", 4.94);
    p.prezzo("GAMMA", "09:50", 4.92);
    await p.fino("10:01");

    const movimenti = await p.prova.esecutore.movimenti();
    expect(movimenti.map((m) => `${oraLocale(m.ts, FUSO)} ${m.lato} ${m.verso ?? "long"} ${m.titolo}`)).toEqual(["09:11 vendi short ALFA", "09:21 compra short ALFA", "09:31 compra long BETA", "09:41 vendi short GAMMA"]);
    const [entrata, uscita] = movimenti;
    expect(uscita!.motivo).toBe("obiettivo");
    expect(uscita!.risultato).toBeCloseTo((9.8 - 9.7) * entrata!.quantita, 2);
    expect(p.aMe.some((t) => t.includes("Proposta P-50001 — VENDI ALLO SCOPERTO") && t.includes("ALFA a 9.80"))).toBe(true);
    expect(p.aMe.some((t) => t.includes("Proposta P-50002 — RICOMPRA") && t.includes("Venduti allo scoperto a 9.80"))).toBe(true);
    // Niente leva: i due short e il long hanno tutti messo da parte il loro importo.
    const [beta, gamma] = [movimenti[2]!, movimenti[3]!];
    expect(await p.prova.esecutore.saldo()).toBeCloseTo(5000 + uscita!.risultato! - beta.importo - gamma.importo, 2);

    const r = p.aMe.find((t) => t.includes("⏱ Riepilogo delle 10:00"))!;
    // In sospeso: BETA long resta dov'era comprata, GAMMA short guadagna perché è scesa da 4.94 a 4.92.
    const inSospeso = (4.94 - 4.92) * gamma.quantita;
    expect(r).toContain(`oggi finora: GUADAGNATO +${(uscita!.risultato! + inSospeso).toFixed(2)}`);
    expect(r).toContain("Nell'ultima ora: 3 entrate (1 long, 2 short), 1 uscita");
    expect(r).toContain(`09:11 vendi allo scoperto ${entrata!.quantita} ALFA a 9.80`);
    expect(r).toContain(`09:21 ricompra ${entrata!.quantita} ALFA a 9.70 → +${uscita!.risultato!.toFixed(2)}`);
    expect(r).toContain(`Ancora aperte (+${inSospeso.toFixed(2)} se si chiudessero adesso):`);
    expect(r).toContain(`${beta.quantita} BETA comprate a 20.40, adesso 20.40 (+0.00)`);
    expect(r).toContain(`${gamma.quantita} GAMMA vendute allo scoperto a 4.94, adesso 4.92 (+${inSospeso.toFixed(2)})`);
    expect(r).toContain(`Patrimonio di prova: ${(5000 + uscita!.risultato! + inSospeso).toFixed(2)}`);

    // A fine giornata si richiude tutto: lo short ricomprando. E nel foglio Excel c'è scritto chi era long e chi short.
    await p.fino("17:20");
    const tutti = await p.prova.esecutore.movimenti();
    expect(tutti.slice(4).map((m) => `${m.lato} ${m.verso ?? "long"} ${m.titolo} ${m.motivo}`).sort()).toEqual(["compra short GAMMA chiusura", "vendi long BETA chiusura"]);
    expect(await p.prova.esecutore.posizioni()).toEqual([]);
    expect(p.fogli).toHaveLength(1);
    expect(p.fogli[0]!.didascalia).toContain("(3 chiuse: 1 long e 2 short)");
  });

  test("alla chiusura vende quello che resta, manda la pagella e il conto finale, e salva le barre vere", async () => {
    const p = await palco({ inizio: "16:40" });
    await p.prova.avvia();
    // Acceso a seduta inoltrata con la fonte che dà solo le ultime due ore: la giornata è a metà, quindi niente ingressi.
    p.prezzo("ALFA", "16:50", 10.2);
    await p.fino("17:00");
    expect(await p.prova.esecutore.movimenti()).toEqual([]);
    // L'avviso «giornata a metà» non arriva titolo per titolo: sta raccolto nel riepilogo dell'ora.
    expect(p.aMe.some((t) => t.includes("non dall'apertura"))).toBe(false);
    await p.fino("17:01");
    expect(p.aMe.find((t) => t.includes("⏱ Riepilogo delle 17:00"))).toContain("Oggi senza nuovi acquisti, perché i loro prezzi hanno un vuoto: ALFA, BETA, GAMMA, DELTA");
    await p.fino("17:45");
    expect(p.prova.desk.stato.giornata.pagellaFatta).toBe(true);
    expect(p.aMe.some((t) => t.includes(`📒 Pagella del ${GIORNO}`))).toBe(true);
    const fine = p.aMe.filter((t) => t.includes("🏁 Fine giornata"));
    expect(fine.length).toBe(1);
    expect(fine[0]).toContain("🏁 Fine giornata — oggi: IN PARI (0.00)");
    expect(fine[0]).toContain("Ancora aperte: nessuna");
    // Le barre vere di oggi finiscono tra quelle salvate, nella cartella della loro settimana (il 7 è un lunedì).
    expect(existsSync(join(p.cartella, GIORNO, "ALFA.json"))).toBe(true);
  });

  test("una giornata intera: le posizioni rimaste si vendono alla chiusura, senza chiedermi niente", async () => {
    const p = await palco();
    await p.prova.avvia();
    p.prezzo("GAMMA", "09:40", 5.1);
    await p.fino("17:45");
    const movimenti = await p.prova.esecutore.movimenti();
    expect(operazioni(movimenti)).toEqual(["compra GAMMA", "vendi GAMMA"]);
    expect(oraLocale(movimenti[1]!.ts, FUSO) >= "17:00").toBe(true);
    expect(await p.prova.esecutore.posizioni()).toEqual([]);
    // Un riepilogo per ogni ora intera dentro la seduta: dalle 10 alle 17.
    expect(p.aMe.filter((t) => t.includes("⏱ Riepilogo delle")).map((t) => t.match(/Riepilogo delle (\d\d:\d\d)/)![1])).toEqual(["10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00"]);
    expect(p.aMe.filter((t) => t.includes("🏁 Fine giornata")).length).toBe(1);
    expect(p.aMe.some((t) => t.includes("🚨"))).toBe(false);
    // Con la pagella arriva, una volta sola, il foglio Excel con tutte le operazioni della prova.
    expect(p.fogli.length).toBe(1);
    expect(p.fogli[0]!.nome).toMatch(/^prova-automatica.*\.xlsx$/);
    expect(p.fogli[0]!.didascalia).toContain("🧪 SIMULAZIONE · Prova automatica:");
    expect(p.fogli[0]!.didascalia).toContain("(1 chiusa)");
    // Un file .xlsx è uno zip: comincia con «PK».
    expect([...p.fogli[0]!.contenuto.subarray(0, 2)]).toEqual([0x50, 0x4b]);
  });

  test("/excel manda subito il foglio con le operazioni fatte finora; senza operazioni lo dice e non manda niente", async () => {
    const p = await palco();
    await p.prova.avvia();
    expect(p.aMe[0]).toContain("/excel (il foglio con le operazioni fatte finora)");
    expect(p.aMe[0]).toContain("la pagella alla chiusura, insieme al foglio Excel con tutte le operazioni");
    await p.fino("09:05");
    expect(await p.prova.comando("/excel")).toBe("continua");
    expect(p.fogli.length).toBe(0);
    expect(p.aMe.at(-1)).toContain("Non c'è ancora nessuna operazione: il foglio Excel sarebbe vuoto.");
    p.prezzo("ALFA", "09:10", 10.2);
    await p.fino("09:15");
    expect(await p.prova.comando("/excel")).toBe("continua");
    expect(p.fogli.length).toBe(1);
    // La posizione è ancora aperta: nel foglio c'è, ma non conta tra le chiuse.
    expect(p.fogli[0]!.didascalia).toContain("(0 chiuse)");
    // Se Telegram non prende il file lo dico, e il foglio resta sul computer.
    p.stato.telegramGiu = true;
    const prima = p.prova.nonConsegnati;
    await p.prova.comando("/excel");
    expect(p.fogli.length).toBe(1);
    expect(p.prova.nonConsegnati).toBeGreaterThan(prima);
  });

  test("una giornata senza nessuna operazione finisce senza foglio: non ci sarebbe niente da metterci", async () => {
    const p = await palco({ inizio: "16:40" });
    await p.prova.avvia();
    await p.fino("17:45");
    expect(p.aMe.filter((t) => t.includes("🏁 Fine giornata")).length).toBe(1);
    expect(p.fogli).toEqual([]);
  });

  test("prezzi in ritardo di un quarto d'ora: lavora in differita, lo dice, e non perde l'apertura", async () => {
    const p = await palco();
    p.fonte.ritardoMs = 15 * MINUTO;
    await p.prova.avvia();
    // Il primo minuto della seduta fa già il gradino: in differita si vede lo stesso.
    p.prezzo("ALFA", "09:00", 10.2);
    p.prezzo("BETA", "09:30", 20.4);
    await p.fino("09:15");
    expect(p.aMe.some((t) => t.includes("⏳"))).toBe(false);
    await p.fino("10:25");

    const avviso = p.aMe.filter((t) => t.includes("⏳"));
    expect(avviso.length).toBe(1);
    expect(avviso[0]).toContain("circa 15 minuti di ritardo");
    expect(p.prova.ritardoMin).toBe(18);
    expect(avviso[0]).toContain("differita di 18 minuti");
    const movimenti = await p.prova.esecutore.movimenti();
    expect(operazioni(movimenti)).toEqual(["compra ALFA", "compra BETA"]);
    // Le ore sono quelle della borsa, non quelle a cui i prezzi sono arrivati.
    expect(movimenti.map((m) => oraLocale(m.ts, FUSO))).toEqual(["09:01", "09:31"]);
    expect(p.aMe.some((t) => t.includes("🚨"))).toBe(false);
    const r = p.aMe.find((t) => t.includes("⏱ Riepilogo delle 10:00"))!;
    expect(r).toContain("In differita di 18 minuti rispetto alla borsa.");
    // Anche mentre misura il ritardo: una richiesta al minuto per titolo.
    const perMinuto = new Map<number, number>();
    for (const t of p.fonte.richieste) perMinuto.set(Math.floor(t / MINUTO), (perMinuto.get(Math.floor(t / MINUTO)) ?? 0) + 1);
    expect(Math.max(...perMinuto.values())).toBeLessThanOrEqual(p.regole.titoli.length);
  });

  test("acceso mezz'ora dopo l'apertura con prezzi in ritardo: riparte dal primo minuto della seduta", async () => {
    const p = await palco({ inizio: "09:30" });
    p.fonte.ritardoMs = 10 * MINUTO;
    for (let t = alle("09:00"); t < alle("09:30"); t += MINUTO) for (const titolo of p.regole.titoli) p.copione.aggiungi(titolo, t, titolo === "ALFA" && t >= alle("09:05") ? 10.2 : p.copione.prezzo(titolo));
    await p.prova.avvia();
    await p.fino("09:45");
    expect(p.prova.ritardoMin).toBe(31);
    const movimenti = await p.prova.esecutore.movimenti();
    expect(operazioni(movimenti)).toEqual(["compra ALFA"]);
    expect(oraLocale(movimenti[0]!.ts, FUSO)).toBe("09:06");
    expect(p.aMe.some((t) => t.includes("non dall'apertura"))).toBe(false);
  });

  test("se i prezzi di oggi non arrivano lo dice una volta sola e non inventa niente", async () => {
    const p = await palco();
    p.fonte.muta = true;
    await p.prova.avvia();
    await p.fino("09:44");
    expect(p.aMe.some((t) => t.includes("non stanno arrivando in tempo"))).toBe(false);
    await p.fino("10:30");
    const avvisi = p.aMe.filter((t) => t.includes("non stanno arrivando in tempo"));
    expect(avvisi.length).toBe(1);
    expect(avvisi[0]).toContain("bun run sera");
    expect(await p.prova.esecutore.movimenti()).toEqual([]);
    expect(p.aMe.some((t) => t.includes("Proposta P-"))).toBe(false);
  });

  test("senza i minuti di ieri la regola che parte dalla chiusura di ieri resta muta", async () => {
    const p = await palco({ storia: false });
    expect(p.ripiego).toMatchObject({ ieri: VENERDI, senza: ["ALFA", "BETA", "GAMMA", "DELTA"] });
    await p.prova.avvia();
    p.prezzo("ALFA", "09:10", 10.2);
    await p.fino("09:30");
    expect(await p.prova.esecutore.movimenti()).toEqual([]);
  });

  test("se di ieri c'è almeno la chiusura ufficiale, quella fa da «chiusura di ieri» e non finisce tra le barre salvate", async () => {
    const p = await palco({ storia: false, chiusure: { ALFA: 10, BETA: 20 } });
    expect([...p.ripiego.barre.keys()]).toEqual(["ALFA", "BETA"]);
    expect(p.ripiego.senza).toEqual(["GAMMA", "DELTA"]);
    const finta = p.ripiego.barre.get("ALFA")!;
    expect(oraLocale(finta.t, FUSO)).toBe("17:14");
    expect(finta).toMatchObject({ o: 10, h: 10, l: 10, c: 10, v: 0 });
    await p.prova.avvia();
    p.prezzo("ALFA", "09:10", 10.2);
    // GAMMA fa lo stesso gradino, ma di ieri non ha niente: resta muta.
    p.prezzo("GAMMA", "09:10", 5.1);
    p.prezzo("BETA", "09:40", 20.4);
    await p.fino("17:45");
    const movimenti = await p.prova.esecutore.movimenti();
    expect(operazioni(movimenti).slice(0, 2)).toEqual(["compra ALFA", "compra BETA"]);
    expect(movimenti.some((m) => m.titolo === "GAMMA")).toBe(false);
    // Tra le barre salvate c'è solo oggi: la chiusura ufficiale di venerdì è rimasta in memoria.
    expect(readdirSync(p.cartella)).toEqual([GIORNO]);
    // Il giorno dopo «ieri» è un altro giorno: la chiusura di venerdì non vale più.
    const domani = await new ConChiusuraDiIeri({ nome: "vuota", barre: async () => [] }, VENERDI, p.ripiego.barre, FUSO, "MILANO").barre("ALFA", new Date(alle("09:05", DOMANI)));
    expect(domani).toEqual([]);
  });

  test("la chiusura ufficiale si chiede alla fonte per quel giorno soltanto, e un giorno che non c'è non si inventa", async () => {
    const chieste: string[] = [];
    const fonte = new FonteEodhd("chiave-finta-123", async (indirizzo) => {
      chieste.push(indirizzo);
      return { stato: 200, corpo: indirizzo.includes("VUOTO") ? "[]" : JSON.stringify([{ date: VENERDI, open: 14, high: 14.4, low: 13.9, close: 14.23, adjusted_close: 13.1, volume: 1000 }]) };
    });
    expect(await fonte.chiusuraDelGiorno("ENI.MI", VENERDI)).toBe(14.23);
    expect(chieste[0]).toContain(`/api/eod/ENI.MI?from=${VENERDI}&to=${VENERDI}`);
    expect(await fonte.chiusuraDelGiorno("VUOTO.MI", VENERDI)).toBeNull();
    expect(await fonte.chiusuraDelGiorno("ENI.MI", GIORNO)).toBeNull();
  });

  test("i prezzi dei titoli li chiede insieme, non uno alla volta, e sempre una volta sola al minuto", async () => {
    const p = await palco();
    await p.prova.avvia();
    await p.fino("08:59");
    // Prima dell'apertura non chiede niente.
    expect(p.fonte.richieste).toHaveLength(0);
    p.prezzo("ALFA", "09:10", 10.2);
    await p.fino("09:20");
    expect(p.fonte.insieme).toBe(p.regole.titoli.length);
    const perMinuto = new Map<number, number>();
    for (const t of p.fonte.richieste) perMinuto.set(Math.floor(t / MINUTO), (perMinuto.get(Math.floor(t / MINUTO)) ?? 0) + 1);
    expect(Math.max(...perMinuto.values())).toBe(p.regole.titoli.length);
    expect(operazioni(await p.prova.esecutore.movimenti())).toEqual(["compra ALFA"]);
  });

  test("con più segnali che posti, i rifiuti del controllore non mi riempiono Telegram: stanno contati nel riepilogo", async () => {
    const p = await palco();
    await p.prova.avvia();
    // Tutti e quattro fanno il gradino nello stesso minuto, ma i posti sono tre.
    for (const titolo of ["ALFA", "BETA", "GAMMA", "DELTA"]) p.prezzo(titolo, "09:10", p.copione.prezzo(titolo) * 1.02);
    await p.fino("10:01");
    expect(operazioni(await p.prova.esecutore.movimenti()).filter((o) => o.startsWith("compra"))).toHaveLength(3);
    expect(p.aMe.some((t) => t.includes("⛔"))).toBe(false);
    const r = p.aMe.find((t) => t.includes("⏱ Riepilogo delle 10:00"))!;
    expect(r).toContain("Oggi il controllore ha rifiutato 1 segnale d'acquisto: 1 perché le posizioni aperte erano già al massimo");
  });

  test("un titolo che scambia poco non mi riempie Telegram: i prezzi fermi stanno raccolti nel riepilogo", async () => {
    const p = await palco();
    await p.prova.avvia();
    // DELTA resta due volte senza scambi per una decina di minuti; ALFA intanto lavora come sempre.
    p.senzaScambi("DELTA", "09:10", "09:20");
    p.senzaScambi("DELTA", "09:35", "09:45");
    p.prezzo("ALFA", "09:30", 10.2);
    await p.fino("10:01");
    expect(p.aMe.some((t) => t.includes("Prezzo fermo"))).toBe(false);
    expect(operazioni(await p.prova.esecutore.movimenti())).toEqual(["compra ALFA"]);
    const r = p.aMe.find((t) => t.includes("⏱ Riepilogo delle 10:00"))!;
    expect(r).toContain("Oggi prezzi fermi per più di 3 minuti (lì niente segnali finché non ripartono): DELTA ×2");
    expect(r).not.toContain("senza nuovi acquisti");
  });

  test("se Telegram non mi raggiunge la prova va avanti lo stesso", async () => {
    const p = await palco();
    await p.prova.avvia();
    p.stato.telegramGiu = true;
    p.prezzo("ALFA", "09:10", 10.2);
    await p.fino("09:15");
    expect(operazioni(await p.prova.esecutore.movimenti())).toEqual(["compra ALFA"]);
    expect(p.prova.nonConsegnati).toBeGreaterThan(0);
    p.stato.telegramGiu = false;
    await p.fino("10:01");
    expect(p.aMe.some((t) => t.includes("⏱ Riepilogo delle 10:00"))).toBe(true);
  });

  test("il giorno dopo continua con lo stesso portafoglio di prova, anche dopo un riavvio", async () => {
    const p = await palco();
    await p.prova.avvia();
    p.prezzo("ALFA", "09:10", 10.2);
    p.prezzo("ALFA", "09:20", 10.31);
    await p.fino("17:45");
    const dopoIlPrimo = await p.prova.esecutore.saldo();
    expect(dopoIlPrimo).toBeGreaterThan(5000);

    // Si spegne la sera e si riaccende la mattina dopo: stesso portafoglio, numeri delle proposte che continuano.
    p.salta(alle("08:50", DOMANI) - alle("17:45"));
    const seconda = new Automatico(p.opzioni);
    await seconda.avvia();
    expect(p.aMe.at(-1)).toContain("continua dalle sedute di prima");
    expect(p.aMe.at(-1)).toContain(dopoIlPrimo.toFixed(2));
    p.prezzo("BETA", "09:10", 20.9, DOMANI);
    await p.fino("10:01", DOMANI, seconda);
    const movimenti = await seconda.esecutore.movimenti();
    expect(operazioni(movimenti)).toEqual(["compra ALFA", "vendi ALFA", "compra BETA"]);
    expect(p.aMe.some((t) => t.includes("Proposta P-50003") && t.includes("BETA"))).toBe(true);
    // Il riepilogo di oggi conta solo oggi.
    const r = p.aMe.filter((t) => t.includes("⏱ Riepilogo delle 10:00")).at(-1)!;
    expect(r).toContain("Da stamattina: 1 acquisto, 0 vendite · incassato +0.00");
  });

  test("/stato dà la situazione adesso, /stop la ferma, il resto riceve un suggerimento", async () => {
    const p = await palco();
    await p.prova.avvia();
    p.prezzo("ALFA", "09:10", 10.2);
    await p.fino("09:15");
    expect(await p.prova.comando("/stato")).toBe("continua");
    expect(p.aMe.at(-1)).toContain("📍 Situazione adesso — oggi finora: IN PARI (0.00)");
    expect(p.aMe.at(-1)).toContain("ALFA comprate a 10.20");
    expect(await p.prova.comando("ciao")).toBe("continua");
    expect(p.aMe.at(-1)).toContain("capisco solo /stato, /excel e /stop");
    expect(await p.prova.comando("/stop@un_bot")).toBe("ferma");
    expect(p.aMe.at(-1)).toContain("🛑 Prova automatica fermata");
    expect(p.aMe.at(-1)).toContain("restano aperte: ALFA");
  });

  test("non gira mai sul portafoglio del desk, e quello del desk non lo tocca", async () => {
    const p = await palco();
    expect(() => new Automatico({ ...p.opzioni, ambiente: ambienteDi("vivo", "", p.casa) })).toThrow("non gira mai sul portafoglio del desk");
    await p.prova.avvia();
    p.prezzo("ALFA", "09:10", 10.2);
    await p.fino("09:15");
    expect(existsSync(fileSimulato(p.ambiente))).toBe(true);
    expect(existsSync(fileSimulato(ambienteDi("vivo", "", p.casa)))).toBe(false);
  });

  test("sul Telegram vero ogni messaggio comincia con l'etichetta della prova automatica", async () => {
    const p = await palco();
    const vero = new TelegramFinto(CHAT, p.orologio);
    const telegram = new Telegram(conEtichetta(vero.trasporto, ETICHETTA_AUTOMATICA), CHAT, p.orologio);
    const prova = new Automatico({ ...p.opzioni, ambiente: ambienteDi("replay", "automatica", cartellaNuova()), manda: async (testo) => (await telegram.manda(testo)) !== null });
    await prova.avvia();
    p.prezzo("ALFA", "09:10", 10.2);
    await p.fino("09:15", GIORNO, prova);
    expect(vero.testi().length).toBeGreaterThan(2);
    for (const t of vero.testi()) expect(t.startsWith(ETICHETTA_AUTOMATICA)).toBe(true);
    // Sul Telegram vero non arriva nessun tasto: non c'è niente da toccare.
    expect(vero.domande()).toEqual([]);
  });

  test("il risultato si dice in chiaro, e il gestore si prova prima di partire", async () => {
    expect(esitoInChiaro(12.5)).toBe("GUADAGNATO +12.50");
    expect(esitoInChiaro(-3)).toBe("PERSO -3.00");
    expect(esitoInChiaro(0)).toBe("IN PARI (0.00)");
    expect(await gestoreRisponde(async () => '{"ok": true}')).toBe(true);
    expect(
      await gestoreRisponde(async () => {
        throw new Error("claude non c'è");
      }),
    ).toBe(false);
    expect(await gestoreRisponde(async () => "non è json")).toBe(false);
  });
});
