/*
 * I materiali del teatro. Ogni nome e' lo stesso usato nei modelli.
 * Quelli "cotti" prendono la luce dalle mappe calcolate in Blender: niente luci in tempo reale, quindi costano poco.
 */
import * as T from 'three';
import { texture } from './dati.js';

/* c: texture di colore; lato: quanti metri copre una ripetizione; rug/met: moltiplicatori; norm: forza del rilievo */
const RICETTE = {
  velluto_rosso: { t: 'velluto', lato: .55, norm: 1, lucentezza: 1, tinta: [1, 1, 1] },
  velluto_nero: { t: 'velluto', lato: .55, norm: 1, lucentezza: .5, tinta: [.07, .5, .35] },
  noce: { t: 'noce', lato: 1.3, norm: .4, vernice: .8 },
  ottone: { t: 'ottone', lato: .6, norm: .5, met: 1 },
  ottone_scuro: { t: 'ottone', lato: .6, norm: .5, met: 1, tinta: [.34, .30, .27], rug: 1.2 },
  oro: { t: 'oro', lato: .5, norm: .9, met: 1 },
  marmo_nero: { t: 'marmo_nero', lato: 2.2, norm: .25, vernice: .6 },
  marmo_chiaro: { t: 'marmo_chiaro', lato: 1.8, norm: .3, vernice: .5 },
  legno_palco: { t: 'legno_palco', lato: 2.4, norm: 1, tinta: [.62, .55, .5], vernice: .25 },
  moquette: { t: 'moquette', lato: .7, norm: 1 },
  stucco: { t: 'stucco', lato: 1.6, norm: .6 },
  damasco: { t: 'damasco', lato: 1, ripeti: [1 / .6, 1 / .9], norm: 1, lucentezza: .35 },
  parapetto: { t: 'parapetto', ripeti: [1, 1], norm: 1.15, met: 1 },
  cornicione: { t: 'cornicione', ripeti: [1, 1], norm: 1.1, met: 1 },
  fregio: { t: 'fregio', ripeti: [1, 1], norm: 1.1, met: 1 },
  affresco: { t: 'affresco', ripeti: [1, 1], soloColore: true, ruv: .8 },
  lacca_nera: { colore: [.010, .008, .010], ruv: .22, vernice: 1 },
  lacca_rossa: { colore: [.11, .006, .010], ruv: .24, vernice: 1 },
  ferro: { colore: [.03, .03, .033], ruv: .45, metallo: 1 },
  specchio: { colore: [.75, .75, .76], ruv: .04, metallo: 1 },
  quadrante: { colore: [.55, .48, .36], ruv: .35, vernice: .6 },
  carta: { colore: [.62, .52, .38], ruv: .85 },
  buio: { colore: [.002, .002, .003], ruv: 1 },
  vetro: { colore: [.02, .025, .025], ruv: .04, vetro: true }
};
const LUCI = { luce_calda: [1, .56, .22], luce_blu: [.10, .30, 1], luce_ambra: [1, .42, .05], luce_rossa: [1, .04, .03] };

/* luce comune a tutte le superfici cotte dello stesso ambiente: due mappe che si dosano (sala accesa, palco acceso) */
export function ambiente({ a, b, scale, centroA = [0, 12, 13], centroB = [0, 4, 0], env = null, media = .4 }) {
  return {
    mA: { value: a }, mB: { value: b || a }, k: { value: new T.Vector2(1, 0) }, scala: new T.Vector2(scale[0], scale[1] || 0),
    kk: { value: new T.Vector2() }, cA: { value: new T.Vector3(...centroA) }, cB: { value: new T.Vector3(...centroB) }, media: { value: media }, tinta: { value: new T.Color(1, 1, 1) }, env,
    dosa(x, y = 0) { this.kk.value.set(x * this.scala.x, y * this.scala.y); }
  };
}

