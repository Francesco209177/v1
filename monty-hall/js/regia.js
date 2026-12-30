/*
 * La regia: tutto dipende da quanto si e' scesi nella pagina.
 * Ogni sezione dura "h" schermate; q dice a che punto siamo (0 = la sezione riempie lo schermo).
 */
import { mischia, rampa, taglia, calmo } from './moto.js';

export function creaRegia({ cam, M, T }) {
  const sez = [...document.querySelectorAll('main > section')].map(el => ({ id: el.id, el, top: 0, h: 1 }));
  const di = Object.fromEntries(sez.map(s => [s.id, s]));
  let H = innerHeight, sc = scrollY, chiavi = [], attiva = '', fuoco = { k: 0, resta: 1, p: [0, 0, 0], g: [0, 0, 0], f: 40 };
  const pose = [], ascolta = new Set();

  function misura() {
    H = document.documentElement.clientHeight || innerHeight;
    sez.forEach(s => { s.top = s.el.offsetTop; s.h = s.el.offsetHeight / H; });
    chiavi = pose.map(p => ({ ...p, y: di[p.s].top + p.q * H })).sort((a, b) => a.y - b.y);
  }
  /* posizioni della telecamera: s sezione, q punto, p da dove, g verso dove, f angolo, w mezza larghezza da tenere in quadro, sx/sy spostamento dell'immagine */
  const posa = (...l) => { pose.push(...l); misura(); };
  const q = id => (sc - di[id].top) / H;
  const alta = id => di[id].h;
  const batti = id => (di[id].el.dataset.battute || '0').split(',').map(Number);
  const battuta = id => { const v = q(id) + .42; let n = 0; batti(id).forEach((b, i) => { if (v >= b) n = i; }); return n; };

  /* passo avanti e indietro con frecce, PagSu/PagGiu e telecomando */
  const fermate = () => sez.flatMap(s => batti(s.id).map(b => s.top + b * H));
  let corsa = 0;
  function vai(y, durata) {
    cancelAnimationFrame(corsa);
    y = taglia(y, 0, document.documentElement.scrollHeight - H);
    const da = scrollY, d = y - da, dur = calmo ? 0 : durata || taglia(Math.abs(d) / H * 900, 700, 2200), t0 = performance.now();
    if (!dur) return scrollTo(0, y);
    const passo = ora => { const t = taglia((ora - t0) / dur), e = durata ? t * t * (3 - 2 * t) : t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2; scrollTo(0, da + d * e); if (t < 1) corsa = requestAnimationFrame(passo); };
    corsa = requestAnimationFrame(passo);
  }
  const passo = v => { const f = fermate(), y = scrollY; vai(v > 0 ? f.find(x => x > y + 8) ?? f.at(-1) : f.findLast(x => x < y - 8) ?? 0); };
  const vaiA = (id, b = 0, durata) => vai(di[id].top + batti(id)[b] * H, durata);
  addEventListener('keydown', e => {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.target.closest?.('.righe') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (['ArrowRight', 'PageDown', 'ArrowDown'].includes(e.key)) { e.preventDefault(); passo(1); }
    if (['ArrowLeft', 'PageUp', 'ArrowUp'].includes(e.key)) { e.preventDefault(); passo(-1); }
  });
  addEventListener('wheel', () => cancelAnimationFrame(corsa), { passive: true });
  addEventListener('touchstart', () => cancelAnimationFrame(corsa), { passive: true });
  addEventListener('resize', misura);
  document.fonts?.ready.then(misura);
  misura();

  const dir = new T.Vector3(), A = new T.Vector3(), B = new T.Vector3(), mouse = { x: 0, y: 0, vx: 0, vy: 0 };
  addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { mouse.vx = e.clientX / innerWidth * 2 - 1; mouse.vy = e.clientY / innerHeight * 2 - 1; } }, { passive: true });

  function aggiorna(t, dt) {
    sc = calmo ? scrollY : mischia(sc, scrollY, 1 - Math.exp(-dt * 7.5));
    if (Math.abs(sc - scrollY) < .4) sc = scrollY;
    /* sezione attiva: quella che riempie piu' di meta' schermo */
    const a = sez.findLast(s => sc >= s.top - H * .5)?.id || sez[0].id;
    if (a !== attiva) { const prima = attiva; attiva = a; ascolta.forEach(f => f(a, prima)); }
    let i = chiavi.findLastIndex(c => c.y <= sc);
    i = taglia(i, 0, chiavi.length - 1);
    const c = chiavi[i], d = chiavi[Math.min(i + 1, chiavi.length - 1)], k = d.y > c.y ? rampa(c.y, d.y, sc) : 0;
    const stretto = M.L / M.H < 1, P = x => (stretto && x.m ? { ...x, ...x.m } : x), c1 = P(c), d1 = P(d);
    A.fromArray(c1.p).lerp(B.fromArray(d1.p), k); const px = A.x, py = A.y, pz = A.z;
    A.fromArray(c1.g).lerp(B.fromArray(d1.g), k); const g = A.clone(), p = new T.Vector3(px, py, pz);
    let f = mischia(c1.f, d1.f, k); const w = mischia(c1.w || 0, d1.w || 0, k), sx = mischia(c1.sx || 0, d1.sx || 0, k), sy = mischia(c1.sy || 0, d1.sy || 0, k), dof = mischia(c1.dof || 0, d1.dof || 0, k);
    /* schermi stretti: allarga l'angolo e, se non basta, si allontana */
    if (w) { dir.copy(p).sub(g); const dist = dir.length(), utile = M.L / M.H * (1 - Math.abs(sx) * 2 * .8), serve = 2 * Math.atan(w / dist / utile) * 180 / Math.PI; if (serve > f) { f = Math.min(serve, 58); const dd = w / utile / Math.tan(f * Math.PI / 360); if (dd > dist) p.copy(g).addScaledVector(dir.normalize(), dd); p.z = Math.min(p.z, 21.4); } }          // mai oltre il muro in fondo alla sala
    /* la scena puo' chiedere uno sguardo ravvicinato (porta che si apre, auto che esce) */
    const fk = fuoco.k * fuoco.resta;                    // resta: scende a zero andando via dal gioco
    if (fk > .001) { p.lerp(B.fromArray(fuoco.p), fk); g.lerp(B.fromArray(fuoco.g), fk); f = mischia(f, fuoco.f, fk); }
    mouse.x += (mouse.vx - mouse.x) * (1 - Math.exp(-dt * 2)); mouse.y += (mouse.vy - mouse.y) * (1 - Math.exp(-dt * 2));
    const r = p.distanceTo(g) * .012, am = calmo ? 0 : 1;
    cam.position.copy(p); cam.position.x += am * (mouse.x * r + Math.sin(t * .23) * r * .35); cam.position.y += am * (-mouse.y * r * .5 + Math.sin(t * .31 + 1) * r * .22);
    cam.up.set(0, 1, 0); cam.lookAt(g); if (cam.fov !== f) { cam.fov = f; }
    if (Math.abs(sx) + Math.abs(sy) > .001) cam.setViewOffset(M.L, M.H, sx * M.L, sy * M.H, M.L, M.H); else cam.clearViewOffset();
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    M.sfocato.fuoco = p.distanceTo(g); M.sfocato.apre = dof * (1 - fk);
    return a;
  }
  return { posa, q, alta, battuta, aggiorna, misura, vaiA, vai, passo, fuoco, quando: f => ascolta.add(f), get attiva() { return attiva; }, get avanzato() { return taglia(scrollY / Math.max(1, document.documentElement.scrollHeight - H)); }, salta() { sc = scrollY; }, get H() { return H; } };
}
