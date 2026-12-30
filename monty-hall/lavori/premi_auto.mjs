// L'auto del premio: parte da CarConcept di Khronos (CC BY 4.0), toglie marchi e scritte, alleggerisce, rinomina, aggiunge le targhe.
// Comando: ATTREZZI=<cartella con node_modules> LAVORO=<cartella di prova> node premi_auto.mjs
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module'; import { fileURLToPath, pathToFileURL } from 'node:url'; import { execFileSync } from 'node:child_process';
const QUI = path.dirname(fileURLToPath(import.meta.url)), DATI = path.join(QUI, '../dati');
const ATT = process.env.ATTREZZI || '/tmp/claude-0/s/348297197493/scratchpad/attrezzi', LAV = process.env.LAVORO || '/tmp/claude-0/s/348297197493/scratchpad/lavoro/premi/auto';
const req = createRequire(path.join(ATT, 'package.json')), mod = n => import(pathToFileURL(req.resolve(n)));
const { NodeIO, Document, Accessor } = await mod('@gltf-transform/core'); const { ALL_EXTENSIONS, KHRMaterialsClearcoat, KHRMaterialsEmissiveStrength, KHRTextureTransform, EXTTextureWebP } = await mod('@gltf-transform/extensions');
const { meshopt, prune, dedup } = await mod('@gltf-transform/functions'); const { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } = await mod('meshoptimizer'); const sharp = (await mod('sharp')).default;
await MeshoptSimplifier.ready; await MeshoptEncoder.ready; MeshoptSimplifier.useExperimentalFeatures = true;
fs.mkdirSync(LAV, { recursive: true }); fs.mkdirSync(DATI, { recursive: true });
const FONTE = path.join(LAV, '../scaricati/CarConcept.glb'), URL_ = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/CarConcept/glTF-Binary/CarConcept.glb';
if (!fs.existsSync(FONTE)) { fs.mkdirSync(path.dirname(FONTE), { recursive: true }); execFileSync('curl', ['-sSL', '-A', 'asset-fetch/1.0', '-o', FONTE, URL_]); }
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const src = await io.read(FONTE), R = src.getRoot();

// ---------- matrici (colonne) ----------
const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const pt = (m, x, y, z, w = 1) => [m[0] * x + m[4] * y + m[8] * z + m[12] * w, m[1] * x + m[5] * y + m[9] * z + m[13] * w, m[2] * x + m[6] * y + m[10] * z + m[14] * w];
const det = m => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);

// ---------- che cosa finisce dove ----------
const RUOTE = { WheelFrontL: 'ruota_as', WheelFrontR: 'ruota_ad', WheelRearL: 'ruota_ps', WheelRearR: 'ruota_pd' };
const VIA = /Emblem|License/;                                   // stemma sul volante e targa col marchio
const LUCI = { BodyHeadlights: 'luci_davanti', BodyTaillights: 'luci_dietro', BodyTurnsignalsRear: 'frecce' };
const MAT = { 'Mechanical': 'meccanica', 'Glass': 'vetro_auto', '': 'plastica_nera', 'Interior 1': 'pelle_nera', 'Floormat': 'tappetini', 'Hardware': 'metallo', 'Interior 3 Carmine': 'pelle_rossa', 'Interior 2': 'tessuto_nero', 'Dashboard': 'cruscotto',
  'Paint 2 Carmine': 'vernice_nera', 'Paint 1 Carmine': 'vernice', 'Signallight': 'frecce', 'Brakelight': 'fanali', 'Headlight': 'fari', 'Mirror': 'specchietti', 'Brake': 'pinze', 'Disc': 'dischi', 'Tireside': 'gomma_fianco', 'Tiretread': 'gomma_battistrada', 'Rim2': 'cerchio_lucido', 'Rim1': 'cerchio_nero', 'Panel Sides': 'pannelli' };
