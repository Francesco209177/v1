/*
 * Il teatro: sala cotta in Blender, sipario, cento palchi con le tendine, portale con le porte scorrevoli, luci e pavimento lucido.
 */
import * as T from 'three';
import { modello, texture, json } from './dati.js';
import { ambiente, materiale, vesti } from './materiali.js';
import { faiAmbiente } from './motore.js';
import { anima, curve, ferma, mischia, taglia, calmo } from './moto.js';

const V = (x, y, z) => new T.Vector3(x, y, z);
const PALCO = 1;                                   // strato degli oggetti che si specchiano nel pavimento
const mappa = nome => { const t = texture(nome, { ripeti: false, ribalta: false }); t.channel = 1; return t; };
/* rumore di valore in due righe, per polvere e tessuti */
const alea = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(20631);

export async function creaTeatro(M) {
  const S = new T.Scene();
  S.background = new T.Color(0x020102);
  const [mis, scale, sala, arredi, palco] = await Promise.all([json('sala.json'), json('scale.json'), modello('sala.glb'), modello('arredi.glb'), modello('palco.glb')]);
  const giri = await Promise.all(['sala_giro.webp', 'palco_giro.webp'].map(n => { const t = texture(n, { ripeti: false }); return t.userData.pronta; }));
  const envSala = faiAmbiente(M.R, giri[0], scale.sala_giro), envPalco = faiAmbiente(M.R, giri[1], scale.palco_giro);
  S.environment = envPalco;

  /* ================= SALA ================= */
  const aSala = ambiente({ a: mappa('sala_casa.webp'), b: mappa('sala_scena.webp'), scale: [scale.casa, scale.scena], env: envSala, media: .22, centroA: [0, 11.5, 13.4], centroB: [0, 4, 0] });
  const gSala = new T.Group();
  S.add(gSala);
  gSala.add(vesti(sala.scene, aSala));
  const boccascena = sala.scene.getObjectByName('boccascena');
  arredi.scene.updateMatrixWorld(true);
  const pezzo = n => arredi.scene.getObjectByName(n);

  const posto = (p, a, k = 1) => new T.Matrix4().compose(V(...p), new T.Quaternion().setFromAxisAngle(V(0, 1, 0), a), V(k, k, k));
  /* luce della sala per gli oggetti ripetuti: niente fari, solo l'ambiente dosato */
  const luceSala = { value: 1 };
  const fioco = (m, k = 1, quanta = luceSala) => { m.onBeforeCompile = s => { s.uniforms.luceSala = quanta; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float luceSala;').replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\nreflectedLight.directDiffuse=vec3(0.);reflectedLight.directSpecular=vec3(0.);').replace('#include <opaque_fragment>', `outgoingLight*=luceSala*${k.toFixed(2)};\n#include <opaque_fragment>`); }; m.customProgramCacheKey = () => 'fioco' + k; return m; };
  const poltrone = new T.Group(), aFile = [];                   // aFile: copie ordinate per fila (vedi aggiorna)
  {
    mis.poltrone.sort((a, b) => a[2] - b[2]);                    // dalla prima fila all'ultima
    const P = mis.poltrone.map(p => posto(p.slice(0, 3), p[3]));
    pezzo('poltrona').traverse(o => {
      if (!o.isMesh) return;
      const m = fioco(materiale(o.material.name).clone(), .9); m.envMap = envSala; m.sheen = 0;
      const im = new T.InstancedMesh(o.geometry, m, P.length); P.forEach((p, i) => im.setMatrixAt(i, p.clone().multiply(o.matrixWorld))); im.frustumCulled = false; im.userData.z = mis.poltrone.map(p => p[2]); aFile.push(im); poltrone.add(im);
    });
  }
  gSala.add(poltrone);

  /* candelabri, lampadario e ribalta: ottone, cristallo e lampadine con il loro alone */
  const cristallo = new T.MeshPhysicalMaterial({ color: 0xffffff, roughness: .02, metalness: 0, transparent: true, opacity: .34, envMap: envSala, envMapIntensity: 3.2, specularIntensity: 1, ior: 2.2, depthWrite: false });
  fioco(cristallo, 1.6);
  const accese = { casa: new T.MeshBasicMaterial({ toneMapped: false }), ribalta: new T.MeshBasicMaterial({ toneMapped: false }) };
  const luceRib = { value: 0 };
  const mObj = (n, tipo) => n === 'luce_calda' ? accese[tipo] : n === 'cristallo' ? cristallo : (() => { const m = fioco(materiale(n).clone(), 1, tipo === 'ribalta' ? luceRib : luceSala); m.envMap = tipo === 'ribalta' ? envPalco : envSala; return m; })();
  const girati = p => posto(p.slice(0, 3), Math.atan2(-p[3], -p[5]));
  for (const [nome, P, tipo] of [['candelabro', mis.candelabri.map(girati), 'casa'], ['conchiglia', mis.ribalta.map(p => posto(p, 0)), 'ribalta'], ['lampadario', [posto(mis.lampadario, 0)], 'casa']]) {
    pezzo(nome).traverse(o => { if (!o.isMesh) return; const im = new T.InstancedMesh(o.geometry, mObj(o.material.name, tipo), P.length); P.forEach((p, i) => im.setMatrixAt(i, p.clone().multiply(o.matrixWorld))); im.frustumCulled = false; im.renderOrder = o.material.name === 'cristallo' ? 3 : 0; gSala.add(im); });
  }
  /* aloni morbidi attorno alle luci */
  const tAlone = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64); [[0, 255], [.05, 150], [.14, 58], [.32, 17], [.6, 4], [1, 0]].forEach(([k, v]) => r.addColorStop(k, `rgb(${v},${v},${v})`)); g.fillStyle = r; g.fillRect(0, 0, 128, 128); const t = new T.CanvasTexture(c); t.colorSpace = T.NoColorSpace; return t; })();
  function aloni(P, dim, col) {
    const g = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(P.flat(), 3));
    const m = new T.ShaderMaterial({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { t: { value: tAlone }, d: { value: dim }, c: { value: new T.Color(...col) }, k: { value: 1 }, h: { value: 1 } },
      vertexShader: 'uniform float d,h;void main(){vec4 q=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*q;gl_PointSize=min(d*h/-q.z,220.);}', fragmentShader: 'uniform sampler2D t;uniform vec3 c;uniform float k;void main(){gl_FragColor=vec4(c*texture2D(t,gl_PointCoord).r*k,1.);}' });
    M.quando((l, h) => { m.uniforms.h.value = h * Math.min(devicePixelRatio, M.livello.pr); });
    const p = new T.Points(g, m); p.frustumCulled = false; p.renderOrder = 4; return p;
  }
  const alCasa = aloni([...mis.candelabri.map(p => [p[0] - p[3] * .16, p[1] + .20, p[2] - p[5] * .16]), ...pezzo('lampadario').userData.bulbi.map(b => [b[0] + mis.lampadario[0], b[1] + mis.lampadario[1], b[2] + mis.lampadario[2]])], 1.15, [1, .50, .18]);
  const alRibalta = aloni(mis.ribalta.map(p => [p[0], p[1] + .10, p[2]]), .8, [1, .52, .20]);
  gSala.add(alCasa, alRibalta);

  /* ================= SIPARIO: due teli di velluto che si raccolgono ai lati ================= */
  const uSip = { ap: { value: 0 }, vento: { value: 0 }, tempo: { value: 0 } };
  const SIP = `uniform float ap,vento,tempo;
    vec3 telo(vec2 q){float X=7.95,H=8.95;float nodo=exp(-pow((q.y-.60)/.30,2.));
      float a=clamp(ap*1.25-.25*q.y*(1.-ap),0.,1.);a=a*a*(3.-2.*a);
      float w=mix(1.015,mix(.30,.13,nodo),a);w=mix(w,max(w,.27),smoothstep(.5,0.,q.y)*a);
      float x=X-q.x*X*w;float r=w/1.75;float A=.165*sqrt(max(.05,1.-r*r));
      float f=q.x*19.*6.28318+.9*sin(q.x*23.+1.)+.35*sin(q.y*5.+q.x*31.);
      float z=A*(sin(f)+.22*sin(2.*f+1.3))*(.55+.45*smoothstep(0.,.25,q.y));
      z+=vento*.16*sin(q.x*9.+tempo*2.1+q.y*3.)*q.y;x+=vento*.05*sin(q.y*4.+tempo*1.7)*q.y;
      return vec3(x,H*(1.-q.y)+.02,z);}`;
  const gSip = new T.Group(); gSip.position.set(0, 0, 1.75); S.add(gSip);
  function telo(da, a, mat, dz) {
    const nx = 400, ny = 26, g = new T.PlaneGeometry(1, 1, nx, Math.max(2, Math.round(ny * (a - da)))), p = g.attributes.position, u = g.attributes.uv;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i) + .5, y = da + (a - da) * (.5 - p.getY(i)); p.setXYZ(i, x, y, 0); u.setXY(i, x * 7.95 * 1.75, y * 8.95); }
    for (const lato of [-1, 1]) {
      const m = mat.clone(); m.side = T.DoubleSide;
      m.onBeforeCompile = s => { Object.assign(s.uniforms, uSip); if (mat.name === 'velluto_rosso') s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight*=vec3(1.,.6,.46);\n#include <opaque_fragment>');      // rosso anche sotto il controluce blu
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + SIP).replace('#include <beginnormal_vertex>', `vec2 q0=position.xy;float e=.0009;vec3 p0=telo(q0);vec3 tx=telo(q0+vec2(e,0.))-p0,ty=telo(q0+vec2(0.,.01))-p0;vec3 objectNormal=normalize(cross(ty,tx));objectNormal.x*=${lato}.;p0.x*=${lato}.;p0.z+=${dz.toFixed(3)};if(objectNormal.z<0.)objectNormal=-objectNormal;/* il telo destro e' specchiato: la scheda gira le normali, qui si compensa */objectNormal*=${-lato}.;`).replace('#include <begin_vertex>', 'vec3 transformed=p0;'); };
      m.customProgramCacheKey = () => 'sip' + lato + dz + mat.name;
      const o = new T.Mesh(g, m); o.frustumCulled = false; o.receiveShadow = true; o.castShadow = false; o.layers.enable(PALCO); gSip.add(o);
    }
  }
  telo(0, .965, materiale('velluto_rosso'), 0);
  telo(.945, .968, materiale('oro'), .014); telo(.905, .915, materiale('oro'), .012);
  telo(.966, .998, materiale('oro', null, { roughness: 1.6 }), .004);

  /* ================= PALCOSCENICO ================= */
  const aPalco = ambiente({ a: mappa('palco_scena.webp'), scale: [scale.palco, 0], env: envPalco, media: .16, centroA: [0, 8, 8], centroB: [0, 3, -4] }); aPalco.vive = true;
  const gPalco = new T.Group(); S.add(gPalco);
  const N = n => palco.scene.getObjectByName(n);
  const nicchie = [1, 2, 3].map(i => { const a = ambiente({ a: mappa('palco_nicchie.webp'), scale: [scale.nicchie, 0], env: envPalco, media: .5, centroA: [(i - 2) * 4.1, 3.2, -5], centroB: [0, 3, 0] }); a.dosa(0); return a; });
  const prendiN = n => { const o = N(n); gPalco.add(o); return o; };
  for (const n of ['portale', 'quinte']) vesti(prendiN(n), aPalco);
  /* la mantovana sta davanti ai fari: velluto piu' cupo, senno' ruba la scena */
  const cupo = materiale('velluto_rosso', aPalco, { envMapIntensity: .4 }); cupo.color.multiplyScalar(.13);
  gPalco.traverse(o => { if (o.isMesh && o.material.name === 'velluto_rosso') o.material = cupo; });
  [1, 2, 3].forEach(i => vesti(prendiN('nicchia' + i), nicchie[i - 1]));
  const porte = [1, 2, 3].map(i => {
    const s = vesti(prendiN(`anta${i}s`)), d = vesti(prendiN(`anta${i}d`)), num = prendiN('numero' + i), filo = prendiN('filo' + i);
    const mn = new T.MeshBasicMaterial({ toneMapped: false }), mf = new T.MeshBasicMaterial({ toneMapped: false });
    num.traverse(o => { if (o.isMesh) o.material = o.material.name === 'luce_calda' ? mn : materiale('ottone'); });
    filo.traverse(o => { if (o.isMesh) o.material = mf; });
    const x = (i - 2) * 4.1;
    [s, d].forEach(a => a.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } }));
    return { i: i - 1, x, xs: s.position.x, xd: d.position.x, s, d, cifra: num, mn, mf, ap: 0, filo: 0, num: .25, amb: nicchie[i - 1] };
  });
  gPalco.traverse(o => { o.layers.enable(PALCO); });

  /* pavimento di marmo nero lucido: specchia davvero quello che ha davanti */
  const spec = { tex: null, cam: new T.PerspectiveCamera(), mat: new T.Matrix4(), rt: null };
  const uSpec = { tS: { value: null }, mS: { value: spec.mat }, kS: { value: 1 }, lS: { value: 6 } };
  const mPav = materiale('marmo_nero').clone(); mPav.envMap = envPalco; mPav.clearcoat = 0; mPav.envMapIntensity = .5; mPav.color.setRGB(.55, .55, .58);
  mPav.onBeforeCompile = s => {
    Object.assign(s.uniforms, uSpec);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 mS;varying vec4 vS;varying vec3 vW;').replace('#include <project_vertex>', '#include <project_vertex>\nvec4 wS=modelMatrix*vec4(transformed,1.);vS=mS*wS;vW=wS.xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tS;uniform float kS,lS;varying vec4 vS;varying vec3 vW;')
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        {vec2 q=vS.xy/vS.w;vec3 nw=inverseTransformDirection(normal,viewMatrix);q+=nw.xz*.035;
        float ru=clamp(material.roughness,.02,1.);float lv=ru*lS;vec3 r=textureLod(tS,q,lv).rgb*.4+(textureLod(tS,q+vec2(0.,.006+.02*ru),lv).rgb+textureLod(tS,q-vec2(0.,.006+.02*ru),lv).rgb)*.2+(textureLod(tS,q+vec2(.004+.012*ru,0.),lv).rgb+textureLod(tS,q-vec2(.004+.012*ru,0.),lv).rgb)*.1;
        radiance=mix(radiance,min(r,vec3(14.))*1.25,kS);}`)
      /* filetti d'ottone intarsiati: due cerchi e i raggi */
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec2 pp=vW.xz-vec2(0.,.2);float rr=length(pp),aa=atan(pp.y,pp.x);float fw=fwidth(rr)+.002;
        float fil=max(1.-smoothstep(.012,.012+fw,abs(rr-3.05)),1.-smoothstep(.022,.022+fw,abs(rr-3.2)));fil=max(fil,1.-smoothstep(.014,.014+fw,abs(rr-1.05)));
        float ra=abs(fract(aa/6.28318*24.+.5)-.5)/24.*6.28318*rr;fil=max(fil,(1.-smoothstep(.007,.007+fw,ra))*step(1.05,rr)*step(rr,3.05));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.66,.42,.16),fil);roughnessFactor=mix(roughnessFactor*.62,.24,fil);`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor=mix(metalnessFactor,1.,fil);');
  };
  mPav.customProgramCacheKey = () => 'pav';
  const pav = new T.Mesh(new T.PlaneGeometry(22, 13.2, 1, 1), mPav);
  { const p = pav.geometry.attributes.position, u = pav.geometry.attributes.uv; for (let i = 0; i < p.count; i++) u.setXY(i, p.getX(i), p.getY(i)); }
  pav.rotation.x = -Math.PI / 2; pav.position.set(0, .002, -3.6); pav.receiveShadow = true; gPalco.add(pav);
  M.quando((l, h) => { spec.rt?.dispose(); spec.rt = null; if (!M.livello.rif) { uSpec.kS.value = 0; return; } const k = M.liv ? .42 : .6, w = Math.round(l * k * Math.min(1.5, devicePixelRatio)), q = Math.round(h * k * Math.min(1.5, devicePixelRatio)); spec.rt = new T.WebGLRenderTarget(w, q, { type: T.HalfFloatType, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter, samples: 0 }); uSpec.tS.value = spec.rt.texture; uSpec.kS.value = 1; uSpec.lS.value = Math.log2(Math.max(w, q)) * .55; });
  const piano = new T.Plane(), clip = new T.Vector4(), qv = new T.Vector4();
  function rifletti(cam) {
    if (!spec.rt || !gPalco.visible || cam.position.y < .02) return;
    const c = spec.cam; c.copy(cam, false); c.layers.set(PALCO);
    const g = cam.getWorldDirection(V(0, 0, 0)), up = V(0, 1, 0).applyQuaternion(cam.quaternion);
    c.position.set(cam.position.x, -cam.position.y, cam.position.z); c.up.set(up.x, -up.y, up.z); c.lookAt(cam.position.x + g.x, -(cam.position.y + g.y), cam.position.z + g.z);
    c.scale.set(1, 1, 1); c.updateMatrixWorld(); c.matrixWorldInverse.copy(c.matrixWorld).invert(); c.projectionMatrix.copy(cam.projectionMatrix);
    spec.mat.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    /* taglia via tutto quello che sta sotto il pavimento */
    piano.set(V(0, 1, 0), .004).applyMatrix4(c.matrixWorldInverse); clip.set(piano.normal.x, piano.normal.y, piano.normal.z, piano.constant);
    const P = c.projectionMatrix.elements; qv.set((Math.sign(clip.x) + P[8]) / P[0], (Math.sign(clip.y) + P[9]) / P[5], -1, (1 + P[10]) / P[14]); clip.multiplyScalar(2 / clip.dot(qv));
    P[2] = clip.x; P[6] = clip.y; P[10] = clip.z + 1; P[14] = clip.w;
    const om = M.R.shadowMap.autoUpdate; M.R.shadowMap.autoUpdate = false; pav.visible = false;
    M.R.setRenderTarget(spec.rt); M.R.clear(); M.R.render(S, c); M.R.setRenderTarget(null); pav.visible = true; M.R.shadowMap.autoUpdate = om;
  }

  /* ================= LUCI DI SCENA ================= */
  const emi = new T.HemisphereLight(0x3a3f5c, 0x4a2a14, 0); S.add(emi);
  const faro = (p, g, c, a, om) => { const l = new T.SpotLight(new T.Color(...c), 0, 0, a, .7, 0); l.position.set(...p); l.target.position.set(...g); if (om) { l.castShadow = true; l.shadow.mapSize.set(M.livello.om || 512, M.livello.om || 512); l.shadow.bias = -.0004; l.shadow.normalBias = .02; l.shadow.radius = 4; l.shadow.camera.near = 4; l.shadow.camera.far = 26; } S.add(l, l.target); return l; };
  const F = {
    chiave: faro([-1.4, 9.8, 10.4], [1.1, 1.5, -2.2], [1, .80, .58], .60, true),
    segui: faro([3.4, 10.4, 13], [0, 1.2, 0], [1, .92, .80], .085, false),
    controA: faro([-6.4, 7.4, -2.2], [.6, 1, .8], [.42, .55, 1], .62, false), controB: faro([6.4, 7.4, -2.2], [-.6, 1, .8], [1, .56, .30], .62, false),
    nicchia: faro([0, 3.3, -4.6], [0, .3, 1.6], [1, 1, 1], .62, false)
  };
  F.nicchia.penumbra = 1;
  /* fasci visibili nel pulviscolo */
  const fasci = [];
  function fascio(l, raggio, forza) {
    const m = new T.ShaderMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, uniforms: { c: { value: l.color }, f: { value: 0 }, tempo: uSip.tempo },
      vertexShader: 'varying vec3 n,v,w;varying float h;void main(){h=uv.y;n=normalize(normalMatrix*normal);vec4 q=modelViewMatrix*vec4(position,1.);v=normalize(-q.xyz);w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*q;}',
      fragmentShader: 'uniform vec3 c;uniform float f,tempo;varying vec3 n,v,w;varying float h;float r(vec3 p){vec3 i=floor(p),q=fract(p);q=q*q*(3.-2.*q);\n#define H(a) fract(sin(dot(i+a,vec3(127.1,311.7,74.7)))*43758.5453)\nreturn mix(mix(mix(H(vec3(0,0,0)),H(vec3(1,0,0)),q.x),mix(H(vec3(0,1,0)),H(vec3(1,1,0)),q.x),q.y),mix(mix(H(vec3(0,0,1)),H(vec3(1,0,1)),q.x),mix(H(vec3(0,1,1)),H(vec3(1,1,1)),q.x),q.y),q.z);}void main(){float b=pow(abs(dot(normalize(n),normalize(v))),2.4);float k=.55+.45*r(w*.8+vec3(tempo*.12,-tempo*.05,0.))+.25*r(w*2.3-vec3(0.,tempo*.1,tempo*.07));gl_FragColor=vec4(c*f*b*k*smoothstep(0.,.5,h)*(.25+.75*h),1.);}' });
    const o = new T.Mesh(new T.ConeGeometry(1, 1, 40, 1, true), m); o.renderOrder = 6; o.frustumCulled = false; S.add(o);
    fasci.push(() => { const a = l.position, b = l.target.position, d = a.distanceTo(b) * 1.04; o.scale.set(raggio * d, d, raggio * d); o.position.copy(a).lerp(b, .52); o.quaternion.setFromUnitVectors(V(0, 1, 0), a.clone().sub(b).normalize()); m.uniforms.f.value = l.intensity * forza; o.visible = l.intensity > .02; });
  }
  fascio(F.segui, .072, .030); fascio(F.controA, .22, .018); fascio(F.controB, .22, .014);
  /* pulviscolo */
  const pol = aloni(Array.from({ length: 420 }, () => [(alea() - .5) * 15, .3 + alea() * 7.5, -3 + alea() * 10]), .030, [1, .82, .60]); S.add(pol);

  /* ================= CENTO PALCHI: tendine, targhe, luci ================= */
  const NP = mis.palchi.length, gCento = new T.Group(); S.add(gCento);
  const base = mis.palchi.map(b => { const n = V(...b.n), t = V(-n.z, 0, n.x); return new T.Matrix4().makeBasis(t, V(0, 1, 0), n.clone().negate()).setPosition(V(...b.p)); });
  const uPal = { value: 0 };
  const luceP = new T.InstancedBufferAttribute(new Float32Array(NP * 3), 3), apP = new T.InstancedBufferAttribute(new Float32Array(NP), 1);
  const larga = mis.passo - .16, alta = 1.36;
  {
    const nx = 22, ny = 5;
    for (const lato of [-1, 1]) {
      const g = new T.PlaneGeometry(1, 1, nx, ny), p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + .5, p.getY(i) + .5, 0);
      g.setAttribute('apre', apP); g.setAttribute('tinta', luceP);
      const m = materiale('velluto_rosso').clone(); m.side = T.DoubleSide; m.envMap = envSala; m.sheen = 0;
      m.onBeforeCompile = s => {
        s.uniforms.luceSala = luceSala; s.uniforms.uPal = uPal;
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float apre;attribute vec3 tinta;varying vec3 vT;varying float vF,vAp;').replace('#include <beginnormal_vertex>', `vec2 q0=position.xy;float w=mix(1.03,.16,apre)*${(larga / 2).toFixed(3)};float fa=q0.x*44.+1.3*sin(q0.x*9.);float am=mix(.030,.055,apre);vec3 p0=vec3(${lato}.*(${(larga / 2).toFixed(3)}-q0.x*w),.90+q0.y*${alta.toFixed(2)},-.16+am*sin(fa));vec3 objectNormal=normalize(vec3(${lato}.*am*44.*cos(fa)/max(w,.05),0.,1.))*${-lato}.;vT=tinta;vAp=apre;vF=.5+.5*sin(fa);`).replace('#include <begin_vertex>', 'vec3 transformed=p0;');
        s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float luceSala,uPal;varying vec3 vT;varying float vF,vAp;').replace('#include <lights_fragment_begin>', '#include <lights_fragment_begin>\nreflectedLight.directDiffuse=vec3(0.);reflectedLight.directSpecular=vec3(0.);').replace('#include <opaque_fragment>', 'outgoingLight=(outgoingLight*(luceSala*.8+.05+uPal*.25)+diffuseColor.rgb*vec3(1.,.72,.55)*uPal*.85)*(.22+.78*vF)+diffuseColor.rgb*vT*(.25+.75*vF)*1.4+vT*uPal*(1.-vAp)*(.05+.17*vF);\n#include <opaque_fragment>');
      };
      m.customProgramCacheKey = () => 'tendina' + lato;
      const o = new T.InstancedMesh(g, m, NP); base.forEach((b, i) => o.setMatrixAt(i, b)); o.frustumCulled = false; gCento.add(o);
    }
  }
  /* bagliore in fondo al palco e, davanti, capra o auto */
  const icone = texture('icone.webp', { ripeti: false, colore: true });
  const quale = new T.InstancedBufferAttribute(new Float32Array(NP), 1);
  const pannello = (w, h, y, z, fs, extra = {}) => {
    const g = new T.PlaneGeometry(w, h); g.translate(0, y, z); g.setAttribute('tinta', luceP); g.setAttribute('apre', apP); g.setAttribute('quale', quale);
    const m = new T.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { t: { value: icone }, a: { value: tAlone } }, vertexShader: 'attribute vec3 tinta;attribute float apre,quale;varying vec3 vT;varying float vA,vQ;varying vec2 v;void main(){v=uv;vT=tinta;vA=apre;vQ=quale;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}', fragmentShader: 'uniform sampler2D t,a;varying vec3 vT;varying float vA,vQ;varying vec2 v;void main(){' + fs + '}', ...extra });
    const o = new T.InstancedMesh(g, m, NP); base.forEach((b, i) => o.setMatrixAt(i, b)); o.frustumCulled = false; gCento.add(o); return o;
  };
  const fondo = pannello(larga, 1.5, 1.62, -1.2, 'vec2 d=(v-vec2(.5,.45))*vec2(1.,1.1);float k=exp(-dot(d,d)*7.);gl_FragColor=vec4(min(vT,vec3(1.4,.8,.5))*k*(vQ>.5?1.1:.28)*smoothstep(0.,.4,vA),1.);', { blending: T.AdditiveBlending });
  fondo.renderOrder = 1;
  for (let i = 0; i < NP; i++) if (i % 20 === 0 || i % 20 === 19) fondo.setMatrixAt(i, new T.Matrix4().makeScale(0, 0, 0));   // ai due estremi si vedrebbe da fuori
  /* capra e auto sono figure piatte: si girano verso chi guarda dal palcoscenico */
  const figure = pannello(1.24, 1.42, 1.33, 0, 'if(vA<.25||vQ<-.5)discard;vec4 c=texture2D(t,vQ>.5?vec2(.53,-.05)+v*vec2(.40,.90):vec2(.095,.139)+v*vec2(.345,.771));float k=smoothstep(.25,.7,vA);gl_FragColor=vec4(c.rgb*(.34+min(vT,vec3(1.))*.95)*k,c.a*k);');
  figure.renderOrder = 2;
  mis.palchi.forEach((b, i) => {
    const vx = b.p[0], vz = b.p[2] + 5, l = Math.hypot(vx, vz), cos = (vx * b.n[0] + vz * b.n[2]) / l, k = .32 / Math.max(cos, .3) / l;      // un po' dentro il palco, lungo lo sguardo
    figure.setMatrixAt(i, new T.Matrix4().makeRotationY(Math.atan2(-vx, -vz)).setPosition(vx * (1 + k), b.p[1], vz * (1 + k) - 5));
  });
  /* targa ovale col numero, sul medaglione del parapetto */
  const tNum = (() => { const c = document.createElement('canvas'); c.width = 1280; c.height = 1280; const g = c.getContext('2d'); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.font = '84px Limelight,Georgia,serif'; for (let i = 0; i < 100; i++) g.fillText(i + 1, (i % 10 + .5) * 128, (Math.floor(i / 10) + .5) * 128 + 6); const t = new T.CanvasTexture(c); t.colorSpace = T.NoColorSpace; t.anisotropy = 8; return t; })();
  const luceT = new T.InstancedBufferAttribute(new Float32Array(NP * 3).fill(.5), 3), uTar = { t: { value: tNum }, k: { value: 0 } };
  {
    const g = new T.PlaneGeometry(.50, .42); g.rotateX(-.10); g.translate(0, .245, .262); g.setAttribute('tinta', luceT); g.setAttribute('num', new T.InstancedBufferAttribute(Float32Array.from({ length: NP }, (_, i) => i), 1));
    const m = new T.ShaderMaterial({ transparent: true, uniforms: uTar, vertexShader: 'attribute vec3 tinta;attribute float num;varying vec3 vT;varying vec2 v,q;void main(){v=uv;vT=tinta;q=(vec2(mod(num,10.),9.-floor(num/10.))+uv*vec2(.96,.82)+vec2(.02,.09))/10.;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}', fragmentShader: 'uniform sampler2D t;uniform float k;varying vec3 vT;varying vec2 v,q;void main(){vec2 d=(v-.5)*2.;float r=length(d);float e=fwidth(r)*1.5;float a=1.-smoothstep(1.-e,1.,r);float n=texture2D(t,q).r;vec3 c=mix(vec3(.006,.004,.005),vT,n)+vT*.12*smoothstep(.80,.9,r);gl_FragColor=vec4(c,a*k);}' });
    const o = new T.InstancedMesh(g, m, NP); base.forEach((b, i) => o.setMatrixAt(i, b)); o.frustumCulled = false; o.renderOrder = 2; gCento.add(o);
  }
  gCento.visible = false;
  const TINTE = { spento: [0, 0, 0], chiuso: [.5, .30, .12], scelto: [.16, .55, 2.6], altro: [2.6, .95, .08], capra: [.16, .26, .46], auto: [3.4, 1.7, .45] };
  const cento = {
    gruppo: gCento, NP,
    mostra(k) { gCento.visible = k > .01; uTar.k.value = uPal.value = k; },
    metti(i, { ap, tinta, targa, icona } = {}) {
      if (ap != null) { apP.array[i] = ap; apP.needsUpdate = true; }
      if (tinta) { luceP.array.set(tinta, i * 3); luceP.needsUpdate = true; }
      if (targa) { luceT.array.set(targa, i * 3); luceT.needsUpdate = true; }
      if (icona != null) { quale.array[i] = icona; quale.needsUpdate = true; }
    },
    reset() { ferma('cento'); for (let i = 0; i < NP; i++) cento.metti(i, { ap: 0, tinta: TINTE.spento, targa: TINTE.chiuso, icona: -1 }); },
    /* apre un palco: la tendina scorre, dentro si accende la luce */
    apri(i, cosa, ritardo = 0, durata = .55) { const c = TINTE[cosa]; cento.metti(i, { icona: cosa === 'auto' ? 1 : 0 }); anima(durata, t => cento.metti(i, { ap: t, tinta: c.map(v => v * t), targa: TINTE.chiuso.map((v, q) => mischia(v, c[q] * .35, t)) }), { ritardo, gruppo: 'cento', curva: curve.esce }); },
    segna(i, cosa) { const c = TINTE[cosa]; anima(.5, t => cento.metti(i, { tinta: c.map(v => v * t * .8), targa: c.map((v, q) => mischia(TINTE.chiuso[q], v * 1.4 + .04, t)) }), { gruppo: 'cento' }); },
    TINTE
  };
  cento.reset();

  /* ================= COMANDI ================= */
  const CAL = [1, .50, .19];
  const st = { casa: 1, scena: 0, sip: 0, ribalta: 0, ambiente: 1 };
  const T_ = {
    S, F, porte, cento, mis, gSala, gPalco, gSip, boccascena, PALCO, aSala, aPalco, envPalco, envSala, spec, rifletti, pav, stato: st, polvere: pol,
    /* luci della sala (0-1) e del palco (0-1) */
    luci(casa, scena) {
      st.casa = casa; st.scena = scena;
      aSala.dosa(casa * .62, scena * .9); luceSala.value = casa * .62 + scena * .06 + .008; aPalco.dosa(scena * 1.12);
      accese.casa.color.setRGB(...CAL).multiplyScalar(.05 + 7.5 * casa); alCasa.material.uniforms.k.value = casa * .95;
      accese.ribalta.color.setRGB(...CAL).multiplyScalar(.04 + 5 * st.ribalta); alRibalta.material.uniforms.k.value = st.ribalta * .8; luceRib.value = .02 + scena * .10 + st.ribalta * .22;
      S.environmentIntensity = .05 + scena * .55; emi.intensity = .05 + scena * .34;
      pol.material.uniforms.k.value = scena * .30; pol.visible = scena > .02;
    },
    sipario(a) { st.sip = a; uSip.ap.value = a; gSip.visible = true; },
    vento(v) { uSip.vento.value = v; },
    porta(i, a) { const p = porte[i], w = a * 1.165; p.ap = a; p.s.position.x = p.xs - w; p.d.position.x = p.xd + w; },
    filo(i, v, col = CAL) { const p = porte[i]; p.filo = v; p.mf.color.setRGB(...col).multiplyScalar(.03 + v * 7); },
    cifre(v) { porte.forEach(p => { p.cifra.visible = v; }); },
    numero(i, v, col = CAL) { const p = porte[i]; p.num = v; p.mn.color.setRGB(...col).multiplyScalar(.05 + v * 5); },
    /* luce dentro la nicchia: calda per l'auto, fredda per la capra */
    nicchia(i, v, col) { const p = porte[i]; p.amb.dosa(v); p.amb.tinta?.value.setRGB(...col); if (v > 0 || T_.accesa === i) { T_.accesa = i; F.nicchia.position.x = F.nicchia.target.position.x = p.x; F.nicchia.color.setRGB(...col); F.nicchia.intensity = v * 2.1; } },
    aFile,
    aggiorna(t, dt, cam) {
      /* chi guarda il palco non vede le file alle sue spalle: non si disegnano */
      const limite = cam.matrixWorld.elements[10] > 0 ? cam.position.z + .6 : 1e9;
      aFile.forEach(im => { const z = im.userData.z; let n = 0; while (n < z.length && z[n] < limite) n++; im.count = n; im.visible = n > 0; });
      uSip.tempo.value = t; fasci.forEach(f => f()); pol.rotation.y = Math.sin(t * .05) * .1; pol.position.y = Math.sin(t * .13) * .25; }
  };
  T_.luci(1, 0); [0, 1, 2].forEach(i => { T_.filo(i, 0); T_.numero(i, .25); });
  return T_;
}
