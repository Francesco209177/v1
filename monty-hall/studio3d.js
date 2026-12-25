/*
 * Lo studio televisivo in 3D (Three.js).
 * Qui c'e' solo la scenografia: porte, conduttore, capre, auto, luci.
 * Le regole del gioco e le probabilita' stanno in gioco.js.
 */
function creaStudio(tela) {
  const T = THREE;
  const calmo = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const C = { rosso: 0xb5143f, prugna: 0x3a0c20, buio: 0x17050d, crema: 0xfff1dc, sole: 0xffc52e, acqua: 0x1fa3b3, acquaScura: 0x137683, blu: 0x2a5bd0, arancio: 0xe07a00 };

  const R = new T.WebGLRenderer({ canvas: tela, antialias: true, powerPreference: 'high-performance' });
  R.shadowMap.enabled = true;
  R.shadowMap.type = T.PCFSoftShadowMap;
  R.toneMapping = T.ACESFilmicToneMapping;
  R.toneMappingExposure = 1.12;
  const S = new T.Scene();
  S.background = new T.Color(C.buio);
  S.fog = new T.Fog(C.buio, 26, 60);
  const cam = new T.PerspectiveCamera(38, 1, .1, 120);

  /* ---------- piccoli aiuti ---------- */
  const mat = (color, o = {}) => new T.MeshStandardMaterial({ color, roughness: .55, ...o });
  const pezzo = (geo, m, x = 0, y = 0, z = 0, padre) => {
    const p = new T.Mesh(geo, m);
    p.position.set(x, y, z);
    p.castShadow = p.receiveShadow = true;
    if (padre) padre.add(p);
    return p;
  };
  const box = (w, h, d) => new T.BoxGeometry(w, h, d);
  const sfera = (r, n = 24) => new T.SphereGeometry(r, n, n);
  const cil = (a, b, h, n = 24) => new T.CylinderGeometry(a, b, h, n);
  const scritta = (w, h, disegna) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    disegna(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  const FONT = 'Unbounded,Impact,sans-serif';
  const testo = (s, px, colore, w = 256, h = 256) => scritta(w, h, g => {
    g.fillStyle = colore; g.font = `800 ${px}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(s, w / 2, h / 2 + px * .04);
  });

  /* ---------- animazioni: un elenco di passaggi con durata ---------- */
  let moti = [];
  const morbido = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  function anima(gruppo, durata, ritardo, passo, dopo) {
    if (calmo) { passo(1); dopo?.(); chiedi(); return; }
    moti.push({ gruppo, durata, t: -ritardo, passo, dopo });
    chiedi();
  }
  const ferma = gruppo => { moti = moti.filter(m => m.gruppo !== gruppo); };

  /* ---------- luci ---------- */
  S.add(new T.HemisphereLight(0xffe3e3, 0x3a1024, 1.15));
  const faro = (x, y, z, tx, ty, tz, colore, forza, angolo, ombra) => {
    const l = new T.SpotLight(colore, forza, 0, angolo, .55, 0);
    l.position.set(x, y, z); l.target.position.set(tx, ty, tz);
    if (ombra) { l.castShadow = true; l.shadow.mapSize.set(1024, 1024); l.shadow.bias = -.0006; l.shadow.normalBias = .03; l.shadow.camera.near = 4; l.shadow.camera.far = 34; }
    S.add(l, l.target);
    return l;
  };
  faro(-7, 13, 13, 0, 1.5, -1, 0xfff0d8, 2.5, .62, true);
  faro(9, 12, 10, 1, 1, -1, 0xffd0dc, 1.3, .6);
  const faroScelta = faro(0, 12, 6, 0, 1.5, -1, 0xffe49a, 0, .17);
  const cono = new T.Mesh(new T.ConeGeometry(2.1, 12, 40, 1, true), new T.MeshBasicMaterial({ color: 0xffe49a, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide }));
  cono.position.set(0, 6, .2);
  S.add(cono);

  /* ---------- sipario, pavimento, pedana ---------- */
  {
    const nx = 420, g = new T.PlaneGeometry(1, 1, nx, 1), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = (p.getX(i)) * 2.5, piega = Math.sin(a * 62) * .26 + Math.sin(a * 23) * .16, r = 17 + piega;
      p.setXYZ(i, Math.sin(a) * r, (p.getY(i) + .5) * 15, 7 - Math.cos(a) * r);
    }
    g.computeVertexNormals();
    pezzo(g, mat(C.rosso, { roughness: .78, side: T.DoubleSide }), 0, 0, 0, S).castShadow = false;
    const pav = scritta(1024, 1024, (x, w) => {
      x.fillStyle = '#3a0c20'; x.fillRect(0, 0, w, w);
      for (let i = 9; i > 0; i--) { x.beginPath(); x.arc(w / 2, w / 2, i * 56, 0, 7); x.fillStyle = i % 2 ? '#55122f' : '#420e25'; x.fill(); }
    });
    const f = pezzo(new T.PlaneGeometry(60, 60), new T.MeshStandardMaterial({ map: pav, roughness: .32, metalness: .25 }), 0, 0, 3, S);
    f.rotation.x = -Math.PI / 2;
  }
  const pedana = pezzo(cil(8.6, 8.9, .36, 80), mat(0x6e1838, { roughness: .28, metalness: .2 }), 0, .18, .6, S);
  pezzo(cil(8.62, 8.62, .05, 80), mat(C.sole, { roughness: .4 }), 0, .33, .6, S);
  const Y0 = .37;

  /* lampadine che si rincorrono, sulla pedana e attorno all'insegna */
  const posti = [];
  for (let i = 0; i <= 44; i++) { const a = -Math.PI * .5 + Math.PI * i / 44; posti.push([Math.sin(a) * 8.86, .17, .6 + Math.cos(a) * 8.86]); }
  const insegna = new T.Group();
  insegna.position.set(0, 7.15, -2.2);
  S.add(insegna);
  pezzo(box(9.4, 1.9, .4), mat(0x4a0a20), 0, 0, 0, insegna);
  pezzo(box(8.7, 1.3, .44), mat(0xb5143f), 0, 0, 0, insegna);
  {
    const p = new T.Mesh(new T.PlaneGeometry(8.6, 1.3), new T.MeshBasicMaterial({ map: testo('MONTY HALL', 148, '#ffe9b0', 1290, 196), transparent: true }));
    p.position.z = .235; insegna.add(p);
    pezzo(cil(.05, .05, 6), mat(0x222222), -3.4, 3.9, 0, insegna); pezzo(cil(.05, .05, 6), mat(0x222222), 3.4, 3.9, 0, insegna);
  }
  const N1 = posti.length;
  for (let i = 0; i < 26; i++) { const x = -4.5 + 9 * i / 25; posti.push([x, .82, .24], [x, -.82, .24]); }
  const lampada = new T.MeshBasicMaterial({ color: 0xffffff });
  const lamp = new T.InstancedMesh(sfera(.085, 10), lampada, N1), lampIn = new T.InstancedMesh(sfera(.075, 10), lampada, posti.length - N1);
  const M = new T.Matrix4(), acceso = new T.Color(0xfff0b8), spento = new T.Color(0x8a5410);
  posti.forEach((p, i) => { M.makeTranslation(...p); i < N1 ? lamp.setMatrixAt(i, M) : lampIn.setMatrixAt(i - N1, M); });
  S.add(lamp); insegna.add(lampIn);
  const rincorri = n => {
    for (let i = 0; i < N1; i++) lamp.setColorAt(i, (i + n) % 3 ? spento : acceso);
    for (let i = 0; i < posti.length - N1; i++) lampIn.setColorAt(i, ((i >> 1) + n) % 3 ? spento : acceso);
    lamp.instanceColor.needsUpdate = lampIn.instanceColor.needsUpdate = true;
  };
  rincorri(0);

  /* pubblico in primo piano */
  const pubblico = new T.InstancedMesh(new T.CapsuleGeometry(.34, .5, 6, 14), mat(0x12040a, { roughness: 1 }), 26);
  const teste = Array.from({ length: 26 }, (_, i) => [(i % 13 - 6) * 1.15 + (i > 12 ? .55 : 0), i > 12 ? -.05 : .1, i > 12 ? 11.4 : 10.4]);
  const siedi = t => { teste.forEach((p, i) => { M.makeTranslation(p[0], p[1] + (t ? Math.abs(Math.sin(t * 9 + i * 1.7)) * .28 : 0), p[2]); pubblico.setMatrixAt(i, M); }); pubblico.instanceMatrix.needsUpdate = true; };
  siedi(0);
  S.add(pubblico);

  /* ---------- personaggi ---------- */
  function faiCapra() {
    const g = new T.Group(), pelo = mat(0xf7efdf, { roughness: .9 }), ombra = mat(0xdccbad, { roughness: .9 }), corno = mat(0x8d6b43), nero = mat(0x24101a, { roughness: .3 }), rosa = mat(0xefb0ac);
    const corpo = pezzo(sfera(.62), pelo, 0, .98, -.45, g); corpo.scale.set(.86, .82, 1.25);
    for (const [x, z] of [[-.3, .05], [.3, .05], [-.3, -.95], [.3, -.95]]) { pezzo(cil(.1, .085, .62, 14), ombra, x, .42, z, g); pezzo(cil(.1, .11, .13, 14), nero, x, .07, z, g); }
    const coda = pezzo(new T.ConeGeometry(.1, .34, 12), ombra, 0, 1.38, -1.22, g); coda.rotation.x = -.7;
    const collo = pezzo(cil(.23, .34, .66, 18), pelo, 0, 1.38, .16, g); collo.rotation.x = .45;
    const t = new T.Group(); t.position.set(0, 1.76, .36); g.add(t);
    pezzo(sfera(.32), pelo, 0, .04, 0, t).scale.set(.92, 1, 1);
    const muso = pezzo(sfera(.24), pelo, 0, -.13, .26, t); muso.scale.set(.86, .8, 1.15);
    pezzo(sfera(.13), rosa, 0, -.12, .47, t).scale.set(1.05, .75, .6);
    for (const s of [-1, 1]) {
      const o = pezzo(sfera(.2), ombra, s * .42, .07, -.04, t); o.scale.set(1.25, .38, .6); o.rotation.z = -s * .22;
      pezzo(sfera(.085), mat(C.sole, { roughness: .3 }), s * .19, .09, .24, t);
      pezzo(box(.1, .034, .03), nero, s * .2, .09, .318, t);
      pezzo(sfera(.02, 8), nero, s * .05, -.1, .55, t);
      const c = pezzo(new T.TorusGeometry(.3, .06, 10, 20, 1.9), corno, s * .15, .26, -.26, t); c.rotation.set(0, Math.PI / 2 - s * .25, .3);
    }
    const barba = pezzo(new T.ConeGeometry(.1, .36, 12), ombra, 0, -.43, .3, t); barba.rotation.x = Math.PI;
    g.userData.testa = t;
    return g;
  }

  function faiAuto() {
    const g = new T.Group(), v = mat(C.sole, { roughness: .22, metalness: .35 }), vetro = mat(0x14303c, { roughness: .08, metalness: .6 }), nero = mat(0x15090f, { roughness: .8 }), cromo = mat(0xe9e4dd, { roughness: .2, metalness: .8 });
    const est = (punti, largo, m, smusso) => {
      const s = new T.Shape(); s.moveTo(...punti[0]); punti.slice(1).forEach(p => p.length === 2 ? s.lineTo(...p) : s.quadraticCurveTo(...p));
      const e = new T.ExtrudeGeometry(s, { depth: largo, bevelEnabled: true, bevelSize: smusso, bevelThickness: smusso, bevelSegments: 4, curveSegments: 14 });
      e.translate(0, 0, -largo / 2); e.rotateY(-Math.PI / 2);
      return pezzo(e, m, 0, 0, 0, g);
    };
    est([[-1.75, .32], [1.72, .32], [1.86, .36, 1.84, .58], [1.8, .8, 1.35, .84], [.75, .9], [-1.45, .92], [-1.86, .88, -1.84, .6], [-1.82, .34, -1.75, .32]], 1.5, v, .07);
    est([[-1.3, .92], [.8, .92], [.3, 1.36], [.18, 1.45, -.02, 1.45], [-.72, 1.45], [-.95, 1.45, -1.06, 1.33]], 1.24, vetro, .05);
    est([[-.86, 1.46], [.14, 1.46], [.04, 1.52], [-.76, 1.52]], 1.2, v, .04);
    for (const x of [-.8, .8]) for (const z of [-1.08, 1.12]) {
      const r = pezzo(cil(.36, .36, .26, 28), nero, x, .36, z, g); r.rotation.z = Math.PI / 2;
      const h = pezzo(cil(.2, .2, .28, 20), cromo, x, .36, z, g); h.rotation.z = Math.PI / 2;
    }
    const luce = new T.MeshBasicMaterial({ color: 0xfffbe6 });
    for (const x of [-.55, .55]) { const l = pezzo(cil(.15, .15, .08, 20), luce, x, .62, 1.9, g); l.rotation.x = Math.PI / 2; pezzo(box(.26, .1, .05), mat(0xd0213c), x, .66, -1.9, g); }
    pezzo(box(.62, .16, .06), nero, 0, .6, 1.89, g); pezzo(box(1.5, .1, .1), cromo, 0, .38, 1.9, g);
    const targa = new T.Mesh(new T.PlaneGeometry(.5, .16), new T.MeshBasicMaterial({ map: scritta(250, 80, (x, w, h) => { x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.fillStyle = '#2c0d1c'; x.font = `800 50px ${FONT}`; x.textAlign = 'center'; x.fillText('2 SU 3', w / 2, 58); }) }));
    targa.position.set(0, .42, 1.965); g.add(targa);
    return g;
  }

  const host = new T.Group();
  {
    const giacca = mat(C.crema, { roughness: .6 }), calz = mat(0x2a0a18), pelle = mat(0xf0b892, { roughness: .7 }), capelli = mat(0x4b2416, { roughness: .9 }), nero = mat(0x24101a, { roughness: .3 }), rosso = mat(0xd3214c);
    for (const s of [-1, 1]) { pezzo(new T.CapsuleGeometry(.15, .8, 6, 14), calz, s * .19, .62, 0, host); pezzo(sfera(.19), nero, s * .19, .1, .08, host).scale.set(.9, .55, 1.45); }
    const busto = pezzo(new T.CapsuleGeometry(.42, .55, 8, 24), giacca, 0, 1.62, 0, host); busto.scale.z = .72;
    pezzo(new T.ConeGeometry(.2, .55, 3), mat(0xffffff), 0, 1.78, .2, host).rotation.set(.12, Math.PI, Math.PI);
    pezzo(sfera(.055), rosso, 0, 2.06, .34, host);
    for (const s of [-1, 1]) { const p = pezzo(new T.ConeGeometry(.1, .2, 14), rosso, s * .12, 2.06, .33, host); p.rotation.z = s * Math.PI / 2; }
    const t = new T.Group(); t.position.y = 2.56; host.add(t);
    pezzo(cil(.13, .15, .25), pelle, 0, -.36, 0, t);
    pezzo(sfera(.38, 32), pelle, 0, 0, 0, t).scale.set(.92, 1.08, .92);
    const ch = pezzo(new T.SphereGeometry(.41, 32, 20, 0, Math.PI * 2, 0, Math.PI * .5), capelli, 0, .07, -.05, t); ch.rotation.x = -.38;
    const ciuffo = pezzo(sfera(.17), capelli, .1, .36, .2, t); ciuffo.scale.set(1.5, .7, .9);
    for (const s of [-1, 1]) { pezzo(sfera(.045, 12), nero, s * .13, .04, .335, t); pezzo(sfera(.08, 12), pelle, s * .35, -.01, 0, t); }
    pezzo(sfera(.06, 12), pelle, 0, -.06, .37, t);
    const sorriso = pezzo(new T.TorusGeometry(.12, .024, 8, 20, Math.PI), mat(0x8d2a34), 0, -.13, .315, t); sorriso.rotation.z = Math.PI;
    const benda = pezzo(new T.CylinderGeometry(.375, .375, .17, 32, 1, true), mat(0xd3214c, { side: T.DoubleSide }), 0, .04, 0, t); benda.visible = false;
    const braccio = s => {
      const b = new T.Group(); b.position.set(s * .44, 1.94, 0); host.add(b);
      pezzo(new T.CapsuleGeometry(.115, .62, 6, 14), giacca, 0, -.38, 0, b); pezzo(sfera(.12), pelle, 0, -.82, 0, b);
      return b;
    };
    const dx = braccio(1), sx = braccio(-1);
    dx.rotation.z = .16;
    sx.rotation.set(-1.5, 0, .55);
    const mic = pezzo(cil(.035, .045, .3, 12), nero, 0, -.86, .1, sx); mic.rotation.x = 1.4; pezzo(sfera(.075, 14), mat(0x777077, { metalness: .6, roughness: .35 }), 0, -.88, .27, sx);
    host.userData = { t, benda, dx };
  }
  host.position.set(-6.2, Y0, 1.5);
  host.rotation.y = .45;
  S.add(host);

  /* ---------- le tre porte ---------- */
  const set3 = new T.Group();
  S.add(set3);
  const porte = [];
  for (let i = 0; i < 3; i++) {
    const g = new T.Group(); set3.add(g);
    const cornice = mat(C.crema), fronte = mat(C.acqua, { roughness: .38 }), bordo = mat(C.acquaScura, { roughness: .45 });
    pezzo(box(.3, 4.3, .5), cornice, -1.3, 2.15, 0, g); pezzo(box(.3, 4.3, .5), cornice, 1.3, 2.15, 0, g); pezzo(box(2.9, .34, .5), cornice, 0, 4.36, 0, g);
    const arco = pezzo(cil(.62, .62, .42, 32), cornice, 0, 4.5, 0, g); arco.rotation.x = Math.PI / 2;
    const tondo = new T.Mesh(new T.CircleGeometry(.5, 32), new T.MeshBasicMaterial({ map: scritta(128, 128, (x, w) => { x.fillStyle = '#b5143f'; x.fillRect(0, 0, w, w); x.fillStyle = '#fff1dc'; x.font = `800 66px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(i + 1, w / 2, w / 2 + 3); }) }));
    tondo.position.set(0, 4.5, .26); g.add(tondo);
    const vano = pezzo(box(2.3, 4.2, 2.5), new T.MeshStandardMaterial({ color: 0x5b1634, side: T.BackSide, roughness: .9 }), 0, 2.1, -1.26, g); vano.castShadow = false;
    const luce = new T.PointLight(0xffe6b8, 0, 6, 0); luce.position.set(0, 3.5, -.6); g.add(luce);
    const cardine = new T.Group(); cardine.position.set(-1.15, 0, .1); g.add(cardine);
    const anta = pezzo(box(2.28, 4.16, .13), fronte, 1.15, 2.1, 0, cardine);
    for (const [y, h] of [[3.0, 1.9], [1.0, 1.35]]) { pezzo(box(1.8, h, .16), bordo, 1.15, y, 0, cardine); pezzo(box(1.66, h - .14, .19), fronte, 1.15, y, 0, cardine); }
    const num = new T.Mesh(new T.PlaneGeometry(1.7, 1.7), new T.MeshStandardMaterial({ map: testo(i + 1, 190, '#fff1dc'), transparent: true, roughness: .5 }));
    num.position.set(1.15, 3, .1); cardine.add(num);
    pezzo(sfera(.1), mat(C.sole, { metalness: .6, roughness: .25 }), 2.08, 1.95, .16, cardine);
    const premio = new T.Group(); premio.position.set(0, 0, -1.1); g.add(premio);
    const tubo = pezzo(cil(.62, .62, 1, 36), new T.MeshStandardMaterial({ color: C.blu, emissive: C.blu, emissiveIntensity: .22, transparent: true, opacity: .96 }), 0, .5, 1.15, g); tubo.visible = false;
    const cart = new T.Sprite(new T.SpriteMaterial({ transparent: true, depthTest: false })); cart.scale.set(2.1, 1.05, 1); cart.visible = false; g.add(cart);
    g.traverse(o => { o.userData.i = i; });
    porte.push({ g, cardine, premio, luce, cornice, fronte, tubo, cart, h: 0, anta });
  }
  function disponi() {
    const passo = cam.aspect < .9 ? 3.05 : 3.9;
    porte.forEach((p, i) => { p.g.position.set((i - 1) * passo, Y0, -1.6 + (i === 1 ? 0 : .35)); p.g.rotation.y = (1 - i) * .13; });
  }

  const capre = [faiCapra(), faiCapra()], auto = faiAuto();
  function reset3() {
    ferma('tre'); ferma('festa');
    porte.forEach(p => { p.cardine.rotation.y = 0; p.premio.clear(); p.premio.position.set(0, 0, -1.1); p.luce.intensity = 0; p.cornice.color.setHex(C.crema); p.cornice.emissive.setHex(0); p.tubo.visible = p.cart.visible = false; p.h = 0; });
    mia(-1); coriandoli.visible = false; siedi(0); chiedi();
  }
  function mia(i) {
    porte.forEach((p, j) => { const s = i === j; p.cornice.color.setHex(s ? C.sole : C.crema); p.cornice.emissive.setHex(s ? 0x6b4700 : 0); });
    faroScelta.intensity = i < 0 ? 0 : 2.6; cono.material.opacity = i < 0 ? 0 : .1;
    if (i >= 0) { const x = porte[i].g.position.x; faroScelta.target.position.x = x; faroScelta.position.x = x; cono.position.x = x; }
    chiedi();
  }
  function apri(i, cosa, fuori) {
    const p = porte[i];
    if (!p.premio.children.length) p.premio.add(cosa === 'auto' ? auto : capre.find(c => !c.parent) || capre[0]);
    if (cosa === 'auto') p.premio.position.z = -2.3;
    anima('tre', .95, 0, t => { p.cardine.rotation.y = -1.95 * morbido(t); p.luce.intensity = 2.4 * t; });
    if (cosa === 'auto') { auto.rotation.y = 0; auto.position.set(0, 0, 0); if (fuori) anima('tre', 1.7, .55, t => { const k = morbido(t); p.premio.position.z = -2.3 + 4.3 * k; auto.rotation.y = -.75 * Math.max(0, (k - .55) / .45); }); }
    else anima('tre', .7, .45, t => { p.premio.position.z = -1.1 + .75 * morbido(t); });
  }
  function conduttore(bendato, verso) {
    host.userData.benda.visible = !!bendato;
    ferma('host');
    const x0 = host.position.x, r0 = host.rotation.y, b0 = host.userData.dx.rotation.z;
    const casa = verso == null, destra = casa && vista === 'sigla' && cam.aspect >= .9, x1 = destra ? 6 : casa ? (cam.aspect < .9 ? -2.6 : -6.6) : porte[verso].g.position.x - 1.95, r1 = destra ? -.6 : casa ? .4 : .25, b1 = casa ? .16 : 1.75;
    const z = cam.aspect < .9 ? 3 : 1.5;
    anima('host', .8, 0, t => { const k = morbido(t); host.position.set(x0 + (x1 - x0) * k, Y0 + Math.abs(Math.sin(k * Math.PI * 3)) * .1, z); host.rotation.y = r0 + (r1 - r0) * k; host.userData.dx.rotation.z = b0 + (b1 - b0) * k; });
  }
  /* colonne di luce alte quanto la probabilita' di ogni porta */
  function tubi(lista) {
    ferma('tubi');
    lista.forEach((d, i) => {
      const p = porte[i], h0 = p.h, h1 = d.p * 5.4;
      p.cart.material.map?.dispose();
      p.cart.material.map = scritta(512, 256, (x, w, h) => {
        x.fillStyle = '#fff1dc'; x.beginPath(); x.roundRect(40, 30, w - 80, h - 60, 40); x.fill();
        x.fillStyle = '#2c0d1c'; x.font = `800 120px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(d.t, w / 2, h / 2 + 6);
      });
      p.cart.material.needsUpdate = true; p.cart.visible = !!d.t;
      const colore = i ? C.arancio : C.blu; p.tubo.material.color.setHex(colore); p.tubo.material.emissive.setHex(colore);
      anima('tubi', .9, 0, t => { p.h = h0 + (h1 - h0) * morbido(t); p.tubo.visible = p.h > .02; p.tubo.scale.y = Math.max(.02, p.h); p.tubo.position.y = p.h / 2; p.cart.position.set(0, p.h + .75, 1.6); });
    });
  }

  /* ---------- coriandoli ---------- */
  const NC = 260, coriandoli = new T.InstancedMesh(new T.PlaneGeometry(.16, .1), new T.MeshBasicMaterial({ side: T.DoubleSide }), NC);
  coriandoli.visible = false; coriandoli.frustumCulled = false;
  S.add(coriandoli);
  const tinte = [0xffc52e, 0xfff1dc, 0x35c3d4, 0xff5c86, 0x7aa4ff].map(c => new T.Color(c));
  for (let i = 0; i < NC; i++) coriandoli.setColorAt(i, tinte[i % 5]);
  function festa() {
    if (calmo) return;
    ferma('festa');
    const q = new T.Quaternion(), e = new T.Euler(), uno = new T.Vector3(1, 1, 1), pos = new T.Vector3();
    const p = Array.from({ length: NC }, () => ({ x: (Math.random() - .5) * 13, y: 7 + Math.random() * 7, z: Math.random() * 6 - .5, v: 1.7 + Math.random() * 1.6, r: Math.random() * 6 }));
    coriandoli.visible = true;
    anima('festa', 5.5, .7, t => {
      const s = t * 5.5;
      p.forEach((c, i) => { const y = c.y - c.v * s; pos.set(c.x + Math.sin(s * 2 + c.r) * .35, Math.max(Y0 + .02, y), c.z); y > Y0 ? e.set(s * 4 + c.r, c.r, s * 3) : e.set(-Math.PI / 2, 0, c.r); q.setFromEuler(e); M.compose(pos, q, uno); coriandoli.setMatrixAt(i, M); });
      coriandoli.instanceMatrix.needsUpdate = true; siedi(t < .75 ? s : 0);
    });
  }

  /* ---------- la parete con cento porte ---------- */
  const muro = new T.Group(); muro.position.set(0, Y0, -1.4); muro.visible = false; S.add(muro);
  const cento = [];
  const immagine = svg => { const im = new Image(), t = new T.Texture(im); t.colorSpace = T.SRGBColorSpace; im.onload = () => { t.needsUpdate = true; chiedi(); }; im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" ')); return new T.MeshBasicMaterial({ map: t, transparent: true }); };
  function faiMuro() {
    if (cento.length) return;
    const atl = scritta(2048, 2048, x => { x.fillStyle = '#fff1dc'; x.font = `800 74px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; for (let i = 0; i < 100; i++) x.fillText(i + 1, (i % 10 + .5) * 204.8, (Math.floor(i / 10) + .5) * 204.8); });
    const mNum = new T.MeshBasicMaterial({ map: atl, transparent: true }), gAnta = box(.6, 1.02, .07), gVano = new T.PlaneGeometry(.64, 1.06), mVano = mat(0x3d0d23, { roughness: 1 }), gIcona = new T.PlaneGeometry(.52, .52);
    const mCapra = immagine(DISEGNI.capra), mAuto = immagine(DISEGNI.auto);
    pezzo(box(1, 1, .3), mat(0x8a1a3f), 0, 0, -.22, muro).name = 'fondo';
    for (let i = 0; i < 100; i++) {
      const g = new T.Group(), card = new T.Group(); card.position.set(-.3, 0, .06);
      const m = mat(C.acqua, { roughness: .4 }), a = pezzo(gAnta, m, .3, 0, 0, card);
      const gn = new T.PlaneGeometry(.56, .56), uv = gn.attributes.uv, u = i % 10, v = 9 - Math.floor(i / 10);
      for (let j = 0; j < 4; j++) uv.setXY(j, (u + uv.getX(j)) / 10, (v + uv.getY(j)) / 10);
      const n = new T.Mesh(gn, mNum); n.position.set(.3, .12, .042); card.add(n);
      pezzo(sfera(.032, 10), mat(C.sole), .52, -.08, .05, card).castShadow = false;
      const cor = pezzo(gVano, mVano, 0, 0, 0, g); cor.castShadow = false;
      const ic = new T.Mesh(gIcona, mCapra); ic.position.z = .02; ic.visible = false; g.add(ic);
      g.add(card); g.traverse(o => { o.userData.i = i; }); a.castShadow = false;
      muro.add(g); cento.push({ g, card, m, ic, mCapra, mAuto });
    }
    disponiMuro();
  }
  function disponiMuro() {
    if (!cento.length) return;
    const col = cam.aspect < .9 ? 10 : 20, rig = 100 / col, dx = .8, dy = 1.24;
    cento.forEach((p, i) => p.g.position.set((i % col - (col - 1) / 2) * dx, (rig - 1 - Math.floor(i / col)) * dy + .85, 0));
    const f = muro.getObjectByName('fondo'); f.scale.set(col * dx + .5, rig * dy + .5, 1); f.position.y = rig * dy / 2 + .23;
  }
  const muroApi = {
    reset() { faiMuro(); ferma('muro'); ferma('festa'); coriandoli.visible = false; siedi(0); cento.forEach(p => { p.card.rotation.y = 0; p.card.scale.setScalar(1); p.ic.visible = false; p.m.color.setHex(C.acqua); }); chiedi(); },
    scegli(i) { cento[i].m.color.setHex(C.arancio); chiedi(); },
    apri(lista) { lista.slice().sort((a, b) => a - b).forEach((i, n) => { const p = cento[i]; anima('muro', .45, .25 + n * .022, t => { if (t > 0) p.ic.visible = true; p.card.rotation.y = -1.66 * morbido(t); }); }); },
    altra(i) { cento[i].m.color.setHex(0xd3214c); chiedi(); },
    fine(auto, altri) { [auto, ...altri].forEach(i => { const p = cento[i]; p.ic.material = i === auto ? p.mAuto : p.mCapra; anima('muro', .7, .1, t => { if (t > 0) p.ic.visible = true; p.card.rotation.y = -1.9 * morbido(t); }); }); }
  };

  /* ---------- inquadrature ---------- */
  const viste = {
    sigla: { p: [-5.5, 2.1, 13.5], g: [1.5, 3.3, -1], m: 7.3 }, tre: { p: [0, 3.2, 15], g: [0, 2.75, -1], m: 7.1 }, caso: { p: [0, 3.2, 15], g: [-.4, 2.75, -1], m: 8 },
    errore: { p: [2.6, 3.6, 14.5], g: [0, 2.9, -1], m: 6.4 }, cento: { p: [0, 3.9, 15.5], g: [0, 3.4, -1], m: 8.8 }, sfondo: { p: [7, 5.4, 15], g: [-1, 3, -2], m: 6 }
  };
  let vista = 'sigla', margine = { x: 0, y: 0 }, mouse = { x: 0, y: 0 }, L = innerWidth, H = innerHeight;
  const pos = new T.Vector3(...viste.sigla.p), guarda = new T.Vector3(...viste.sigla.g), pos1 = pos.clone(), guarda1 = guarda.clone(), marg = { x: 0, y: 0 };
  function mira() {
    const alto = cam.aspect < .9, v = viste[alto && vista === 'sigla' ? 'tre' : vista], semi = Math.tan(cam.fov * Math.PI / 360), libero = L - Math.abs(margine.x), m = cam.aspect < .9 && vista !== 'cento' ? 4.9 : vista === 'cento' && cam.aspect < .9 ? 4.6 : v.m;
    guarda1.set(...v.g); if (alto && vista === 'cento') guarda1.y = 6.9;
    const d = new T.Vector3(...v.p).sub(guarda1), dist = Math.max(d.length(), m / (semi * libero / H), (vista === 'cento' ? (alto ? 7.3 : 4.3) : 3.9) / (semi * (1 - margine.y / H)));
    pos1.copy(guarda1).add(d.setLength(dist));
    chiedi();
  }
  function vai(nome, m = { x: 0, y: 0 }) {
    vista = nome; margine = m;
    const c = nome === 'cento'; if (c) faiMuro();
    muro.visible = c; set3.visible = host.visible = !c; insegna.visible = !c; if (c) { faroScelta.intensity = 0; cono.material.opacity = 0; }
    mira();
    if (calmo) { pos.copy(pos1); guarda.copy(guarda1); Object.assign(marg, margine); }
  }
  function misura() {
    L = innerWidth; H = innerHeight;
    R.setPixelRatio(Math.min(devicePixelRatio || 1, [1.75, 1, .55][lento])); R.setSize(L, H, false);
    cam.aspect = L / H; cam.updateProjectionMatrix(); disponi(); disponiMuro(); mira();
  }

  /* ---------- ciclo di disegno: gira solo quando serve ---------- */
  let gira = 0, prima = 0, fase = 0, coda = 0, lento = 0, media = 16, contati = 0;
  const chiedi = () => { coda = calmo ? 2 : 20; if (!gira) { prima = performance.now(); gira = requestAnimationFrame(giro); } };
  const vivo = () => !calmo && lento < 2 && vista !== 'sfondo';
  function giro(ora) {
    gira = 0;
    const vero = ora - prima, dt = Math.min(.25, Math.max(0, vero / 1000)); prima = ora;
    /* computer lento: prima meno pixel, poi anche senza ombre */
    media += (Math.min(vero, 400) - media) * .12;
    if (!calmo && lento < 2 && ++contati > 12 && media > 48) { lento++; contati = 0; media = 16; if (lento === 2) S.traverse(o => { if (o.isSpotLight) o.castShadow = false; }); misura(); }
    const lista = moti; moti = [];
    for (const m of lista) { m.t += dt; const t = Math.min(1, m.t / m.durata); if (t >= 0) m.passo(t); if (t < 1) moti.push(m); else m.dopo?.(); }
    if (moti.length) coda = 20;
    const k = calmo ? 1 : 1 - Math.exp(-dt * 3.2);
    pos.lerp(pos1, k); guarda.lerp(guarda1, k); marg.x += (margine.x - marg.x) * k; marg.y += (margine.y - marg.y) * k;
    if (pos.distanceTo(pos1) > .01 || Math.abs(marg.x - margine.x) > .5) coda = 20;
    const amb = vivo() ? 1 : 0;
    cam.position.copy(pos); cam.position.x += amb * mouse.x * .7 + (vista === 'sigla' && !calmo ? Math.sin(ora / 4000) * 1.2 : 0); cam.position.y -= amb * mouse.y * .35;
    cam.lookAt(guarda); cam.setViewOffset(L, H, marg.x / 2, marg.y / 2, L, H);
    if (amb) {
      const f = Math.floor(ora / 170); if (f !== fase) { fase = f; rincorri(f % 3); }
      host.userData.t.rotation.y = Math.sin(ora / 900) * .18; host.userData.t.rotation.z = Math.sin(ora / 1300) * .05;
      capre.forEach((c, i) => { c.userData.testa.rotation.z = Math.sin(ora / 420 + i * 2) * .13; c.userData.testa.rotation.x = Math.sin(ora / 700 + i) * .08; });
    }
    R.render(S, cam);
    if (amb || --coda > 0) gira = requestAnimationFrame(giro);
  }

  /* ---------- clic e passaggio del mouse ---------- */
  const raggio = new T.Raycaster(), pt = new T.Vector2();
  function sotto(x, y) {
    pt.set(x / L * 2 - 1, 1 - y / H * 2); cam.updateMatrixWorld(); raggio.setFromCamera(pt, cam);
    const h = raggio.intersectObjects(muro.visible ? [muro] : [set3], true).find(o => o.object.userData.i !== undefined);
    return h ? h.object.userData.i : -1;
  }
  function sopra(i) {
    porte.forEach((p, j) => p.fronte.emissive.setHex(j === i && !muro.visible ? 0x0c4a52 : 0));
    if (muro.visible) cento.forEach((p, j) => p.m.emissive.setHex(j === i ? 0x1a6a74 : 0));
  }
  addEventListener('resize', misura);
  addEventListener('pointermove', e => { mouse.x = e.clientX / L * 2 - 1; mouse.y = e.clientY / H * 2 - 1; }, { passive: true });
  S.add(cam);
  misura(); pos.copy(pos1); guarda.copy(guarda1);
  return { stato: () => ({ lento, media: Math.round(media) }), vai, reset3, mia, apri, conduttore, tubi, festa, cento: muroApi, sotto, sopra, tre: true };
}
