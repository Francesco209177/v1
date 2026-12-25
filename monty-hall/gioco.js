/*
 * Regole del gioco, probabilita' e capitoli della presentazione.
 * La scenografia in 3D sta in studio3d.js.
 */
const DISEGNI = {
  capra: `<svg viewBox="0 0 120 142"><path d="M20 142C22 112 42 100 60 100s38 12 40 42z" fill="#e9dcc6"/><path d="M46 42C34 32 26 16 34 3c3 15 12 24 23 34zM74 42C86 32 94 16 86 3c-3 15-12 24-23 34z" fill="#9b7a52"/><path d="M41 50C26 42 10 48 4 60c12 8 28 7 38 0zM79 50c15-8 31-2 37 10-12 8-28 7-38 0z" fill="#e0cfb4"/><path d="M39 47c2-14 40-14 42 0 2 18-3 34-8 48-4 12-22 12-26 0-5-14-10-30-8-48z" fill="#fbf4e6"/><ellipse cx="60" cy="93" rx="13" ry="10" fill="#f0b9b4"/><ellipse cx="48" cy="61" rx="6" ry="5" fill="#ffc52e"/><ellipse cx="72" cy="61" rx="6" ry="5" fill="#ffc52e"/><path d="M44 61h8M68 61h8" stroke="#2c0d1c" stroke-width="3.2"/></svg>`,
  auto: `<svg viewBox="0 0 160 160"><g transform="translate(0 36)"><path d="M6 58c0-12 10-15 30-17l19-20c4-4 8-6 15-6h30c7 0 11 2 15 7l13 17c18 2 26 6 26 19v14H6z" fill="#ffc52e"/><path d="M47 41l14-15c2-2 5-3 9-3h11v18zM87 23h12c5 0 8 1 10 4l11 14H87z" fill="#bfeaf2"/><g fill="#1b0710"><circle cx="40" cy="72" r="15"/><circle cx="121" cy="72" r="15"/></g><g fill="#e8dccb"><circle cx="40" cy="72" r="7"/><circle cx="121" cy="72" r="7"/></g></g></svg>`
};

{
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const rnd = n => Math.floor(Math.random() * n);
const pct = (x, d = 1) => (100 * x).toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d }) + '%';
const num = n => n.toLocaleString('it-IT');
const calmo = matchMedia('(prefers-reduced-motion:reduce)').matches;
/* F('1','3') scrive la frazione 1/3 */
const F = (a, b) => `<span class="fr" role="img" aria-label="${a} fratto ${b}"><i>${a}</i><i>${b}</i></span>`;
const Q = c => `<span class="q" style="--c:var(--${c})"></span>`;

/* ================= LE REGOLE, uguali al programma in C ================= */
function apriPorte(N, k, auto, scelta, sa) {            // le k porte aperte dal conduttore
  const c = [];
  for (let i = 0; i < N; i++) if (i !== scelta && !(sa && i === auto)) c.push(i);
  for (let i = 0; i < k; i++) { const j = i + rnd(c.length - i); [c[i], c[j]] = [c[j], c[i]]; }
  return c.slice(0, k);
}
function altraPorta(N, scelta, aperte) {                // un'altra porta ancora chiusa, a caso
  const o = new Set(aperte); let p;
  do p = rnd(N); while (p === scelta || o.has(p));
  return p;
}
function partita(N, k, sa, cambia) {                    // 1 = vinta, 0 = persa, -1 = annullata
  const auto = rnd(N), s = rnd(N), a = apriPorte(N, k, auto, s, sa);
  if (a.includes(auto)) return -1;
  return +((cambia ? altraPorta(N, s, a) : s) === auto);
}
const teoria = (N, k, sa) => sa ? [1 / N, (N - 1) / N / (N - k - 1)] : [1 / (N - k), 1 / (N - k)];

/* ================= SUONI ================= */
let voce = true, ac;
function nota(f, t0, d, tipo = 'triangle', v = .14, f1) {
  if (!voce) return;
  try {
    ac ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + t0;
    o.type = tipo; o.frequency.setValueAtTime(f, t); if (f1) o.frequency.linearRampToValueAtTime(f1, t + d);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .015); g.gain.exponentialRampToValueAtTime(.001, t + d);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d + .02);
  } catch { voce = false; }
}
const suona = {
  clic: () => nota(520, 0, .09, 'square', .05),
  porta: () => nota(150, 0, .5, 'sawtooth', .07, 90),
  bee: () => { for (let i = 0; i < 6; i++) nota(410 - i * 8, .45 + i * .07, .09, 'sawtooth', .08, 370); },
  vinto: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => nota(f, .5 + i * .13, .3)),
  perso: () => [392, 370, 349, 311].forEach((f, i) => nota(f, .5 + i * .24, .34, 'sawtooth', .07, f - 14)),
  ondata: () => { for (let i = 0; i < 40; i++) nota(200 + i * 13, .2 + i * .055, .06, 'square', .025); }
};

/* ================= RISERVA SENZA 3D ================= */
function creaPiano() {
  document.body.classList.add('piatto');
  const P = $('#piano');
  const fai = (n, cl) => { P.innerHTML = `<div class="${cl}">${Array.from({ length: n }, (_, i) => `<button data-i="${i}" tabindex="-1" aria-label="Porta ${i + 1}">${i + 1}</button>`).join('')}</div>`; };
  const B = i => $$('button', P)[i];
  const tre = () => { if (!$('.p3', P)) fai(3, 'p3'); };
  return {
    sotto: (x, y) => +(document.elementsFromPoint(x, y).map(e => e.closest('#piano button')).find(Boolean)?.dataset.i ?? -1), sopra() {}, conduttore() {}, festa() {},
    vai(v) { v === 'cento' ? fai(100, 'p100') : v === 'sfondo' || v === 'sigla' ? P.innerHTML = '' : tre(); },
    reset3() { fai(3, 'p3'); }, mia(i) { $$('button', P).forEach((b, j) => b.classList.toggle('mia', i === j)); },
    apri(i, cosa) { tre(); B(i).classList.add('ap'); B(i).innerHTML = DISEGNI[cosa]; },
    tubi(l) { l.forEach((d, i) => { if (!B(i).classList.contains('ap')) B(i).textContent = i + 1; $('small', B(i))?.remove(); B(i).insertAdjacentHTML('beforeend', `<small>${d.t}</small>`); }); },
    cento: { reset: () => fai(100, 'p100'), scegli: i => B(i).classList.add('mia'), altra() {}, apri: l => l.forEach(i => B(i).classList.add('ap')), fine: a => B(a).classList.add('au') }
  };
}
let studio;

/* ================= CAPITOLI: GIOCO E CONDUTTORE A CASO ================= */
let turno = 0;                                          // cambia a ogni partita: annulla le attese vecchie
const dopo = (ms, f) => { const t = turno; if (calmo) f(); else setTimeout(() => t === turno && f(), ms); };
const punti = { sa: { g: [0, 0], v: [0, 0], x: 0 }, caso: { g: [0, 0], v: [0, 0], x: 0 } };
const voti = [0, 0, 0];

