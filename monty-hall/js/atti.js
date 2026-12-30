/*
 * Gli atti: che cosa succede in ogni parte della pagina.
 */
import { rnd, apriPorte, altraPorta, partita, teoria } from './regole.js';
import { anima, curve, ferma, mischia, rampa, taglia, calmo } from './moto.js';

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const pct = (x, d = 1) => (100 * x).toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d }) + '%';
const num = n => n.toLocaleString('it-IT');
const Q = c => `<span class="q" style="--c:var(--${c})"></span>`;
const F = (a, b) => `<span class="fr" role="img" aria-label="${a} fratto ${b}"><i>${a}</i><i>${b}</i></span>`;
const FREDDO = [.42, .62, 1], CALDO = [1, .62, .28];
const POSTI = [-5.9, -2.05, 2.05, 5.9], FONDO = -2.05;   // dove si ferma il conduttore: accanto alle lesene, mai davanti a una porta
const INIZIO = [-2.05, -.9, .12];                  // da dove parla: fra la porta 1 e la 2

export function creaAtti({ TE, AT, SU, RE }) {
  /* TE teatro e AT attori mancano nella versione senza 3D: i comandi funzionano lo stesso */
  let turno = 0;
  const dopo = (ms, f) => { const t = turno; if (calmo) f(); else setTimeout(() => t === turno && f(), ms); };
  const tasti = (el, l) => { const r = $('.riga', el); r.innerHTML = ''; l.forEach(([t, f, v]) => { const b = document.createElement('button'); b.className = 'btn' + (v ? ' vuoto' : ''); b.textContent = t; b.onclick = f; r.append(b); }); };
  const pan = i => (i - 1) * .55;

  /* ================= il palco: porte, premi, conduttore ================= */
  let richiude = null;                             // conclude subito una chiusura delle porte ancora in corso
  const palco = {
    /* rimette tutto a posto: l'auto rientra, le porte si chiudono, il conduttore torna al suo posto. subito = senza farlo vedere */
    pulisci(bendato = false, subito = false) {
      turno++; ['porte', 'gesto', 'auto', 'fuoco'].forEach(ferma);
      if (!TE) return;
      richiude?.();
      const aperte = TE.porte.filter(p => p.ap > .01).map(p => [p.i, p.ap]), z0 = AT.auto.z, fuori = AT.auto.o.visible && z0 > -6, k0 = RE.fuoco.k;
      const finito = () => { richiude = null; [0, 1, 2].forEach(i => { TE.porta(i, 0); TE.nicchia(i, 0, FREDDO); }); TE.F.nicchia.intensity = 0; AT.via(); };
      [0, 1, 2].forEach(i => { TE.filo(i, 0); TE.numero(i, .55); });
      AT.host.benda(bendato);
      if (subito || calmo) { finito(); RE.fuoco.k = 0; AT.host.metti(...INIZIO); return; }
      if (k0) anima(.9, t => { RE.fuoco.k = mischia(k0, 0, t); }, { gruppo: 'fuoco' });
      if (aperte.length) {
        const attesa = fuori ? .85 : 0; richiude = finito;
        if (fuori) anima(1, t => AT.auto.muovi(mischia(z0, -6.5, t)), { gruppo: 'auto' });
        SU.suona('scorre', { v: .6, passo: 1.3, ritardo: attesa }); SU.suona('scorre_fine', { v: .5, ritardo: attesa + .85 });
        anima(.95, t => aperte.forEach(([i, a]) => TE.porta(i, mischia(a, 0, t))), { ritardo: attesa, gruppo: 'porte', dopo: finito });
      } else finito();
      AT.host.vai(INIZIO[0], INIZIO[1], null, INIZIO[2]);
    },
    /* si va via a meta' partita: niente azioni in ritardo e la telecamera torna libera */
    lascia() { turno++; SU.giro('tensione', 0, 1); ferma('fuoco'); const k0 = RE.fuoco.k; if (k0) anima(.7, t => { RE.fuoco.k = mischia(k0, 0, t); }, { gruppo: 'fuoco' }); },
    scegli(i) { if (!TE) return; [0, 1, 2].forEach(j => { const da = TE.porte[j].filo, a = j === i ? 1 : 0; anima(.35, t => { TE.filo(j, mischia(da, a, t)); TE.numero(j, mischia(TE.porte[j].num, j === i ? 1 : .4, t)); }, { gruppo: 'porte' }); }); },
    /* il conduttore va accanto alla porta, dalla parte piu' vicina, e la indica */
    vaiA(i, poi) {
      if (!TE) return dopo(500, poi);
      const c = [POSTI[i], POSTI[i + 1]].sort((a, b) => Math.abs(a - AT.host.x) - Math.abs(b - AT.host.x))[0], t = turno;
      AT.host.vai(c, FONDO, () => { if (t !== turno) return; AT.host.gesto(c < TE.porte[i].x ? 'indica_destra' : 'indica_sinistra', .8); const pronto = () => richiude ? dopo(150, pronto) : poi(); dopo(550, pronto); });
    },
    guarda(i, k = 1, per = 0) {
      if (!TE || calmo) return; const x = TE.porte[i].x, a = RE.fuoco, k0 = a.k; Object.assign(a, { p: [x * .66, 1.5, 6.2], g: [x * .95, 1.05, -3.3], f: 29 });
      anima(1.5, t => { a.k = mischia(k0, k, t); }, { gruppo: 'fuoco' }); if (per) anima(1.6, t => { a.k = mischia(k, 0, t); }, { ritardo: per, gruppo: 'fuoco' });
    },
    apri(i, cosa, { esce = false, guarda = true } = {}) {
      SU.suona('scorre', { pan: pan(i), v: 1 }); SU.suona('scorre_fine', { pan: pan(i), ritardo: 1.25 });
      if (!TE) return;
      if (richiude) { ferma('porte'); richiude(); }
      const p = AT.premio(i, cosa), col = cosa === 'auto' ? CALDO : FREDDO;
      anima(1.45, t => TE.porta(i, t), { gruppo: 'porte', curva: curve.lunga }); anima(1.3, t => TE.nicchia(i, t, col), { gruppo: 'porte', ritardo: .1 });
      TE.numero(i, .15); if (guarda) palco.guarda(i, 1, esce ? 5.2 : 2.6);
      if (cosa === 'capra') { dopo(900, () => { p.bela?.(); SU.suona(['capra1', 'capra2', 'capra3', 'capra4'], { pan: pan(i), v: .9 }); }); return; }
      anima(.5, t => AT.auto.fari(t), { ritardo: .5, gruppo: 'auto' });
      if (!esce) return;
      SU.suona('avvio', { pan: pan(i), ritardo: .5 });
      anima(2.6, t => AT.auto.muovi(mischia(-6.5, -1.7, t)), { ritardo: 1.5, gruppo: 'auto', curva: t => t < .7 ? .5 * t * t / .35 / 1.0 * .7 : 1 - (1 - t) ** 2 / .09 * .3 });
      /* la telecamera gira di lato verso il centro del palco; per la porta 2, dalla parte opposta al conduttore. Sui telefoni resta davanti. */
      const a = RE.fuoco, x = TE.porte[i].x, s = Math.abs(x) > 1 ? -Math.sign(x) : AT.host.x > 0 ? -1 : 1, alto = innerWidth < innerHeight;
      const P0 = [x * .66, 1.5, 6.2], G0 = [x * .95, 1.05, -3.3], P1 = alto ? [x * .8, 1.5, 6.4] : [x + s * 4, 1.1, 2.6], G1 = alto ? [x, .95, -1.6] : [x + s * .3, .75, -1.6];
      anima(2.4, t => { a.p = P0.map((v, j) => mischia(v, P1[j], t)); a.g = G0.map((v, j) => mischia(v, G1[j], t)); a.f = mischia(29, 40, t); }, { ritardo: 1.6, gruppo: 'fuoco' });
      SU.suona('clacson', { pan: pan(i), ritardo: 4, v: .5 });
    }
  };

  /* ================= partita con tre porte (gioco e conduttore a caso) ================= */
  function gioco(el, sa) {
    el.innerHTML = '<h2 aria-live="polite"></h2><div class="riga"></div><p class="conta"></p>';
    const P = { g: [0, 0], v: [0, 0], x: 0 }, dico = t => { $('h2', el).textContent = t; };
    let G = { fase: 'fine' };
    const conta = () => { $('.conta', el).innerHTML = P.g[0] + P.g[1] + P.x ? ['Restando', 'Cambiando'].map((t, i) => `<span>${Q(i ? 'cambia' : 'resta')}${t}: <b>${P.v[i]}</b> su <b>${P.g[i]}</b></span>`).join('') + (P.x ? `<span>Non valide: <b>${P.x}</b></span>` : '') : ''; };
    const fine = () => { G.fase = 'fine'; tasti(el, [['Nuova partita', () => nuova()]]); };
    function nuova() {
      palco.pulisci(!sa); G = { auto: rnd(3), fase: 'scegli' }; conta();
      dico(sa ? "Dietro una porta c'è l'auto. Quale scegli?" : "Stavolta sono bendato: non so dov'è l'auto. Quale scegli?");
      tasti(el, [0, 1, 2].map(i => ['Porta ' + (i + 1), () => scegli(i)]));
    }
    function scegli(i) {
      if (G.fase !== 'scegli') return;
      G.fase = 'attesa'; G.s = i; G.a = apriPorte(3, 1, G.auto, i, sa)[0]; tasti(el, []);
      SU.suona('scelta', { pan: pan(i) }); palco.scegli(i); SU.giro('tensione', .7, 2, 'musica');
      dico(sa ? `Hai scelto la ${i + 1}. Io apro la ${G.a + 1}…` : `Hai scelto la ${i + 1}. Io, a caso, apro la ${G.a + 1}…`);
      palco.vaiA(G.a, () => {
        const salta = G.a === G.auto; palco.apri(G.a, salta ? 'auto' : 'capra');
        dopo(1500, () => {
          if (salta) { P.x++; conta(); dico(`C'era l'auto dietro la ${G.a + 1}: la partita non vale.`); SU.suona('delusione'); SU.giro('tensione', 0, 1); return fine(); }
          SU.suona('sorpresa', { v: .6 }); G.fase = 'decidi'; const o = 3 - i - G.a;
          dico(`Una capra. Resti sulla ${i + 1} o cambi con la ${o + 1}?`); tasti(el, [[`Resto sulla ${i + 1}`, () => chiudi(i), 1], [`Cambio con la ${o + 1}`, () => chiudi(o)]]);
        });
      });
    }
    function chiudi(f) {
      if (G.fase !== 'decidi') return;
      G.fase = 'attesa'; const c = +(f !== G.s), w = f === G.auto; tasti(el, []); SU.suona('leva'); palco.scegli(f); dico('Vediamo…');
      SU.suona('rullo', { v: .8, dura: 1.2 }); SU.suona('rullo_fine', { v: .9, ritardo: 1.16 }); AT?.host.gesto('presenta', .4);
      dopo(1500, () => {
        SU.giro('tensione', 0, .6); palco.apri(f, w ? 'auto' : 'capra', { esce: w });
        dopo(w ? 1700 : 1500, () => {
          P.g[c]++; P.v[c] += w; conta(); fine();
          if (w) { SU.suona('vinto'); SU.suona('applauso', { ritardo: .5 }); dico(c ? "Hai cambiato e hai vinto l'auto!" : "Sei rimasto e hai vinto l'auto!"); AT?.host.gesto('inchino'); }
          else { SU.suona('perso'); SU.suona('delusione', { v: .7, ritardo: .2 }); dico(`Una capra. L'auto era dietro la ${G.auto + 1}.`); dopo(1700, () => palco.apri(G.auto, 'auto', { guarda: false })); }
        });
      });
    }
    return { entra: nuova, esci() { palco.lascia(); G.fase = 'fine'; }, tocca(i) { if (G.fase === 'scegli') scegli(i); else if (G.fase === 'decidi' && i !== G.a) chiudi(i); }, stato: () => ({ ...G, P }) };
  }

  /* ================= cento palchi ================= */
  function centoPalchi(el) {
    el.innerHTML = '<h2 aria-live="polite"></h2><div class="riga"></div><p class="conta"></p>';
    const dico = t => { $('h2', el).textContent = t; }, C = TE?.cento, panP = i => TE ? taglia(TE.mis.palchi[i].p[0] / 10, -.8, .8) : 0;
    let G = { fase: 'fine' };
    function nuova() {
      turno++; G = { auto: rnd(100), fase: 'scegli' }; C?.reset();
      dico('Cento palchi, una sola auto. Scegline uno.');
      const r = $('.riga', el); r.innerHTML = '<input type="number" min="1" max="100" value="37" aria-label="Numero del palco"><button class="btn">Questo</button>'; $('.conta', el).textContent = 'Clicca un palco oppure scrivi il numero';
      const via = () => scegli(taglia(Math.round(+$('input', r).value) || 1, 1, 100) - 1); $('button', r).onclick = via; $('input', r).onkeydown = e => { if (e.key === 'Enter') via(); };
    }
    function scegli(i) {
      if (G.fase !== 'scegli') return;
      G.fase = 'attesa'; G.s = i; const a = apriPorte(100, 98, G.auto, i, true), s = new Set(a); for (let j = 0; j < 100; j++) if (j !== i && !s.has(j)) G.o = j;
      SU.suona('scelta'); C?.segna(i, 'scelto'); tasti(el, []); $('.conta', el).textContent = ''; dico(`Il ${i + 1}. Io ne apro 98…`);
      a.sort((x, y) => x % 20 - y % 20 || x - y).forEach((j, n) => { const rit = .7 + n * .026; C?.apri(j, 'capra', rit); if (n % 3 === 0) SU.suona('tendina' + (1 + n % 8), { ritardo: rit, pan: panP(j), v: .5, passo: .9 + Math.random() * .25 }); });
      [.9, 1.7, 2.6].forEach((t, n) => SU.suona(['capra1', 'capra2', 'capra3', 'capra4'], { ritardo: t, v: .35, pan: n - 1 }));
      dopo(3900, () => { G.fase = 'decidi'; C?.segna(G.o, 'altro'); SU.suona('faro1'); dico(`98 capre. Tieni il ${i + 1} o passi al ${G.o + 1}?`); tasti(el, [[`Resto sul ${i + 1}`, () => chiudi(i), 1], [`Cambio con il ${G.o + 1}`, () => chiudi(G.o)]]); });
    }
    function chiudi(f) {
      if (G.fase !== 'decidi') return;
      G.fase = 'fine'; G.svelato = true; const w = f === G.auto, altro = G.auto === G.s ? G.o : G.s; C?.apri(G.auto, 'auto', .2, .9); C?.apri(altro, 'capra', .2, .9); SU.suona('tendina1', { ritardo: .2 });
      if (w) { SU.suona('vinto', { ritardo: .5 }); SU.suona('applauso', { ritardo: .9 }); } else SU.suona('perso', { ritardo: .5 });
      dico(w ? "Hai vinto l'auto!" : `Hai perso: l'auto era nel ${G.auto + 1}.`); tasti(el, [['Nuova partita', nuova]]);
      $('.conta', el).textContent = "All'inizio avevi 1 possibilità su 100. Le altre 99 sono finite tutte in un solo palco.";
    }
    return {
      entra: nuova, esci() { palco.lascia(); G.fase = 'fine'; }, stato: () => G,
      tocca(i) { if (G.fase === 'scegli') scegli(i); else if (G.fase === 'decidi' && (i === G.s || i === G.o)) chiudi(i); },
      /* scritte sopra i due palchi rimasti: prima i numeri, alla fine le probabilita' */
      scritte: () => G.s == null ? [] : [[G.s, G.svelato ? '1/100' : G.s + 1], G.fase === 'attesa' ? null : [G.o, G.svelato ? '99/100' : G.o + 1]]
    };
  }

  /* ================= simulazione ================= */
  const vuota = () => ({ v: [0, 0], n: 0, prox: 1, st: [[], []] });
  let S = vuota(), animS = 0, NK = [3, 1];
  function disegnaSim() {
    const t = teoria(...NK, true);
    $('#simC').innerHTML = ['Restando', 'Cambiando'].map((n, i) => `<div>${Q(i ? 'cambia' : 'resta')}${n}<b>${S.n ? pct(S.v[i] / S.n) : '–'}</b><small>calcolato: ${pct(t[i])}</small></div>`).join('');
    const g = $('#simG'), W = g.clientWidth, H = g.clientHeight; if (!W) return;
    const l = 52, r = 86, su = 10, b = 30, mx = Math.max(1000, S.n), X = v => l + (W - l - r) * Math.log(v) / Math.log(mx), Y = v => su + (H - su - b) * (1 - v);
    let h = [0, .5, 1].map(v => `<line x1="${l}" x2="${W - r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#4a3a2e"/><text x="${l - 10}" y="${Y(v) + 5}" text-anchor="end">${v * 100}%</text>`).join('');
    h += [1, 10, 100, 1000, 10000, 100000].filter(v => v <= mx).map(v => `<text x="${X(v)}" y="${H - 6}" text-anchor="middle">${num(v)}</text>`).join('');
    const y = [0, 1].map(i => S.n ? Y(S.v[i] / S.n) : Y(t[i])), d = y[0] - y[1], ly = Math.abs(d) < 20 ? [y[0] + (d >= 0 ? 10 - d / 2 : -10 - d / 2), y[1] + (d >= 0 ? -10 + d / 2 : 10 + d / 2)] : y;
    ['Resta', 'Cambia'].forEach((n, i) => {
      h += `<line x1="${l}" x2="${W - r}" y1="${Y(t[i])}" y2="${Y(t[i])}" stroke="#f4e9dc" stroke-opacity=".55" stroke-width="1.5" stroke-dasharray="5 6"/>`;
      if (S.st[i].length) h += `<polyline fill="none" stroke="var(--${i ? 'cambia' : 'resta'})" stroke-width="3" stroke-linejoin="round" points="${S.st[i].map(p => X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join(' ')}"/><circle cx="${X(S.n)}" cy="${y[i]}" r="6" fill="var(--${i ? 'cambia' : 'resta'})"/>`;
      h += `<text class="nome" x="${W - r + 14}" y="${Math.min(H - b - 2, ly[i] + 6)}">${n}</text>`;
    });
    g.innerHTML = h;
  }
  /* gioca q partite in circa due secondi e mezzo: parte piano, cosi' si vedono oscillare le prime */
  function gioca(q) {
    cancelAnimationFrame(animS);
    const t0 = performance.now(), durata = calmo ? 1 : 2500;
    let fatte = 0, scatto = 0;
    const giro = () => {
      const meta = Math.min(q, Math.max(fatte + 1, Math.round(q * taglia((performance.now() - t0) / durata) ** 2.4)));
      while (fatte < meta) {
        fatte++; S.n++;
        for (const c of [0, 1]) S.v[c] += partita(...NK, true, c);
        if (S.n >= S.prox || fatte === q) { for (const c of [0, 1]) S.st[c].push([S.n, S.v[c] / S.n]); S.prox = Math.max(S.n + 1, Math.round(S.n * 1.05)); }
      }
      if (scatto++ % 7 === 0) SU.suona('lampada' + (1 + scatto % 5), { v: .35, pan: Math.random() - .5 });
      disegnaSim(); if (fatte < q) animS = requestAnimationFrame(giro);
    };
    giro();
  }
  $('#sim1').onclick = () => gioca(1000); $('#sim2').onclick = () => gioca(100000);
  $$('#simN button').forEach(b => { b.onclick = () => { $$('#simN button').forEach(x => x.setAttribute('aria-pressed', x === b)); cancelAnimationFrame(animS); NK = [+b.dataset.n, +b.dataset.k]; S = vuota(); SU.suona('leva', { v: .5 }); gioca(1000); }; });

  /* ================= albero ================= */
  const RAMI = [{ p: '1/3', t: 'auto in 1', f: [{ a: 2, p: '1/2', r: '1/6', w: 0 }, { a: 3, p: '1/2', r: '1/6', w: 0 }] }, { p: '1/3', t: 'auto in 2', f: [{ a: 3, p: '1', r: '1/3', w: 1 }] }, { p: '1/3', t: 'auto in 3', f: [{ a: 2, p: '1', r: '1/3', w: 1 }] }];
  const ALB = ["L'auto può essere dietro ognuna delle tre porte.", "Il conduttore apre una capra. Se l'auto è dietro la tua ha due scelte, altrimenti una sola.", 'Lungo un ramo le probabilità si moltiplicano.',
    `Resti: ${F(1, 6)} + ${F(1, 6)} = ${F(1, 3)} &emsp; Cambi: ${F(1, 3)} + ${F(1, 3)} = ${F(2, 3)}`, `Con la probabilità condizionata: ha aperto la 3, contano solo i rami "apre 3".<br>P(auto in 2 | apre 3) = ${F('1/3', '1/6 + 1/3')} = ${F(2, 3)}`];
  function disegnaAlbero() {
    const s = $('#albS'), W = s.clientWidth, H = s.clientHeight; if (!W || !H) return;
    const st = W < 640, x = st ? [14, W * .28, W * .57, W * .74] : [W * .07, W * .33, W * .61, W * .77]; let j = 0, h = `<circle cx="${x[0]}" cy="${H / 2}" r="7" fill="#f4e9dc"/>`;
    RAMI.forEach((r, i) => {
      const ys = r.f.map(() => (j++ + .5) * H / 4), cy = ys.reduce((a, b) => a + b) / ys.length;
      h += `<g class="r0"><path d="M${x[0]} ${H / 2}C${(x[0] + x[1]) / 2} ${H / 2} ${(x[0] + x[1]) / 2} ${cy} ${x[1] - (st ? 6 : 14)} ${cy}"/><text class="p" text-anchor="middle" x="${mischia(x[0], x[1], .56)}" y="${mischia(H / 2, cy, .62) - 14}">1/3</text><text x="${x[1]}" y="${cy + 6}">${r.t}</text></g>`;
      const wt = st ? 74 : Math.min(118, W * .10);
      r.f.forEach((f, k) => { const y = ys[k], cl = f.a === 3 ? 't3' : 't2';
        h += `<g class="r1 ${cl}"><path d="M${x[1] + wt} ${cy}C${x[1] + wt + 40} ${cy} ${x[2] - 60} ${y} ${x[2] - 12} ${y}"/><text class="p" text-anchor="middle" x="${mischia(x[1] + wt, x[2], .5)}" y="${mischia(cy, y, .5) - 14}">${f.p}</text><text x="${x[2]}" y="${y + 6}">apre ${f.a}</text></g><g class="r2 ${cl}"><text class="p" x="${x[3]}" y="${y + 6}">${f.r}</text></g><g class="r3 ${cl}"><circle cx="${x[3] + (st ? 40 : 66)}" cy="${y}" r="7" fill="var(--${f.w ? 'cambia' : 'resta'})"/><text x="${x[3] + (st ? 52 : 84)}" y="${y + 6}">${st ? '' : 'vinci se '}${f.w ? 'cambi' : 'resti'}</text></g>`; });
    });
    s.innerHTML = h; albB = -1;
  }
  let albB = -1;
  function passoAlbero(n) {
    if (n === albB) return; const su = n > albB && albB >= 0; albB = n;
    for (let r = 0; r < 4; r++) $$('#albS .r' + r).forEach(e => e.classList.toggle('no', r > n)); $$('#albS .t2').forEach(e => e.classList.toggle('via', n >= 4));
    $('#albT').innerHTML = ALB[n]; if (su) SU.suona('lampada' + (1 + n), { v: .6 });
  }

  /* ================= 50 e 50? ================= */
  const CIN = ['Molti rispondono di sì.', 'Prima che si apra qualcosa: la tua vale 1/3, le altre due insieme 2/3.', 'Il conduttore apre la 3. La tua resta a 1/3.', "Il conduttore poteva aprire la tua porta? E quella con l'auto?"];
  const LAB = [['1/2', '1/2', ''], ['1/3', '1/3', '1/3'], ['1/3', '2/3', '0'], ['1/3', '2/3', '0']];
  let cinB = -1;
  function passoCinquanta(n) {
    if (n === cinB) return; cinB = n; $('#cinT').textContent = CIN[n];
    $$('#cinE b').forEach((b, i) => { b.textContent = LAB[n][i]; b.style.color = i ? 'var(--cambia)' : 'var(--resta)'; b.style.opacity = LAB[n][i] ? 1 : 0; });
    const apre = n !== 1;
    if (TE) { ['porte', 'gesto'].forEach(ferma); const da = TE.porte[2].ap, a = apre ? 1 : 0; if (apre && !AT.capre[0].o.visible) AT.premio(2, 'capra'); if (Math.abs(da - a) > .01) { if (n) SU.suona('scorre', { pan: .5, v: .7 }); anima(1.2, t => { TE.porta(2, mischia(da, a, t)); TE.nicchia(2, mischia(da, a, t), FREDDO); }, { gruppo: 'porte', curva: curve.lunga }); } TE.filo(0, 1, [.35, .55, 1]); TE.filo(1, n === 0 ? .5 : n === 1 ? .5 : 1, [1, .5, .12]); TE.filo(2, n === 1 ? .5 : 0, [1, .5, .12]); if (n === 2 && AT.host.x < 1) AT.host.vai(2.05, FONDO, () => AT.host.gesto('indica_destra', .6)); if (n === 1) AT.host.vai(-2.05, .1); }
  }
  const cinquanta = { entra() { palco.pulisci(false, true); cinB = -1; TE?.cifre(false); }, esci() { TE?.cifre(true); } };

  /* ================= il programma in C, riga per riga ================= */
  function codice() {
    const el = $('#gD'), fo = $('#codF'), righe = MONTY_C.replace(/\n$/, '').split('\n'), pul = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    el.innerHTML = '<div class="vars"></div><h2 aria-live="polite"></h2><div class="riga"></div><div class="chips"><button data-c="sa" aria-pressed="true">sa = 1</button><button data-c="cambia" aria-pressed="true">cambia = 1</button></div>';
    let commento = false;
    const colora = r => {
      let h = '', i = 0; const sp = (c, t) => `<span class="${c}">${pul(t)}</span>`; if (!commento && r.startsWith('#')) return sp('d', r);
      while (i < r.length) {
        if (commento) { const f = r.indexOf('*/', i), e = f < 0 ? r.length : f + 2; h += sp('c', r.slice(i, e)); commento = f < 0; i = e; continue; }
        if (r.startsWith('/*', i)) { commento = true; continue; }
        const m = /^("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|^([A-Za-z_]\w*)|^[^"'A-Za-z_/]+|^./.exec(r.slice(i)), t = m[0];
        h += m[1] ? sp('s', t) : m[2] ? (/^(int|long|double|void|char|const|unsigned|if|else|for|while|do|return|continue)$/.test(t) ? sp('k', t) : r[i + t.length] === '(' ? sp('f', t) : pul(t)) : pul(t); i += t.length;
      }
      return h || ' ';
    };
    fo.innerHTML = righe.map((r, i) => `<div data-r="${i}"><i>${i + 1}</i><span>${colora(r)}</span></div>`).join(''); $('#codU').textContent = USCITA_C;
    const inizio = {}; righe.forEach((r, i) => { const m = /^(?:int|void|double) (\w+)\(/.exec(r); if (m) inizio[m[1]] = i; });
    const trova = (fun, testo) => { const i = righe.findIndex((r, j) => j >= inizio[fun] && r.includes(testo)); if (i < 0) throw new Error('riga non trovata in monty.c: ' + testo); return i; };
    const porta = (i, lisc) => { const d = fo.children[i]; fo.scrollTo({ top: d.offsetTop - fo.offsetTop - fo.clientHeight * .4, behavior: lisc && !calmo ? 'smooth' : 'auto' }); };
    let sa = 1, cambia = 1, passi = [], n = 0, prima = {}, corsa = false;
    /* gioca una partita come la giocherebbe partita(3, 1, sa, cambia) e annota ogni riga eseguita */
    function traccia() {
      const v = { N: 3, k: 1 }, P = [], auto = rnd(3), s0 = rnd(3); let scelta = s0, p, aperta = -1;
      const riga = (fun, testo, dico, mossa) => P.push({ r: trova(fun, testo), dico, v: { ...v }, mossa });
      v.porta_auto = auto; riga('partita', 'int porta_auto = casuale(N);', `Nasconde l'auto a caso. Si conta da 0: <code>${auto}</code> è la porta ${auto + 1}.`);
      v.scelta = scelta; riga('partita', 'int scelta = casuale(N);', `Il giocatore sceglie a caso: <code>${scelta}</code>, la porta ${scelta + 1}.`, () => { SU.suona('scelta'); palco.scegli(s0); });
      riga('partita', 'apri_porte(aperta, N, k', 'Tocca al conduttore: si salta in <code>apri_porte</code>.');
      v.quante = 0; riga('apri_porte', 'while (quante < k)', 'Ne ha aperte 0 e deve aprirne 1.');
      while (aperta < 0) {
        p = rnd(3); v.p = p; riga('apri_porte', 'p = casuale(N);', `Pesca una porta: <code>${p}</code>, la ${p + 1}.`);
        if (p === scelta) { riga('apri_porte', 'if (p == scelta)', 'È quella del giocatore: <code>continue</code>, si ripesca.'); continue; }
        if (sa && p === auto) { riga('apri_porte', 'if (sa && p == porta_auto)', "Lì c'è l'auto, e lui lo sa: <code>continue</code>, si ripesca."); continue; }
        aperta = p; const q = p; riga('apri_porte', 'aperta[p] = 1;', sa ? `La ${p + 1} va bene: si apre.` : `<code>sa</code> vale 0: apre la ${p + 1} senza guardare.`, () => { palco.vaiA(q, () => {}); palco.apri(q, q === auto ? 'auto' : 'capra', { guarda: false }); });
      }
      delete v.p; delete v.quante;
      if (aperta === auto) { v.esito = 'ANNULLATA'; riga('partita', 'return ANNULLATA;', "È uscita l'auto: la partita non vale.", () => SU.suona('delusione')); return P; }
      riga('partita', 'if (aperta[porta_auto])', "L'auto è ancora nascosta: si va avanti.");
      if (cambia) {
        riga('partita', 'if (cambia)', '<code>cambia</code> vale 1: si salta in <code>cambia_porta</code>.');
        for (;;) { p = rnd(3); v.p = p; riga('cambia_porta', 'p = casuale(N);', `Pesca la ${p + 1}.`); const no = p === scelta || p === aperta; riga('cambia_porta', '} while (p == scelta', no ? 'È la sua o è aperta: si ripesca.' : 'È chiusa e non è la sua: va bene.'); if (!no) break; }
        scelta = p; delete v.p; v.scelta = scelta; const f = scelta; riga('partita', 'scelta = cambia_porta(', `Passa alla porta ${f + 1}.`, () => { SU.suona('leva'); palco.scegli(f); });
      } else riga('partita', 'if (cambia)', '<code>cambia</code> vale 0: tiene la sua porta.');
      const w = scelta === auto, f = scelta; v.esito = +w;
      riga('partita', 'return scelta == porta_auto;', w ? 'Sono uguali: restituisce 1. Vinta!' : `Sono diversi: restituisce 0. L'auto era dietro la ${auto + 1}.`, () => { palco.apri(f, w ? 'auto' : 'capra', { guarda: false }); if (!w) dopo(900, () => palco.apri(auto, 'auto', { guarda: false })); SU.suona(w ? 'vinto' : 'perso', { ritardo: .8 }); });
      return P;
    }
    const mostra = () => {
      const s = n ? passi[n - 1] : null; $$('.qui', fo).forEach(d => d.classList.remove('qui'));
      $('h2', el).innerHTML = `<span>${s ? s.dico : 'Il programma gioca una partita, una riga alla volta.'}</span>`;
      const v = s ? s.v : { N: 3, k: 1 }; $('.vars', el).innerHTML = Object.entries(v).map(([k, x]) => `<span class="${s && prima[k] !== x ? 'nuova' : ''}">${k} = ${x}</span>`).join(''); prima = v;
      if (s) { fo.children[s.r].classList.add('qui'); porta(s.r, true); SU.suona('tasto' + (1 + n % 8), { v: .5 }); }
      const fin = n >= passi.length; tasti(el, fin ? [['Nuova partita', () => nuova()]] : [['Riga dopo', () => { corsa = false; una(); }], [corsa ? 'Ferma' : 'Esegui tutto', () => { corsa = !corsa; if (corsa) tutto(); else mostra(); }, 1]]);
    };
    const una = () => { if (n >= passi.length) return; const s = passi[n++]; s.mossa?.(); mostra(); };
    const tutto = () => { if (!corsa) return; una(); if (n >= passi.length) { corsa = false; return; } dopo(1500, tutto); };
    function nuova(subito) { palco.pulisci(!sa, subito); corsa = false; n = 0; passi = traccia(); prima = {}; mostra(); porta(inizio.partita, false); }
    $$('.chips button', el).forEach(b => { b.onclick = () => { const v = b.dataset.c === 'sa' ? (sa = +!sa) : (cambia = +!cambia); b.textContent = `${b.dataset.c} = ${v}`; b.setAttribute('aria-pressed', !!v); nuova(); }; });
    $$('#codV button').forEach(b => { b.onclick = () => { const v = +b.dataset.v; $$('#codV button').forEach(x => x.setAttribute('aria-pressed', x === b)); fo.hidden = !v; $('#codU').hidden = !!v; }; });
    return { entra: () => nuova(true), esci() { corsa = false; palco.lascia(); } };
  }

  /* ---------- tabelle fisse ---------- */
  $$('.formula .fr').forEach(e => { const [a, b] = e.textContent.split('/'); e.outerHTML = F(a, b); });
  $('#tabN').innerHTML = [[3, 1], [10, 3], [100, 98]].map(([N, k]) => { const t = teoria(N, k, true); return `<tr><td>${N}</td><td>${k}</td><td>${pct(t[0])}</td><td>${pct(t[1])}</td></tr>`; }).join('');
  $('#sei').innerHTML = [[1, 2], [1, 3], [2, 2], [2, 3], [3, 2], [3, 3]].map(([a, b]) => { const x = a === b, w = a === 1 ? 'resta' : 'cambia'; return `<div class="${x ? 'x' : ''}" style="--c:var(--${x ? 'spento' : w})"><small>auto in ${a}<br>apre ${b}</small>${x ? 'auto' : a === 1 ? 'resti' : 'cambi'}</div>`; }).join('');

  const A = { gioco: gioco($('#gA'), true), caso: gioco($('#gB'), false), cento: centoPalchi($('#gC')), cinquanta, codice: codice() };
  new ResizeObserver(disegnaSim).observe($('#simG')); new ResizeObserver(() => { const n = Math.max(0, albB); disegnaAlbero(); passoAlbero(n); }).observe($('#albS'));
  disegnaSim();
  return { A, palco, passoAlbero, passoCinquanta, gioca, sim: () => S };
}