// quota di triangoli da tenere, errore massimo in metri
const QUOTE = [[/Wipers$/, .05, .004], [/BrakePad/, .16, .004], [/Rim1|WheelR|Rim/, .25, .0025], [/Seats/, .32, .005], [/InteriorMid|RearPanels|InteriorFloor$|Underside/, .30, .006], [/^Interior/, .32, .005], [/HoodInterior|HoodUnder|Taillights?Panels|RearHatch/, .25, .005],
  [/BodyHood$|RearPanelsColor1/, .46, .0010], [/BodyPanelsColor2/, .30, .0013], [/BodyPillars/, .48, .0009], [/Windshield$|Rearwindow|Window|RoofPanel/, .45, .0008], [/Door/, .62, .0008], [/./, .6, .001]];
const gruppi = new Map();                                       // 'nodo|materiale' -> pezzi {pos,nor,uv,uv1,idx}
let prima = 0, dopo = 0;
function leggi(prim, M, nome) {
  const P = prim.getAttribute('POSITION'), N = prim.getAttribute('NORMAL'), T0 = prim.getAttribute('TEXCOORD_0'), T1 = prim.getAttribute('TEXCOORD_1'), n = P.getCount(), e = [];
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = T0 ? new Float32Array(n * 2) : null, uv1 = T1 ? new Float32Array(n * 2) : null, gira = det(M) < 0;
  for (let i = 0; i < n; i++) {
    P.getElement(i, e); pos.set(pt(M, e[0], e[1], e[2]), i * 3); N.getElement(i, e); const q = pt(M, e[0], e[1], e[2], 0), l = Math.hypot(...q) || 1; nor.set(q.map(v => v / l), i * 3);
    if (uv) { T0.getElement(i, e); uv.set([e[0], e[1]], i * 2); } if (uv1) { T1.getElement(i, e); uv1.set([e[0], e[1]], i * 2); }
  }
  let idx = Uint32Array.from(prim.getIndices() ? prim.getIndices().getArray() : [...Array(n).keys()]); if (gira) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  prima += idx.length / 3; const [, quota, err] = QUOTE.find(q => q[0].test(nome)); const scala = MeshoptSimplifier.getScale(pos, 3), meta = Math.max(3, Math.floor(idx.length / 3 * quota) * 3);
  [idx] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, nor, 3, [.35, .35, .35], null, meta, err / scala, []); dopo += idx.length / 3;
  return { pos, nor, uv, uv1, idx };
}
function metti(nodo, mat, p) { const k = nodo + '|' + mat; if (!gruppi.has(k)) gruppi.set(k, []); gruppi.get(k).push(p); }
const ID = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], ASSI = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1], perni = {};
function visita(n, M, ruota) {
  const nome = n.getName() || '', W = mul(M, n.getMatrix()); let dove = ruota;
  if (RUOTE[nome]) {                                           // ruota: raddrizza lo sterzo, tieni il perno
    const c = pt(W, 0, 0, 0), a = Math.atan2(-W[2], W[0]), co = Math.cos(a), si = Math.sin(a); perni[RUOTE[nome]] = c;
    const S = [co, 0, si, 0, 0, 1, 0, 0, -si, 0, co, 0, 0, 0, 0, 1]; const Q = W.slice(); Q[12] = Q[13] = Q[14] = 0; dove = { nome: RUOTE[nome], M: mul(S, Q) };
    const chk = pt(dove.M, 1, 0, 0, 0); if (Math.abs(chk[2]) > .01) throw Error('ruota storta ' + chk);
    for (const f of n.listChildren()) visitaRuota(f, dove.M, dove, c); return;
  }
  if (n.getMesh() && !VIA.test(nome)) for (const p of n.getMesh().listPrimitives()) {
    const m = MAT[p.getMaterial().getName() || '']; if (!m) throw Error('materiale? ' + p.getMaterial().getName());
    const nodo = LUCI[nome] || (m === 'vetro_auto' ? 'vetri' : /^Interior/.test(nome) ? 'interni' : 'scocca'); metti(nodo, m, leggi(p, W, nome));
  }
  for (const f of n.listChildren()) visita(f, W, null);
}
function visitaRuota(n, M, r, c) {
  const nome = n.getName() || '', W = mul(M, n.getMatrix()); if (n.getMesh()) for (const p of n.getMesh().listPrimitives()) {
    const m = MAT[p.getMaterial().getName() || '']; if (/BrakePad/.test(nome)) { const T = W.slice(); T[12] += c[0]; T[13] += c[1]; T[14] += c[2]; metti('scocca', m, leggi(p, T, nome)); } else metti(r.nome, m, leggi(p, W, nome || 'Tire'));
  }
  for (const f of n.listChildren()) visitaRuota(f, W, r, c);
}
for (const n of R.listScenes()[0].listChildren()) visita(n, ID, null);
console.log('triangoli', prima, '->', dopo);