function creaPartita(el) {
  const tipo = el.dataset.gioco, sa = tipo === 'sa', P = punti[tipo]; let G = { fase: 'fine' };
  el.innerHTML = `<p class="battuta" aria-live="polite"></p><div class="riga"></div><div class="punti"></div>` + (sa ? `<div class="voto">Voto della classe: ${['resta', 'cambia', 'è uguale'].map((t, i) => `<span>${t} <button data-v="${i}" data-d="-1" aria-label="Togli un voto a ${t}">−</button><b>0</b><button data-v="${i}" data-d="1" aria-label="Aggiungi un voto a ${t}">+</button></span>`).join('')}</div>` : '');
  const dico = t => $('.battuta', el).textContent = t;
  const tasti = l => { const r = $('.riga', el); r.innerHTML = l.map(([t]) => `<button class="btn">${t}</button>`).join(''); $$('button', r).forEach((b, i) => b.onclick = l[i][1]); };
  const conta = () => $('.punti', el).innerHTML = ['Restando', 'Cambiando'].map((t, i) => `<span>${Q(i ? 'cambia' : 'resta')}${t}: <b>${P.v[i]}</b> vinte su <b>${P.g[i]}</b></span>`).join('') + (sa ? '' : `<span>Annullate: <b>${P.x}</b></span>`);
  const mostraVoti = () => $$('.voto b', el).forEach((b, i) => b.textContent = voti[i]);
  $$('.voto button', el).forEach(b => b.onclick = () => { const i = +b.dataset.v; voti[i] = Math.max(0, voti[i] + +b.dataset.d); mostraVoti(); disegnaSim(); });

  function nuova() {
    turno++; G = { auto: rnd(3), fase: 'scegli' };
    studio.reset3(); studio.conduttore(!sa); conta(); if (sa) mostraVoti();
    dico(sa ? "Dietro una porta c'è l'auto, dietro le altre due una capra. Quale scegli?" : "Sono bendato: stavolta non so dov'è l'auto. Scegli, poi apro un'altra porta a caso.");
    tasti([0, 1, 2].map(i => [`Porta ${i + 1}`, () => scegli(i)]));
  }
  function scegli(i) {
    if (G.fase !== 'scegli') return;
    G.fase = 'attesa'; G.s = i; G.a = apriPorte(3, 1, G.auto, i, sa)[0];
    suona.clic(); studio.mia(i); studio.conduttore(!sa, G.a); tasti([]);
    dico(sa ? `La ${i + 1}, dici? Allora io apro la ${G.a + 1}...` : `La ${i + 1}. Io vado alla cieca e apro la ${G.a + 1}...`);
    dopo(1300, () => {
      const saltata = G.a === G.auto;
      suona.porta(); studio.apri(G.a, saltata ? 'auto' : 'capra');
      if (saltata) { P.x++; conta(); dico(`Dietro la ${G.a + 1} c'era l'auto! La partita non vale.`); suona.perso(); return fine(); }
      suona.bee(); G.fase = 'decidi'; const o = 3 - i - G.a;
      dico(`Dietro la ${G.a + 1} c'è una capra. Resti sulla ${i + 1} o cambi con la ${o + 1}?`);
      tasti([[`Resto sulla ${i + 1}`, () => chiudi(i)], [`Cambio con la ${o + 1}`, () => chiudi(o)]]);
    });
  }
  function chiudi(f) {
    if (G.fase !== 'decidi') return;
    G.fase = 'fine'; const c = +(f !== G.s), w = f === G.auto; P.g[c]++; P.v[c] += w;
    studio.mia(f); studio.conduttore(!sa); studio.apri(f, w ? 'auto' : 'capra', w); if (!w) studio.apri(G.auto, 'auto');
    suona.porta(); w ? (studio.festa(), suona.vinto()) : suona.perso(); conta();
    dico(`${c ? 'Hai cambiato' : 'Sei rimasto sulla tua porta'} e ${w ? "hai vinto l'auto!" : `hai trovato una capra. L'auto era dietro la ${G.auto + 1}.`}`); fine();
  }
  const fine = () => { G.fase = 'fine'; tasti([['Nuova partita', nuova]]); };
  return { entra: nuova, tocca: i => G.fase === 'scegli' ? scegli(i) : G.fase === 'decidi' && i !== G.a ? chiudi(i) : 0 };
}

/* ================= CAPITOLO: CENTO PORTE ================= */
function creaCento(el) {
  let G = { fase: 'fine' };
  el.innerHTML = '<p class="battuta" aria-live="polite"></p><div class="riga"></div>';
  const dico = t => $('.battuta', el).textContent = t, r = $('.riga', el);
  const tasti = l => { r.innerHTML = l.map(([t]) => `<button class="btn">${t}</button>`).join(''); $$('button', r).forEach((b, i) => b.onclick = l[i][1]); };
  function nuova() {
    turno++; G = { auto: rnd(100), fase: 'scegli' }; studio.cento.reset();
    dico('Cento porte, una sola auto. Clicca una porta o scrivi un numero.');
    r.innerHTML = '<input id="cenN" type="number" min="1" max="100" value="37" aria-label="Numero della porta"><button class="btn">Scelgo questa</button>';
    $('button', r).onclick = () => scegli(Math.min(100, Math.max(1, Math.round(+$('#cenN').value) || 1)) - 1);
  }
  function scegli(i) {
    if (G.fase !== 'scegli') return;
    G.fase = 'attesa'; G.s = i; const a = apriPorte(100, 98, G.auto, i, true), s = new Set(a);
    for (let j = 0; j < 100; j++) if (j !== i && !s.has(j)) G.o = j;
    studio.cento.scegli(i); studio.cento.apri(a); suona.ondata(); tasti([]); dico(`La ${i + 1}. Adesso io ne apro 98...`);
    dopo(2900, () => {
      G.fase = 'decidi'; studio.cento.altra(G.o); dico(`Novantotto capre. Tieni la ${i + 1} o passi alla ${G.o + 1}?`);
      tasti([[`Resto sulla ${i + 1}`, () => chiudi(i)], [`Cambio con la ${G.o + 1}`, () => chiudi(G.o)]]);
    });
  }
  function chiudi(f) {
    if (G.fase !== 'decidi') return;
    G.fase = 'fine'; const w = f === G.auto; studio.cento.fine(G.auto, [G.s === G.auto ? G.o : G.s]); w ? (studio.festa(), suona.vinto()) : suona.perso();
    dico(`${f === G.s ? 'Sei rimasto' : 'Hai cambiato'} e ${w ? "hai vinto l'auto!" : `hai perso: l'auto era dietro la ${G.auto + 1}.`}`); tasti([['Nuova partita', nuova]]);
  }
  return { entra: nuova, tocca: i => G.fase === 'scegli' ? scegli(i) : G.fase === 'decidi' && (i === G.s || i === G.o) ? chiudi(i) : 0 };
}

/* ================= GRAFICO A LINEE (simulazione e laboratorio) ================= */
function grafico(svg, { serie, x0, x1, log, tacche, segno, dica }) {
  const W = svg.clientWidth, H = svg.clientHeight; if (!W || !H) return;
  const l = 48, r = 92, t = 12, b = 26, fx = log ? Math.log : v => v, a0 = fx(x0), a1 = fx(x1) || 1;
  const X = v => l + (W - l - r) * (a1 === a0 ? .5 : (fx(v) - a0) / (a1 - a0)), Y = v => t + (H - t - b) * (1 - v);
  let h = [0, .25, .5, .75, 1].map(v => `<line x1="${l}" x2="${W - r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#33242c"/><text x="${l - 8}" y="${Y(v) + 5}" text-anchor="end">${100 * v}%</text>`).join('');
  h += tacche.map(v => `<text x="${X(v)}" y="${H - 6}" text-anchor="middle">${num(v)}</text>`).join('');
  if (segno) h += `<line x1="${X(segno)}" x2="${X(segno)}" y1="${t}" y2="${H - b}" stroke="#f2e6da" stroke-width="1.5"/>`;
  const ey = serie.map(s => s.punti.length ? Y(s.punti.at(-1)[1]) : null), lab = [...ey];
  if (ey[0] != null && ey[1] != null && Math.abs(ey[0] - ey[1]) < 18) { const m = (ey[0] + ey[1]) / 2, su = ey[0] <= ey[1] ? 0 : 1; lab[su] = m - 9; lab[1 - su] = m + 9; if (m + 9 > H - b) { lab[su] -= 9; lab[1 - su] -= 9; } }
  serie.forEach((s, i) => {
    if (s.teo != null) h += `<line x1="${l}" x2="${W - r}" y1="${Y(s.teo)}" y2="${Y(s.teo)}" stroke="#f2e6da" stroke-opacity=".7" stroke-width="1.5" stroke-dasharray="5 5"/>`;
    if (!s.punti.length) return;
    h += `<polyline fill="none" stroke="var(--${s.c})" stroke-width="2.5" stroke-linejoin="round" points="${s.punti.map(p => X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join(' ')}"/>`;
    const e = segno ? s.punti.find(p => p[0] === segno) : s.punti.at(-1);
    h += `<circle cx="${X(e[0])}" cy="${Y(e[1])}" r="5.5" fill="var(--${s.c})" stroke="#120b11" stroke-width="2"/><text class="nome" x="${W - r + 10}" y="${lab[i] + 5}">${s.nome}</text>`;
  });
  svg.innerHTML = h + '<line class="mira" y1="12" y2="' + (H - b) + '" stroke="#b9a4a6" visibility="hidden"/>';
  const box = svg.parentNode; $('.dica', box)?.remove();
  const via = () => { $('.dica', box)?.remove(); $('.mira', svg)?.setAttribute('visibility', 'hidden'); };
  svg.onpointerleave = via;
  svg.onpointermove = e => {
    const P = serie[0].punti; if (!P.length) return;
    const px = e.clientX - svg.getBoundingClientRect().left; let q = 0;
    P.forEach((p, i) => { if (Math.abs(X(p[0]) - px) < Math.abs(X(P[q][0]) - px)) q = i; });
    const m = $('.mira', svg), x = X(P[q][0]); m.setAttribute('x1', x); m.setAttribute('x2', x); m.setAttribute('visibility', 'visible');
    let d = $('.dica', box); if (!d) { d = document.createElement('div'); d.className = 'dica'; box.append(d); }
    d.innerHTML = `${dica(P[q][0])}<br>` + serie.map(s => s.punti[q] ? `${s.nome}: ${pct(s.punti[q][1], 2)}` : '').join('<br>');
    d.style.left = x > W / 2 ? '' : x + 12 + 'px'; d.style.right = x > W / 2 ? W - x + 12 + 'px' : '';
  };
}

/* ================= CAPITOLO: SIMULAZIONE ================= */
const vuota = () => ({ v: [0, 0], n: [0, 0], tot: 0, giri: 0, prox: 1, storia: [[], []], ult: [[], []] });
let S = vuota(), animS = 0;
const leggiSim = () => { const N = Math.min(100, Math.max(3, Math.round(+$('#simN').value) || 3)), k = Math.min(N - 2, Math.max(1, Math.round(+$('#simK').value) || 1)); return { N, k, sa: $('#simSa').value === '1' }; };
function disegnaSim() {
  const { N, k, sa } = leggiSim(), t = teoria(N, k, sa), svela = passi.simulazione > 0;
  $('#simDuo').innerHTML = ['Restando', 'Cambiando'].map((n, i) => `<div class="conto" style="--c:var(--${i ? 'cambia' : 'resta'})"><div><span>${Q(i ? 'cambia' : 'resta')}${n}</span><b>${S.n[i] ? pct(S.v[i] / S.n[i]) : '–'}</b><small>${num(S.v[i])} vinte su ${num(S.n[i])}</small><small>${svela ? `calcolato: ${pct(t[i], 2)}` : '&nbsp;'}</small></div><div class="mosaico" title="Le ultime 100 partite: colorate quelle vinte">${Array.from({ length: 100 }, (_, j) => `<i${S.ult[i][j] ? ' class="v"' : ''}></i>`).join('')}</div></div>`).join('');
  const v = voti[0] + voti[1] + voti[2];
  $('#simNota').textContent = (sa ? '' : `Annullate perché è uscita l'auto: ${num(S.tot - S.n[0] - S.n[1])} su ${num(S.tot)}. `) + (v ? `La classe ha votato: resta ${voti[0]}, cambia ${voti[1]}, è uguale ${voti[2]}.` : 'Nei quadretti ci sono le ultime 100 partite: colorate quelle vinte.');
  const max = Math.max(1000, S.giri), tac = [1, 10, 100, 1000, 10000, 100000].filter(x => x <= max);
  grafico($('#simG'), { serie: [{ nome: 'Resta', c: 'resta', punti: S.storia[0], teo: svela ? t[0] : null }, { nome: 'Cambia', c: 'cambia', punti: S.storia[1], teo: svela ? t[1] : null }], x0: 1, x1: max, log: true, tacche: tac, dica: x => `${num(x)} partite giocate` });
}
const azzera = () => { cancelAnimationFrame(animS); S = vuota(); disegnaSim(); };
function gioca(q) {
  cancelAnimationFrame(animS); const { N, k, sa } = leggiSim(); $('#simN').value = N; $('#simK').value = k;
  let r = q, passo = q > 5000 ? Math.ceil(q / 60) : Math.max(1, Math.ceil(q / 90));
  const giro = () => {
    for (let j = Math.min(passo, r); j > 0; j--, r--) {
      for (const c of [0, 1]) { const e = partita(N, k, sa, c); S.tot++; if (e >= 0) { S.n[c]++; S.v[c] += e; S.ult[c].push(e); if (S.ult[c].length > 100) S.ult[c].shift(); } }
      S.giri++;
      if (S.giri >= S.prox && S.n[0] && S.n[1]) { for (const c of [0, 1]) S.storia[c].push([S.giri, S.v[c] / S.n[c]]); S.prox = Math.max(S.giri + 1, Math.round(S.giri * 1.05)); }
    }
    if (!r && S.n[0] && S.n[1] && S.storia[0].at(-1)?.[0] !== S.giri) for (const c of [0, 1]) S.storia[c].push([S.giri, S.v[c] / S.n[c]]);
    disegnaSim(); if (r) animS = requestAnimationFrame(giro);
  };
  giro();
}
$('#sim1').onclick = () => gioca(1000); $('#sim2').onclick = () => gioca(100000); $('#sim0').onclick = azzera;
const metti = (N, k) => { $('#simN').value = N; $('#simK').max = N - 2; $('#simK').value = k; azzera(); };
for (const id of ['simN', 'simK', 'simSa']) $('#' + id).addEventListener('change', () => { const { N, k } = leggiSim(); metti(N, k); });
$$('[data-pre]').forEach(b => b.onclick = () => metti(...b.dataset.pre.split(',').map(Number)));

/* ================= CAPITOLO: ALBERO CON LE PALLINE ================= */
/* w: 0 = vinci se resti, 1 = vinci se cambi, 2 = partita scartata */
const ALB = {
  1: [[{ a: 2, p: ['1', '2'], r: ['1', '6'], w: 0 }, { a: 3, p: ['1', '2'], r: ['1', '6'], w: 0 }], [{ a: 3, p: ['1', ''], r: ['1', '3'], w: 1 }], [{ a: 2, p: ['1', ''], r: ['1', '3'], w: 1 }]],
  0: [[{ a: 2, p: ['1', '2'], r: ['1', '6'], w: 0 }, { a: 3, p: ['1', '2'], r: ['1', '6'], w: 0 }], [{ a: 2, p: ['1', '2'], r: ['1', '6'], w: 2 }, { a: 3, p: ['1', '2'], r: ['1', '6'], w: 1 }], [{ a: 2, p: ['1', '2'], r: ['1', '6'], w: 1 }, { a: 3, p: ['1', '2'], r: ['1', '6'], w: 2 }]]
};
const COL = ['#5b8cf5', '#d98a1a', '#7d6a74'], ESITO = ['vinci se resti', 'vinci se cambi', "esce l'auto"];
let modoA = 1, geo = null, palle = [], animA = 0, conti = [];
const frase = p => p[1] ? p[0] + '/' + p[1] : p[0];
function disegnaAlbero() {
  const s = $('#albS'), W = s.clientWidth, H = s.clientHeight; if (!W) return;
  const st = W < 620, x = st ? [22, W * .3, W * .56, W * .68] : [40, W * .28, Math.min(W * .6, W - 320), W - 255], rami = ALB[modoA], tot = rami.flat().length;
  let j = 0, h = '', test = ''; const root = [x[0], H / 2], foglie = [];
  rami.forEach((f, i) => {
    const ys = f.map(() => (j++ + .5) * H / tot), cy = ys.reduce((a, b) => a + b) / ys.length, n = [x[1], cy];
    h += `<path d="M${root}L${n}"/>`; const m = [(root[0] + n[0]) / 2, (root[1] + n[1]) / 2];
    test += `<text class="p" data-s="1" text-anchor="middle" x="${m[0]}" y="${m[1] - (i === 1 ? 12 : i ? -22 : 14)}">1/3</text><text x="${i ? n[0] : n[0] - 10}" y="${cy - 14}" text-anchor="${i ? 'start' : 'middle'}">auto in ${i + 1}</text>`;
    f.forEach((b, q) => {
      const y = ys[q]; h += `<path d="M${n}L${x[2]},${y}L${x[3]},${y}"/>`;
      test += `<text class="p" data-s="2" text-anchor="middle" x="${(n[0] + x[2]) / 2 + 8}" y="${(cy + y) / 2 - (y > cy - 1 ? -21 : 12)}">${frase(b.p)}</text><text x="${x[2]}" y="${y - 12}" text-anchor="middle">apre ${b.a}</text>`;
      const fx = x[3] + 14; foglie.push({ i, q, w: b.w, pts: [root, n, [x[2], y], [x[3], y]] });
      test += `<rect x="${fx}" y="${y - 7}" width="14" height="14" rx="3" fill="${COL[b.w]}"/><text x="${fx + 21}" y="${y - (st ? 4 : -5)}">${st ? ['resti', 'cambi', 'auto'][b.w] : ESITO[b.w]}</text><text class="p" data-s="3" x="${st ? fx + 66 : fx + 140}" y="${y - (st ? 4 : -5)}">${frase(b.r)}</text><text class="n" data-f="${foglie.length - 1}" x="${st ? fx + 21 : fx + 184}" y="${y + (st ? 15 : 5)}"></text>`;
    });
  });
  s.innerHTML = h + `<circle cx="${root[0]}" cy="${root[1]}" r="8" fill="#f2e6da"/><text x="${st ? 4 : root[0]}" y="${root[1] - 18}" text-anchor="${st ? 'start' : 'middle'}">tu: 1</text>` + test;
  geo = foglie; const c = $('#albC'), d = Math.min(2, devicePixelRatio || 1); c.width = W * d; c.height = H * d; c.getContext('2d').setTransform(d, 0, 0, d, 0, 0);
  contaAlbero(); vela('albero');
}
function contaAlbero() {
  const t = [0, 0, 0]; $$('#albS [data-f]').forEach((e, i) => { e.textContent = conti[i] ? num(conti[i]) : ''; }); geo?.forEach((f, i) => t[f.w] += conti[i] || 0);
  const v = t[0] + t[1];
  $('#albConta').innerHTML = v ? `${Q('resta')}Restando ne vinci <b>${t[0]}</b> su ${v} (${pct(t[0] / v)})<br>${Q('cambia')}Cambiando ne vinci <b>${t[1]}</b> su ${v} (${pct(t[1] / v)})${t[2] ? `<br><span class="q" style="--c:var(--via)"></span>Scartate: ${t[2]}` : ''}` : 'Ogni pallina è una partita. Dove finiranno più palline?';
}
function lancia() {
  cancelAnimationFrame(animA); conti = []; palle = [];
  for (let i = 0; i < 600; i++) { const auto = rnd(3), a = apriPorte(3, 1, auto, 0, !!modoA)[0] + 1, f = geo.findIndex(g => g.i === auto && ALB[modoA][auto][g.q].a === a); palle.push({ f, t: -i * .011, dx: Math.random() * 6 - 3, dy: Math.random() * 6 - 3 }); }
  const g = $('#albC').getContext('2d'); let prima = performance.now();
  if (calmo) { palle.forEach(p => conti[p.f] = (conti[p.f] || 0) + 1); palle = []; return contaAlbero(); }
  const giro = ora => {
    const dt = Math.min(.05, (ora - prima) / 1000); prima = ora; g.clearRect(0, 0, 4000, 4000);
    palle = palle.filter(p => {
      p.t += dt * .75; if (p.t < 0) return true; if (p.t >= 1) { conti[p.f] = (conti[p.f] || 0) + 1; return false; }
      const F = geo[p.f], u = p.t * 3, s = Math.min(2, Math.floor(u)), k = u - s, A = F.pts[s], B = F.pts[s + 1];
      g.fillStyle = COL[F.w]; g.beginPath(); g.arc(A[0] + (B[0] - A[0]) * k + p.dx, A[1] + (B[1] - A[1]) * k + p.dy, 4.2, 0, 7); g.fill(); return true;
    });
    contaAlbero(); if (palle.length) animA = requestAnimationFrame(giro);
  };
  animA = requestAnimationFrame(giro);
}
const fermaAlbero = () => { cancelAnimationFrame(animA); palle = []; conti = []; $('#albC').getContext('2d').clearRect(0, 0, 4000, 4000); };
function eqAlbero() {
  $('#albEq').innerHTML = modoA ? `<span class="nw">Resti: ${F(1, 6)} + ${F(1, 6)} = ${F(1, 3)}</span> &emsp; <span class="nw">Cambi: ${F(1, 3)} + ${F(1, 3)} = ${F(2, 3)}</span><small>Se scegli la porta 2 o la 3 l'albero è uguale, con i numeri scambiati.</small>`
    : `<span class="nw">Capra: ${F(4, 6)}</span> &emsp; <span class="nw">Cambi: ${F(2, 6)} : ${F(4, 6)} = ${F(1, 2)}</span><small>Due rami su sei finiscono con l'auto scoperta: si scartano e si divide per quello che resta.</small>`;
}
const interruttore = (id, f) => $$(id + ' button').forEach(b => b.onclick = () => { $$(id + ' button').forEach(x => x.setAttribute('aria-pressed', x === b)); f(+b.dataset.m); });
interruttore('#albModo', m => { modoA = m; fermaAlbero(); eqAlbero(); disegnaAlbero(); });
$('#albVia').onclick = lancia;

/* ================= CAPITOLO: PROBABILITA' CONDIZIONATA ================= */
let modoC = 1;
function disegnaCond() {
  const n = passi.condizionata, T = 100 / 3;
  /* x, y, larghezza, altezza in percento; tiene = resta dopo "ha aperto la 3, capra" */
  const z = modoC ? [{ a: 1, o: 2, r: [0, 0, T, 50], p: [1, 6], w: 0 }, { a: 1, o: 3, r: [0, 50, T, 50], p: [1, 6], w: 0, t: [0, T], d: [1, 3] }, { a: 2, o: 3, r: [T, 0, T, 100], p: [1, 3], w: 1, t: [T, 2 * T], d: [2, 3] }, { a: 3, o: 2, r: [2 * T, 0, T, 100], p: [1, 3], w: 1 }]
    : [{ a: 1, o: 2, r: [0, 0, T, 50], p: [1, 6], w: 0 }, { a: 1, o: 3, r: [0, 50, T, 50], p: [1, 6], w: 0, t: [0, 50], d: [1, 2] }, { a: 2, o: 2, r: [T, 0, T, 50], p: [1, 6], w: 2 }, { a: 2, o: 3, r: [T, 50, T, 50], p: [1, 6], w: 1, t: [50, 50], d: [1, 2] }, { a: 3, o: 2, r: [2 * T, 0, T, 50], p: [1, 6], w: 1 }, { a: 3, o: 3, r: [2 * T, 50, T, 50], p: [1, 6], w: 2 }];
  const q = $('#conQ'); if (q.dataset.m !== '' + modoC) { q.dataset.m = modoC; q.innerHTML = z.map(() => '<div></div>').join('') + [1, 2, 3].map(i => `<span style="left:${(i - 1) * T}%">auto in ${i}</span>`).join(''); }
  $$('div', q).forEach((e, i) => {
    const k = z[i], g = n > 1 && k.t ? [k.t[0], 0, k.t[1], 100] : k.r;
    ['left', 'top', 'width', 'height'].forEach((c, j) => e.style[c] = g[j] + '%'); e.style.opacity = n > 0 && !k.t ? 0 : 1; e.style.setProperty('--c', ['var(--resta)', 'var(--cambia)', 'var(--via)'][k.w]); e.className = k.w ? 'a' : '';
    const f = n > 1 && k.t ? k.d : k.p; e.innerHTML = `${n > 1 ? `auto in ${k.a}<br>` : ''}apre ${k.o}${k.w === 2 ? "<br>esce l'auto" : ''}<b>${f[0]}/${f[1]}</b>`;
  });
  $$('span', q).forEach(e => e.style.opacity = n > 1 ? 0 : 1);
  $('#conTxt').innerHTML = [`Hai scelto la porta 1. Il quadrato intero vale 1, e ogni pezzo è grande quanto la sua probabilità.${modoC ? '' : ' In due pezzi il conduttore scopre l\'auto.'}`,
    'Il conduttore apre la 3 e c\'è una capra. Tutto quello che non è compatibile con questa notizia sparisce.',
    'I pezzi rimasti ora sono tutto quello che può essere successo. Li ingrandiamo, senza cambiare le proporzioni, finché riempiono di nuovo il quadrato.',
    'È quello che fa la formula: dividere per la probabilità della notizia ricevuta.'][n];
  $('#conEq').innerHTML = modoC ? `P(auto in 2 | apre 3) = ${F('1/3', '1/6 + 1/3')} <span class="nw">= ${F(2, 3)}</span>` : `P(auto in 2 | apre 3, capra) = ${F('1/6', '1/6 + 1/6')} <span class="nw">= ${F(1, 2)}</span>`;
}
interruttore('#conModo', m => { modoC = m; disegnaCond(); });

/* ================= CAPITOLO: L'ERRORE DEL 50 E 50 ================= */
const ERR = ['Il conduttore ha aperto la 3. Chi ragiona così divide a metà tra le due porte rimaste. Che cosa sta dimenticando?', 'Torniamo a prima che il conduttore apra. La tua porta vale 1/3, le altre due insieme 2/3.', 'Il conduttore apre la 3. La tua resta a 1/3, e i 2/3 finiscono tutti sulla porta 2.', "Domanda per voi: il conduttore poteva aprire la porta 1? E quella con l'auto?"];
let errPrima = -1;
function disegnaErrore() {
  const n = passi.errore, aperta = n !== 1; $('#errTxt').textContent = ERR[n];
  if (errPrima < 0 || (errPrima !== 1) !== aperta) { studio.reset3(); studio.conduttore(false); if (aperta) studio.apri(2, 'capra'); }
  studio.mia(0); errPrima = n;
  studio.tubi([[{ p: 1 / 2, t: '1/2' }, { p: 1 / 2, t: '1/2' }, { p: 0, t: '' }], [{ p: 1 / 3, t: '1/3' }, { p: 1 / 3, t: '1/3' }, { p: 1 / 3, t: '1/3' }], [{ p: 1 / 3, t: '1/3' }, { p: 2 / 3, t: '2/3' }, { p: 0, t: '0' }]][Math.min(2, n)]);
}

/* ================= CAPITOLO: LABORATORIO N E k ================= */
function disegnaLab() {
  const N = +$('#labN').value; $('#labK').max = N - 2; const k = +$('#labK').value, t = teoria(N, k, true), d = N > 30 ? 2 : 1, altre = N - k - 1;
  $('#labNv').textContent = N; $('#labKv').textContent = k;
  $('#labP').innerHTML = Array.from({ length: N }, (_, i) => `<i style="--c:${!i ? 'var(--resta)' : i <= altre ? 'var(--cambia)' : 'var(--vuoto)'}" title="${!i ? 'la tua' : i <= altre ? 'ancora chiusa' : 'aperta dal conduttore'}"></i>`).join('');
  $('#lab1').innerHTML = `P(resta) = ${F(1, 'N')} = ${F(1, N)} <span class="nw">= ${pct(t[0], d)}</span><small>${Q('resta')}La tua porta era una su N, e il conduttore non può toccarla.</small>`;
  $('#lab2').innerHTML = `P(auto tra le altre) = ${F('N − 1', 'N')} = ${F(N - 1, N)}<small>Il conduttore ne apre k senza auto: ${Q('cambia')}ne restano chiuse N − 1 − k = ${altre}.</small>`;
  $('#lab3').innerHTML = `P(cambia) = ${F('N − 1', 'N')} · ${F(1, 'N − 1 − k')} = ${F(N - 1, N)} · ${F(1, altre)} <span class="nw">= ${pct(t[1], d)}</span><small>Cambiando devi sceglierne una sola tra quelle rimaste.</small>`;
  const K = Array.from({ length: N - 2 }, (_, i) => i + 1), m = N - 2, tac = [...new Set([1, Math.round((m + 1) / 2), m])];
  grafico($('#labG'), { serie: [{ nome: 'Resta', c: 'resta', punti: K.map(q => [q, teoria(N, q, true)[0]]) }, { nome: 'Cambia', c: 'cambia', punti: K.map(q => [q, teoria(N, q, true)[1]]) }], x0: 1, x1: m, tacche: tac, segno: k, dica: x => `N = ${N}, k = ${x}` });
}
$('#labN').oninput = $('#labK').oninput = disegnaLab;
$$('[data-lab]').forEach(b => b.onclick = () => { const [N, k] = b.dataset.lab.split(','); $('#labN').value = N; $('#labK').max = N - 2; $('#labK').value = k; disegnaLab(); });

/* ================= CAPITOLI: A CASO (tabella), STORIA, QUIZ ================= */
$('#sei').innerHTML = [[1, 2], [1, 3], [2, 2], [2, 3], [3, 2], [3, 3]].map(([a, b]) => `<tr class="${a === b ? 'x' : ''}"><td>${a}</td><td>${b}</td><td>${a === b ? 'auto' : 'capra'}</td><td>${a === b ? 'scartato' : a === 1 ? 'resti' : 'cambi'}</td></tr>`).join('');
$('#casoEq').innerHTML = `P(cambiando | capra) = ${F(2, 4)} = ${F(1, 2)}<small>Hai scelto la 1. I sei casi valgono 1/6 ciascuno, due sono scartati.</small>`;
$('#buste').innerHTML = Array.from({ length: 100 }, (_, i) => `<svg viewBox="0 0 30 21" aria-hidden="true"><rect x=".8" y=".8" width="28.4" height="19.4" rx="2" fill="${i < 10 ? '#c4913a' : '#21151c'}" stroke="#c4913a" stroke-width="1.2"/><path d="M1.5 2.5L15 12 28.5 2.5" fill="none" stroke="${i < 10 ? '#120b11' : '#c4913a'}" stroke-width="1.2"/></svg>`).join('');

const DOMANDE = [
  { d: 'Tre porte, il conduttore sa. Tu cambi sempre. In quali partite perdi?', o: ["Solo in quelle in cui avevi scelto subito l'auto", 'In quelle in cui il conduttore apre la porta 3', 'In una partita su due'], g: 0, p: "Se all'inizio hai una capra, cambiando finisci per forza sull'auto. Perdi solo se avevi l'auto, cioè 1 volta su 3." },
  { d: 'Il conduttore apre a caso ed esce una capra. Che cosa conviene?', o: ['Cambiare: 66,7%', 'È indifferente: 50% e 50%', 'Restare: 66,7%'], g: 1, p: "Dei sei casi possibili due si scartano perché esce l'auto. Nei quattro rimasti vinci due volte restando e due cambiando." },
  { d: 'Quattro porte, il conduttore sa e ne apre una. Con che probabilità vinci cambiando?', o: ['3/4', '1/3', '3/8'], g: 2, p: "Le altre tre porte valgono insieme 3/4. Una viene aperta, ne restano due: 3/4 · 1/2 = 3/8." },
  { d: 'Cento porte, il conduttore sa ma ne apre solo una. Conviene cambiare?', o: ['Sì, ma di pochissimo', 'No, è identico', 'Sì, vinci nel 99% dei casi'], g: 0, p: 'Restando hai 1%, cambiando circa 1,01%. Il 99% arriva solo se ne apre 98.' },
  { d: 'Perché la simulazione usa migliaia di partite e non dieci?', o: ["Per dare più fortuna a chi cambia", 'Perché con tante prove la frequenza si avvicina alla probabilità', 'Perché con dieci partite il programma non funziona'], g: 1, p: 'Con poche partite il caso pesa molto. È la legge dei grandi numeri, e si vede nel grafico della simulazione.' }
];
let qi = 0, qp = 0;
function disegnaQuiz() {
  const b = $('#quizB');
  if (qi >= DOMANDE.length) { b.innerHTML = `<h2>${qp} risposte giuste su ${DOMANDE.length}</h2><p>${qp === DOMANDE.length ? 'Nessun errore: potreste condurre voi.' : 'Tornate al capitolo della domanda sbagliata e riprovate.'}</p><p><button class="btn">Ricomincia il quiz</button></p>`; $('.btn', b).onclick = () => { qi = qp = 0; disegnaQuiz(); }; return; }
  const D = DOMANDE[qi]; b.innerHTML = `<p class="nota">Domanda ${qi + 1} di ${DOMANDE.length}</p><h2>${D.d}</h2><div class="opz">${D.o.map(t => `<button>${t}</button>`).join('')}</div><p aria-live="polite" class="spiega"></p>`;
  $$('.opz button', b).forEach((x, i) => x.onclick = () => {
    $$('.opz button', b).forEach((y, j) => { y.disabled = true; if (j === D.g) { y.className = 'ok'; y.textContent = 'Giusta: ' + D.o[j]; } else if (j === i) { y.className = 'no'; y.textContent = 'Sbagliata: ' + D.o[j]; } });
    if (i === D.g) { qp++; suona.vinto(); } else suona.perso();
    $('.spiega', b).innerHTML = `${D.p}<br><br><button class="btn">${qi + 1 < DOMANDE.length ? 'Prossima domanda' : 'Vedi il risultato'}</button>`; $('.spiega .btn', b).onclick = () => { qi++; disegnaQuiz(); };
  });
}

/* ================= CAPITOLO: IL PROGRAMMA IN C, RIGA PER RIGA ================= */
function creaCodice() {
  const righe = MONTY_C.replace(/\n$/, '').split('\n'), el = $('#codR'), foglio = $('#codF'), pulisci = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  /* colora commenti, stringhe, parole del C e nomi di funzione */
  let commento = false;
  const colora = r => {
    let h = '', i = 0; const span = (c, t) => `<span class="${c}">${pulisci(t)}</span>`;
    if (!commento && r.startsWith('#')) return span('d', r);
    while (i < r.length) {
      if (commento) { const f = r.indexOf('*/', i), e = f < 0 ? r.length : f + 2; h += span('c', r.slice(i, e)); commento = f < 0; i = e; continue; }
      if (r.startsWith('/*', i)) { commento = true; continue; }
      const m = /^("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|^([A-Za-z_]\w*)|^[^"'A-Za-z_/]+|^./.exec(r.slice(i)), t = m[0];
      h += m[1] ? span('s', t) : m[2] ? (/^(int|long|double|void|char|const|unsigned|if|else|for|while|do|return|continue)$/.test(t) ? span('k', t) : r[i + t.length] === '(' ? span('f', t) : pulisci(t)) : pulisci(t); i += t.length;
    }
    return h || ' ';
  };
  foglio.innerHTML = righe.map((r, i) => `<div data-r="${i}"><i>${i + 1}</i><span>${colora(r)}</span></div>`).join('');
  $('#codU').textContent = USCITA_C;
  const funzioni = righe.map((r, i) => [/^(?:int|void|double) (\w+)\(/.exec(r)?.[1], i]).filter(f => f[0]), inizio = Object.fromEntries(funzioni);
  $('#codVai').innerHTML = '<option value="0">Vai a...</option>' + funzioni.map(([n, i]) => `<option value="${i}">${n}()</option>`).join('');
  const porta = (i, liscio) => { const d = foglio.children[i]; foglio.scrollTo({ top: d.offsetTop - foglio.offsetTop - foglio.clientHeight * .38, behavior: liscio && !calmo ? 'smooth' : 'auto' }); };
  /* numero della riga che contiene un certo testo, cercata dall'inizio della funzione */
  const trova = (fun, testo) => { const i = righe.findIndex((r, j) => j >= inizio[fun] && r.includes(testo)); if (i < 0) throw new Error('riga non trovata in monty.c: ' + testo); return i; };

  let sa = 1, cambia = 1, passi = [], n = 0, prima = {}, corsa = false;
  /* gioca una partita come la giocherebbe partita(3, 1, sa, cambia) e annota ogni riga eseguita */
  function traccia() {
    const v = { N: 3, k: 1, sa, cambia }, P = [], N = 3, auto = rnd(N); let scelta = rnd(N), p, aperta = -1;
    const riga = (fun, testo, dico, mossa) => P.push({ r: trova(fun, testo), dico, v: { ...v }, mossa });
    v.porta_auto = auto; riga('partita', 'int porta_auto = casuale(N);', `Nasconde l'auto a caso: <code>porta_auto = ${auto}</code>. Nel programma si conta da 0, quindi è la porta ${auto + 1}.`);
    const prima0 = scelta; v.scelta = scelta; riga('partita', 'int scelta = casuale(N);', `Anche il giocatore sceglie a caso: <code>scelta = ${scelta}</code>, cioè la porta ${scelta + 1}.`, () => { suona.clic(); studio.mia(prima0); });
    riga('partita', 'apri_porte(aperta, N, k', 'Tocca al conduttore: il programma salta dentro la funzione <code>apri_porte</code>.');
    v.quante = 0; riga('apri_porte', 'while (quante < k)', 'Finora ha aperto 0 porte e ne deve aprire 1: si entra nel ciclo.');
    while (aperta < 0) {
      p = rnd(N); v.p = p; const q = p; riga('apri_porte', 'p = casuale(N);', `Pesca una porta: <code>p = ${p}</code>, la porta ${p + 1}. Ora controlla se si può aprire.`, () => studio.conduttore(!sa, q));
      if (p === scelta) { riga('apri_porte', 'if (p == scelta)', 'È la porta del giocatore, quella non si tocca. <code>continue</code>: si torna a pescare.'); continue; }
      if (sa && p === auto) { riga('apri_porte', 'if (sa && p == porta_auto)', "Qui c'è l'auto e il conduttore lo sa. <code>continue</code>: si torna a pescare. Questa riga fa la differenza tra 2/3 e 1/2."); continue; }
      aperta = p; v.aperta = `{${[0, 1, 2].map(i => +(i === p)).join(',')}}`; const cosa = p === auto ? 'auto' : 'capra';
      riga('apri_porte', 'aperta[p] = 1;', sa ? `La porta ${p + 1} supera i controlli: si apre.` : `<code>sa</code> vale 0, quindi non controlla se c'è l'auto. Apre la porta ${p + 1}.`, () => { suona.porta(); studio.apri(q, cosa); });
    }
    if (aperta === auto) { delete v.p; delete v.quante; v.esito = 'ANNULLATA'; riga('partita', 'return ANNULLATA;', "Dietro la porta aperta c'era l'auto: la partita è annullata e non entra nel conto.", () => suona.perso()); return P; }
    delete v.p; delete v.quante; riga('partita', 'if (aperta[porta_auto])', "La porta con l'auto è ancora chiusa: la partita è valida e si va avanti.");
    if (cambia) {
      riga('partita', 'if (cambia)', '<code>cambia</code> vale 1: si salta dentro <code>cambia_porta</code>.');
      for (;;) { p = rnd(N); v.p = p; riga('cambia_porta', 'p = casuale(N);', `Pesca <code>p = ${p}</code>, la porta ${p + 1}.`); const no = p === scelta || p === aperta; riga('cambia_porta', '} while (p == scelta', no ? `La porta ${p + 1} è ${p === scelta ? 'quella che aveva già' : 'già aperta'}: si pesca di nuovo.` : `La porta ${p + 1} è chiusa e non è la sua: va bene.`); if (!no) break; }
      scelta = p; delete v.p; v.scelta = scelta; const f = scelta; riga('partita', 'scelta = cambia_porta(', `Il giocatore passa alla porta ${f + 1}: <code>scelta = ${f}</code>.`, () => { suona.clic(); studio.mia(f); studio.conduttore(!sa); });
    } else riga('partita', 'if (cambia)', '<code>cambia</code> vale 0: il giocatore tiene la sua porta.', () => studio.conduttore(!sa));
    const w = scelta === auto, f = scelta; v.esito = +w;
    riga('partita', 'return scelta == porta_auto;', w ? "I due numeri sono uguali: restituisce 1. Partita vinta!" : `I due numeri sono diversi: restituisce 0. L'auto era dietro la ${auto + 1}.`, () => { studio.apri(f, w ? 'auto' : 'capra', w); if (!w) studio.apri(auto, 'auto'); suona.porta(); w ? (studio.festa(), suona.vinto()) : suona.perso(); });
    return P;
  }
  const mostra = () => {
    const S = n ? passi[n - 1] : null; $$('.qui', foglio).forEach(d => d.classList.remove('qui'));
    $('.battuta', el).innerHTML = `<span>${S ? S.dico : 'Il programma gioca una partita: a ogni passo si accende la riga eseguita e qui vedi che cosa succede.'}</span>`;
    const v = S ? S.v : { N: 3, k: 1, sa, cambia }; $('.vars', el).innerHTML = Object.entries(v).map(([k, x]) => `<span class="${S && prima[k] !== x ? 'nuova' : ''}">${k} = ${x}</span>`).join(''); prima = v;
    if (S) { foglio.children[S.r].classList.add('qui'); porta(S.r, true); } $('#codUna').disabled = $('#codTutto').disabled = n >= passi.length; $('#codTutto').textContent = corsa ? 'Ferma' : 'Esegui tutto';
  };
  const una = () => { if (n >= passi.length) return; const S = passi[n++]; S.mossa?.(); mostra(); };
  const tutto = () => { if (!corsa) return; una(); if (n >= passi.length) { corsa = false; mostra(); } else dopo(1500, tutto); };
  const nuova = () => { turno++; corsa = false; n = 0; passi = traccia(); studio.reset3(); studio.conduttore(!sa); prima = {}; mostra(); porta(inizio.partita, false); };
  $('#codUna').onclick = () => { corsa = false; una(); }; $('#codTutto').onclick = () => { corsa = !corsa; corsa ? tutto() : (turno++, mostra()); }; $('#codNuova').onclick = nuova;
  interruttore('#codSa', m => { sa = m; nuova(); }); interruttore('#codCambia', m => { cambia = m; nuova(); });
  interruttore('#codCosa', m => { foglio.hidden = !m; $('#codU').hidden = !!m; });
  $('#codVai').onchange = e => { if (foglio.hidden) $('#codCosa button').click(); $$('.fun', foglio).forEach(d => d.classList.remove('fun')); foglio.children[+e.target.value].classList.add('fun'); porta(+e.target.value, true); };
  $('#codCopia').onclick = async e => { const b = e.target; try { await navigator.clipboard.writeText(MONTY_C); b.textContent = 'Copiato'; } catch { getSelection().selectAllChildren(foglio); b.textContent = 'Selezionato: premi Ctrl+C'; } setTimeout(() => b.textContent = 'Copia', 2500); };
  return { entra: nuova, tocca() {} };
}

/* ================= NAVIGAZIONE ================= */
const CAP = [
  { id: 'sigla', n: 'Sigla', v: 'sigla', m: 0, q: ['Come presenti il gioco in due frasi?', 'Che cosa sa il conduttore che il giocatore non sa?'] },
  { id: 'gioco', n: 'Il gioco', v: 'tre', m: 0, q: ['Quali porte non può mai aprire il conduttore?', 'Perché una partita sola non dimostra niente?'] },
  { id: 'simulazione', n: 'Simulazione', v: 'sfondo', m: 1, q: ["Che differenza c'è tra frequenza e probabilità?", "Perché all'inizio le linee saltano e poi si calmano?"] },
  { id: 'albero', n: 'Albero', v: 'sfondo', m: 4, q: ['Perché lungo un ramo si moltiplica e tra rami diversi si somma?', "Perché il ramo \"auto in 2\" non si divide se il conduttore sa?"] },
  { id: 'condizionata', n: 'Condizionata', v: 'sfondo', m: 3, q: ['Che cosa significa la barra in P(A | B)?', 'Perché si divide per 1/2, cioè per P(apre 3)?'] },
  { id: 'errore', n: '50 e 50?', v: 'errore', m: 3, q: ['Perché due possibilità non sono sempre al 50%?', "Perché l'apertura non dà notizie sulla tua porta, ma ne dà sull'altra?"] },
  { id: 'cento', n: '100 porte', v: 'cento', m: 0, q: ["Quante probabilità avevi di prendere subito l'auto?", 'Come mai proprio quella porta è rimasta chiusa?'] },
  { id: 'laboratorio', n: 'N e k', v: 'sfondo', m: 4, q: ['Da dove viene N − 1 − k?', 'Perché cambiare conviene sempre, anche con k = 1?'] },
  { id: 'caso', n: 'A caso', v: 'caso', m: 4, q: ['Quali casi si scartano, e perché?', "Vedi la stessa capra: che cosa cambia rispetto a prima?"] },
  { id: 'storia', n: 'Storia', v: 'sfondo', m: 0, q: ['Chi era Monty Hall?', 'Perché tanti esperti hanno sbagliato?'] },
  { id: 'quiz', n: 'Quiz', v: 'sfondo', m: 0, q: ['Sai spiegare ogni risposta senza leggere?'] },
  { id: 'codice', n: 'Codice C', v: 'codice', m: 0, q: ['Che cosa fa continue dentro il while?', 'Perché quella riga con sa vale tutto il progetto?', 'Perché partita() può restituire tre valori diversi?'] }
];
let passi = Object.fromEntries(CAP.map(c => [c.id, 0])), qui = 0;
const partite = {};
$('nav').innerHTML = CAP.map(c => `<a href="#${c.id}">${c.n}</a>`).join('');
const vela = id => $$('[data-s]', $('#' + id)).forEach(e => e.classList.toggle('hid', +e.dataset.s > passi[id]));

function inquadra() {
  const c = CAP[qui], r = $('.regia', $('#' + c.id)), l = $('.lato', $('#' + c.id)), largo = innerWidth > 900, lato = l && largo && (c.id === 'codice' || passi[c.id] > 0);
  if (r) r.style.cssText = lato ? `align-self:flex-start;width:calc(100% - ${l.offsetWidth + 24}px)` : '';
  studio.vai(c.v, { x: lato ? l.offsetWidth + 20 : c.id === 'sigla' && largo ? -innerWidth * .44 : 0, y: l && !largo ? innerHeight * .5 : c.id === 'sigla' && !largo ? innerHeight * .4 : r ? r.offsetHeight + 60 - 48 : 0 });
}
function aggiorna() {
  const c = CAP[qui], n = passi[c.id], ultimo = qui === CAP.length - 1; vela(c.id);
  if (c.id === 'simulazione') disegnaSim(); if (c.id === 'condizionata') disegnaCond(); if (c.id === 'laboratorio') disegnaLab();
  if (c.id === 'caso') $$('#sei .x').forEach(r => r.classList.toggle('out', n > 1));
  inquadra(); if (c.id === 'errore') disegnaErrore();
  $('#prev').disabled = !qui && !n; $('#next').disabled = ultimo;
  $('#next').textContent = n < c.m ? (c.id === 'simulazione' ? 'Mostra il valore calcolato' : 'Prossimo passo') : ultimo ? 'Fine' : 'Vai a: ' + CAP[qui + 1].n;
  $('#dove').textContent = c.m ? `Passo ${n} di ${c.m}` : '';
}
function vai(i) {
  qui = i; turno++; errPrima = -1; const c = CAP[i];
  CAP.forEach((x, j) => $('#' + x.id).hidden = j !== i); $('main').scrollTop = 0;
  $$('nav a').forEach((a, j) => j === i ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')); $$('nav a')[i].scrollIntoView({ block: 'nearest', inline: 'center' });
  if (c.id === 'sigla') studio.reset3();
  aggiorna(); if (c.id === 'sigla') studio.conduttore(false); partite[c.id]?.entra(); if (partite[c.id]) inquadra();
  if (c.id === 'albero') { fermaAlbero(); eqAlbero(); disegnaAlbero(); } if (c.id === 'quiz') disegnaQuiz();
  $('#noteL').innerHTML = c.q.map(t => `<li>${t}</li>`).join('');
}
const daHash = () => vai(Math.max(0, CAP.findIndex(c => c.id === location.hash.slice(1))));
const passa = i => { if (location.hash === '#' + CAP[i].id) vai(i); else location.hash = CAP[i].id; };
const avanti = () => { const c = CAP[qui]; if (passi[c.id] < c.m) { passi[c.id]++; aggiorna(); } else if (qui < CAP.length - 1) passa(qui + 1); };
const indietro = () => { const c = CAP[qui]; if (passi[c.id] > 0) { passi[c.id]--; aggiorna(); } else if (qui) passa(qui - 1); };
$('#next').onclick = avanti; $('#prev').onclick = indietro; $('#entra').onclick = () => passa(1);

$('#bVoce').onclick = e => { voce = !voce; e.target.textContent = voce ? 'Suoni sì' : 'Suoni no'; e.target.setAttribute('aria-pressed', voce); };
$('#bNote').onclick = e => { const n = $('#note'); n.hidden = !n.hidden; e.target.setAttribute('aria-pressed', !n.hidden); };
$('#bPieno').onclick = () => { try { (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())?.catch(() => {}); } catch { /* il browser non lo permette */ } };
let sec = 0, orol = 0; const ora = () => $('#orol').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
$('#orolB').onclick = e => { if (orol) { clearInterval(orol); orol = 0; e.target.textContent = 'Avvia'; } else { orol = setInterval(() => { sec++; ora(); }, 1000); e.target.textContent = 'Ferma'; } };
$('#orolZ').onclick = () => { sec = 0; ora(); };

addEventListener('keydown', e => {
  if (/INPUT|SELECT/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); avanti(); } if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); indietro(); }
});
const scenaSotto = e => e.target.matches?.('section.scena, main') ? studio.sotto(e.clientX, e.clientY) : -1;
$('main').addEventListener('click', e => { const i = scenaSotto(e); if (i >= 0) partite[CAP[qui].id]?.tocca(i); });
let ultimoSopra = -1;
$('main').addEventListener('pointermove', e => { if (!partite[CAP[qui].id] || e.pointerType === 'touch') return; const i = scenaSotto(e); if (i !== ultimoSopra) { ultimoSopra = i; studio.sopra(i); $('main').style.cursor = i >= 0 ? 'pointer' : ''; } });
let rit = 0;
addEventListener('resize', () => { clearTimeout(rit); rit = setTimeout(() => { const id = CAP[qui].id; if (id === 'albero') { fermaAlbero(); disegnaAlbero(); } if (id === 'simulazione') disegnaSim(); if (id === 'laboratorio') disegnaLab(); inquadra(); }, 120); });

/* ================= AVVIO ================= */
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ passi, punti, voti, S, sim: [$('#simN').value, $('#simK').value, $('#simSa').value], lab: [$('#labN').value, $('#labK').value], qi, qp, sec }));
async function avvia(d) {
  if (d?.passi) { Object.assign(passi, d.passi); Object.assign(punti, d.punti); d.voti.forEach((v, i) => voti[i] = v); S = d.S; $('#simK').max = 98; ['simN', 'simK', 'simSa'].forEach((i, j) => $('#' + i).value = d.sim[j]); $('#labN').value = d.lab[0]; $('#labK').max = 98; $('#labK').value = d.lab[1]; qi = d.qi; qp = d.qp; sec = d.sec; ora(); }
  try { await Promise.race([document.fonts.load('60px Limelight'), new Promise(r => setTimeout(r, 1500))]); } catch { /* si usa il carattere di riserva */ }
  try { studio = creaStudio($('#tela')); } catch (e) { console.warn('3D non disponibile, uso la versione piatta:', e.message); studio = creaPiano(); }
  $$('[data-gioco]').forEach(el => partite[el.dataset.gioco === 'sa' ? 'gioco' : 'caso'] = creaPartita(el)); partite.cento = creaCento($('#centoR')); partite.codice = creaCodice();
  addEventListener('hashchange', daHash); daHash();
  new ResizeObserver(() => { if (CAP[qui].id === 'albero') disegnaAlbero(); }).observe($('#albS'));
}
hot?.ready ? hot.ready(avvia) : avvia({});
}