const CAPO = `
uniform sampler2D mA,mB;uniform vec2 kk;uniform vec3 cA,cB,tintaL;uniform float mediaL;varying vec2 vLuce;varying vec3 vMondo;
`;
function cuoci(m, amb) {
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, { mA: amb.mA, mB: amb.mB, kk: amb.kk, cA: amb.cA, cB: amb.cB, mediaL: amb.media, tintaL: amb.tinta });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 uv1;varying vec2 vLuce;varying vec3 vMondo;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvLuce=uv1;vMondo=(modelMatrix*vec4(transformed,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + CAPO)
      /* via le luci dirette, se tutta la luce e' gia' dentro le mappe */
      .replace('#include <lights_fragment_begin>', amb.vive ? '#include <lights_fragment_begin>' : `
        vec3 geometryPosition=-vViewPosition;vec3 geometryNormal=normal;vec3 geometryViewDir=isOrthographic?vec3(0.,0.,1.):normalize(vViewPosition);vec3 geometryClearcoatNormal=vec3(0.);
        #ifdef USE_CLEARCOAT
          geometryClearcoatNormal=clearcoatNormal;
        #endif
        vec3 iblIrradiance=vec3(0.);vec3 irradiance=vec3(0.);vec3 radiance=vec3(0.);vec3 clearcoatRadiance=vec3(0.);`)
      /* i fari non devono specchiarsi in un punto accecante su lacca e ottone */
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directSpecular*=min(1.,.5/(max(reflectedLight.directSpecular.r,max(reflectedLight.directSpecular.g,reflectedLight.directSpecular.b))+1e-4));
        #ifdef USE_CLEARCOAT
          clearcoatSpecularDirect*=min(1.,.35/(max(clearcoatSpecularDirect.r,max(clearcoatSpecularDirect.g,clearcoatSpecularDirect.b))+1e-4));
        #endif`)
      .replace('#include <lights_fragment_maps>', `
        vec3 eA=pow(texture2D(mA,vLuce).rgb,vec3(2.2))*kk.x*tintaL,eB=pow(texture2D(mB,vLuce).rgb,vec3(2.2))*kk.y;
        /* il rilievo reagisce alla direzione da cui arriva la luce */
        vec3 nM=inverseTransformDirection(normal,viewMatrix),nG=inverseTransformDirection(nonPerturbedNormal,viewMatrix);
        vec3 lA=normalize(cA-vMondo),lB=normalize(cB-vMondo);
        float rA=clamp((dot(nM,lA)*.62+.5)/max(dot(nG,lA)*.62+.5,.12),.15,2.4),rB=clamp((dot(nM,lB)*.62+.5)/max(dot(nG,lB)*.62+.5,.12),.15,2.4);
        vec3 eL=eA*rA*rA+eB*rB*rB;
        irradiance+=eL*PI;
        #ifdef USE_ENVMAP
          float qui=min(dot(eA+eB,vec3(.3333))/mediaL,2.2);
          vec3 tinta=(eA+eB)/max(dot(eA+eB,vec3(.3333)),1e-4);
          radiance+=getIBLRadiance(geometryViewDir,geometryNormal,material.roughness)*qui*mix(vec3(1.),tinta,.6);
          #ifdef USE_CLEARCOAT
            clearcoatRadiance+=getIBLRadiance(geometryViewDir,geometryClearcoatNormal,material.clearcoatRoughness)*qui;
          #endif
        #endif`);
  };
  m.customProgramCacheKey = () => 'cotto' + (amb.vive ? 1 : 0);
}

const fatti = new Map();
/* amb = ambiente cotto (vedi sopra) oppure niente per i pezzi illuminati dai fari veri */
export function materiale(nome, amb = null, extra = {}) {
  const k = nome + '|' + (amb ? amb.nome || (amb.nome = 'a' + fatti.size) : '') + JSON.stringify(extra);
  if (fatti.has(k)) return fatti.get(k);
  if (LUCI[nome]) {
    const m = new T.MeshBasicMaterial({ color: new T.Color(...LUCI[nome]).multiplyScalar(extra.forza ?? 4), toneMapped: false });
    m.name = nome; fatti.set(k, m); return m;
  }
  const r = RICETTE[nome] || RICETTE.stucco;
  const fisico = r.vernice || r.lucentezza;
  const m = new (fisico ? T.MeshPhysicalMaterial : T.MeshStandardMaterial)();
  m.name = nome;
  if (r.t) {
    const rip = r.ripeti || [1 / r.lato, 1 / r.lato];
    const pone = (t, x) => { m[x] = t; };
    const prendiT = (s, o) => { const t = texture(`mat/${r.t}_${s}.webp`, o); t.repeat.set(rip[0], rip[1]); return t; };
    pone(prendiT('c', { colore: true }), 'map');
    if (!r.soloColore) {
      pone(prendiT('n'), 'normalMap'); const x = prendiT('r'); pone(x, 'roughnessMap'); pone(x, 'metalnessMap');
      if (/parapetto|cornicione|fregio/.test(r.t)) { m.aoMap = x; m.aoMap.channel = 0; }
      m.normalScale.setScalar(r.norm ?? 1); m.metalness = 1; m.roughness = r.rug ?? 1;
    } else m.roughness = r.ruv;
    if (r.tinta) m.color.setRGB(...r.tinta);
  } else { m.color.setRGB(...r.colore); m.roughness = r.ruv; m.metalness = r.metallo || 0; }
  if (r.vernice) { m.clearcoat = r.vernice; m.clearcoatRoughness = .07; }
  if (r.lucentezza && !amb) { m.sheen = r.lucentezza; m.sheenRoughness = .38; m.sheenColor.setRGB(.55, .05, .07).multiply(new T.Color(...(r.tinta || [1, 1, 1]))); }
  if (r.vetro) { m.transparent = true; m.opacity = .28; m.envMapIntensity = 1.6; m.depthWrite = false; }
  Object.assign(m, extra);
  if (amb) { m.envMap = amb.env; cuoci(m, amb); }
  fatti.set(k, m);
  return m;
}
/* sostituisce i materiali di un modello con quelli veri, guardando il nome */
export function vesti(radice, amb = null, extra = {}) {
  radice.traverse(o => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(m => materiale(m.name, amb, extra)) : materiale(o.material.name, amb, extra); });
  return radice;
}
