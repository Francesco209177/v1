// Collaudo dei premi in three.js r170 (Chromium senza scheda grafica). Fotografa i GLB veri, compressi.
// Comando: node premi_prova.mjs CARTELLA_FOTO 'elenco viste in JSON'   (senza elenco: tutte le viste finali)
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http'; import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
const QUI = path.dirname(fileURLToPath(import.meta.url)), SITO = process.env.SITO || path.join(QUI, '..'), ATT = process.env.ATTREZZI || '/tmp/claude-0/s/348297197493/scratchpad/attrezzi', PROVE = process.env.PROVE || '/tmp/claude-0/s/348297197493/scratchpad/lavoro/premi/scaricati';
const { chromium } = createRequire('/opt/node22/lib/node_modules/')('playwright');
const FOTO = process.argv[2] || '.', viste = process.argv[3] ? JSON.parse(process.argv[3].startsWith('[') ? process.argv[3] : fs.readFileSync(process.argv[3], 'utf8')) : JSON.parse(fs.readFileSync(path.join(QUI, 'premi_viste.json'), 'utf8'));
const tipi = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.wasm': 'application/wasm' };
const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]); const f = u.startsWith('/three/') ? path.join(ATT, 'node_modules/three', u.slice(7)) : u.startsWith('/prove/') ? path.join(PROVE, u.slice(7)) : u === '/' ? path.join(QUI, 'premi_prova.html') : path.join(SITO, u); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': tipi[path.extname(f)] || 'application/octet-stream' }); r.end(e ? '' : d); }); }).listen(0);
await new Promise(r => srv.once('listening', r)); const url = `http://127.0.0.1:${srv.address().port}/`;
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] });
fs.mkdirSync(FOTO, { recursive: true }); const pg = await b.newPage({ viewport: { width: 960, height: 720 } }); pg.on('console', m => console.log('  pagina:', m.text().slice(0, 600))); pg.on('pageerror', e => console.log('  ERRORE', e.message.slice(0, 1500)));
await pg.goto(url); await pg.waitForFunction(() => window.pronta, null, { timeout: 120000 });
for (const v of viste) { const t = Date.now(); if (v.w) await pg.setViewportSize({ width: v.w, height: v.h || v.w }); else await pg.setViewportSize({ width: 960, height: 720 }); const info = await pg.evaluate(v => window.scatta(v), v); await pg.screenshot({ path: path.join(FOTO, v.nome + '.png'), timeout: 180000 }); console.log(v.nome, JSON.stringify(info), Date.now() - t, 'ms'); }
await b.close(); srv.close();
