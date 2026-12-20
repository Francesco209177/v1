// Londra · SIMULAZIONE SPERIMENTALE · D — Falsa rottura: il servizio, separato da Milano e dal Nasdaq.
//
//   bun run desk-londra stato       come sta (servizio, verifiche, feed, conto): niente prezzi
//   bun run desk-londra accendi     scrive e accende il servizio utente «desk-londra» (parte da solo a ogni avvio)
//   bun run desk-londra spegni      spegne SOLO Londra e toglie il suo avvio automatico
//   bun run desk-londra riavvia     riavvia SOLO Londra (gli ingressi decisi e non fatti non si recuperano)
//   bun run desk-londra verifica    le verifiche del mattino adesso, una volta, senza operare
//   bun run desk-londra modello     congela il modello datato (una volta sola)
//   bun run desk-londra replica     la replica isolata del 2023 (solo percentuali)
//   bun run desk-londra resoconto   le giornate del conto virtuale
//   bun run desk-londra gira        il giro continuo (lo lancia il servizio; un solo processo alla volta)
//
// Nessun broker, nessun conto vero, nessun ordine vero: un conto virtuale di 10.000 GBP. Nessun bot Telegram suo: il
// sito, la piattaforma del PC e il comando /londra del bot del sito leggono i file di ~/.desk-trading-londra. Il servizio parte in osservazione e passa alla
// simulazione da solo, ogni giorno, solo se mercato, modello, licenza, quota, orologio, composizione e feed sono
// verificati prima delle 09:01.
import { closeSync, existsSync, mkdirSync, openSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { aggiungiGiorni, giornoLocale, minutiLocali } from "../orologio.ts";
import { partitoAlle, chiTieneIlLucchetto } from "../lucchetto.ts";
import { type Sistema, sc, sistemaVero, testoServizio, percorsoServizio } from "../servizio.ts";
import { aperta, corta } from "../../ricerca/londra/calendario.ts";
import { type Rete, reteVera } from "../../ricerca/londra/fonti.ts";
import { deskAccesi } from "../../ricerca/londra/audit.ts";
import { riservaPerIDesk } from "../../ricerca/londra/scarico.ts";
import {
  andamento,
  apriConto,
  type Conto,
  capitalePrima,
  casaLondra,
  fileLucchettoLondra,
  fileStatoLondra,
  leggiGiornata,
  leggiJson,
  leggiModello,
  type ModelloD,
  registraGiornata,
  salvaGiornata,
  scriviJson,
  scriviRegistro,
} from "./archivio.ts";
import { T } from "./d.ts";
import { type ModoFonte, chiaveEodhd, type FonteLondra, fonteEodhdLondra, type SimboloValuta, type Universo, universoDelGiorno } from "./fonte.ts";
import {
  aggiornaTitolo,
  barreDelGiorno,
  chiudiGiornata,
  type DatiMembro,
  dopoRiavvio,
  type Fatto,
  FUSO_LONDRA,
  faiScelta,
  finita,
  type Giornata,
  inizioBarra,
  type Modalita,
  nuovaGiornata,
  risultato,
  scadenze,
} from "./giornata.ts";
import { congela, replica } from "./modello.ts";
import { ETICHETTA, NOMI_VERIFICHE, type NomeVerifica, STIMA_RICHIESTE, type StatoServizio, UNITA_LONDRA, type Verifica } from "./nomi.ts";

const MINUTO = 60_000;
export { ETICHETTA, NOMI_VERIFICHE, type NomeVerifica, STIMA_RICHIESTE, type StatoServizio, UNITA_LONDRA, type Verifica } from "./nomi.ts";
const daFare = (perche = "non ancora fatta"): Verifica => ({ ok: null, perche, alle: null });

export interface DipLondra {
  casa: string;
  adesso: () => number;
  dormi: (ms: number) => Promise<void>;
  /** null se la chiave della fonte non c'è */
  fonte: FonteLondra | null;
  /** la Borsa di Londra e FTSE Russell (senza chiave) */
  rete: Rete;
  /** le richieste da lasciare ai desk di Milano e del Nasdaq fino a mezzanotte UTC */
  riserva: (adesso: Date) => number;
  di: (riga: string) => void;
  /** quanto dura la misura della latenza (ms) e ogni quanto si chiede (ms) */
  misuraMs?: number;
  passoMisuraMs?: number;
  pausaMs?: number;
}

const mediana = (x: number[]): number | null => {
  if (!x.length) return null;
  const s = [...x].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

export class ServizioLondra {
  g: Giornata | null = null;
  conto: Conto;
  stato: StatoServizio;
  universo: Universo | null = null;
  simboli: SimboloValuta[] | null = null;
  private prossimaVerifica = new Map<NomeVerifica, number>();
  private prossima = new Map<string, number>();
  private visteUltime = new Map<string, number>();
  private registrata = new Set<string>();
  private primoGiro = true;

  constructor(private d: DipLondra) {
    mkdirSync(d.casa, { recursive: true, mode: 0o700 });
    this.conto = apriConto(d.casa, new Date(d.adesso()));
    const m = leggiModello(d.casa);
    this.stato = {
      versione: 1,
      etichetta: ETICHETTA,
      pid: process.pid,
      avviato: d.adesso(),
      battito: d.adesso(),
      giorno: null,
      fase: "in attesa",
      testo: "Servizio acceso.",
      modalita: null,
      simulazione: { attiva: false, perche: "verifiche non ancora fatte" },
      motivi: [],
      verifiche: this.verificheVuote(),
      feed: { modo: null, latenze: [], mediana: null, massima: null, ultimaOsservazione: null, errore: null, richieste: 0 },
      modello: "modello" in m ? { versione: m.modello.versione, addestramento: m.modello.addestramento, periodo: m.modello.periodo } : null,
    };
  }

  private verificheVuote(): Record<NomeVerifica, Verifica> {
    return Object.fromEntries(Object.keys(NOMI_VERIFICHE).map((k) => [k, daFare()])) as Record<NomeVerifica, Verifica>;
  }

  private scrivi(giorno: string, fatti: Fatto[]) {
    for (const f of fatti) this.d.di(`${new Date(f.t).toISOString().slice(11, 19)} ${f.testo}`);
    scriviRegistro(giorno, fatti, this.d.casa);
  }

  salvaStato(): void {
    this.stato.battito = this.d.adesso();
    this.stato.feed.richieste = this.d.fonte?.richieste ?? 0;
    scriviJson(fileStatoLondra(this.d.casa), this.stato);
  }

  /** Un giro: si chiama ogni pochi secondi. */
  async giro(): Promise<void> {
    const adesso = this.d.adesso();
    const giorno = giornoLocale(adesso, FUSO_LONDRA);
    const mm = minutiLocali(adesso, FUSO_LONDRA);
    if (this.stato.giorno !== giorno) {
      this.stato.giorno = giorno;
      this.stato.verifiche = this.verificheVuote();
      this.prossimaVerifica.clear();
      this.prossima.clear();
      this.universo = null;
      this.simboli = null;
      this.stato.modalita = null;
      this.stato.motivi = [];
    }
    try {
      await this.giroDi(giorno, mm, adesso);
    } catch (e) {
      this.stato.fase = "errore";
      this.stato.testo = `Errore nel giro: ${e instanceof Error ? e.message.split("\n")[0] : "imprevisto"}. Riprovo.`;
      this.d.di(this.stato.testo);
    }
    this.primoGiro = false;
    this.salvaStato();
  }

  private async giroDi(giorno: string, mm: number, adesso: number): Promise<void> {
    if (!aperta(giorno)) {
      this.stato.fase = "mercato chiuso";
      let prossima = aggiungiGiorni(giorno, 1);
      while (!aperta(prossima) && prossima < aggiungiGiorni(giorno, 15)) prossima = aggiungiGiorni(prossima, 1);
      this.stato.testo = `Mercato chiuso oggi a Londra: verifica in attesa. Prossima seduta: ${prossima}.`;
      this.stato.simulazione = { attiva: false, perche: "mercato chiuso" };
      this.stato.verifiche.mercato = { ok: false, perche: "mercato chiuso (fine settimana o festa)", alle: adesso };
      return;
    }
    // la giornata: da disco se c'è (dopo un riavvio), se no nuova col capitale d'inizio giornata
    if (!this.g || this.g.giorno !== giorno) {
      const salvata = leggiGiornata(giorno, this.d.casa);
      this.g = salvata ?? nuovaGiornata(giorno, capitalePrima(this.conto, giorno), adesso);
      if (salvata && this.primoGiro && salvata.fase === "segnali") this.scrivi(giorno, dopoRiavvio(salvata, adesso));
      if (salvata?.fase === "chiusa") this.registrata.add(giorno);
    }
    const g = this.g;
    if (corta(giorno)) {
      if (!g.esito) {
        g.esito = "seduta corta";
        g.fase = "chiusa";
        g.modalita = "osservazione";
        g.motivi = ["seduta corta: niente ingressi"];
      }
      this.stato.verifiche.mercato = { ok: false, perche: "seduta corta: niente ingressi", alle: adesso };
    }
    if (g.fase === "chiusa") return this.chiusa(g, adesso);
    if (mm < 6 * 60) {
      this.stato.fase = "in attesa";
      this.stato.testo = "In attesa: le verifiche partono alle 06:00 di Londra.";
      this.stato.simulazione = { attiva: false, perche: "verifiche non ancora fatte" };
      return;
    }
    if (mm < 8 * 60 + T) {
      await this.verifiche(g, adesso, mm);
      return;
    }
    if (!g.scelta) {
      if (mm > 8 * 60 + T + 4 || g.fase !== "verifiche") {
        g.esito = "servizio avviato tardi";
        g.modalita = "osservazione";
        g.motivi = ["il servizio non era acceso alla scelta delle 09:01: oggi niente ingressi"];
        g.fase = "chiusa";
        salvaGiornata(g, this.d.casa);
        return this.chiusa(g, adesso);
      }
      await this.scelta(g);
      salvaGiornata(g, this.d.casa);
      if (g.fase === "chiusa") return this.chiusa(g, adesso);
    }
    await this.segui(g);
    const ora = this.d.adesso();
    this.scrivi(giorno, scadenze(g, ora));
    if (finita(g) || minutiLocali(ora, FUSO_LONDRA) >= 16 * 60 + 25) chiudiGiornata(g, ora);
    salvaGiornata(g, this.d.casa);
    if (g.fase === "chiusa") return this.chiusa(g, ora);
    const r = risultato(g);
    this.stato.fase = "segnali";
    this.stato.testo =
      g.modalita === "simulazione"
        ? `Simulazione attiva: ${g.titoli.length} titoli seguiti, ${g.posizioni.length} posizioni aperte, ${g.operazioni.length} chiuse; oggi ${r.totale >= 0 ? "+" : ""}${r.totale.toFixed(2).replace(".", ",")} GBP.`
        : `In osservazione: i segnali si guardano ma non si opera (${g.motivi.join("; ")}).`;
    this.stato.simulazione = g.modalita === "simulazione" ? { attiva: true, perche: "verifiche superate prima delle 09:01" } : { attiva: false, perche: g.motivi.join("; ") || "in osservazione" };
  }

  private chiusa(g: Giornata, adesso: number): void {
    if (!this.registrata.has(g.giorno)) {
      registraGiornata(this.conto, g, this.d.casa);
      this.registrata.add(g.giorno);
      salvaGiornata(g, this.d.casa);
      this.scrivi(g.giorno, [{ t: adesso, tipo: "giornata", testo: `Giornata chiusa: ${g.esito}; ${g.operazioni.length} operazioni, risultato ${risultato(g).incassato.toFixed(2)} GBP.` }]);
    }
    this.stato.fase = "giornata chiusa";
    this.stato.modalita = g.modalita;
    this.stato.motivi = g.motivi;
    this.stato.testo = `Giornata chiusa: ${g.esito ?? "–"}${g.motivi.length ? ` (${g.motivi.join("; ")})` : ""}.`;
    this.stato.simulazione = { attiva: false, perche: "giornata chiusa" };
  }

  // ───────────────────────────── le verifiche del mattino

  private quando(nome: NomeVerifica, adesso: number): boolean {
    const v = this.stato.verifiche[nome];
    if (v.ok === true) return false;
    return adesso >= (this.prossimaVerifica.get(nome) ?? 0);
  }

  private segna(nome: NomeVerifica, ok: boolean, perche: string, adesso: number, riprovaMs = 10 * MINUTO): void {
    const prima = this.stato.verifiche[nome];
    this.stato.verifiche[nome] = { ok, perche, alle: adesso };
    if (!ok) this.prossimaVerifica.set(nome, adesso + riprovaMs);
    if (prima.ok !== ok || prima.perche !== perche) this.scrivi(this.stato.giorno ?? "", [{ t: adesso, tipo: "verifica", testo: `${NOMI_VERIFICHE[nome]}: ${ok ? "ok" : "no"} — ${perche}` }]);
  }

  /** Le verifiche: dalle 06:00 alle 09:00. Il feed si misura dalle 08:05, a mercato aperto. */
  async verifiche(g: Giornata, adesso: number, mm: number, tutte = false): Promise<void> {
    this.stato.fase = "verifiche";
    g.fase = "verifiche";
    const v = this.stato.verifiche;
    if (this.quando("mercato", adesso)) this.segna("mercato", aperta(g.giorno) && !corta(g.giorno), aperta(g.giorno) ? (corta(g.giorno) ? "seduta corta: niente ingressi" : "seduta ordinaria, Europe/London, aste escluse") : "mercato chiuso", adesso);
    if (this.quando("modello", adesso)) {
      const m = leggiModello(this.d.casa);
      if ("modello" in m) {
        this.stato.modello = { versione: m.modello.versione, addestramento: m.modello.addestramento, periodo: m.modello.periodo };
        this.segna("modello", true, `modello DATATO ${m.modello.versione}, addestrato ${m.modello.addestramento.dal} → ${m.modello.addestramento.al} (${m.modello.addestramento.sedute} sedute); non si riaddestra`, adesso);
      } else this.segna("modello", false, m.perche, adesso);
    }
    const fonte = this.d.fonte;
    if (!fonte) {
      for (const n of ["licenza", "quota", "feed"] as NomeVerifica[]) if (v[n].ok !== false) this.segna(n, false, "manca la chiave EODHD dei desk (si salva con «bun run fonte eodhd --ho-letto», mai in chat)", adesso);
    } else if (this.quando("licenza", adesso) || this.quando("quota", adesso) || this.quando("tempi", adesso)) {
      let u: Awaited<ReturnType<FonteLondra["utente"]>> | null = null;
      try {
        u = await fonte.utente();
      } catch {}
      const ora = this.d.adesso();
      if (!u || u.stato !== 200) {
        this.segna("licenza", false, u ? (u.stato === 401 || u.stato === 403 ? "la fonte non riconosce la chiave" : `la fonte ha risposto ${u.stato}`) : "la fonte non risponde", ora);
        this.segna("quota", false, "quota non letta", ora);
      } else {
        this.segna("licenza", true, `chiave riconosciuta${u.piano ? `, piano «${u.piano}»` : ""}; uso solo personale come i desk (condizioni di EODHD)`, ora);
        if (u.usate === null || u.limite === null) this.segna("quota", false, "la fonte non dice le richieste usate", ora);
        else {
          const riserva = this.d.riserva(new Date(ora));
          const libere = u.limite - u.usate - riserva;
          const serve = STIMA_RICHIESTE.vivo;
          this.segna("quota", libere >= serve, `libere ${Math.max(0, Math.round(libere))} dopo aver lasciato ${riserva} richieste ai desk; a Londra ne servono circa ${serve}`, ora);
        }
      }
      const scarto = u?.oraServer != null ? Math.abs(ora - u.oraServer) : null;
      this.segna("tempi", scarto !== null && scarto <= 5000, scarto === null ? "l'ora del server non si legge" : `orologio del PC entro ${Math.round(scarto / 1000)} s dall'ora della fonte`, ora);
    }
    if (mm >= 6 * 60 + 30 && this.quando("composizione", adesso)) {
      if (!fonte) this.segna("composizione", false, "senza la chiave non si ritrovano codici e valute", adesso);
      else {
        try {
          this.simboli ??= await fonte.simboli();
          this.universo = await universoDelGiorno({ giorno: g.giorno, adesso: this.d.adesso(), casa: this.d.casa, rete: this.d.rete, simboli: this.simboli, pausaMs: this.d.pausaMs });
          this.segna("composizione", this.universo.verificato, this.universo.perche, this.d.adesso());
        } catch (e) {
          this.segna("composizione", false, `composizione non letta: ${e instanceof Error ? e.message : "errore"}`, this.d.adesso());
        }
      }
    }
    if ((mm >= 8 * 60 + 5 || tutte) && mm < 8 * 60 + 59 && this.quando("feed", adesso)) await this.misuraFeed(g);
    if (tutte && mm < 8 * 60 + 5) v.feed = { ok: null, perche: "si misura a mercato aperto, dalle 08:05", alle: null };
    g.verifiche = { ...v };
    const mancano = (Object.keys(v) as NomeVerifica[]).filter((k) => v[k].ok !== true);
    this.stato.testo = mancano.length ? `Verifiche in corso (in osservazione finché non passano): ${mancano.map((k) => NOMI_VERIFICHE[k]).join(", ")}.` : "Verifiche superate: alle 09:01 la simulazione parte da sola.";
    this.stato.simulazione = { attiva: false, perche: mancano.length ? "verifiche in corso" : "in attesa della scelta delle 09:01" };
    salvaGiornata(g, this.d.casa);
  }

  /** La latenza vera: quanto dopo la fine di una barra la fonte la dà. Due titoli, una richiesta ogni pochi secondi. */
  private async misuraFeed(g: Giornata): Promise<void> {
    const fonte = this.d.fonte!;
    const codici = (this.universo?.membri ?? []).map((m) => m.codice).filter((c): c is string => !!c).slice(0, 2);
    if (!codici.length) return this.segna("feed", false, "serve prima la composizione (i codici dei titoli)", this.d.adesso(), 5 * MINUTO);
    const prove: string[] = [];
    for (const modo of ["vivo", "intraday"] as ModoFonte[]) {
      const latenze: number[] = [];
      const viste = new Map<string, number>();
      let errore = "";
      const fine = this.d.adesso() + (this.d.misuraMs ?? 130_000);
      while (this.d.adesso() < fine) {
        for (const c of codici) {
          try {
            const barre = barreDelGiorno(g.giorno, await fonte.barre(c, modo, this.d.adesso()), this.d.adesso());
            const ultima = barre.at(-1);
            const ora = this.d.adesso();
            if (ultima && viste.has(c) && viste.get(c)! < ultima.m) latenze.push((ora - (inizioBarra(g.giorno, ultima.m) + MINUTO)) / 1000);
            if (ultima) viste.set(c, ultima.m);
          } catch (e) {
            errore = e instanceof Error ? e.message : "errore";
          }
        }
        await this.d.dormi(this.d.passoMisuraMs ?? 5000);
      }
      const med = mediana(latenze);
      const max = latenze.length ? Math.max(...latenze) : null;
      if (latenze.length >= 2 && med !== null && med <= 60 && max !== null && max < 180) {
        this.stato.feed = { ...this.stato.feed, modo, latenze: latenze.slice(-30), mediana: med, massima: max, errore: null, ultimaOsservazione: this.d.adesso() };
        return this.segna("feed", true, `minuti di Londra da EODHD (${modo === "vivo" ? "dal vivo" : "al minuto, 5 richieste l'una"}): latenza dalla fine della barra mediana ${Math.round(med)} s, massima ${Math.round(max)} s`, this.d.adesso());
      }
      prove.push(`${modo}: ${errore || (latenze.length < 2 ? "nessuna barra nuova arrivata" : `latenza mediana ${Math.round(med!)} s, massima ${Math.round(max!)} s`)}`);
    }
    this.stato.feed.errore = prove.join("; ");
    this.segna("feed", false, `feed non adatto: ${prove.join("; ")}`, this.d.adesso(), 5 * MINUTO);
  }

  // ───────────────────────────── la scelta delle 09:01

  async scelta(g: Giornata): Promise<void> {
    this.stato.fase = "scelta";
    const v = this.stato.verifiche;
    const motivi = (Object.keys(v) as NomeVerifica[]).filter((k) => v[k].ok !== true).map((k) => `${NOMI_VERIFICHE[k]}: ${v[k].perche}`);
    g.verifiche = { ...v };
    const m = leggiModello(this.d.casa);
    const fonte = this.d.fonte;
    const modo = this.stato.feed.modo ?? "vivo";
    const ferma = (perche: string) => {
      g.modalita = "osservazione";
      g.motivi = [...new Set([...motivi, perche])];
      g.esito = "osservazione";
      g.fase = "chiusa";
      this.scrivi(g.giorno, [{ t: this.d.adesso(), tipo: "scelta", testo: `Niente scelta: ${perche}.` }]);
    };
    if (!("modello" in m)) return ferma(m.perche);
    if (!fonte) return ferma("manca la chiave della fonte");
    const membri = (this.universo?.membri ?? []).filter((x) => x.codice);
    if (!membri.length) return ferma("la composizione della seduta non c'è");
    const dati = new Map<string, DatiMembro>();
    const limite = inizioBarra(g.giorno, T + 1) + 40_000; // 09:02:40
    const chiedi = async (codici: string[]) => {
      for (let i = 0; i < codici.length; i += 8)
        await Promise.all(
          codici.slice(i, i + 8).map(async (c) => {
            try {
              const barre = barreDelGiorno(g.giorno, await fonte.barre(c, modo, this.d.adesso()), this.d.adesso());
              this.stato.feed.ultimaOsservazione = this.d.adesso();
              dati.set(c, { codice: c, scala: membri.find((x) => x.codice === c)!.scala, barre });
            } catch {
              if (!dati.has(c)) dati.set(c, { codice: c, scala: membri.find((x) => x.codice === c)!.scala, barre: [] });
            }
          }),
        );
    };
    const codici = [...new Set(membri.map((x) => x.codice!))];
    await chiedi(codici);
    for (;;) {
      const senzaUltima = codici.filter((c) => !(dati.get(c)?.barre ?? []).some((b) => b.m === T - 1));
      if (!senzaUltima.length || this.d.adesso() + 20_000 > limite) break;
      await this.d.dormi(20_000);
      await chiedi(senzaUltima);
    }
    const modalita: Modalita = motivi.length ? "osservazione" : "simulazione";
    this.scrivi(g.giorno, faiScelta(g, [...dati.values()], m.modello.pesi, this.d.adesso(), modalita, motivi));
    this.stato.modalita = g.modalita;
    this.stato.motivi = g.motivi;
  }

  // ───────────────────────────── i tre titoli, minuto per minuto

  private async segui(g: Giornata): Promise<void> {
    const fonte = this.d.fonte;
    if (!fonte || g.fase !== "segnali") return;
    const modo = this.stato.feed.modo ?? "vivo";
    for (const x of g.titoli) {
      const aperta_ = g.posizioni.some((p) => p.codice === x.codice);
      const attivo = aperta_ || ["attende la rottura", "rottura: attende il rientro", "deciso: attende l'approvazione"].includes(x.stato);
      if (!attivo) continue;
      const adesso = this.d.adesso();
      if (adesso < (this.prossima.get(x.codice) ?? 0)) continue;
      let barre: ReturnType<typeof barreDelGiorno>;
      try {
        barre = barreDelGiorno(g.giorno, await fonte.barre(x.codice, modo, adesso), this.d.adesso());
        this.stato.feed.errore = null;
      } catch (e) {
        this.stato.feed.errore = e instanceof Error ? e.message : "errore della fonte";
        this.prossima.set(x.codice, adesso + 10_000);
        continue;
      }
      const ora = this.d.adesso();
      const ultima = barre.at(-1);
      if (ultima) {
        const fineBarra = inizioBarra(g.giorno, ultima.m) + MINUTO;
        if ((this.visteUltime.get(x.codice) ?? -1) < ultima.m) {
          const lat = (ora - fineBarra) / 1000;
          if (lat >= 0 && lat < 600) this.stato.feed.latenze = [...this.stato.feed.latenze, lat].slice(-30);
          this.visteUltime.set(x.codice, ultima.m);
          this.stato.feed.ultimaOsservazione = ora;
        }
        this.stato.feed.mediana = mediana(this.stato.feed.latenze);
        this.stato.feed.massima = this.stato.feed.latenze.length ? Math.max(...this.stato.feed.latenze) : null;
      }
      this.scrivi(g.giorno, aggiornaTitolo(g, x.codice, barre, ora));
      const minutoChiuso = Math.floor(ora / MINUTO) * MINUTO - MINUTO;
      const aggiornato = ultima && inizioBarra(g.giorno, ultima.m) >= minutoChiuso;
      this.prossima.set(x.codice, aggiornato ? Math.floor(ora / MINUTO) * MINUTO + MINUTO + 3000 : ora + 10_000);
    }
  }
}

// ───────────────────────────── il lucchetto: un solo servizio di Londra

export function prendiLucchetto(file: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const chi = chiTieneIlLucchetto(file);
  if (chi !== null && chi !== process.pid) throw new Error(`Londra è già accesa (processo ${chi}): non ne parte un secondo.`);
  rmSync(file, { force: true });
  const fd = openSync(file, "wx", 0o600);
  writeSync(fd, JSON.stringify({ pid: process.pid, partito: partitoAlle(process.pid) ?? undefined }));
  closeSync(fd);
}

export function lasciaLucchetto(file: string): void {
  if (chiTieneIlLucchetto(file) === process.pid) rmSync(file, { force: true });
}

// ───────────────────────────── il servizio utente di systemd (solo Londra)

export const fileUnitaLondra = (ambiente: Record<string, string | undefined> = process.env): string =>
  join(ambiente.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd", "user", UNITA_LONDRA);

export function testoUnitaLondra(s: Pick<Sistema, "bun" | "progetto" | "dove" | "ambiente">): string {
  const variabili: Record<string, string> = {};
  if (s.ambiente.DESK_LONDRA_CASA) variabili.DESK_LONDRA_CASA = s.ambiente.DESK_LONDRA_CASA;
  return testoServizio(
    { bun: s.bun, progetto: s.progetto, percorso: percorsoServizio(s), variabili },
    {
      nota: "Scritto da «bun run desk-londra accendi». Solo Londra: Milano e Nasdaq hanno i loro servizi.",
      descrizione: "Desk Londra: SIMULAZIONE SPERIMENTALE D — Falsa rottura (conto virtuale, nessun broker)",
      comando: "src/londra/servizio.ts gira",
      senzaLimite: true,
      attesaSec: 30,
    },
  );
}

function pronto(s: Sistema): boolean {
  if (s.piattaforma === "linux" && s.dove("systemctl") && s.esegui(sc("show-environment")).codice === 0) return true;
  s.di("Qui non c'è il systemd dell'utente: Londra si accende a mano con «bun run desk-londra gira» (Ctrl-C per fermarla).");
  return false;
}

export function accendiLondra(s: Sistema = sistemaVero(), attesaMs = 4000): boolean {
  if (!pronto(s)) return false;
  const file = fileUnitaLondra(s.ambiente);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, testoUnitaLondra(s));
  s.esegui(sc("daemon-reload"));
  // se è già acceso non si duplica: «enable --now» su un servizio attivo non ne lancia un altro
  const avvio = s.esegui(sc("enable", "--now", UNITA_LONDRA));
  if (avvio.codice !== 0) {
    s.di(`Non riesco ad accendere Londra: ${avvio.uscita || "systemctl ha risposto con un errore"}`);
    return false;
  }
  if (attesaMs) Bun.sleepSync(attesaMs);
  const attivo = s.esegui(sc("is-active", UNITA_LONDRA)).uscita.trim() === "active";
  s.di(attivo ? "Londra accesa (SIMULAZIONE SPERIMENTALE): parte da sola a ogni avvio. Resta in osservazione finché le verifiche non passano." : "Il servizio di Londra è scritto ma non resta acceso: «bun run desk-londra stato» dice perché.");
  return attivo;
}

export function spegniLondra(s: Sistema = sistemaVero()): boolean {
  if (!pronto(s)) return false;
  const e = s.esegui(sc("disable", "--now", UNITA_LONDRA));
  s.di(e.codice === 0 ? "Londra spenta: Milano e Nasdaq non sono toccati. Non riparte da sola finché non scrivi «bun run desk-londra accendi»." : `Non riesco a spegnere Londra: ${e.uscita}`);
  return e.codice === 0;
}

export function riavviaLondra(s: Sistema = sistemaVero()): boolean {
  if (!pronto(s)) return false;
  const e = s.esegui(sc("restart", UNITA_LONDRA));
  s.di(e.codice === 0 ? "Londra riavviata (solo Londra). Gli ingressi già decisi e non fatti non si recuperano." : `Non riesco a riavviare Londra: ${e.uscita}`);
  return e.codice === 0;
}

/** Lo stato per la riga di comando: servizio, simulazione, verifiche, feed e conto. Niente prezzi. */
export function righeStato(casa: string, servizioAttivo: boolean | null, adesso = Date.now()): string[] {
  const st = leggiJson<StatoServizio>(fileStatoLondra(casa));
  const righe = [ETICHETTA, "Nessun denaro vero, nessun broker: conto virtuale in GBP."];
  const vivo = st && adesso - st.battito < 3 * MINUTO;
  righe.push(`Servizio: ${servizioAttivo === null ? "systemd non disponibile" : servizioAttivo ? "ACCESO" : "SPENTO"}${st ? ` · ultimo battito ${Math.round((adesso - st.battito) / 1000)} s fa${vivo ? "" : " (FERMO)"}` : " · non ha mai scritto il suo stato"}`);
  if (st) {
    righe.push(`Simulazione: ${!vivo ? "non opera (servizio fermo)" : st.simulazione.attiva ? "CAPACE DI OPERARE" : `non opera (${st.simulazione.perche})`}`);
    righe.push(`Adesso: ${st.testo}`);
    for (const [k, v] of Object.entries(st.verifiche)) righe.push(`  ${v.ok === true ? "✓" : v.ok === false ? "✗" : "·"} ${NOMI_VERIFICHE[k as NomeVerifica]}: ${v.perche}`);
    const f = st.feed;
    righe.push(`Feed: ${f.modo ?? "non ancora scelto"}${f.mediana !== null ? `, latenza mediana ${Math.round(f.mediana)} s (massima ${Math.round(f.massima ?? 0)} s)` : ""}${f.ultimaOsservazione ? `, ultima osservazione ${new Date(f.ultimaOsservazione).toLocaleTimeString("it-IT", { timeZone: FUSO_LONDRA })} di Londra` : ""}${f.errore ? ` · ${f.errore}` : ""}; richieste di Londra ${f.richieste}.`);
  }
  // il modello: dal file congelato, anche prima che le verifiche del mattino lo rileggano
  const m = leggiModello(casa);
  righe.push("modello" in m ? `Modello DATATO ${m.modello.versione} (addestrato ${m.modello.addestramento.dal} → ${m.modello.addestramento.al}); non si riaddestra.` : `Modello datato: ${m.perche}.`);
  if (existsSync(join(casa, "conto-D.json"))) {
    const c = apriConto(casa);
    const a = andamento(c);
    righe.push(`Conto: ${a.capitale.toFixed(2)} GBP (partito da ${c.capitaleIniziale.toFixed(0)}), cumulato ${a.cumulato >= 0 ? "+" : ""}${a.cumulato.toFixed(3)}%, calo massimo ${a.drawdown.toFixed(3)}%, costi ${a.costi.toFixed(2)} GBP, ${c.giornate.length} giornate.`);
  }
  return righe;
}

export function righeResoconto(casa: string): string[] {
  const c = apriConto(casa);
  const righe = [`${ETICHETTA} — giornate del conto virtuale (GBP)`];
  for (const x of c.giornate)
    righe.push(`${x.giorno}  ${(x.esito ?? "").padEnd(22)} ${String(x.operazioni).padStart(2)} op. (${x.long}L/${x.short}S${x.stimate ? `, ${x.stimate} stimate` : ""})  ${x.risultato >= 0 ? "+" : ""}${x.risultato.toFixed(2)}  ${((x.risultato / x.inizio) * 100).toFixed(3)}%`);
  const a = andamento(c);
  righe.push(`Capitale ${a.capitale.toFixed(2)} · cumulato ${a.cumulato.toFixed(3)}% · calo massimo ${a.drawdown.toFixed(3)}%`);
  return righe;
}

export function dipendenzeVere(casa = casaLondra()): DipLondra {
  const chiave = chiaveEodhd();
  return {
    casa,
    adesso: () => Date.now(),
    dormi: (ms) => Bun.sleep(ms),
    fonte: chiave ? fonteEodhdLondra(chiave) : null,
    rete: reteVera,
    riserva: (adesso) => riservaPerIDesk(deskAccesi().desk, adesso),
    di: (riga) => console.log(riga),
  };
}

/** Il giro continuo: un solo processo, stato salvato a ogni giro, lucchetto lasciato all'uscita. */
export async function gira(d: DipLondra = dipendenzeVere()): Promise<void> {
  const lucchetto = fileLucchettoLondra(d.casa);
  prendiLucchetto(lucchetto);
  const s = new ServizioLondra(d);
  let fermo = false;
  const esci = () => {
    fermo = true;
    s.stato.testo = "Servizio fermato.";
    s.stato.simulazione = { attiva: false, perche: "servizio fermo" };
    try {
      s.salvaStato();
    } catch {}
    lasciaLucchetto(lucchetto);
    process.exit(0);
  };
  process.on("SIGTERM", esci);
  process.on("SIGINT", esci);
  d.di(`${ETICHETTA}: acceso (processo ${process.pid}). Cartella privata: ${d.casa}`);
  while (!fermo) {
    await s.giro();
    await d.dormi(2000);
  }
}

if (import.meta.main) {
  const azione = process.argv[2] ?? "stato";
  const casa = casaLondra();
  const s = sistemaVero();
  const attivo = () => (s.piattaforma === "linux" && s.dove("systemctl") ? s.esegui(sc("is-active", UNITA_LONDRA)).uscita.trim() === "active" : null);
  try {
    if (azione === "gira") await gira();
    else if (azione === "accendi") process.exit(accendiLondra(s) ? 0 : 1);
    else if (azione === "spegni") process.exit(spegniLondra(s) ? 0 : 1);
    else if (azione === "riavvia") process.exit(riavviaLondra(s) ? 0 : 1);
    else if (azione === "stato") for (const r of righeStato(casa, attivo())) console.log(r);
    else if (azione === "resoconto") for (const r of righeResoconto(casa)) console.log(r);
    else if (azione === "modello") for (const r of congela(casa).righe) console.log(r);
    else if (azione === "replica") {
      const m = leggiModello(casa);
      for (const r of replica("modello" in m ? m.modello : null).righe) console.log(r);
    } else if (azione === "verifica") {
      if (chiTieneIlLucchetto(fileLucchettoLondra(casa)) !== null) {
        console.log("Londra è accesa: le verifiche le fa già lei. Guarda «bun run desk-londra stato».");
      } else {
        const d = dipendenzeVere(casa);
        const sv = new ServizioLondra({ ...d, di: () => {} });
        const adesso = d.adesso();
        const giorno = giornoLocale(adesso, FUSO_LONDRA);
        const g = leggiGiornata(giorno, casa) ?? nuovaGiornata(giorno, capitalePrima(sv.conto, giorno), adesso);
        if (!aperta(giorno)) console.log(`Oggi (${giorno}) la Borsa di Londra è chiusa: verifica in attesa. Controllo lo stesso modello, chiave, quota e composizione.`);
        await sv.verifiche(g, adesso, Math.max(6 * 60 + 30, minutiLocali(adesso, FUSO_LONDRA)), true);
        if (!aperta(giorno)) rmSync(join(casa, "giornate", `${giorno}.json`), { force: true });
        for (const [k, v] of Object.entries(sv.stato.verifiche)) console.log(`${v.ok === true ? "✓" : v.ok === false ? "✗" : "·"} ${NOMI_VERIFICHE[k as NomeVerifica]}: ${v.perche}`);
      }
    } else {
      console.error("Uso: bun run desk-londra stato | accendi | spegni | riavvia | verifica | modello | replica | resoconto | gira");
      process.exit(1);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