// ---------- origine a terra, al centro ----------
let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const [k, l] of gruppi) if (/^scocca/.test(k)) for (const g of l) for (const i of g.idx) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], g.pos[i * 3 + a]); hi[a] = Math.max(hi[a], g.pos[i * 3 + a]); }
let raggio = 0; for (const [k, l] of gruppi) if (/ruota.*battistrada/.test(k)) for (const g of l) for (const i of g.idx) raggio = Math.max(raggio, Math.hypot(g.pos[i * 3 + 1], g.pos[i * 3 + 2]));
const T = [-(lo[0] + hi[0]) / 2, -(perni.ruota_as[1] - raggio), -(lo[2] + hi[2]) / 2]; console.log('ingombro', lo.map(v => v.toFixed(3)), hi.map(v => v.toFixed(3)), 'raggio ruota', raggio.toFixed(3), 'sposta', T.map(v => v.toFixed(3)));
for (const [k, l] of gruppi) if (!/^ruota/.test(k)) for (const g of l) for (let i = 0; i < g.pos.length; i++) g.pos[i] += T[i % 3];
for (const k in perni) perni[k] = perni[k].map((v, i) => v + T[i]);

// ---------- texture nuove: targa, spalla della gomma ----------
const tratti = { 2: 'M14,48C14,22 30,11 50,11C72,11 86,24 86,48C86,72 70,86 50,104C28,124 14,140 14,169L90,169', S: 'M84,44C82,22 68,11 50,11C30,11 15,24 15,46C15,72 32,80 50,88C70,96 86,106 86,132C86,156 70,169 50,169C30,169 16,157 13,134', U: 'M14,4L14,126C14,154 30,169 50,169C70,169 86,154 86,126L86,4', 3: 'M13,40C16,22 30,11 50,11C72,11 85,24 85,47C85,70 70,84 44,84M44,84C72,84 88,100 88,127C88,154 72,169 50,169C28,169 14,156 11,136' };
const lettere = (g, col) => [['2', 262], ['S', 432], ['U', 540], ['3', 710]].map(([c, x]) => `<path transform="translate(${x},38) scale(.80)" d="${tratti[c]}" fill="none" stroke="${col}" stroke-width="${g}" stroke-linejoin="round"/>`).join('');
const TW = 1024, TH = 216, svgT = (fondo, blu, segno, bordo, g) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${TW}" height="${TH}"><rect width="${TW}" height="${TH}" fill="${fondo}"/><rect x="8" y="8" width="84" height="200" rx="12" fill="${blu}"/><rect x="932" y="8" width="84" height="200" rx="12" fill="${blu}"/><rect x="5" y="5" width="${TW - 10}" height="${TH - 10}" rx="16" fill="none" stroke="${bordo}" stroke-width="6"/>${lettere(g, segno)}</svg>`);
async function normale(svg, w, h, sfoca, forza) {                // rilievo -> mappa delle normali
  const g = await sharp(svg).resize(w, h).greyscale().blur(sfoca).raw().toBuffer({ resolveWithObject: true }), d = g.data, c = g.info.channels, o = Buffer.alloc(w * h * 3), v = (x, y) => d[(((y + h) % h) * w + ((x + w) % w)) * c] / 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = (v(x - 1, y) - v(x + 1, y)) * forza, b = (v(x, y + 1) - v(x, y - 1)) * forza, l = Math.hypot(a, b, 1), i = (y * w + x) * 3; o[i] = Math.round((a / l * .5 + .5) * 255); o[i + 1] = Math.round((b / l * .5 + .5) * 255); o[i + 2] = Math.round((1 / l * .5 + .5) * 255); }
  return sharp(o, { raw: { width: w, height: h, channels: 3 } });
}
const targaC = await sharp(svgT('#e9e9e4', '#0a3a94', '#0b0b0d', '#1a1a1c', 21)).webp({ quality: 88 }).toBuffer(), targaN = await (await normale(svgT('#000', '#000', '#fff', '#fff', 23), TW, TH, 1.6, 3.2)).webp({ quality: 90 }).toBuffer();
// spalla: anelli, nervature e scritte generiche in rilievo (raggio 1 = bordo esterno della texture)
const GS = 1024, giro = (testo, r, a0, passo, corpo, sotto) => [...testo].map((c, i) => `<text transform="translate(${GS / 2},${GS / 2}) rotate(${a0 + (sotto ? -1 : 1) * i * passo}) translate(0,${sotto ? r : -r}) scale(1.35,1)" font-family="Inter,DejaVu Sans,sans-serif" font-weight="800" font-size="${corpo}" text-anchor="middle" fill="#fff">${c}</text>`).join('');
let raggi = ''; for (let i = 0; i < 150; i++) raggi += `<rect x="${GS / 2 - 2}" y="6" width="4" height="22" fill="#bbb" transform="rotate(${i * 2.4} ${GS / 2} ${GS / 2})"/>`;
const anello = (r, w, c) => `<circle cx="${GS / 2}" cy="${GS / 2}" r="${r}" fill="none" stroke="${c}" stroke-width="${w}"/>`;
const svgG = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${GS}" height="${GS}"><rect width="100%" height="100%" fill="#444"/>${raggi}${anello(478, 3, '#ccc')}${anello(414, 4, '#ddd')}${anello(406, 3, '#111')}${anello(396, 3, '#bbb')}${giro('GRANTURISMO', 434, -40, 7.6, 40)}${giro('245/35  R20', 434, 142, 6.6, 38)}${giro('RADIALE  TUBELESS', 432, 62, 3.6, 20)}${giro('ROTAZIONE', 432, -108, 3.8, 20)}</svg>`);
const gommaN = await (await normale(svgG, GS, GS, 1.1, 2.4)).resize(768, 768).webp({ quality: 88 }).toBuffer();

