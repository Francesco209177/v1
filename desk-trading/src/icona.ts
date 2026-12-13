// L'icona del sito, per quando lo aggiungi alla schermata Home: un PNG disegnato qui, senza programmi in più. Fondo
// scuro pieno (il telefono lo arrotonda da sé) e una linea che sale, tutta dentro la zona che non viene tagliata.
import { deflateSync } from "node:zlib";

/** I punti della linea, da 0 a 1: sta nel cerchio centrale, quello che Android non taglia mai. */
const LINEA: [number, number][] = [
  [0.24, 0.68],
  [0.41, 0.52],
  [0.55, 0.61],
  [0.76, 0.37],
];
const FONDO = [11, 15, 26];
const BLU = [61, 142, 255];
const VERDE = [57, 217, 138];

function crc32(byte: Uint8Array): number {
  let c = ~0;
  for (const b of byte) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function pezzo(tipo: string, dati: Uint8Array): Uint8Array {
  const fuori = new Uint8Array(12 + dati.length);
  const v = new DataView(fuori.buffer);
  v.setUint32(0, dati.length);
  fuori.set(new TextEncoder().encode(tipo), 4);
  fuori.set(dati, 8);
  v.setUint32(8 + dati.length, crc32(fuori.subarray(4, 8 + dati.length)));
  return fuori;
}

/** Quanto è lontano il punto (x, y) dal segmento a–b. */
function distanza(x: number, y: number, a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
}

/** L'icona quadrata di quel lato, in pixel. Ogni pixel è la media di 4×4 assaggi: i bordi non fanno scalini. */
export function iconaPng(lato: number): Uint8Array {
  const spessore = 0.075 / 2;
  const fine = LINEA.at(-1)!;
  const righe = new Uint8Array(lato * (1 + lato * 3));
  for (let y = 0; y < lato; y++) {
    righe[y * (1 + lato * 3)] = 0;
    for (let x = 0; x < lato; x++) {
      let linea = 0;
      let punto = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const px = (x + (sx + 0.5) / 4) / lato;
          const py = (y + (sy + 0.5) / 4) / lato;
          if (Math.hypot(px - fine[0], py - fine[1]) <= 0.07) punto++;
          else if (LINEA.slice(1).some((b, i) => distanza(px, py, LINEA[i]!, b) <= spessore)) linea++;
        }
      }
      const i = y * (1 + lato * 3) + 1 + x * 3;
      for (let c = 0; c < 3; c++) righe[i + c] = Math.round((FONDO[c]! * (16 - linea - punto) + BLU[c]! * linea + VERDE[c]! * punto) / 16);
    }
  }
  const testa = new Uint8Array(13);
  const v = new DataView(testa.buffer);
  v.setUint32(0, lato);
  v.setUint32(4, lato);
  testa.set([8, 2, 0, 0, 0], 8);
  const firma = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parti = [firma, pezzo("IHDR", testa), pezzo("IDAT", deflateSync(righe, { level: 9 })), pezzo("IEND", new Uint8Array(0))];
  const tutto = new Uint8Array(parti.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parti) {
    tutto.set(p, at);
    at += p.length;
  }
  return tutto;
}

/** Il manifesto dell'app: nome, colori e icone. «./» è la pagina del sito stesso. */
export const MANIFESTO = {
  name: "Desk · risultati",
  short_name: "Desk",
  lang: "it",
  start_url: "./",
  scope: "./",
  display: "standalone",
  background_color: "#0b0f1a",
  theme_color: "#0b0f1a",
  icons: [
    { src: "icona-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "icona-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "icona-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
};

let fatti: { percorso: string; contenuto: string | Uint8Array }[] | null = null;

/** I file dell'app accanto alla pagina: il manifesto e le icone (la 180 è quella che vuole l'iPhone). Disegnati una volta. */
export function fileDellApp(): { percorso: string; contenuto: string | Uint8Array }[] {
  fatti ??= [
    { percorso: "manifest.webmanifest", contenuto: `${JSON.stringify(MANIFESTO, null, 2)}\n` },
    { percorso: "icona-180.png", contenuto: iconaPng(180) },
    { percorso: "icona-192.png", contenuto: iconaPng(192) },
    { percorso: "icona-512.png", contenuto: iconaPng(512) },
  ];
  return fatti;
}
