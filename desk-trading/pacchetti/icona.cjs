// Dal disegno pacchetti/icona.svg (08/18/28: il tabellone tricolore su blu notte) fa le icone che servono:
//   - per Android: l'icona classica (mipmap-*/icona.png) e quella che riempie la forma del telefono (Android 8 e
//     più nuovi: mipmap-*/icona_davanti.png sopra il colore di fondo, vedi res/mipmap-anydpi-v26/icona.xml);
//   - per Ubuntu: deb/desk-piattaforma.svg e deb/desk-piattaforma.png.
// Si lancia una volta sola, quando cambia il disegno: i file fatti sono già nel progetto. Serve Chromium con Playwright.
//   node pacchetti/icona.cjs
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");

const QUI = __dirname;
const maestro = fs.readFileSync(path.join(QUI, "icona.svg"), "utf8");
const dentro = maestro.slice(maestro.indexOf('<rect id="fondo"'), maestro.lastIndexOf("</svg>")).trim();
const palette = maestro.match(/<g id="palette">[\s\S]*?\n<\/g>/)[0];
const testa = (viewBox) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="512" height="512">`;

// Il quadrato con gli angoli tondi, per il menu di Ubuntu e per i telefoni che usano ancora l'icona classica.
const tondo = `${testa("0 0 512 512")}
<defs><clipPath id="forma"><rect x="16" y="16" width="480" height="480" rx="112"/></clipPath></defs>
<g clip-path="url(#forma)">
${dentro}
</g>
<rect x="16" y="16" width="480" height="480" rx="112" fill="none" stroke="#26345e" stroke-width="4"/>
</svg>
`;
// Il disegno davanti, per Android 8 e più nuovi: la tela è di 108 punti e il telefono ne mostra i 72 di mezzo, nella
// forma che sceglie lui (cerchio, goccia, quadrato tondo). Il disegno da 512 va in quei 72: la tela è 768.
const davanti = `${testa("-128 -128 768 768")}${palette}</svg>`;

const DENSITA = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

(async () => {
  const browser = await chromium.launch();
  const pagina = await browser.newPage({ deviceScaleFactor: 1 });
  async function png(svg, lato, file) {
    await pagina.setViewportSize({ width: lato, height: lato });
    await pagina.setContent(`<!DOCTYPE html><html><body style="margin:0;background:transparent">${svg.replace(/width="512" height="512"/, `width="${lato}" height="${lato}"`)}</body></html>`);
    await pagina.screenshot({ path: file, omitBackground: true, clip: { x: 0, y: 0, width: lato, height: lato } });
  }
  fs.writeFileSync(path.join(QUI, "deb", "desk-piattaforma.svg"), tondo);
  await png(tondo, 256, path.join(QUI, "deb", "desk-piattaforma.png"));
  for (const [nome, k] of Object.entries(DENSITA)) {
    const cartella = path.join(QUI, "android", "res", `mipmap-${nome}`);
    fs.mkdirSync(cartella, { recursive: true });
    await png(tondo, Math.round(48 * k), path.join(cartella, "icona.png"));
    await png(davanti, Math.round(108 * k), path.join(cartella, "icona_davanti.png"));
  }
  await browser.close();
  console.log("icone fatte");
})();