// ---------- documento nuovo ----------
const doc = new Document(), buf = doc.createBuffer(), out = doc.getRoot(), scena = doc.createScene('auto'), base = doc.createNode('auto'); scena.addChild(base); out.getAsset().copyright = 'CarConcept (c) 2024 Darmstadt Graphics Group GmbH, Eric Chadwick, CC BY 4.0. Adattato: marchi rimossi, alleggerito.';
const eWebp = doc.createExtension(EXTTextureWebP).setRequired(true), eCoat = doc.createExtension(KHRMaterialsClearcoat), eEm = doc.createExtension(KHRMaterialsEmissiveStrength), eTr = doc.createExtension(KHRTextureTransform);
const orig = i => R.listTextures()[i], immagini = R.listTextures(); const tex = {};
async function T_(nome, dati, opz = {}) { const { lato = 1024, q = 82, senzaPerdita = false } = opz; let s = sharp(dati); const m = await s.metadata(); if (Math.max(m.width, m.height) > lato) s = s.resize({ width: Math.min(lato, m.width), height: Math.min(lato, m.height), fit: 'inside' }); return tex[nome] = doc.createTexture(nome).setMimeType('image/webp').setImage(await s.webp(senzaPerdita ? { lossless: true } : { quality: q }).toBuffer()); }
const perLato = (w, h) => immagini.filter(t => { const s = t.getSize(); return s[0] === w && s[1] === h; });
const daMat = (n, slot) => R.listMaterials().find(m => (m.getName() || '') === n)[slot]().getImage();
await T_('ao', daMat('Mechanical', 'getOcclusionTexture'), { q: 78 }); await T_('meccanica_n', daMat('Mechanical', 'getNormalTexture'), { lato: 256 }); await T_('meccanica_r', daMat('Mechanical', 'getMetallicRoughnessTexture'), { lato: 256 });
await T_('esagoni_n', daMat('Interior 1', 'getNormalTexture'), { senzaPerdita: true }); await T_('coste_n', daMat('Floormat', 'getNormalTexture'), { senzaPerdita: true }); await T_('tessuto_n', daMat('Interior 2', 'getNormalTexture'), { senzaPerdita: true });
await T_('cruscotto_e', daMat('Dashboard', 'getEmissiveTexture'), { q: 85 }); await T_('scaglie_n', daMat('Paint 1 Carmine', 'getNormalTexture'), { senzaPerdita: true }); await T_('disco_c', daMat('Disc', 'getBaseColorTexture'), { senzaPerdita: true }); await T_('disco_n', daMat('Disc', 'getNormalTexture'), { q: 88 });
await T_('battistrada_n', daMat('Tiretread', 'getNormalTexture'), { q: 92 }); await T_('spalla_n', gommaN, { senzaPerdita: false, q: 88 }); await T_('targa_c', targaC, { q: 88 }); await T_('targa_n', targaN, { q: 90 });
const trasf = (info, s, rot = 0, off = [0, 0]) => info.setExtension('KHR_texture_transform', eTr.createTransform().setScale(s).setRotation(rot).setOffset(off));
function M_(nome, c, met, ruv, f) { const m = doc.createMaterial(nome).setBaseColorFactor(c.length === 4 ? c : [...c, 1]).setMetallicFactor(met).setRoughnessFactor(ruv); f && f(m); return m; }
const ao = m => { m.setOcclusionTexture(tex.ao).setOcclusionStrength(.9); m.getOcclusionTextureInfo().setTexCoord(1); }, norm = (m, t, s, k = 1, rot, off) => { m.setNormalTexture(tex[t]).setNormalScale(k); if (s) trasf(m.getNormalTextureInfo(), s, rot, off); };
const coat = (m, f, r) => m.setExtension('KHR_materials_clearcoat', eCoat.createClearcoat().setClearcoatFactor(f).setClearcoatRoughnessFactor(r)), luce = (m, e, k) => m.setEmissiveFactor(e).setExtension('KHR_materials_emissive_strength', eEm.createEmissiveStrength().setEmissiveStrength(k));
const mat = {
  vernice: M_('vernice', [.205, .0035, .0065], .86, .31, m => { norm(m, 'scaglie_n', [30, 30], .28); m.getNormalTextureInfo().setMagFilter(9728).setMinFilter(9986); coat(m, 1, .025); m.setDoubleSided(true); }),
  vernice_nera: M_('vernice_nera', [.012, .012, .013], .35, .32, m => { norm(m, 'scaglie_n', [30, 30], .18, .585); m.getNormalTextureInfo().setMagFilter(9728).setMinFilter(9986); coat(m, .8, .05); m.setDoubleSided(true); }),
  vetro_auto: M_('vetro_auto', [.012, .016, .018, .42], 0, .03, m => m.setAlphaMode('BLEND').setDoubleSided(true)),
  plastica_nera: M_('plastica_nera', [.008, .008, .009], 0, .62, m => { ao(m); m.setDoubleSided(true); }), pannelli: M_('pannelli', [.010, .010, .011], 0, .45, ao),
  meccanica: M_('meccanica', [.055, .055, .058], 1, 1, m => { m.setNormalTexture(tex.meccanica_n).setMetallicRoughnessTexture(tex.meccanica_r); ao(m); }),
  pelle_nera: M_('pelle_nera', [.010, .010, .011], 0, .46, m => { norm(m, 'esagoni_n', [200, 400]); ao(m); }), pelle_rossa: M_('pelle_rossa', [.155, .006, .006], 0, .44, m => { norm(m, 'esagoni_n', [200, 400]); ao(m); m.setDoubleSided(true); }),
  tessuto_nero: M_('tessuto_nero', [.011, .011, .012], 0, .6, m => { norm(m, 'tessuto_n', [100, 100]); ao(m); }), tappetini: M_('tappetini', [.006, .006, .006], 0, .8, m => { norm(m, 'coste_n', [2, 3]); ao(m); }),
  metallo: M_('metallo', [.30, .30, .31], 1, .42, ao), cruscotto: M_('cruscotto', [.002, .002, .002], 0, .3, m => { m.setEmissiveTexture(tex.cruscotto_e); luce(m, [1, .30, .06], 2.2); }), specchietti: M_('specchietti', [.8, .8, .82], 1, .03),
  pinze: M_('pinze', [.42, .010, .008], .4, .32, ao), dischi: M_('dischi', [.72, .72, .74], 1, .42, m => { m.setBaseColorTexture(tex.disco_c); trasf(m.getBaseColorTextureInfo(), [20, 10]); norm(m, 'disco_n', [20, 10]); ao(m); m.setDoubleSided(true); }),
  gomma_fianco: M_('gomma_fianco', [.014, .014, .0145], 0, .66, m => { m.setNormalTexture(tex.spalla_n); ao(m); }), gomma_battistrada: M_('gomma_battistrada', [.011, .011, .0115], 0, .82, m => { norm(m, 'battistrada_n', [1, 4], 1.2, 0, [0, 1.5]); ao(m); }),
  cerchio_lucido: M_('cerchio_lucido', [.86, .86, .88], 1, .14, ao), cerchio_nero: M_('cerchio_nero', [.012, .012, .013], .6, .26, ao),
  fari: M_('fari', [.02, .02, .02], 0, .2, m => luce(m, [.86, .93, 1], 9)), fanali: M_('fanali', [.05, .001, .001], 0, .25, m => luce(m, [1, .012, .006], 2.4)), frecce: M_('frecce', [.09, .03, .002], 0, .3, m => luce(m, [1, .34, .02], .35)),
  targa: M_('targa', [1, 1, 1], 0, .42, m => m.setBaseColorTexture(tex.targa_c).setNormalTexture(tex.targa_n))
};
const usaUV1 = m => !!m.getOcclusionTexture(), usaUV0 = m => !!(m.getNormalTexture() || m.getBaseColorTexture() || m.getEmissiveTexture());
function unisci(l, m) {                                          // fonde i pezzi e tiene solo i vertici usati
  const pos = [], nor = [], uv = [], uv1 = [], idx = [], salda = new Map(), u0 = usaUV0(m), u1 = usaUV1(m), Qz = v => Math.round(v * 2e4);
  for (const g of l) { const mp = new Map(); for (const i of g.idx) { let j = mp.get(i); if (j === undefined) {
    const p = [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]], n = [g.nor[i * 3], g.nor[i * 3 + 1], g.nor[i * 3 + 2]], a = u0 ? (g.uv ? [g.uv[i * 2], g.uv[i * 2 + 1]] : [0, 0]) : [], b = u1 ? (g.uv1 ? [g.uv1[i * 2], g.uv1[i * 2 + 1]] : [0, 0]) : [];
    const k = [...p.map(Qz), ...n.map(v => Math.round(v * 200)), ...a.map(v => Math.round(v * 8192)), ...b.map(v => Math.round(v * 8192))].join(); j = salda.get(k); if (j === undefined) { j = pos.length / 3; salda.set(k, j); pos.push(...p); nor.push(...n); uv.push(...a); uv1.push(...b); } mp.set(i, j); } idx.push(j); } }
  const pr = doc.createPrimitive().setMaterial(m), A = (n, t, a, T = Float32Array) => doc.createAccessor(n).setType(t).setArray(new T(a)).setBuffer(buf); const k = []; for (let i = 0; i < idx.length; i += 3) if (idx[i] !== idx[i + 1] && idx[i + 1] !== idx[i + 2] && idx[i] !== idx[i + 2]) k.push(idx[i], idx[i + 1], idx[i + 2]);
  pr.setIndices(A('i', 'SCALAR', k, pos.length / 3 > 65535 ? Uint32Array : Uint16Array)).setAttribute('POSITION', A('p', 'VEC3', pos)).setAttribute('NORMAL', A('n', 'VEC3', nor)); if (u0) pr.setAttribute('TEXCOORD_0', A('uv', 'VEC2', uv)); if (u1) pr.setAttribute('TEXCOORD_1', A('uv1', 'VEC2', uv1)); return pr;
}
const ordine = ['scocca', 'interni', 'vetri', 'luci_davanti', 'luci_dietro', 'frecce', 'ruota_as', 'ruota_ad', 'ruota_ps', 'ruota_pd'], maglie = {};
for (const nome of ordine) { const me = doc.createMesh(nome); for (const [k, l] of gruppi) { const [n, m] = k.split('|'); if (n === nome) me.addPrimitive(unisci(l, mat[m])); } maglie[nome] = me; }
// destra e sinistra hanno la stessa ruota davanti e dietro: una maglia sola per lato
maglie.ruota_ps.dispose(); maglie.ruota_pd.dispose(); maglie.ruota_ps = maglie.ruota_as; maglie.ruota_pd = maglie.ruota_ad;
for (const nome of ordine) { const n = doc.createNode(nome).setMesh(maglie[nome]); if (perni[nome]) n.setTranslation(perni[nome]); base.addChild(n); }

