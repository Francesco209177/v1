/*
 * Mette insieme il sito.   node lavori/costruisci.mjs [--chiavetta] [--pagina]
 * js/*.js -> teatro.js (un file solo, leggibile, con three.js dentro) e, con --chiavetta, un unico HTML che funziona senza internet.
 * --pagina copia il sito nella cartella PAGINA con i modelli .glb dentro file .json: cosi' arrivano anche a chi apre un link pubblico.
 * Servono three@0.170.0 ed esbuild@0.21.5: npm install nella cartella, oppure la variabile MODULI con la cartella node_modules.
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const QUI = join(dirname(fileURLToPath(import.meta.url)), '..');
const MODULI = process.env.MODULI || join(QUI, 'node_modules');
const esbuild = await import(pathToFileURL(join(MODULI, 'esbuild/lib/main.js')));
const lista = d => readdirSync(join(QUI, 'dati', d), { withFileTypes: true }).flatMap(f => f.isDirectory() ? lista(join(d, f.name)) : [join(d, f.name)]);
const dati = existsSync(join(QUI, 'dati')) ? lista('.').map(f => f.replaceAll('\\', '/')) : [];
const usati = dati.filter(f => !/FONTI|^fermo|^icone/.test(f));           // fermo e icone li carica stile.css
const pesi = Object.fromEntries(usati.map(f => [f, statSync(join(QUI, 'dati', f)).size]));
const fonti = dati.filter(f => /FONTI/.test(f)).map(f => readFileSync(join(QUI, 'dati', f), 'utf8').trim()).join('\n\n');

const r = await (esbuild.default || esbuild).build({
  entryPoints: [join(QUI, 'js/principale.js')], bundle: true, format: 'iife', target: 'es2022', charset: 'utf8', legalComments: 'inline', nodePaths: [MODULI], write: false, define: { __FONTI__: JSON.stringify(fonti) },
  banner: { js: '/* Costruito da lavori/costruisci.mjs a partire da js/: modificare quelli, non questo file. */\nwindow.PESI = ' + JSON.stringify(pesi) + ';' },
  plugins: [{ name: 'finti', setup(b) { b.onResolve({ filter: /pelo\.js$/ }, a => existsSync(join(QUI, 'js/pelo.js')) ? null : { path: 'pelo', namespace: 'finto' }); b.onLoad({ filter: /.*/, namespace: 'finto' }, () => ({ contents: 'export const faiPelo=()=>null;' })); } }]
});
const codice = r.outputFiles[0].text.replace(/^(\s*\/\/ ).*?(node_modules\/)/gm, '$1$2');       // nei commenti niente percorsi del computer che costruisce
writeFileSync(join(QUI, 'teatro.js'), codice);
console.log('teatro.js', Math.round(codice.length / 1024), 'KB; dati', Math.round(Object.values(pesi).reduce((a, b) => a + b, 0) / 1024), 'KB in', usati.length, 'file');

if (process.argv.includes('--pagina')) {
  const dove = process.env.PAGINA || join(QUI, 'pagina'), scrivi = (f, b) => { mkdirSync(dirname(join(dove, f)), { recursive: true }); writeFileSync(join(dove, f), b); };
  const p2 = {};
  for (const f of dati) {
    if (f.endsWith('.glb')) { const t = JSON.stringify(readFileSync(join(QUI, 'dati', f)).toString('base64')); scrivi('dati/' + f + '.json', t); p2[f + '.json'] = t.length; }
    else { mkdirSync(dirname(join(dove, 'dati', f)), { recursive: true }); copyFileSync(join(QUI, 'dati', f), join(dove, 'dati', f)); if (pesi[f]) p2[f] = pesi[f]; }
  }
  for (const f of ['index.html', 'stile.css', ...readdirSync(join(QUI, 'lib')).map(x => 'lib/' + x)]) scrivi(f, readFileSync(join(QUI, f)));
  scrivi('teatro.js', codice.replace(/^window\.PESI = .*;$/m, () => 'window.PESI = ' + JSON.stringify(p2) + ';'));
  console.log('pagina in', dove);
}

if (process.argv.includes('--chiavetta')) {
  const b64 = f => readFileSync(join(QUI, f)).toString('base64'), chiudi = s => s.replaceAll('</script', '<\\/script');
  let html = readFileSync(join(QUI, 'index.html'), 'utf8');
  const css = readFileSync(join(QUI, 'stile.css'), 'utf8').replace(/url\(((?:lib|dati)\/[^)]+)\)/g, (_, f) => `url(data:${f.endsWith('.webp') ? 'image/webp' : 'font/woff2'};base64,${b64(f)})`);
  html = html.replace('<link rel="stylesheet" href="stile.css">', () => `<style>\n${css}\n</style>`)
    .replace('<script src="lib/codice.js"></script>', () => `<script>${chiudi(readFileSync(join(QUI, 'lib/codice.js'), 'utf8'))}</script>`)
    .replace('<script src="teatro.js"></script>', () => `<script>window.DATI_CHIUSI={${usati.map(f => `${JSON.stringify(f)}:"${b64('dati/' + f)}"`).join(',\n')}};</script>\n<script>${chiudi(codice)}</script>`);
  const out = process.env.USCITA || join(QUI, 'monty-hall-chiavetta.html');
  writeFileSync(out, html); console.log(out, Math.round(html.length / 1024 / 1024 * 10) / 10, 'MB');
}
