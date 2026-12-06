// Un foglio Excel (.xlsx) scritto a mano, senza librerie: è un archivio zip con dentro pochi file XML.
// Fa solo quello che serve ai fogli del desk: più fogli, larghezze, intestazioni colorate, numeri coi loro formati,
// formule (col valore già calcolato accanto, così si vede giusto anche dove il programma non ricalcola all'apertura).
import { deflateRawSync } from "node:zlib";

export type Valore = string | number | null;

export interface Stile {
  carattere?: "normale" | "grassetto" | "testa" | "titolo" | "piccolo";
  sfondo?: "scuro" | "calcolata" | "verde" | "rosso" | "grigio" | "giallo";
  /** percento porta il segno (+1,2%), quota no (69,8%) */
  formato?: "soldi" | "prezzo" | "intero" | "data" | "percento" | "quota";
  allinea?: "sinistra" | "destra" | "centro";
  aCapo?: boolean;
  /** un po' di spazio a sinistra del testo, per staccarlo dalla colonna prima */
  rientro?: boolean;
  /** una riga sottile sotto la cella */
  riga?: boolean;
}

export interface Cella {
  v: Valore;
  /** la formula, senza «=» davanti: v resta il valore già calcolato */
  formula?: string;
  stile?: Stile;
}

export interface Riga {
  celle: (Cella | Valore)[];
  altezza?: number;
}

export interface Foglio {
  /** al massimo 31 caratteri, senza \ / ? * [ ] : */
  nome: string;
  righe: Riga[];
  /** larghezza delle colonne, in caratteri */
  larghezze?: number[];
  /** quante righe in alto restano ferme mentre si scorre */
  ferme?: number;
  /** il filtro sulle intestazioni: la riga delle intestazioni (da 1), quante colonne, e l'ultima riga di dati */
  filtro?: { riga: number; colonne: number; ultima: number };
  /** stampa di traverso, larga una pagina */
  diTraverso?: boolean;
}

const CARATTERI: Record<NonNullable<Stile["carattere"]>, string> = {
  normale: '<font><sz val="10"/><name val="Arial"/></font>',
  grassetto: '<font><b/><sz val="10"/><name val="Arial"/></font>',
  testa: '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>',
  titolo: '<font><b/><sz val="14"/><name val="Arial"/></font>',
  piccolo: '<font><i/><sz val="9"/><color rgb="FF555555"/><name val="Arial"/></font>',
};
const SFONDI: Record<NonNullable<Stile["sfondo"]>, string> = { scuro: "1F3A5F", calcolata: "4A6A94", verde: "D9EAD3", rosso: "F4CCCC", grigio: "EEEEEE", giallo: "FFF4CC" };
const FORMATI: Record<NonNullable<Stile["formato"]>, string> = {
  soldi: "#,##0.00;[Red]-#,##0.00",
  prezzo: "0.00##",
  intero: "0",
  data: "DD/MM/YYYY",
  percento: "+0.00%;[Red]-0.00%",
  quota: "0.0%",
};

const xml = (testo: string): string =>
  testo
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** A, B, …, Z, AA, AB… */
export function colonna(n: number): string {
  let nome = "";
  for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) nome = String.fromCharCode(65 + ((k - 1) % 26)) + nome;
  return nome;
}