// ---------- targhe: piastra 520x110 appoggiata alla carrozzeria ----------
function davanti(x, y, verso) {                                  // quanto sporge la carrozzeria in (x,y) verso +z o -z
  let z = -1e9; for (const [k, l] of gruppi) if (/^scocca/.test(k)) for (const g of l) for (let t = 0; t < g.idx.length; t += 3) { const [a, b, c] = [0, 1, 2].map(j => g.idx[t + j] * 3), P = g.pos; const d = (P[b + 1] - P[c + 1]) * (P[a] - P[c]) + (P[c] - P[b]) * (P[a + 1] - P[c + 1]); if (Math.abs(d) < 1e-12) continue;
    const u = ((P[b + 1] - P[c + 1]) * (x - P[c]) + (P[c] - P[b]) * (y - P[c + 1])) / d, v = ((P[c + 1] - P[a + 1]) * (x - P[c]) + (P[a] - P[c]) * (y - P[c + 1])) / d; if (u < 0 || v < 0 || u + v > 1) continue; z = Math.max(z, verso * (u * P[a + 2] + v * P[b + 2] + (1 - u - v) * P[c + 2])); } return z;
}
function targa(nome, y, verso) {
  const L = .52, H = .11, s = .004, z1 = Math.max(...[-.24, -.12, 0, .12, .24].map(x => davanti(x, y + H / 2, verso))), z0 = Math.max(...[-.24, -.12, 0, .12, .24].map(x => davanti(x, y - H / 2, verso))); let incl = Math.atan2(z0 - z1, H); incl = Math.max(-.35, Math.min(.35, incl)); const zc = Math.max((z0 + z1) / 2, Math.max(z0, z1) - Math.abs(Math.sin(incl)) * H / 2) + .009;
  console.log(nome, 'sporgenza', z0.toFixed(3), z1.toFixed(3), 'inclinazione', (incl * 57.3).toFixed(1)); const pos = [], nor = [], uv = [], idx = [], f = (a, b, c, d, n, q) => { const o = pos.length / 3; for (const p of [a, b, c, d]) pos.push(...p); for (let i = 0; i < 4; i++) nor.push(...n); uv.push(...q); idx.push(o, o + 1, o + 2, o, o + 2, o + 3); };
  const X = L / 2, Y = H / 2, Z = s, e = .006, piatto = [e / L, 1 - e / H]; f([-X, -Y, Z], [X, -Y, Z], [X, Y, Z], [-X, Y, Z], [0, 0, 1], [0, 1, 1, 1, 1, 0, 0, 0]);
  f([X, -Y, Z], [X, -Y, -Z], [X, Y, -Z], [X, Y, Z], [1, 0, 0], [.5, .1, .5, .1, .5, .1, .5, .1]); f([-X, -Y, -Z], [-X, -Y, Z], [-X, Y, Z], [-X, Y, -Z], [-1, 0, 0], [.5, .1, .5, .1, .5, .1, .5, .1]); f([-X, Y, Z], [X, Y, Z], [X, Y, -Z], [-X, Y, -Z], [0, 1, 0], [.5, .1, .5, .1, .5, .1, .5, .1]); f([-X, -Y, -Z], [X, -Y, -Z], [X, -Y, Z], [-X, -Y, Z], [0, -1, 0], [.5, .1, .5, .1, .5, .1, .5, .1]);
  const A = (t, a, T = Float32Array) => doc.createAccessor().setType(t).setArray(new T(a)).setBuffer(buf), pr = doc.createPrimitive().setMaterial(mat.targa).setIndices(A('SCALAR', idx, Uint16Array)).setAttribute('POSITION', A('VEC3', pos)).setAttribute('NORMAL', A('VEC3', nor)).setAttribute('TEXCOORD_0', A('VEC2', uv));
  // cornice portatarga in plastica
  const p2 = [], n2 = [], i2 = [], B = (x0, x1, y0, y1, z0, z1) => { const F = [[[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]], [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]], [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]]]; for (const [a, b, c, d, n] of F) { const o = p2.length / 3; for (const q of [a, b, c, d]) { p2.push(...q); n2.push(...n); } i2.push(o, o + 1, o + 2, o, o + 2, o + 3); } };
  const g = .009; B(-X - g, X + g, Y, Y + g, -.018, Z + .002); B(-X - g, X + g, -Y - g, -Y, -.018, Z + .002); B(-X - g, -X, -Y, Y, -.018, Z + .002); B(X, X + g, -Y, Y, -.018, Z + .002);
  const corn = doc.createPrimitive().setMaterial(mat.cornice ||= M_('cornice_targa', [.01, .01, .011], 0, .5)).setIndices(A('SCALAR', i2, Uint16Array)).setAttribute('POSITION', A('VEC3', p2)).setAttribute('NORMAL', A('VEC3', n2));
  const h = -incl / 2, qx = [Math.sin(h), 0, 0, Math.cos(h)], q = verso > 0 ? qx : [0, Math.cos(h), Math.sin(-h) * -1, 0]; const n = doc.createNode(nome).setMesh(doc.createMesh(nome).addPrimitive(pr).addPrimitive(corn)).setTranslation([0, y, verso * zc]); n.setRotation(verso > 0 ? qx : (() => { const c = Math.cos(h), s_ = Math.sin(h); return [0, c, s_ * 0, 0].map((v, i) => i === 0 ? 0 : i === 1 ? c : i === 2 ? -s_ : 0); })()); base.addChild(n);
}
targa('targa_davanti', .30, 1); targa('targa_dietro', .335, -1);

let tot = 0; for (const n of base.listChildren()) { const t = n.getMesh().listPrimitives().reduce((s, p) => s + p.getIndices().getCount() / 3, 0); tot += t; console.log(n.getName().padEnd(14), String(t).padStart(6), n.getMesh().listPrimitives().map(p => p.getMaterial().getName()).join(' ')); } console.log('totale disegnato', tot);
await io.write(path.join(LAV, 'auto_grezza.glb'), doc);
await doc.transform(dedup(), prune({ keepAttributes: false, keepLeaves: true }), meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 14 }));
await io.write(path.join(DATI, 'auto.glb'), doc); console.log('auto.glb', (fs.statSync(path.join(DATI, 'auto.glb')).size / 1e6).toFixed(2), 'MB', out.listExtensionsUsed().map(e => e.extensionName).join(' '));
