/*
 * Avvio: carica il teatro, lega luci, sipario e telecamera allo scorrimento della pagina.
 */
import * as T from 'three';
import { creaMotore } from './motore.js';
import { avanzamento, anisotropia, prendi, pronte } from './dati.js';
import { creaTeatro } from './teatro.js';
import { creaAttori } from './attori.js';
import { creaRegia } from './regia.js';
import { creaSuono } from './suono.js';
import { creaAtti } from './atti.js';
import { scorri, mischia, rampa, taglia } from './moto.js';
import FONTI from './fonti.js';

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
$('#fonti').textContent = FONTI;

/* inquadrature: s sezione, q punto della sezione, p occhio, g dove guarda, f angolo, w mezza larghezza da tenere in vista,
   sx/sy quanto spostare l'immagine per far posto ai testi, dof sfocato, m varianti per schermi stretti */
const SCENA = { p: [0, 2.0, 11.2], g: [0, 2.35, -3], f: 41, w: 6.8, sy: .13, m: { sy: .16, w: 6.2 } };
const POSE = [
  { s: 'apertura', q: 0, p: [0, 7.7, 22.4], g: [0, 6.6, 3], f: 60, m: { p: [0, 7, 22.4], g: [0, 6.4, 3], f: 62 } },
  { s: 'apertura', q: .55, p: [0, 5.2, 19.6], g: [0, 4.6, 0], f: 50 },
  { s: 'apertura', q: 1.1, p: [0, 2.1, 9], g: [0, 1.9, -1], f: 31, w: 2.3, sy: .14 },
  { s: 'apertura', q: 1.9, p: [0, 1.9, 11.4], g: [0, 2.6, -3], f: 41, w: 5.6, sy: .12 },
  { s: 'gioco', q: 0, ...SCENA }, { s: 'gioco', q: .35, ...SCENA },
  { s: 'gioco', q: 1.35, p: [0, 3.1, 15.6], g: [0, 4.3, 0], f: 47 },
  { s: 'fine', q: -.5, p: [0, 5, 18.6], g: [0, 5.2, 1], f: 52 }, { s: 'fine', q: .5, p: [0, 5.6, 20.4], g: [0, 5.6, 2], f: 56 }
];
/* luci: sezione, punto, sala, palco, ribalta, fondo semplice davanti a tutto (1 = il teatro non si vede e non si disegna) */
const LUCI = [
  ['apertura', 0, .80, .16, 1, 0], ['apertura', .7, .42, .16, 1, 0], ['apertura', 1.05, .08, .92, .6, 0], ['apertura', 1.6, .04, 1, .45, 0],
  ['gioco', 0, .035, 1, .35, 0], ['gioco', .4, .035, 1, .35, 0], ['gioco', 1.12, .16, .7, .7, 0], ['gioco', 1.52, .16, .5, .5, 1],
  ['fine', -.4, .4, .16, 1, 1], ['fine', .3, .62, .16, 1, .25]
];

/* prepara i materiali di tutto quello che si vedra', nascosto compreso: senza, il primo sguardo a ogni cosa farebbe uno scatto */
async function riscalda(M, TE, cam) {
  const nascosti = [];
  TE.S.traverse(o => { if (!o.visible) { nascosti.push(o); o.visible = true; } });
  const prova = new T.WebGLRenderTarget(8, 8, { type: T.HalfFloatType });
  cam.position.set(0, 4, 20); cam.lookAt(0, 3, -3); cam.updateMatrixWorld();
  M.R.setRenderTarget(prova);
  try { await M.R.compileAsync(TE.S, cam); } finally { M.R.setRenderTarget(null); prova.dispose(); }
  TE.rifletti(cam); M.disegna(TE.S, cam);
  nascosti.forEach(o => { o.visible = false; });
}