/** Il numero che Excel usa per un giorno: i giorni passati dal 30 dicembre 1899. */
export function giornoExcel(giorno: string): number {
  const [a, m, g] = giorno.split("-").map(Number) as [number, number, number];
  return Math.round((Date.UTC(a, m - 1, g) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

/** Tiene il conto degli stili diversi: ogni combinazione compare una volta sola nel file. */
class Stili {
  private combinazioni: string[] = [""];
  private dati: Stile[] = [{}];

  indice(s: Stile | undefined): number {
    if (!s) return 0;
    const chiave = JSON.stringify([s.carattere ?? "normale", s.sfondo ?? "", s.formato ?? "", s.allinea ?? "", !!s.aCapo, !!s.riga, !!s.rientro]);
    let i = this.combinazioni.indexOf(chiave);
    if (i < 0) {
      i = this.combinazioni.push(chiave) - 1;
      this.dati.push(s);
    }
    return i;
  }

  file(): string {
    const caratteri = Object.keys(CARATTERI) as (keyof typeof CARATTERI)[];
    const sfondi = Object.keys(SFONDI) as (keyof typeof SFONDI)[];
    const formati = Object.keys(FORMATI) as (keyof typeof FORMATI)[];
    const celle = this.dati.map((s) => {
      const orizzontale = s.rientro ? "left" : s.allinea ? { sinistra: "left", destra: "right", centro: "center" }[s.allinea] : null;
      const allinea = `<alignment${orizzontale ? ` horizontal="${orizzontale}"` : ""} vertical="center"${s.aCapo ? ' wrapText="1"' : ""}${s.rientro ? ' indent="1"' : ""}/>`;
      const formato = s.formato ? 164 + formati.indexOf(s.formato) : 0;
      return `<xf numFmtId="${formato}" fontId="${caratteri.indexOf(s.carattere ?? "normale")}" fillId="${s.sfondo ? 2 + sfondi.indexOf(s.sfondo) : 0}" borderId="${s.riga ? 1 : 0}" xfId="0" applyFont="1"${formato ? ' applyNumberFormat="1"' : ""}${s.sfondo ? ' applyFill="1"' : ""}${s.riga ? ' applyBorder="1"' : ""} applyAlignment="1">${allinea}</xf>`;
    });
    return [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      `<numFmts count="${formati.length}">${formati.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xml(FORMATI[f])}"/>`).join("")}</numFmts>`,
      `<fonts count="${caratteri.length}">${caratteri.map((c) => CARATTERI[c]).join("")}</fonts>`,
      `<fills count="${2 + sfondi.length}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${sfondi.map((s) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${SFONDI[s]}"/><bgColor indexed="64"/></patternFill></fill>`).join("")}</fills>`,
      '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFCCCCCC"/></bottom><diagonal/></border></borders>',
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
      `<cellXfs count="${celle.length}">${celle.join("")}</cellXfs>`,
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
      "</styleSheet>",
    ].join("");
  }
}

function fileFoglio(f: Foglio, stili: Stili): string {
  const righe = f.righe.map((riga, r) => {
    const celle = riga.celle.map((c, k) => {
      const cella: Cella = c !== null && typeof c === "object" ? c : { v: c };
      if (cella.v === null && !cella.formula && !cella.stile) return "";
      const dove = `${colonna(k + 1)}${r + 1}`;
      const s = stili.indice(cella.stile);
      const stile = s ? ` s="${s}"` : "";
      const formula = cella.formula ? `<f>${xml(cella.formula)}</f>` : "";
      if (typeof cella.v === "number" && Number.isFinite(cella.v)) return `<c r="${dove}"${stile}>${formula}<v>${cella.v}</v></c>`;
      if (cella.v === null || cella.v === "" || typeof cella.v === "number") return formula ? `<c r="${dove}"${stile}>${formula}</c>` : `<c r="${dove}"${stile}/>`;
      if (formula) return `<c r="${dove}"${stile} t="str">${formula}<v>${xml(cella.v)}</v></c>`;
      return `<c r="${dove}"${stile} t="inlineStr"><is><t xml:space="preserve">${xml(cella.v)}</t></is></c>`;
    });
    return `<row r="${r + 1}"${riga.altezza ? ` ht="${riga.altezza}" customHeight="1"` : ""}>${celle.join("")}</row>`;
  });
  const ferme = f.ferme ? `<pane ySplit="${f.ferme}" topLeftCell="A${f.ferme + 1}" activePane="bottomLeft" state="frozen"/>` : "";
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    f.diTraverso ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : "",
    `<sheetViews><sheetView workbookViewId="0">${ferme}</sheetView></sheetViews>`,
    '<sheetFormatPr defaultRowHeight="15"/>',
    f.larghezze?.length ? `<cols>${f.larghezze.map((l, i) => `<col min="${i + 1}" max="${i + 1}" width="${l}" customWidth="1"/>`).join("")}</cols>` : "",
    `<sheetData>${righe.join("")}</sheetData>`,
    f.filtro && f.filtro.ultima > f.filtro.riga ? `<autoFilter ref="A${f.filtro.riga}:${colonna(f.filtro.colonne)}${f.filtro.ultima}"/>` : "",
    '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>',
    f.diTraverso ? '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>' : "",
    "</worksheet>",
  ].join("");
}

