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
const LARGO = { w: 17.4, m: { w: 0, p: [0, 6.2, -1.6], f: 58, g: [0, 7.6, 14], sy: .1 } };    // tutti e cento i palchi in quadro
const DOPPIO = { p: [0, 2.5, 13.2], g: [0, 2.7, -3], f: 40, dof: 7 };
const POSE = [
  { s: 'apertura', q: 0, p: [0, 7.7, 22.4], g: [0, 6.6, 3], f: 60, m: { p: [0, 7, 22.4], g: [0, 6.4, 3], f: 62 } },
  { s: 'apertura', q: .55, p: [0, 5.2, 19.6], g: [0, 4.6, 0], f: 50 },
  { s: 'apertura', q: 1.1, p: [0, 2.1, 9], g: [0, 1.9, -1], f: 31, w: 2.3, sy: .14 },
  { s: 'apertura', q: 1.9, p: [0, 1.9, 11.4], g: [0, 2.6, -3], f: 41, w: 5.6, sy: .12 },
  { s: 'gioco', q: 0, ...SCENA },
  { s: 'gioco', q: .9, ...SCENA },
  { s: 'prove', q: 0, ...DOPPIO }, { s: 'prove', q: 1, ...DOPPIO },
  { s: 'albero', q: 0, p: [0, 3.1, 14.6], g: [0, 3.2, -3], f: 42, dof: 9 }, { s: 'albero', q: 3.4, p: [0, 3.1, 13.8], g: [0, 3.2, -3], f: 42, dof: 9 },
  { s: 'cinquanta', q: 0, p: [0, 2.0, 11.4], g: [0, 2.6, -3], f: 40, w: 6.4, sy: -.075, m: { sy: 0 } }, { s: 'cinquanta', q: 2.5, p: [0, 2.0, 10.9], g: [0, 2.6, -3], f: 40, w: 6.4, sy: -.075, m: { sy: 0 } },
  { s: 'caso', q: 0, ...SCENA }, { s: 'caso', q: .5, ...SCENA },
  { s: 'caso', q: 1.1, p: [0, 2.2, 12], g: [0, 2.5, -3], f: 40, sx: .2, dof: 3, m: { sx: 0, sy: .22 } }, { s: 'caso', q: 1.45, p: [0, 2.2, 12], g: [0, 2.5, -3], f: 40, sx: .2, dof: 3, m: { sx: 0, sy: .22 } },
  { s: 'cento', q: -.449, p: [0, 5.4, -3], g: [0, 5.8, 14], f: 66, ...LARGO }, { s: 'cento', q: 0, p: [0, 6.4, -5], g: [0, 6.45, 14], f: 64, ...LARGO }, { s: 'cento', q: .55, p: [0, 6.4, -5], g: [0, 6.45, 14], f: 64, ...LARGO },
  { s: 'cento', q: 1.1, p: [0, 6.6, -2.4], g: [0, 7, 14], f: 62, sx: .17, m: { sx: 0, sy: .2, f: 58 } }, { s: 'cento', q: 2.45, p: [0, 6.6, -2.4], g: [0, 7, 14], f: 62, sx: .17, m: { sx: 0, sy: .2, f: 58 } },
  { s: 'codice', q: -.449, p: [0, 2.2, 13], g: [0, 2.6, -3], f: 40, sx: .27, w: 6.4 }, { s: 'codice', q: 0, p: [0, 2.0, 11.6], g: [0, 2.2, -3], f: 38, w: 7, sx: .265, sy: .10, m: { sx: 0, sy: .27, w: 5.4 } }, { s: 'codice', q: 1, p: [0, 2.0, 11.6], g: [0, 2.2, -3], f: 38, w: 7, sx: .265, sy: .10, m: { sx: 0, sy: .27, w: 5.4 } },
  { s: 'fine', q: -.3, p: [0, 2.2, 13], g: [0, 3, -2], f: 42 }, { s: 'fine', q: .6, p: [0, 5.6, 20.4], g: [0, 5.6, 2], f: 56 }
];
/* luci: sezione, punto, sala, palco, ribalta, velo scuro su tutto lo schermo, velo dal lato del testo */
const LUCI = [
  ['apertura', 0, .80, .16, 1, 0, 0], ['apertura', .7, .42, .16, 1, 0, 0], ['apertura', 1.05, .08, .92, .6, 0, 0], ['apertura', 1.6, .04, 1, .45, 0, 0],
  ['gioco', 0, .035, 1, .35, 0, 0], ['gioco', .9, .035, 1, .35, 0, 0],
  ['prove', 0, .02, .34, .15, .66, 0], ['prove', 1, .02, .34, .15, .66, 0],
  ['albero', 0, .015, .26, .1, .76, 0], ['albero', 3.4, .015, .26, .1, .76, 0],
  ['cinquanta', 0, .03, .85, .3, 0, 0], ['cinquanta', 2.5, .03, .85, .3, 0, 0],
  ['caso', 0, .035, .95, .35, 0, 0], ['caso', .4, .035, .95, .35, 0, 0], ['caso', .78, .02, .6, .2, 0, 1], ['caso', 1.9, .02, .6, .2, 0, 1],
  ['cento', -.449, .02, .02, 0, 0, 0], ['cento', 0, .17, .02, 0, 0, 0], ['cento', .5, .17, .02, 0, 0, 0], ['cento', .88, .15, .02, 0, 0, 1], ['cento', 2.1, .15, .02, 0, 0, 1],
  ['codice', -.449, .02, .5, .2, 0, 0], ['codice', 0, .03, .95, .3, 0, 0], ['codice', 1, .03, .95, .3, 0, 0],
  ['fine', 0, .10, .7, .8, 0, 0], ['fine', .6, .62, .16, 1, .25, 0]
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
  function suoniDi(a) {
    SU.giro('brusio', { apertura: .9, gioco: .2, caso: .2, cento: .3, fine: .7 }[a] || 0, 2.5);
    SU.giro('tema', { apertura: 1.3, prove: .6, albero: .6, cinquanta: .5, cento: .5, codice: .55, fine: 1.3 }[a] || 0, 3, 'musica');
  }
  const dopoIn = [];
  RE.quando((a, prima) => { ATTI.A[prima]?.esci?.(); ATTI.A[a]?.entra?.(); suoniDi(a); if (AT && (a === 'fine' || a === 'apertura')) { ATTI.palco.pulisci(false, !prima); if (prima) AT.host.vai(0, -.2, () => { if (a === 'fine') AT.host.gesto('inchino'); }); else AT.host.metti(0, -.2, 0); } if (a === 'fine') SU.suona('applauso', { v: .8 }); if (a === 'cento') SU.suona('faro2', { v: .7 }); if (a === 'prove' && !ATTI.sim().n) ATTI.gioca(1000); });

  /* ---------- quello che dipende da quanto si e' scesi ---------- */
  const battute = $$('section[data-battute]').map(s => ({ id: s.id, el: $$('[data-b]', s), n: -1 }));
  const parti = $$('main > section').map((e, i, l) => ({ id: e.id, el: $('.fermo', e), prima: !i, ultima: i === l.length - 1, o: -1 })), velo = $('#velo');
  const eCento = $$('#cenE b'), etic = $$('#cinE b'), pv = new T.Vector3(), filo = $('#filo i'), giu = $('#giu');
  let sipPrima = 0, luciY = [];
  const calcolaLuci = () => { luciY = LUCI.map(([s, q, ...v]) => ({ y: $('#' + s).offsetTop + q * RE.H, v })); };
  calcolaLuci(); addEventListener('resize', calcolaLuci);
  function stato(t) {
    battute.forEach(b => { const n = RE.battuta(b.id); if (n !== b.n) { b.n = n; b.el.forEach(e => e.classList.toggle('ora', +e.dataset.b === n)); } });
    if (RE.attiva === 'albero') ATTI.passoAlbero(RE.battuta('albero')); if (RE.attiva === 'cinquanta') ATTI.passoCinquanta(RE.battuta('cinquanta'));
    filo.style.transform = `scaleY(${RE.avanzato})`; giu.classList.toggle('via', RE.avanzato > .012 || !pronta);
    /* ogni parte entra e se ne va in dissolvenza */
    parti.forEach(p => {
      const q = RE.q(p.id), h = RE.alta(p.id), o = (p.prima ? 1 : rampa(-.5, -.06, q)) * (p.ultima ? 1 : 1 - rampa(h - .94, h - .52, q));
      if (Math.abs(o - p.o) > .002 || (o !== p.o && (o === 0 || o === 1))) { p.o = o; p.el.style.opacity = o; p.el.style.visibility = o ? '' : 'hidden'; }
    });
    let i = luciY.findLastIndex(l => l.y <= scrollY);
    i = taglia(i, 0, luciY.length - 1);
    const a = luciY[i], b = luciY[Math.min(i + 1, luciY.length - 1)], k = b.y > a.y ? rampa(a.y, b.y, scrollY) : 0;
    const [casa, scena, rib, scuro, lato] = a.v.map((v, j) => mischia(v, b.v[j], k));
    velo.style.setProperty('--v', scuro.toFixed(3)); velo.style.setProperty('--d', lato.toFixed(3));
    if (!TE) return;
    /* sipario: si apre scendendo, si richiude alla fine */
    const sip = rampa(.72, 1.62, RE.q('apertura')) * (1 - rampa(-.05, .55, RE.q('fine')));
    if (sipPrima < .04 && sip >= .04 && RE.attiva === 'apertura') SU.suona('sipario'); if (sipPrima > .9 && sip <= .9 && RE.attiva === 'fine') SU.suona('sipario_chiude');
    if (sip !== sipPrima || TE.stato.sip !== sip) { TE.vento(taglia(Math.abs(sip - sipPrima) * 40)); TE.sipario(sip); } else TE.vento(.06);
    sipPrima = sip;
    /* luci */
    TE.stato.ribalta = rib; TE.luci(casa, scena); const s = scena, F = TE.F, chiuso = 1 - sip;
    F.chiave.intensity = 3.1 * s + chiuso * 2.2; const acceso = s * taglia(sip * 3.2); F.controA.intensity = 3.2 * acceso; F.controB.intensity = 2.2 * acceso;
    /* l'occhio di bue segue il conduttore */
    const g = F.segui.target.position; g.x += (AT.host.x - g.x) * .07; g.z += (AT.host.z - g.z) * .07; F.segui.intensity = 1.7 * acceso;
    if (RE.q('cento') > -.45 && RE.q('codice') < -.45) F.controA.intensity = F.controB.intensity = F.chiave.intensity = F.segui.intensity = 0;
    /* i cento palchi si vedono dal palcoscenico: via il palco, che sta alle spalle */
    const qc = RE.q('cento'), qd = RE.q('codice'), dentro = qc > -.45 && qd < -.45;
    TE.gPalco.visible = !dentro; TE.gSip.visible = !dentro; TE.boccascena.visible = !dentro; AT.host.o.visible = !dentro; AT.pub.visible = !dentro; TE.cento.mostra(dentro ? rampa(-.4, -.1, qc) * (1 - rampa(-.8, -.5, qd)) : 0);
    /* buio in sala nei cambi di scena */
    const buio = q => 1 - rampa(.05, .40, Math.abs(q + .45)); M.U.nero.value = Math.max(buio(qc), buio(qd));
    if (RE.attiva === 'cento') {
      const l = ATTI.A.cento.scritte(), P = l.map(x => {
        if (!x) return null;
        const b = TE.mis.palchi[x[0]];
        pv.set(b.p[0], b.p[1] + (ATTI.A.cento.stato().svelato ? 2.75 : 1.62), b.p[2]).project(cam);
        return [taglia((pv.x * .5 + .5) * M.L, 60, M.L - 60), Math.max(36, (-pv.y * .5 + .5) * M.H)];
      });
      /* se i due palchi sono vicini, le scritte si scostano */
      if (P[0] && P[1] && Math.abs(P[0][1] - P[1][1]) < 54) {
        const m = M.L * .045 + 34, d = P[0][0] - P[1][0];
        if (Math.abs(d) < m * 2) { const c = (P[0][0] + P[1][0]) / 2, v = d < 0 ? -1 : 1; P[0][0] = c + v * m; P[1][0] = c - v * m; }
      }
      eCento.forEach((e, j) => {
        e.style.opacity = P[j] ? 1 : 0;
        if (!P[j]) return;
        const t = String(l[j][1]);
        if (e.textContent !== t) e.textContent = t;
        e.style.transform = `translate(${P[j][0].toFixed(1)}px,${P[j][1].toFixed(1)}px) translate(-50%,-50%)`;
      });
    }
    if (RE.attiva === 'cinquanta') etic.forEach((e, j) => { pv.set(TE.porte[j].x, 4.225, -2.85).project(cam); e.style.transform = `translate(${((pv.x * .5 + .5) * M.L).toFixed(1)}px,${((-pv.y * .5 + .5) * M.H).toFixed(1)}px) translate(-50%,-50%)`; });
  }

  /* ---------- clic sulla scena ---------- */
  const raggio = new T.Raycaster(), pt = new T.Vector2();
  function sotto(x, y) {
    if (!TE) return -1; const a = RE.attiva;
    if (a === 'gioco' || a === 'caso') { pt.set(x / M.L * 2 - 1, 1 - y / M.H * 2); raggio.setFromCamera(pt, cam); const o = raggio.ray.origin, d = raggio.ray.direction, k = (-3 - o.z) / d.z, X = o.x + d.x * k, Y = o.y + d.y * k; return Y > -.1 && Y < 3.8 ? TE.porte.findIndex(p => Math.abs(X - p.x) < 1.3) : -1; }
    if (a === 'cento') { let m = 1e9, j = -1; TE.mis.palchi.forEach((b, i) => { pv.set(b.p[0], b.p[1] + 1.1, b.p[2]).project(cam); if (pv.z > 1) return; const dd = Math.hypot((pv.x * .5 + .5) * M.L - x, ((-pv.y * .5 + .5) * M.H - y) * .9); if (dd < m) { m = dd; j = i; } }); return m < 46 ? j : -1; }
    return -1;
  }
  const tela = $('#tela'); let gi = null;
  tela.addEventListener('pointerdown', e => { gi = [e.clientX, e.clientY]; });
  tela.addEventListener('click', e => { if (gi && Math.hypot(e.clientX - gi[0], e.clientY - gi[1]) > 12) return; const i = sotto(e.clientX, e.clientY); if (i >= 0) ATTI.A[RE.attiva]?.tocca?.(i); });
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
    if (!TE) return;
    AT.aggiorna(dt); TE.aggiorna(t, dt, cam); M.U.tempo.value = t % 97;
    TE.rifletti(cam); M.disegna(TE.S, cam); M.veglia(ms);
    if (++quadri === 3) document.documentElement.classList.add('viva');
  };
  requestAnimationFrame(giro);
}
avvia();