async function avvia() {
  const SU = creaSuono();
  let M = null, TE = null, AT = null;
  const cam = new T.PerspectiveCamera(50, 1, .12, 90);
  cam.layers.enableAll();
  const bEntra = $('#entra'), voce = $('#voce');
  avanzamento(v => { if (bEntra.disabled) bEntra.textContent = `Preparo il teatro… ${Math.round(v * 100)}%`; });
  try {
    M = creaMotore($('#tela'));
    anisotropia(Math.min(M.lenta ? 1 : 8, M.R.capabilities.getMaxAnisotropy()));
    M.quando((l, h) => { cam.aspect = l / h; cam.updateProjectionMatrix(); });
  } catch (e) { console.warn('3D non disponibile:', e.message); }
  const finto = { L: innerWidth, H: innerHeight, sfocato: {} };
  const RE = creaRegia({ cam, M: M || finto, T });
  try { await document.fonts.load('60px Limelight'); } catch { /* resta il carattere di riserva */ }
  if (M) {
    Object.keys(window.PESI || {}).filter(f => !/suoni/.test(f)).forEach(f => prendi(f.replace('.glb.json', '.glb')).catch(() => {}));      // partono tutti insieme
    try { TE = await creaTeatro(M); AT = await creaAttori(M, TE); await pronte(); if (!M.lenta || window.LIVELLO != null) await riscalda(M, TE, cam); }
    catch (e) { console.warn('teatro non disponibile:', e); M = TE = AT = null; }
  }
  if (!TE) document.documentElement.classList.add('piatto');
  const ATTI = creaAtti({ TE, AT, SU, RE });
  RE.posa(...POSE);

  /* ---------- comandi fissi ---------- */
  const audio = v => { if (v) SU.accendi().then?.(() => suoniDi(RE.attiva)); else SU.zitto(); voce.setAttribute('aria-pressed', v); voce.textContent = v ? 'Suono acceso' : 'Suono spento'; };
  voce.onclick = () => audio(SU.muto);
  bEntra.disabled = false; bEntra.textContent = 'Entra con il suono';
  bEntra.onclick = () => { audio(true); SU.accendi()?.then?.(() => { SU.suona('accordatura', { v: .5 }); }); RE.vaiA('gioco', 0, 9500); };
  $('#capo').onclick = () => RE.vai(0, 2600);

  /* ---------- suoni di ogni parte ---------- */
  /* mentre si spiega non c'e' musica: parla chi espone */
  function suoniDi(a) {
    SU.giro('brusio', { apertura: .9, gioco: .2, fine: .7 }[a] || 0, 2.5);
    SU.giro('tema', { apertura: 1.3, fine: 1.3 }[a] || 0, 2, 'musica');
  }
  RE.quando((a, prima) => {
    ATTI.A[prima]?.esci?.();
    if (a === 'apertura') {              // chi torna al titolo puo' ricominciare
      ATTI.A.gioco.ricomincia(); ATTI.palco.pulisci(!prima);
      if (AT) { if (prima) AT.host.vai(0, -.2); else AT.host.metti(0, -.2, 0); }
    }
    ATTI.A[a]?.entra?.(); suoniDi(a);
    if (a === 'fine') SU.suona('applauso', { v: .8 });
    if (a === 'prove' && !ATTI.sim().n) ATTI.gioca(1000);
  });

  /* ---------- quello che dipende da quanto si e' scesi ---------- */
  const battute = $$('section[data-battute]').map(s => ({ id: s.id, el: $$('[data-b]', s), n: -1 }));
  /* via: da dove a dove una parte sparisce (il gioco prima, mentre si chiude il sipario) */
  const parti = $$('main > section').map((e, i, l) => ({ id: e.id, el: $('.fermo', e), prima: !i, ultima: i === l.length - 1, via: e.id === 'gioco' ? () => [.45, .9] : h => [h - .94, h - .52], o: -1 }));
  const velo = $('#velo'), filo = $('#filo i'), giu = $('#giu');
  let sipPrima = 0, yPrima = 0, luciY = [], coperto = false, vPrima = -1;
  const calcolaLuci = () => { luciY = LUCI.map(([s, q, ...v]) => ({ y: $('#' + s).offsetTop + q * RE.H, v })); };
  calcolaLuci(); addEventListener('resize', calcolaLuci);
  function stato(t) {
    battute.forEach(b => { const n = RE.battuta(b.id); if (n !== b.n) { b.n = n; b.el.forEach(e => e.classList.toggle('ora', e.dataset.b.split(' ').includes(String(n)))); } });
    ATTI.passi[RE.attiva]?.(RE.battuta(RE.attiva));
    filo.style.transform = `scaleY(${RE.avanzato})`; giu.classList.toggle('via', RE.avanzato > .012 || !pronta);
    /* ogni parte entra e se ne va in dissolvenza */
    parti.forEach(p => {
      const q = RE.q(p.id), [v0, v1] = p.via(RE.alta(p.id)), o = (p.prima ? 1 : rampa(-.5, -.06, q)) * (p.ultima ? 1 : 1 - rampa(v0, v1, q));
      if (Math.abs(o - p.o) > .002 || (o !== p.o && (o === 0 || o === 1))) { p.o = o; p.el.style.opacity = o; p.el.style.visibility = o ? '' : 'hidden'; }
    });
    let i = luciY.findLastIndex(l => l.y <= scrollY);
    i = taglia(i, 0, luciY.length - 1);
    const a = luciY[i], b = luciY[Math.min(i + 1, luciY.length - 1)], k = b.y > a.y ? rampa(a.y, b.y, scrollY) : 0;
    const [casa, scena, rib, fondo] = a.v.map((v, j) => mischia(v, b.v[j], k));
    if (fondo !== vPrima) { vPrima = fondo; velo.style.opacity = fondo.toFixed(3); }
    coperto = fondo > .999; RE.fuoco.resta = 1 - rampa(.4, .95, RE.q('gioco'));
    if (!TE) return;
    /* sipario: si apre scendendo dal titolo e si chiude dopo la partita */
    const sip = rampa(.72, 1.62, RE.q('apertura')) * (1 - rampa(.45, 1.3, RE.q('gioco'))), piano = Math.abs(scrollY - yPrima) < RE.H * .3; yPrima = scrollY;
    if (piano && sipPrima < .04 && sip >= .04) SU.suona('sipario'); if (piano && sipPrima > .9 && sip <= .9) SU.suona('sipario_chiude');
    if (sip !== sipPrima || TE.stato.sip !== sip) { TE.vento(taglia(Math.abs(sip - sipPrima) * 40)); TE.sipario(sip); } else TE.vento(.06);
    sipPrima = sip;
    /* luci */
    TE.stato.ribalta = rib; TE.luci(casa, scena); const s = scena, F = TE.F, chiuso = 1 - sip;
    F.chiave.intensity = 3.1 * s + chiuso * 2.2; const acceso = s * taglia(sip * 3.2); F.controA.intensity = 3.2 * acceso; F.controB.intensity = 2.2 * acceso;
    /* l'occhio di bue segue il conduttore */
    const g = F.segui.target.position; g.x += (AT.host.x - g.x) * .07; g.z += (AT.host.z - g.z) * .07; F.segui.intensity = 1.7 * acceso;
  }

  /* ---------- clic sulla scena ---------- */
  const raggio = new T.Raycaster(), pt = new T.Vector2();
  function sotto(x, y) {
    if (!TE || RE.attiva !== 'gioco') return -1;
    pt.set(x / M.L * 2 - 1, 1 - y / M.H * 2); raggio.setFromCamera(pt, cam);
    const o = raggio.ray.origin, d = raggio.ray.direction, k = (-3 - o.z) / d.z, X = o.x + d.x * k, Y = o.y + d.y * k;
    return Y > -.1 && Y < 3.8 ? TE.porte.findIndex(p => Math.abs(X - p.x) < 1.3) : -1;
  }
  const tela = $('#tela'); let gi = null;
  tela.addEventListener('pointerdown', e => { gi = [e.clientX, e.clientY]; });
  tela.addEventListener('click', e => { if (gi && Math.hypot(e.clientX - gi[0], e.clientY - gi[1]) > 12) return; const i = sotto(e.clientX, e.clientY); if (i >= 0) ATTI.A.gioco.tocca(i); });
  tela.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') tela.style.cursor = sotto(e.clientX, e.clientY) >= 0 ? 'pointer' : ''; });

  /* ---------- ciclo ---------- */
  let prima = performance.now(), t = 0, pronta = false;
  window.teatro = { M, TE, AT, RE, SU, ATTI, cam };
  RE.misura(); calcolaLuci(); RE.salta();
  pronta = true; SU.prepara();
  let quadri = 0;                       // dopo i primi fotogrammi la scena prende il posto della foto di sfondo
  const giro = ora => {
    requestAnimationFrame(giro);
    const ms = ora - prima, dt = Math.min(.1, Math.max(0, ms / 1000)); prima = ora; t += dt;
    if (document.hidden) return;
    scorri(dt); RE.aggiorna(t, dt); stato(t);
    if (!TE || coperto) return;          // sotto il fondo semplice il teatro non si disegna: il computer riposa
    AT.aggiorna(dt); TE.aggiorna(t, dt, cam); M.U.tempo.value = t % 97;
    TE.rifletti(cam); M.disegna(TE.S, cam); M.veglia(ms);
    if (++quadri === 3) document.documentElement.classList.add('viva');
  };
  requestAnimationFrame(giro);
}
avvia();