// ───────────────────────────── lo zip

const TABELLA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(dati: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of dati) c = TABELLA_CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Un archivio zip con quei file, compressi. La data dentro è fissa: lo stesso contenuto dà sempre lo stesso file. */
export function zip(file: { nome: string; contenuto: string }[]): Uint8Array {
  const pezzi: Uint8Array[] = [];
  const indice: Uint8Array[] = [];
  let posizione = 0;
  const testo = new TextEncoder();
  for (const f of file) {
    const nome = testo.encode(f.nome);
    const dati = testo.encode(f.contenuto);
    const compressi = new Uint8Array(deflateRawSync(dati));
    const crc = crc32(dati);
    const comune = (v: DataView, da: number) => {
      v.setUint16(da, 20, true); // versione che serve per leggerlo
      v.setUint16(da + 2, 0x0800, true); // nomi in UTF-8
      v.setUint16(da + 4, 8, true); // compresso con deflate
      v.setUint16(da + 6, 0, true); // ora
      v.setUint16(da + 8, 0x21, true); // data: 1 gennaio 1980
      v.setUint32(da + 10, crc, true);
      v.setUint32(da + 14, compressi.length, true);
      v.setUint32(da + 18, dati.length, true);
      v.setUint16(da + 22, nome.length, true);
    };
    const testata = new Uint8Array(30 + nome.length);
    const vt = new DataView(testata.buffer);
    vt.setUint32(0, 0x04034b50, true);
    comune(vt, 4);
    testata.set(nome, 30);
    const voce = new Uint8Array(46 + nome.length);
    const vv = new DataView(voce.buffer);
    vv.setUint32(0, 0x02014b50, true);
    vv.setUint16(4, 20, true); // versione che l'ha scritto
    comune(vv, 6);
    vv.setUint32(42, posizione, true); // dove comincia il file dentro l'archivio
    voce.set(nome, 46);
    pezzi.push(testata, compressi);
    indice.push(voce);
    posizione += testata.length + compressi.length;
  }
  const lungoIndice = indice.reduce((somma, v) => somma + v.length, 0);
  const fine = new Uint8Array(22);
  const vf = new DataView(fine.buffer);
  vf.setUint32(0, 0x06054b50, true);
  vf.setUint16(8, file.length, true);
  vf.setUint16(10, file.length, true);
  vf.setUint32(12, lungoIndice, true);
  vf.setUint32(16, posizione, true);
  const tutto = new Uint8Array(posizione + lungoIndice + 22);
  let dove = 0;
  for (const p of [...pezzi, ...indice, fine]) {
    tutto.set(p, dove);
    dove += p.length;
  }
  return tutto;
}

/** Il nome di un foglio come lo accetta Excel. */
export const nomeFoglio = (nome: string): string => nome.replace(/[\\/?*[\]:]/g, " ").slice(0, 31);

/** Il file .xlsx con quei fogli, nell'ordine dato. */
export function xlsx(fogli: Foglio[]): Uint8Array {
  if (!fogli.length) throw new Error("Un file Excel ha almeno un foglio");
  const stili = new Stili();
  const corpi = fogli.map((f) => fileFoglio(f, stili));
  const testa = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return zip([
    {
      nome: "[Content_Types].xml",
      contenuto: `${testa}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${fogli.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    },
    {
      nome: "_rels/.rels",
      contenuto: `${testa}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      nome: "xl/workbook.xml",
      contenuto: `${testa}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${fogli.map((f, i) => `<sheet name="${xml(nomeFoglio(f.nome))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr fullCalcOnLoad="1"/></workbook>`,
    },
    {
      nome: "xl/_rels/workbook.xml.rels",
      contenuto: `${testa}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${fogli.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${fogli.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { nome: "xl/styles.xml", contenuto: stili.file() },
    ...corpi.map((contenuto, i) => ({ nome: `xl/worksheets/sheet${i + 1}.xml`, contenuto })),
  ]);
}
