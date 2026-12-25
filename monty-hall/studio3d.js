/*
 * Lo studio in 3D (Three.js): scenografia, luci e animazioni.
 * Le regole del gioco e le probabilita' stanno in gioco.js.
 * I modelli di capra, conduttore e auto stanno in lib/modelli.js (vedi strumenti/).
 */
function creaStudio(tela) {
  const T = THREE;
  const calmo = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const hdr = (r, g, b) => new T.Color().setRGB(r, g, b);          // colori oltre 1: fanno alone
  const FREDDO = new T.Color(0x7fb4ff), CALDO = new T.Color(0xffb45a);

  const R = new T.WebGLRenderer({ canvas: tela, antialias: true, powerPreference: 'high-performance' });
  R.shadowMap.enabled = true;
  R.shadowMap.type = T.PCFSoftShadowMap;
  R.toneMapping = T.ACESFilmicToneMapping;
  R.toneMappingExposure = 1.05;
  const S = new T.Scene();
  S.background = new T.Color(0x050306);
  S.fog = new T.FogExp2(0x070408, .021);
  { const p = new T.PMREMGenerator(R); S.environment = p.fromScene(new T.RoomEnvironment(R), .04).texture; p.dispose(); }
  const cam = new T.PerspectiveCamera(36, 1, .1, 120);

  /* livelli di qualita': 0 = tutto, 1 = meno pixel, 2 = senza effetti, 3 = minimo */
  let lento = 0;
  {
    const g = R.getContext(), x = g.getExtension('WEBGL_debug_renderer_info'), nome = x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : '';
    if (!calmo && /swiftshader|llvmpipe|software|basic render/i.test(nome)) lento = 3;
  }

  /* ---------- materiali ---------- */
  const mat = (color, o = {}) => new T.MeshStandardMaterial({ color, roughness: .6, envMapIntensity: .22, ...o });
  const lucido = (color, o = {}) => new T.MeshPhysicalMaterial({ color, roughness: .32, clearcoat: 1, clearcoatRoughness: .1, envMapIntensity: .5, ...o });
  const ottone = mat(0xc4913a, { metalness: 1, roughness: .27, envMapIntensity: .95 });
  const lacca = lucido(0x0c090c);

  /* ---------- piccoli aiuti ---------- */
  const pezzo = (geo, m, x = 0, y = 0, z = 0, padre, ombre = true) => {
    const p = new T.Mesh(geo, m);
    p.position.set(x, y, z);
    p.castShadow = p.receiveShadow = ombre;
    if (padre) padre.add(p);
    return p;
  };
  const box = (w, h, d) => new T.BoxGeometry(w, h, d);
  const tondo = (w, h, d, r = .03) => new T.RoundedBoxGeometry(w, h, d, 3, r);
  const cil = (a, b, h, n = 32) => new T.CylinderGeometry(a, b, h, n);
  /* tanti pezzi dello stesso materiale diventano un oggetto solo: [geometria, x, y, z, rx, ry, rz] */
  const fondi = lista => T.mergeGeometries(lista.map(([g, x = 0, y = 0, z = 0, a = 0, b = 0, c = 0]) => {
    const n = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(k)) n.deleteAttribute(k);
    n.morphAttributes = {}; n.clearGroups();
    return n.applyMatrix4(new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(a, b, c)), new T.Vector3(1, 1, 1)));
  }));
  const disegno = (w, h, f) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t;
  };
  const FONT = 'Limelight,Georgia,serif';
  const caso = (a, b) => a + Math.random() * (b - a);
  const nuvola = disegno(256, 256, (x, w) => {
    for (let i = 0; i < 46; i++) { const a = caso(0, 6.3), d = caso(0, 58), r = caso(26, 66), px = w / 2 + Math.cos(a) * d, py = w / 2 + Math.sin(a) * d, g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, 'rgba(255,255,255,.075)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, w, w); }
  });
  const alone = disegno(256, 256, (x, w) => { const g = x.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.35, 'rgba(255,255,255,.42)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, w, w); });

  /* modelli scolpiti: posizioni, normali e triangoli compressi in lib/modelli.js */
  const pronti = {};
  const leggi = (s, K) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new K(u.buffer); };
  const modello = n => pronti[n] ||= (() => {
    const m = MODELLI[n], p = leggi(m.p, Uint16Array), v = new Float32Array(p.length); for (let i = 0; i < p.length; i++) v[i] = m.lo[i % 3] + p[i] / 65535 * m.d[i % 3];
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(v, 3)); g.setAttribute('normal', new T.BufferAttribute(leggi(m.n, Int8Array), 3, true)); g.setIndex(new T.BufferAttribute(leggi(m.t, Uint16Array), 1)); return g;
  })();
  /* lettere e numeri come oggetti solidi, dai contorni del carattere */
  const lettera = (ch, alta, spessa, smusso = .012) => {
    const s = new T.ShapePath();
    for (const [o, ...p] of LETTERE[ch].c) o === 'M' ? s.moveTo(...p) : o === 'L' ? s.lineTo(...p) : o === 'Q' ? s.quadraticCurveTo(...p) : o === 'C' ? s.bezierCurveTo(...p) : 0;
    const g = new T.ExtrudeGeometry(s.toShapes(), { depth: spessa / alta, bevelEnabled: true, bevelSize: smusso / alta, bevelThickness: smusso / alta, bevelSegments: 2, curveSegments: 10 });
    g.computeBoundingBox(); const b = g.boundingBox; g.translate(-(b.min.x + b.max.x) / 2, -(b.min.y + b.max.y) / 2, 0); g.scale(alta, alta, alta); g.userData.larga = (b.max.x - b.min.x) * alta; return g;
  };

  /* ---------- animazioni: un elenco di passaggi con durata ---------- */
  let moti = [];
  const morbido = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  function anima(gruppo, durata, ritardo, passo, dopo) {
    if (calmo) { passo(1); dopo?.(); chiedi(); return; }
    moti.push({ gruppo, durata, t: -ritardo, passo, dopo }); chiedi();
  }
  const ferma = gruppo => { moti = moti.filter(m => m.gruppo !== gruppo); };

  /* ================= LUCI ================= */
  S.add(new T.HemisphereLight(0x59476a, 0x0c0508, .5));
  const faro = (p, m, colore, forza, angolo, ombre, sfuma = .8) => {
    const l = new T.SpotLight(colore, forza, 0, angolo, sfuma, 0); l.position.set(...p); l.target.position.set(...m);
    if (ombre) { l.castShadow = true; l.shadow.mapSize.set(2048, 2048); l.shadow.bias = -.0005; l.shadow.normalBias = .025; l.shadow.radius = 5; l.shadow.camera.near = 5; l.shadow.camera.far = 34; }
    S.add(l, l.target); return l;
  };
  faro([-6, 13, 13], [0, 1.4, -1], 0xffdcae, 2.5, .47, true);            // luce principale, calda
  faro([10, 8, -3], [0, 1.6, .5], 0x6f8dff, 1.7, .42, false);             // controluce freddo
  faro([-10.5, .2, -3], [-7.5, 9, -9.5], 0xff1f3d, 3.2, .75, false, 1);  // sipario illuminato dal basso
  faro([10.5, .2, -3], [7.5, 9, -9.5], 0xff1f3d, 3.2, .75, false, 1);
  const faroScelta = faro([0, 12, 5], [0, 1.4, -1], 0xffe2b0, 0, .19, false, .6);

  /* fasci di luce visibili nella foschia */
  const tenue = { value: 1 };                                       // piu' basso quando si disegna senza effetti
  const fascio = (p, m, raggio, colore, forza) => {
    const a = new T.Vector3(...p), b = new T.Vector3(...m), u = new T.ShaderMaterial({
      uniforms: { c: { value: new T.Color(colore) }, f: { value: forza }, k: tenue }, transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending,
      vertexShader: 'varying vec3 n,v;varying float h;void main(){h=uv.y;n=normalize(normalMatrix*normal);vec4 q=modelViewMatrix*vec4(position,1.);v=normalize(-q.xyz);gl_Position=projectionMatrix*q;}',
      fragmentShader: 'uniform vec3 c;uniform float f,k;varying vec3 n,v;varying float h;void main(){float b=pow(abs(dot(normalize(n),normalize(v))),2.2);gl_FragColor=vec4(c*f*k*b*smoothstep(0.,.55,h)*(.35+.65*h),1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}'
    });
    const o = new T.Mesh(new T.ConeGeometry(raggio, a.distanceTo(b), 48, 1, true), u);
    o.position.copy(a).add(b).multiplyScalar(.5); o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), a.clone().sub(b).normalize()); o.renderOrder = 5; S.add(o); return o;
  };
  fascio([-9, 13, 3], [-2.6, 0, -.6], 2.3, 0xffcf96, .16); fascio([9, 13, 3], [2.6, 0, -.6], 2.3, 0xffcf96, .16); fascio([0, 14, -4], [0, 0, 1.4], 2.9, 0x8ea6ff, .1);
  const fascioScelta = fascio([0, 12.5, 2], [0, 0, -.6], 1.9, 0xffd9a0, 0);

  /* ================= SIPARIO, PAVIMENTO, ARCHITETTURA ================= */
  {
    const nx = 520, g = new T.PlaneGeometry(1, 1, nx, 10), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = p.getX(i) * 2.5, y = p.getY(i) + .5, piega = Math.sin(a * 58 + Math.sin(a * 9) * 1.6) * (.34 - y * .08) + Math.sin(a * 21) * .2, r = 17 + piega;
      p.setXYZ(i, Math.sin(a) * r, y * 16, 7 - Math.cos(a) * r);
    }
    g.computeVertexNormals();
    pezzo(g, new T.MeshPhysicalMaterial({ color: 0x4a0713, roughness: .92, sheen: 1, sheenRoughness: .45, sheenColor: new T.Color(0x8a1226), envMapIntensity: .1, side: T.DoubleSide }), 0, 0, 0, S, false).receiveShadow = true;
  }
  const Y0 = .4;
  {
    /* marmo nero con intarsi in ottone a raggiera */
    const marmo = disegno(2048, 2048, (x, w) => {
      x.fillStyle = '#0c090c'; x.fillRect(0, 0, w, w);
      for (let i = 0; i < 90; i++) {
        let a = caso(0, w), b = caso(0, w), d = caso(0, 6.3); x.beginPath(); x.moveTo(a, b);
        for (let j = 0; j < 26; j++) { d += caso(-.5, .5); a += Math.cos(d) * 34; b += Math.sin(d) * 34; x.lineTo(a, b); }
        x.strokeStyle = `rgba(210,190,200,${caso(.015, .075)})`; x.lineWidth = caso(1, 5); x.stroke();
      }
      x.translate(w / 2, w / 2); x.strokeStyle = '#7d5a22'; x.lineWidth = 5;
      for (const r of [250, 262, 700, 930]) { x.beginPath(); x.arc(0, 0, r, 0, 7); x.stroke(); }
      for (let i = 0; i < 32; i++) { x.save(); x.rotate(i * Math.PI / 16); x.beginPath(); x.moveTo(262, 0); x.lineTo(i % 2 ? 700 : 930, 0); x.lineWidth = i % 2 ? 2 : 4; x.stroke(); x.restore(); }
    });
    const f = pezzo(new T.CircleGeometry(8.9, 96), mat(0xffffff, { map: marmo, roughness: .38, metalness: .15, envMapIntensity: .12 }), 0, Y0, .6, S, false); f.rotation.x = -Math.PI / 2; f.receiveShadow = true;
    pezzo(cil(8.9, 9.1, Y0, 96), lacca, 0, Y0 / 2 - .004, .6, S);
    pezzo(new T.TorusGeometry(8.93, .035, 10, 120), ottone, 0, Y0 - .01, .6, S).rotation.x = Math.PI / 2;
    const giu = pezzo(new T.PlaneGeometry(70, 70), mat(0x040203, { roughness: 1, envMapIntensity: 0 }), 0, 0, 0, S, false); giu.rotation.x = -Math.PI / 2; giu.receiveShadow = true;
  }
  /* riflesso sul marmo: la scena vista da sotto, sfocata e sommata */
  const specchio = new T.Reflector(new T.CircleGeometry(8.86, 64), {
    textureWidth: 1024, textureHeight: 576, clipBias: .002, multisample: 0,
    shader: {
      name: 'Marmo', uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null } },
      vertexShader: 'uniform mat4 textureMatrix;varying vec4 u;varying vec2 p;void main(){u=textureMatrix*vec4(position,1.);p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'uniform sampler2D tDiffuse;uniform vec3 color;varying vec4 u;varying vec2 p;void main(){vec2 q=u.xy/u.w;vec3 c=vec3(0.);float s=0.;for(int i=-4;i<=4;i++)for(int j=-1;j<=1;j++){float k=exp(-float(i*i)*.1-float(j*j)*.6);c+=min(texture2D(tDiffuse,q+vec2(float(j)*.0016,float(i)*.0032)).rgb,vec3(2.5))*k;s+=k;}gl_FragColor=vec4(c/s*.36*smoothstep(8.8,5.5,length(p)),1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}'
    }
  });
  Object.assign(specchio.material, { transparent: true, blending: T.AdditiveBlending, depthWrite: false });
  specchio.rotation.x = -Math.PI / 2; specchio.position.set(0, Y0 + .004, .6); S.add(specchio);

  /* colonne art deco ai lati */
  for (const s of [-1, 1]) {
    const c = new T.Group(); c.position.set(s * 9.6, 0, -4.4); c.rotation.y = -s * .5; S.add(c);
    pezzo(fondi([[box(2.3, 14, 1), 0, 7, 0], [box(1.5, 14, 1.3), 0, 7, 0], [box(2.9, .9, 1.7), 0, .45, 0]]), lacca, 0, 0, 0, c);
    pezzo(fondi([-.6, -.3, 0, .3, .6].map(x => [box(.045, 12.6, .05), x, 7.2, .67]).concat([[box(2.94, .05, 1.74), 0, .92, 0], [box(.045, 12.6, .05), -1.12, 7.2, .52], [box(.045, 12.6, .05), 1.12, 7.2, .52]])), ottone, 0, 0, 0, c);
  }

  /* insegna: lettere solide con la faccia luminosa */
  const insegna = new T.Group(); insegna.position.set(0, 7.35, -2.3); S.add(insegna);
  const facce = [];
  {
    let x = 0; const g = [];
    for (const c of 'MONTY HALL') { if (c === ' ') { x += .55; continue; } const q = lettera(c, 1.32, .2, .018), l = q.userData.larga; g.push([q, x + l / 2]); x += l + .15; }
    x -= .15;
    for (const [q, px] of g) { const m = new T.MeshBasicMaterial({ color: hdr(1.9, 1.12, .5) }), o = new T.Mesh(q, [m, ottone]); o.position.x = px - x / 2; insegna.add(o); facce.push(m); }
    pezzo(fondi([[box(x + .8, .07, .24), 0, -.8, .06], [box(x + .8, .07, .24), 0, .8, .06], [box(x * .6, .05, .2), 0, -.93, .06], [box(x * .6, .05, .2), 0, .93, .06], [box(x * .3, .05, .2), 0, 1.05, .06], [cil(.03, .03, 8, 8), -x * .4, 4.8, 0], [cil(.03, .03, 8, 8), x * .4, 4.8, 0]]), ottone, 0, 0, 0, insegna, false);
  }

  /* lampadine sul bordo della pedana */
  const M = new T.Matrix4(), NL = 61, lamp = new T.InstancedMesh(new T.SphereGeometry(.05, 10, 8), new T.MeshBasicMaterial({ color: 0xffffff }), NL);
  const forte = hdr(3.2, 1.75, .65), fioca = hdr(.5, .22, .06);
  for (let i = 0; i < NL; i++) { const a = -Math.PI * .55 + Math.PI * 1.1 * i / (NL - 1); M.makeTranslation(Math.sin(a) * 9.08, .2, .6 + Math.cos(a) * 9.08); lamp.setMatrixAt(i, M); }
  S.add(lamp);
  const rincorri = n => { for (let i = 0; i < NL; i++) lamp.setColorAt(i, (i + n) % 4 ? fioca : forte); lamp.instanceColor.needsUpdate = true; };
  rincorri(0);

  /* pubblico in controluce, polvere e foschia */
  const persone = Array.from({ length: 30 }, (_, i) => [(i % 15 - 7) * 1.12 + (i > 14 ? .56 : 0) + caso(-.12, .12), i > 14 ? -.62 : -.4, i > 14 ? 12.1 : 11]);
  const gente = new T.InstancedMesh(fondi([[new T.SphereGeometry(.24, 18, 14), 0, 1.02, 0], [cil(.09, .12, .3, 12), 0, .76, 0], [new T.CapsuleGeometry(.24, .5, 6, 14), 0, .46, 0, 0, 0, Math.PI / 2], [box(.94, .9, .4), 0, 0, 0]]), mat(0x020102, { roughness: 1, envMapIntensity: 0 }), persone.length);
  const siedi = t => { persone.forEach((p, i) => { M.makeTranslation(p[0], p[1] + (t ? Math.abs(Math.sin(t * 9 + i * 1.7)) * .2 : 0), p[2]); gente.setMatrixAt(i, M); }); gente.instanceMatrix.needsUpdate = true; };
  siedi(0); S.add(gente);
  const polvere = new T.Points(new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(Float32Array.from({ length: 900 }, (_, i) => [caso(-9, 9), caso(.5, 9), caso(-4, 8)][i % 3]), 3)), new T.PointsMaterial({ map: alone, color: 0xffd9a8, size: .055, transparent: true, opacity: .4, depthWrite: false, blending: T.AdditiveBlending }));
  S.add(polvere);
  const sbuffo = (colore, op) => new T.Sprite(new T.SpriteMaterial({ map: nuvola, color: colore, transparent: true, opacity: op, depthWrite: false, rotation: caso(0, 6) }));
  const foschia = Array.from({ length: 11 }, (_, i) => { const s = sbuffo(0x9a4a5c, .13); s.position.set(-10 + i * 2, caso(.5, 1.3), caso(-5.5, -3)); s.scale.setScalar(caso(5, 8)); S.add(s); return s; });

  /* ================= PERSONAGGI ================= */
  const cromo = mat(0xe8e8ee, { metalness: 1, roughness: .12, envMapIntensity: 1.2 });
  function faiCapra() {
    const g = new T.Group(), pelo = mat(0xb9ad9b, { roughness: .88, envMapIntensity: .15 });
    pezzo(modello('capraCorpo'), pelo, 0, 0, 0, g);
    pezzo(fondi([[.18, .06], [-.18, .06], [.19, -1.02], [-.19, -1.02]].map(([x, z]) => [cil(.055, .075, .15, 16), x, .075, z])), mat(0x14100e, { roughness: .4 }), 0, 0, 0, g);
    const t = new T.Group(); t.position.set(0, 1.74, .4); g.add(t); pezzo(modello('capraTesta'), pelo, 0, 0, 0, t);
    const corna = [];
    for (const s of [-1, 1]) {
      /* corno: un tubo che si assottiglia, con gli anelli */
      const c = new T.CatmullRomCurve3([[.06, .2, .02], [.1, .42, -.01], [.18, .62, -.13], [.3, .68, -.34], [.4, .56, -.52], [.44, .4, -.56]].map(p => new T.Vector3(p[0] * s, p[1], p[2]))), n = 90, q = new T.TubeGeometry(c, n, 1, 14), P = q.attributes.position, v = new T.Vector3();
      for (let i = 0; i <= n; i++) { const o = c.getPointAt(i / n), r = (.064 * (1 - i / n) ** .8 + .006) * (1 + .13 * Math.sin(i * 1.15)); for (let j = 0; j <= 14; j++) { const k = i * 15 + j; v.fromBufferAttribute(P, k).sub(o).multiplyScalar(r).add(o); P.setXYZ(k, v.x, v.y, v.z); } }
      q.computeVertexNormals(); corna.push([q]);
      const o = pezzo(new T.SphereGeometry(.036, 18, 14), new T.MeshStandardMaterial({ color: 0xd98a1a, emissive: 0xff9a1f, emissiveIntensity: 1.1, roughness: .15 }), s * .12, .115, .2, t, false);
      pezzo(new T.SphereGeometry(.017, 12, 10), mat(0x050304, { roughness: .1 }), s * .027, 0, .012, o, false).scale.set(.6, .42, 1.25);
    }
    pezzo(fondi(corna), mat(0x2b211b, { roughness: .45 }), 0, 0, 0, t);
    g.scale.setScalar(1.18); g.userData.testa = t; return g;
  }

  function faiAuto() {
    const g = new T.Group(), v = lucido(0x8c0512, { metalness: .45, roughness: .3, clearcoatRoughness: .04, envMapIntensity: .8 });
    pezzo(modello('scocca'), v, 0, 0, 0, g); pezzo(modello('cappotta'), v, 0, 0, 0, g);
    pezzo(modello('vetri'), lucido(0x05070b, { roughness: .06, metalness: .2, envMapIntensity: 1.1 }), 0, 0, 0, g);
    pezzo(modello('griglia'), mat(0x030303, { roughness: .5 }), 0, 0, 0, g); pezzo(modello('cromo'), cromo, 0, 0, 0, g);
    pezzo(modello('fari'), new T.MeshBasicMaterial({ color: hdr(3.4, 2.8, 1.9) }), 0, 0, 0, g, false); pezzo(modello('code'), new T.MeshBasicMaterial({ color: hdr(2.4, .1, .08) }), 0, 0, 0, g, false);
    const gomme = new T.LatheGeometry([[.2, -.12], [.31, -.125], [.35, -.1], [.365, -.05], [.365, .05], [.35, .1], [.31, .125], [.2, .12]].map(p => new T.Vector2(...p)), 40), ruote = [], raggi = [];
    for (const x of [-.71, .71]) for (const z of [-1.14, 1.14]) {
      const e = Math.sign(x);
      ruote.push([gomme, x, .365, z, 0, 0, Math.PI / 2]); raggi.push([new T.TorusGeometry(.235, .025, 8, 36), x + e * .1, .365, z, 0, Math.PI / 2, 0], [cil(.055, .07, .1, 16), x + e * .09, .365, z, 0, 0, Math.PI / 2]);
      for (let i = 0; i < 9; i++) raggi.push([box(.02, .44, .028), x + e * .085, .365, z, i * Math.PI / 9, 0, 0]);
    }
    pezzo(fondi(ruote), mat(0x0b0b0c, { roughness: .85, side: T.DoubleSide }), 0, 0, 0, g); pezzo(fondi(raggi), cromo, 0, 0, 0, g);
    pezzo(new T.PlaneGeometry(.46, .14), new T.MeshBasicMaterial({ map: disegno(256, 78, (x, w, h) => { x.fillStyle = '#e9e2d2'; x.fillRect(0, 0, w, h); x.fillStyle = '#120b11'; x.font = '800 54px Figtree,sans-serif'; x.textAlign = 'center'; x.fillText('2 SU 3', w / 2, 58); }) }), 0, .34, 1.975, g, false);
    g.scale.setScalar(1.08); return g;
  }

  const host = new T.Group();
  {
    const panno = mat(0x0b0a0d, { roughness: .78, envMapIntensity: .3 }), raso = mat(0x17151b, { roughness: .28, envMapIntensity: .7, side: T.DoubleSide }), bianco = mat(0xe9e3d8, { roughness: .7, envMapIntensity: .3 }), rosso = mat(0x9c0a22, { roughness: .4, envMapIntensity: .4 }), vernice = lucido(0x060506, { roughness: .12, envMapIntensity: 1 });
    for (const [n, m] of [['frac', panno], ['gambe', panno], ['sparato', bianco], ['revers', raso], ['papillon', rosso], ['scarpe', vernice]]) pezzo(modello(n), m, 0, 0, 0, host);
    pezzo(fondi([1.72, 1.86, 2.0].map(y => [new T.SphereGeometry(.014, 10, 8), 0, y, .232 + (y - 1.7) * .03])), ottone, 0, 0, 0, host, false);
    const t = new T.Group(); t.position.y = 2.42; host.add(t);
    const su = (n, m, padre = t) => pezzo(modello(n), m, 0, -2.42, 0, padre);
    su('testaU', panno); su('maschera', lucido(0xe8dfcf, { roughness: .3, clearcoat: .7, clearcoatRoughness: .2 }));
    const benda = new T.Group(); benda.visible = false; t.add(benda); su('benda', rosso, benda); su('nodo', rosso, benda);
    const cappello = pezzo(new T.LatheGeometry([[.215, .06], [.34, .05], [.345, .035], [.33, .02], [.2, .03], [.198, .1], [.225, .485], [.215, .5], [0, .5]].map(p => new T.Vector2(...p)), 48), raso, 0, .43, -.02, t); cappello.rotation.set(-.07, 0, .05);
    pezzo(cil(.206, .203, .075, 40), rosso, 0, .1, 0, cappello);
    const braccio = (lato, nomi) => { const b = new T.Group(); b.position.set(lato * .33, 2.2, 0); host.add(b); nomi.forEach(([n, m]) => pezzo(modello(n), m, 0, 0, 0, b)); return b; };
    const dx = braccio(1, [['manicaD', panno], ['polsoD', bianco], ['guantoD', bianco]]), sx = braccio(-1, [['manicaS', panno], ['polsoS', bianco], ['guantoS', bianco]]);
    dx.rotation.z = .13;
    pezzo(cil(.016, .013, 1.72, 14), vernice, .1, -1.34, .56, sx); pezzo(new T.SphereGeometry(.045, 20, 16), ottone, .1, -.47, .56, sx);
    host.scale.setScalar(1.14); host.userData = { t, benda, dx };
  }
  host.position.set(-6.2, Y0, 1.5); host.rotation.y = .45; S.add(host);

  /* ================= LE TRE PORTE ================= */
  const set3 = new T.Group(); S.add(set3);
  const FILO = [hdr(.16, .08, .025), hdr(.9, .5, .2), hdr(3.6, 2.1, .85)];       // spento, sotto il mouse, scelto
  const gFilo = fondi([[box(.035, 4.25, .035), -1.2, 2.12, .3], [box(.035, 4.25, .035), 1.2, 2.12, .3], [box(2.435, .035, .035), 0, 4.25, .3]]);
  const gCornice = fondi([[tondo(.44, 4.3, .5), -1.44, 2.15, 0], [tondo(.44, 4.3, .5), 1.44, 2.15, 0], [tondo(3.5, .36, .62), 0, 4.46, 0], [tondo(2.5, .34, .54), 0, 4.8, 0], [tondo(1.5, .5, .46), 0, 5.2, 0], [tondo(.62, .3, .64), -1.44, .15, 0], [tondo(.62, .3, .64), 1.44, .15, 0]]);
  const gFregi = fondi([-1.56, -1.44, -1.32, 1.32, 1.44, 1.56].map(x => [box(.028, 3.8, .03), x, 2.28, .255]).concat([[box(3.52, .03, .64), 0, 4.29, 0], [box(3.52, .03, .64), 0, 4.64, 0], [box(2.52, .03, .56), 0, 4.97, 0], [box(1.52, .03, .48), 0, 5.45, 0], [box(.64, .03, .66), -1.44, .3, 0], [box(.64, .03, .66), 1.44, .3, 0]]));
  const fregiAnta = [[box(1.96, .025, .02), 0, .16, .085], [box(1.96, .025, .02), 0, 3.98, .085], [box(.025, 3.84, .02), -.98, 2.07, .085], [box(.025, 3.84, .02), .98, 2.07, .085], [box(1.96, .018, .02), 0, 2.02, .085], [new T.TorusGeometry(.72, .03, 12, 64), 0, 3.0, .09], [new T.TorusGeometry(.8, .01, 8, 64), 0, 3.0, .085], [new T.CapsuleGeometry(.032, .74, 6, 14), .82, 1.95, .19], [cil(.02, .02, .12, 10), .82, 2.24, .13, Math.PI / 2], [cil(.02, .02, .12, 10), .82, 1.66, .13, Math.PI / 2]];
  for (let i = -5; i <= 5; i++) { const a = i * .155, l = 1.72 - Math.abs(i) * .04; fregiAnta.push([box(.014, l, .02), Math.sin(a) * (l / 2 + .12), .18 + Math.cos(a) * (l / 2 + .12), .085, 0, 0, -a]); }
  const porte = [];
  for (let i = 0; i < 3; i++) {
    const g = new T.Group(); set3.add(g);
    pezzo(gCornice, lacca, 0, 0, 0, g); pezzo(gFregi, ottone, 0, 0, 0, g); pezzo(lettera('' + (i + 1), .36, .05, .008), ottone, 0, 5.2, .23, g);
    const filo = pezzo(gFilo, new T.MeshBasicMaterial({ color: FILO[0].clone() }), 0, 0, 0, g, false);
    pezzo(box(2.5, 4.3, 2.6), mat(0x120c12, { side: T.BackSide, roughness: .95, envMapIntensity: .05 }), 0, 2.15, -1.32, g, false).receiveShadow = true;
    const fondo = pezzo(new T.PlaneGeometry(4.2, 5.2), new T.MeshBasicMaterial({ map: alone, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending }), 0, 2.2, -2.5, g, false);
    const luce = new T.PointLight(0xffffff, 0, 7, 0); luce.position.set(0, 3.3, -1.6); g.add(luce);
    const cardine = new T.Group(); cardine.position.set(-1.2, 0, .12); g.add(cardine);
    const anta = new T.Group(); anta.position.x = 1.2; cardine.add(anta);
    pezzo(tondo(2.36, 4.2, .14, .02), lucido(0x2b0409, { clearcoat: .45, clearcoatRoughness: .3, roughness: .42 }), 0, 2.12, 0, anta);
    pezzo(fondi([...fregiAnta, [lettera('' + (i + 1), .86, .09, .014), 0, 3.0, .07]]), ottone, 0, 0, 0, anta);
    const premio = new T.Group(); premio.position.set(0, 0, -1.25); g.add(premio);
    const tubo = pezzo(cil(.5, .5, 1, 40), new T.MeshStandardMaterial({ color: 0, emissive: 0xffffff, emissiveIntensity: .9 }), 0, .5, 1.25, g, false);
    const vetro = pezzo(cil(.57, .57, 4.6, 40, 1, true), mat(0x050608, { transparent: true, opacity: .2, roughness: .06, envMapIntensity: 2.2, depthWrite: false }), 0, 2.3, 1.25, g, false);
    vetro.geometry = new T.CylinderGeometry(.57, .57, 4.6, 40, 1, true);
    const anelli = pezzo(fondi([[new T.TorusGeometry(.58, .035, 10, 48), 0, .03, 0, Math.PI / 2], [new T.TorusGeometry(.58, .035, 10, 48), 0, 4.6, 0, Math.PI / 2]]), ottone, 0, 0, 1.25, g, false);
    const targa = new T.Sprite(new T.SpriteMaterial({ transparent: true, depthTest: false })); targa.scale.set(1.9, .95, 1); targa.renderOrder = 9; g.add(targa);
    const fumi = Array.from({ length: 9 }, () => { const s = sbuffo(0xffffff, 0); g.add(s); return s; });
    g.traverse(o => { o.userData.i = i; });
    porte.push({ g, cardine, premio, luce, filo, fondo, fumi, tubo, vetro, anelli, targa, h: 0, mia: false });
  }
  function disponi() { const passo = cam.aspect < .9 ? 3.55 : 4.05; insegna.scale.setScalar(cam.aspect < .9 ? .76 : 1); porte.forEach((p, i) => { p.g.position.set((i - 1) * passo, Y0, -1.7 + (i === 1 ? 0 : .42)); p.g.rotation.y = (1 - i) * .15; }); }

  const capre = [faiCapra(), faiCapra()], auto = faiAuto();
  let fuoco = -1;                                                   // porta su cui stringe la telecamera
  const stringe = (i, per) => { if (calmo) return; fuoco = i; mira(); anima('tre', .01, per, () => {}, () => { fuoco = -1; mira(); }); };
  function reset3() {
    ferma('tre'); ferma('festa'); ferma('tubi'); fuoco = -1; mira();
    porte.forEach(p => {
      p.cardine.rotation.y = 0; p.premio.clear(); p.premio.position.set(0, 0, -1.25); p.luce.intensity = 0; p.fondo.material.opacity = 0; p.fumi.forEach(f => { f.material.opacity = 0; });
      p.tubo.visible = p.vetro.visible = p.anelli.visible = p.targa.visible = false; p.h = 0;
    });
    mia(-1); coriandoli.visible = false; siedi(0); chiedi();
  }
  function mia(i) {
    porte.forEach((p, j) => { p.mia = i === j; p.filo.material.color.copy(FILO[i === j ? 2 : 0]); });
    faroScelta.intensity = i < 0 ? 0 : 2.4; fascioScelta.material.uniforms.f.value = i < 0 ? 0 : .42;
    if (i >= 0) faroScelta.target.position.x = faroScelta.position.x = fascioScelta.position.x = porte[i].g.position.x;
    chiedi();
  }
  function apri(i, cosa, fuori) {
    const p = porte[i], macchina = cosa === 'auto', c = macchina ? CALDO : FREDDO;
    if (!p.premio.children.length) p.premio.add(macchina ? auto : capre.find(q => !q.parent) || capre[0]);
    p.luce.color.copy(c); p.fondo.material.color.copy(c); if (macchina) { p.premio.position.z = -2.35; auto.rotation.y = 0; }
    stringe(i, fuori ? 4.2 : 2.1);
    anima('tre', 1.25, .1, t => { p.cardine.rotation.y = -1.92 * morbido(t); p.luce.intensity = (macchina ? 1.9 : 2.1) * t; if (fuori) fascioScelta.material.uniforms.f.value = .42 - .3 * t; p.fondo.material.opacity = (macchina ? .85 : .6) * t; });
    if (!calmo) p.fumi.forEach((f, n) => {
      const x = caso(-.9, .9), a = caso(.35, 1.1), s = caso(1.5, 2.6), v = caso(.8, 2.4); f.material.color.copy(c).lerp(new T.Color(0xffffff), .35);
      anima('tre', 3.4, .15 + n * .09, t => { f.position.set(x * (1 + t * .9), a + t * .5, -.7 + v * t * 1.3); f.scale.setScalar(s * (.6 + t)); f.material.opacity = t < 1 ? .5 * Math.sin(Math.PI * t) ** 1.3 : 0; });
    });
    if (!macchina) anima('tre', .9, .5, t => { p.premio.position.z = -1.25 + .95 * morbido(t); });
    else if (fuori) anima('tre', 2.3, .6, t => { p.premio.position.z = -2.35 + 4.5 * morbido(t); auto.rotation.y = -.8 * morbido(Math.max(0, (t - .5) / .5)); });
  }
  function conduttore(bendato, verso) {
    host.userData.benda.visible = !!bendato; ferma('host');
    const largo = cam.aspect >= .9, casa = verso == null, destra = casa && vista === 'sigla' && largo, x0 = host.position.x, r0 = host.rotation.y, b0 = host.userData.dx.rotation.z, z0 = host.position.z;
    const x1 = destra ? 6.6 : casa ? (largo ? -6.9 : -2.7) : porte[verso].g.position.x - 2.15, r1 = destra ? -.55 : casa ? .42 : .3, b1 = casa ? .13 : 1.32, z1 = largo ? (casa ? 1.4 : .9) : 2.6;
    anima('host', 1, 0, t => {
      const k = morbido(t), passi = Math.sin(k * Math.PI * 4); host.position.set(x0 + (x1 - x0) * k, Y0 + Math.abs(passi) * .045, z0 + (z1 - z0) * k); host.rotation.y = r0 + (r1 - r0) * k; host.rotation.z = passi * .025;
      host.userData.dx.rotation.z = b0 + (b1 - b0) * morbido(Math.max(0, (t - .35) / .65));
    });
  }
  /* provette luminose riempite quanto la probabilita' di ogni porta */
  function tubi(lista) {
    ferma('tubi');
    lista.forEach((d, i) => {
      const p = porte[i], h0 = p.h, h1 = d.p * 4.55; p.targa.material.map?.dispose();
      p.targa.material.map = disegno(512, 256, (x, w, h) => { if (!d.t) return; x.fillStyle = '#120b11ee'; x.strokeStyle = '#c4913a'; x.lineWidth = 7; x.beginPath(); x.roundRect(56, 34, w - 112, h - 68, 22); x.fill(); x.stroke(); x.fillStyle = '#f2e6da'; x.font = `128px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(d.t, w / 2, h / 2 + 8); });
      p.targa.material.needsUpdate = true; p.targa.visible = !!d.t; p.vetro.visible = p.anelli.visible = d.p > 0; p.tubo.material.emissive.copy(i ? hdr(.95, .3, .015) : hdr(.04, .17, 1.15));
      anima('tubi', 1.1, 0, t => { p.h = h0 + (h1 - h0) * morbido(t); p.tubo.visible = p.h > .02; p.tubo.scale.y = Math.max(.02, p.h); p.tubo.position.y = p.h / 2; p.targa.position.set(0, d.p ? p.h + .1 : .75, 2.2); });
    });
  }

  /* ---------- pioggia di foglia d'oro ---------- */
  const NC = 320, coriandoli = new T.InstancedMesh(new T.PlaneGeometry(.13, .08), mat(0xffffff, { metalness: .85, roughness: .3, side: T.DoubleSide, envMapIntensity: 1.6 }), NC);
  coriandoli.visible = false; coriandoli.frustumCulled = false; S.add(coriandoli);
  { const c = [0xe0aa4a, 0xc4913a, 0xf2e0b8, 0xb01028].map(v => new T.Color(v)); for (let i = 0; i < NC; i++) coriandoli.setColorAt(i, c[i % 4]); }
  function festa() {
    if (calmo) return; ferma('festa');
    const q = new T.Quaternion(), e = new T.Euler(), uno = new T.Vector3(1, 1, 1), v = new T.Vector3(), p = Array.from({ length: NC }, () => ({ x: caso(-7, 7), y: caso(7, 14), z: caso(-.5, 6), v: caso(1.4, 2.8), r: caso(0, 6) }));
    anima('festa', 6.5, 1, t => {
      const s = t * 6.5; coriandoli.visible = true;
      p.forEach((c, i) => { const y = c.y - c.v * s, giu = y <= Y0 + .02; v.set(c.x + Math.sin(s * 2 + c.r) * .4, giu ? Y0 + .02 : y, c.z); giu ? e.set(-Math.PI / 2, 0, c.r) : e.set(s * 4 + c.r, c.r, s * 3); M.compose(v, q.setFromEuler(e), uno); coriandoli.setMatrixAt(i, M); });
      coriandoli.instanceMatrix.needsUpdate = true; siedi(t < .75 ? s : 0);
    });
  }

  /* ================= LA PARETE CON CENTO PORTE ================= */
  const muro = new T.Group(); muro.position.set(0, Y0, -1.5); muro.visible = false; S.add(muro);
  const cento = [];
  /* il ritratto della capra e dell'auto, fotografate una volta sola */
  function ritratto(o, da, a, luce) {
    const s = new T.Scene(), c = new T.PerspectiveCamera(30, 1, .1, 50), t = new T.WebGLRenderTarget(256, 256, { samples: 4, type: T.HalfFloatType }), k = new T.DirectionalLight(luce, 3.4), r = new T.DirectionalLight(0xffffff, .8);
    s.environment = S.environment; k.position.set(-2, 4, 3); r.position.set(3, 1, 3); c.position.set(...da); c.lookAt(...a); s.add(o, k, r);
    const vecchio = R.getClearAlpha(); R.setClearAlpha(0); R.setRenderTarget(t); R.clear(); R.render(s, c); R.setRenderTarget(null); R.setClearAlpha(vecchio); s.remove(o);
    return new T.MeshBasicMaterial({ map: t.texture, transparent: true });
  }
  function faiMuro() {
    if (cento.length) return;
    const atl = disegno(2048, 2048, x => { x.fillStyle = '#e9bd74'; x.font = `92px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; for (let i = 0; i < 100; i++) x.fillText(i + 1, (i % 10 + .5) * 204.8, (Math.floor(i / 10) + .5) * 204.8 + 6); });
    const mNum = new T.MeshBasicMaterial({ map: atl, transparent: true }), gAnta = box(.6, 1.02, .06), gVano = new T.PlaneGeometry(.64, 1.06), mVano = new T.MeshBasicMaterial({ color: 0x07090f }), gIc = new T.PlaneGeometry(.62, .62);
    const gFregio = fondi([[box(.5, .012, .01), 0, .43, .033], [box(.5, .012, .01), 0, -.43, .033], [box(.012, .87, .01), -.25, 0, .033], [box(.012, .87, .01), .25, 0, .033], [new T.SphereGeometry(.026, 10, 8), .2, -.1, .05]]);
    const mCapra = ritratto(faiCapra(), [2.1, 2.5, 4.4], [0, 1.75, .3], 0xbcd2ff), mAuto = ritratto(faiAuto(), [3.6, 2.2, 6.6], [0, .55, 0], 0xffd9a0);
    pezzo(box(1, 1, .3), lacca, 0, 0, -.2, muro).name = 'fondo'; pezzo(box(1, 1, .24), ottone, 0, 0, -.2, muro).name = 'bordo';
    for (let i = 0; i < 100; i++) {
      const g = new T.Group(), card = new T.Group(); card.position.set(-.3, 0, .05); const m = mat(0x3a060d, { roughness: .4, envMapIntensity: .4 });
      pezzo(gAnta, m, .3, 0, 0, card).castShadow = false; pezzo(gFregio, ottone, .3, 0, 0, card, false);
      const gn = new T.PlaneGeometry(.6, .6), uv = gn.attributes.uv, u = i % 10, v = 9 - Math.floor(i / 10); for (let j = 0; j < 4; j++) uv.setXY(j, (u + uv.getX(j)) / 10, (v + uv.getY(j)) / 10);
      const n = new T.Mesh(gn, mNum); n.position.set(.3, .12, .036); card.add(n); pezzo(gVano, mVano, 0, 0, 0, g, false);
      const ic = new T.Mesh(gIc, mCapra); ic.position.set(0, -.02, .015); ic.visible = false; g.add(ic); g.add(card);
      g.traverse(o => { o.userData.i = i; }); muro.add(g); cento.push({ g, card, m, ic, mCapra, mAuto, tinta: 0 });
    }
    disponiMuro();
  }
  function disponiMuro() {
    if (!cento.length) return; const col = cam.aspect < .9 ? 10 : 20, rig = 100 / col, dx = .8, dy = 1.22;
    cento.forEach((p, i) => p.g.position.set((i % col - (col - 1) / 2) * dx, (rig - 1 - Math.floor(i / col)) * dy + .85, 0));
    for (const [n, k] of [['fondo', .44], ['bordo', .56]]) { const f = muro.getObjectByName(n); f.scale.set(col * dx + k, rig * dy + k, 1); f.position.y = rig * dy / 2 + .24; }
  }
  const tinge = (i, c) => { cento[i].tinta = c; cento[i].m.emissive.setHex(c); };
  const gira1 = (p, durata, ritardo, giro) => anima('muro', durata, ritardo, t => { p.ic.visible = true; p.card.rotation.y = giro * morbido(t); });
  const muroApi = {
    reset() { faiMuro(); ferma('muro'); ferma('festa'); coriandoli.visible = false; siedi(0); cento.forEach((p, i) => { p.card.rotation.y = 0; p.ic.visible = false; p.ic.material = p.mCapra; tinge(i, 0); }); chiedi(); },
    scegli(i) { tinge(i, 0x173fae); chiedi(); }, altra(i) { tinge(i, 0x9a4b00); chiedi(); },
    apri(lista) { lista.slice().sort((a, b) => a - b).forEach((i, n) => gira1(cento[i], .5, .25 + n * .022, -1.66)); },
    fine(vince, altri) { [vince, ...altri].forEach(i => { const p = cento[i]; p.ic.material = i === vince ? p.mAuto : p.mCapra; gira1(p, .8, .1, -1.8); }); }
  };

  /* ================= INQUADRATURE ================= */
  const viste = {
    sigla: { p: [-6, 1.7, 13.5], g: [1.7, 3.6, -1], m: 7.8 }, tre: { p: [0, 2.5, 15.5], g: [0, 2.85, -1], m: 7.7 }, caso: { p: [0, 2.5, 15.5], g: [-.5, 2.85, -1], m: 8.4 }, codice: { p: [0, 2.5, 15.5], g: [-.5, 2.85, -1], m: 8.4 },
    errore: { p: [2.8, 3, 15], g: [0, 3, -1], m: 7.6 }, cento: { p: [0, 3.2, 15.5], g: [0, 3.4, -1], m: 8.9 }, sfondo: { p: [7.5, 3.6, 14.5], g: [-1, 3.6, -2], m: 6 }
  };
  let vista = 'sigla', margine = { x: 0, y: 0 }, L = innerWidth, H = innerHeight;
  const mouse = { x: 0, y: 0 }, pos = new T.Vector3(), guarda = new T.Vector3(), pos1 = new T.Vector3(), guarda1 = new T.Vector3(), marg = { x: 0, y: 0 };
  function mira() {
    const alta = cam.aspect < .9, v = viste[alta && vista === 'sigla' ? 'tre' : vista], semi = Math.tan(cam.fov * Math.PI / 360), libero = L - Math.abs(margine.x), m = alta ? (vista === 'cento' ? 4.6 : 5.6) : v.m;
    guarda1.set(...v.g); if (alta && vista === 'cento') guarda1.y = 6.9;
    const d = new T.Vector3(...v.p).sub(guarda1), dist = Math.max(d.length(), m / (semi * libero / H), (vista === 'cento' ? (alta ? 7.3 : 4.3) : 4.1) / (semi * (1 - margine.y / H)));
    if (fuoco >= 0 && set3.visible) { const q = porte[fuoco].g.position; guarda1.lerp(new T.Vector3(q.x, 2.3, q.z + .5), .62); d.x += q.x * .25; pos1.copy(guarda1).add(d.setLength(dist * .7)); }
    else pos1.copy(guarda1).add(d.setLength(dist));
    chiedi();
  }
  function vai(nome, m = { x: 0, y: 0 }) {
    if (nome !== vista) fuoco = -1; vista = nome; margine = m; const c = nome === 'cento'; if (c) faiMuro();
    muro.visible = c; set3.visible = host.visible = insegna.visible = !c; if (c) { faroScelta.intensity = 0; fascioScelta.material.uniforms.f.value = 0; }
    mira(); if (calmo) { pos.copy(pos1); guarda.copy(guarda1); Object.assign(marg, margine); }
  }

  /* effetti: alone attorno alle luci forti */
  const comp = new T.EffectComposer(R, new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: 4 }));
  comp.addPass(new T.RenderPass(S, cam)); comp.addPass(new T.UnrealBloomPass(new T.Vector2(256, 256), .5, .75, 1)); comp.addPass(new T.OutputPass());
  function misura() {
    L = innerWidth; H = innerHeight; const pr = Math.min(devicePixelRatio || 1, [1.75, 1, 1, .6][lento]);
    R.setPixelRatio(pr); R.setSize(L, H, false);
    if (lento < 2) { const k = lento ? .4 : .6; comp.setPixelRatio(pr); comp.setSize(L, H); specchio.getRenderTarget().setSize(Math.round(L * k), Math.round(H * k)); }
    specchio.visible = lento < 2; tenue.value = lento < 2 ? 1 : .22; if (lento > 1) S.traverse(o => { if (o.isSpotLight) o.castShadow = false; });
    cam.aspect = L / H; cam.updateProjectionMatrix(); disponi(); disponiMuro(); mira();
  }

  /* ================= CICLO DI DISEGNO: gira solo quando serve ================= */
  let gira = 0, prima = 0, fase = 0, coda = 0, media = 16, contati = 0;
  const chiedi = () => { coda = calmo ? 2 : 20; if (!gira) { prima = performance.now(); gira = requestAnimationFrame(giro); } };
  const vivo = () => !calmo && lento < 3 && vista !== 'sfondo';
  function giro(ora) {
    gira = 0; const vero = ora - prima, dt = Math.min(.25, Math.max(0, vero / 1000)); prima = ora;
    media += (Math.min(vero, 400) - media) * .1;
    if (!calmo && lento < 3 && ++contati > 24 && media > 42) { lento++; contati = 0; media = 16; misura(); }
    const lista = moti; moti = [];
    for (const m of lista) { m.t += dt; const t = Math.min(1, m.t / m.durata); if (t >= 0) m.passo(t); if (t < 1) moti.push(m); else m.dopo?.(); }
    if (moti.length) coda = 20;
    const k = calmo ? 1 : 1 - Math.exp(-dt * 2.6); pos.lerp(pos1, k); guarda.lerp(guarda1, k); marg.x += (margine.x - marg.x) * k; marg.y += (margine.y - marg.y) * k;
    if (pos.distanceTo(pos1) > .01 || Math.abs(marg.x - margine.x) > .5) coda = 20;
    const amb = vivo() ? 1 : 0, s = ora / 1000;
    cam.position.copy(pos); cam.position.x += amb * (mouse.x * .8 + (vista === 'sigla' ? Math.sin(s / 5) * 1.6 : Math.sin(s / 7) * .25)); cam.position.y = Math.max(.9, cam.position.y - amb * mouse.y * .3);
    cam.lookAt(guarda); cam.setViewOffset(L, H, marg.x / 2, marg.y / 2, L, H);
    if (amb) {
      const f = Math.floor(s * 5); if (f !== fase) { fase = f; rincorri(f % 4); facce[4].color.copy(Math.random() < .13 ? hdr(.35, .18, .07) : hdr(1.9, 1.12, .5)); }
      host.userData.t.rotation.set(Math.sin(s * .8) * .04, Math.sin(s * .55) * .22, Math.sin(s * .4) * .05); host.scale.y = 1.14 * (1 + Math.sin(s * 1.6) * .004);
      capre.forEach((c, i) => c.userData.testa.rotation.set(Math.sin(s * 1.3 + i) * .08, Math.sin(s * .7 + i * 2) * .3, Math.sin(s * 1.9 + i * 2) * .07));
      foschia.forEach((n, i) => { n.position.x += Math.sin(s * .13 + i) * .003; n.material.rotation += .0006 * (i % 2 ? 1 : -1); }); polvere.rotation.y = Math.sin(s * .05) * .2; polvere.position.y = Math.sin(s * .17) * .35;
    }
    lento < 2 ? comp.render() : R.render(S, cam);
    if (amb || --coda > 0) gira = requestAnimationFrame(giro);
  }

  /* ================= CLIC E PASSAGGIO DEL MOUSE ================= */
  const raggio = new T.Raycaster(), pt = new T.Vector2();
  function sotto(x, y) {
    pt.set(x / L * 2 - 1, 1 - y / H * 2); cam.updateMatrixWorld(); raggio.setFromCamera(pt, cam);
    const h = raggio.intersectObjects(muro.visible ? [muro] : [set3], true).find(o => o.object.userData.i !== undefined && !o.object.isSprite); return h ? h.object.userData.i : -1;
  }
  function sopra(i) {
    if (muro.visible) cento.forEach((p, j) => { if (!p.tinta) p.m.emissive.setHex(j === i ? 0x7a1a24 : 0); }); else porte.forEach((p, j) => { if (!p.mia) p.filo.material.color.copy(FILO[j === i ? 1 : 0]); });
    chiedi();
  }
  addEventListener('resize', misura); addEventListener('pointermove', e => { mouse.x = e.clientX / L * 2 - 1; mouse.y = e.clientY / H * 2 - 1; }, { passive: true });
  misura(); pos.copy(pos1); guarda.copy(guarda1); reset3();
  return { stato: () => ({ lento, media: Math.round(media) }), vai, reset3, mia, apri, conduttore, tubi, festa, cento: muroApi, sotto, sopra };
}
