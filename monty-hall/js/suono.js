/*
 * Il suono: registrazioni vere, tagliate in strisce (dati/suoni/*.mp3), con il riverbero di una sala da concerto.
 * I file si preparano mentre la pagina carica, ma si sente qualcosa solo dopo un clic: lo vogliono i browser.
 */
import { prendi, json } from './dati.js';

const HZ = 44100;

export function creaSuono() {
  let ac = null, tab = null, muto = true, uscita, effetti, fondi, musica, eco, pronto = null;
  const strisce = {}, sfasa = {}, giri = new Map(), attesa = [];
  /* un suono: t.f striscia, t.a inizio, t.d durata, t.liv volume giusto, t.giro si ripete, t.pre attacco che sta prima di a */
  const taglio = n => { const t = tab?.[n]; return t?.f && strisce[t.f] ? { ...t, a: t.a + sfasa[t.f], pre: t.pre || 0, liv: t.liv ?? 1 } : null; };

  function prepara() {
    const O = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (pronto || !O) return pronto || Promise.resolve();
    pronto = (async () => {
      const t = await json('suoni.json'), leggi = new O(2, 1, HZ);
      await Promise.all([...new Set(Object.values(t).filter(x => typeof x?.a === 'number').map(x => x.f))].map(async f => {
        const b = await leggi.decodeAudioData((await prendi(`suoni/${f}.mp3`)).slice(0));
        /* in testa a ogni striscia c'e' uno schiocco a 0,1 s: dice di quanto questo browser sposta l'audio */
        const x = b.getChannelData(0), fine = Math.floor(.24 * b.sampleRate);
        let m = 0, j = 0;
        for (let i = 0; i < fine; i++) if (Math.abs(x[i]) > m) { m = Math.abs(x[i]); j = i; }
        sfasa[f] = m > .05 ? j / b.sampleRate - .1 : 0; strisce[f] = b;
      }));
      tab = t;
    })().catch(e => console.warn('suoni non disponibili:', e.message));
    return pronto;
  }
  function nasce() {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return false;
    try { ac = new C({ sampleRate: HZ, latencyHint: 'interactive' }); } catch { ac = new C(); }
    const lim = ac.createDynamicsCompressor(); lim.threshold.value = -9; lim.ratio.value = 5; lim.attack.value = .004; lim.release.value = .22;
    uscita = ac.createGain(); uscita.gain.value = 0; uscita.connect(lim).connect(ac.destination);
    [effetti, fondi, musica] = [1, 1, 1].map(v => { const g = ac.createGain(); g.gain.value = v; g.connect(uscita); return g; });
    return true;
  }
  /* i muri della sala, in parallelo al suono asciutto */
  function stanza() {
    const t = taglio('ir_teatro'), s = t && strisce[t.f];
    if (eco || !s || s.sampleRate !== ac.sampleRate) return;
    const da = Math.max(0, Math.floor(t.a * s.sampleRate)), n = Math.floor(t.d * s.sampleRate), b = ac.createBuffer(s.numberOfChannels, n, s.sampleRate);
    for (let c = 0; c < s.numberOfChannels; c++) b.copyToChannel(s.getChannelData(c).subarray(da, da + n), c);
    eco = ac.createConvolver(); eco.buffer = b; eco.connect(uscita);
  }
  async function accendi() {
    if (!ac && !nasce()) return;
    ac.resume(); muto = false;
    uscita.gain.cancelScheduledValues(ac.currentTime); uscita.gain.setTargetAtTime(.9, ac.currentTime, .25);
    await prepara();
    stanza(); attesa.splice(0).forEach(f => f());
  }
  function zitto() { muto = true; if (ac) { uscita.gain.cancelScheduledValues(ac.currentTime); uscita.gain.setTargetAtTime(0, ac.currentTime, .12); } }

  /* v volume, pan -1..1, ritardo e dura in secondi, passo velocita', sala quanta stanza si aggiunge */
  function suona(n, { v = 1, pan = 0, ritardo = 0, passo = 1, sala = .16, dura = 0 } = {}) {
    if (Array.isArray(n)) n = n[Math.floor(Math.random() * n.length)];
    const t = !muto && ac && !document.hidden && taglio(n);
    if (!t) return null;
    const s = ac.createBufferSource(), g = ac.createGain(), da = ac.currentTime + ritardo;
    s.buffer = strisce[t.f]; s.playbackRate.value = passo; g.gain.value = v * t.liv; s.connect(g);
    let u = g;
    if (pan && ac.createStereoPanner) { u = ac.createStereoPanner(); u.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(u); }
    u.connect(effetti);
    if (sala && eco) { const e = ac.createGain(); e.gain.value = sala; u.connect(e).connect(eco); }
    if (dura) {                          // suono tenuto (il rullo): attacco, giro e stacco morbido
      s.loop = !!t.giro; s.loopStart = t.a; s.loopEnd = t.a + t.d; s.start(da, t.a - t.pre);
      g.gain.setValueAtTime(v * t.liv, da + dura); g.gain.setTargetAtTime(0, da + dura, .04); s.stop(da + dura + .3);
    } else s.start(da, t.a - t.pre, t.d + t.pre);
    return s;
  }
  /* suoni continui: giro('brusio', .5) accende o cambia volume, giro('brusio', 0) spegne piano */
  function giro(n, v, sfuma = 1.2, dove = 'fondi') {
    const c = giri.get(n) || {};
    c.v = v; giri.set(n, c);
    const parte = () => {
      const t = taglio(n);
      if (!t || c.s || c.v <= 0) return;
      const x = c.s = ac.createBufferSource(); c.g = ac.createGain(); c.liv = t.liv; c.g.gain.value = 0;
      x.buffer = strisce[t.f]; x.loop = true; x.loopStart = t.a; x.loopEnd = t.a + t.d;
      x.connect(c.g).connect(dove === 'musica' ? musica : fondi); x.start(0, t.a);
      c.g.gain.setTargetAtTime(c.v * c.liv, ac.currentTime, sfuma / 3);
    };
    if (!ac || !tab) { attesa.push(parte); return; }
    if (!c.s) return parte();
    c.g.gain.cancelScheduledValues(ac.currentTime); c.g.gain.setTargetAtTime(v * c.liv, ac.currentTime, sfuma / 3);
    if (v <= 0) { const s = c.s; c.s = null; s.stop(ac.currentTime + sfuma * 2); }
  }
  document.addEventListener('visibilitychange', () => { if (ac && !muto) uscita.gain.setTargetAtTime(document.hidden ? 0 : .9, ac.currentTime, .1); });
  return { prepara, accendi, zitto, suona, giro, get muto() { return muto; }, get ac() { return ac; }, get tab() { return tab; }, get sfasa() { return sfasa; } };
}
