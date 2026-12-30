/*
 * Pelo a gusci per una SkinnedMesh che porta gli attributi _pelo (lunghezza in metri) e _verso (direzione in cui e' pettinato).
 *
 *   import { faiPelo } from './pelo.js';
 *   const pelo = faiPelo(mesh, { strati: 16, densita: 1 });
 *   pelo.strati(8);            // si puo' cambiare a caldo, senza ricompilare
 *   pelo.visibile(false);
 *
 * Una sola maglia in piu', disegnata n volte dalla scheda grafica (istanze): stesse posizioni, stesso scheletro, nessun calcolo per fotogramma.
 * Con un bersaglio a piu' campioni (antialias o samples > 0) i bordi dei peli sono sfumati; senza, restano netti ma puliti.
 */
import * as T from 'three';

let trama = null;
/* trama ripetibile: rosso = altezza del pelo in quel punto, verde = tinta del singolo pelo, blu = ciuffi larghi */
function faiTrama(L = 256, celle = 40) {
  if (trama) return trama;
  let s = 20260117; const caso = () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 374761393 | 0) >>> 0) / 4294967296;
  const alt = new Float32Array(L * L), tin = new Float32Array(L * L).fill(.5), p = L / celle;
  for (let cy = 0; cy < celle; cy++) for (let cx = 0; cx < celle; cx++) {
    const x = (cx + .5 + (caso() - .5) * .9) * p, y = (cy + .5 + (caso() - .5) * .9) * p, h = .52 + .48 * caso(), t = caso(), r = p * (.62 + .30 * caso()), R = Math.ceil(r);
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const X = Math.floor(x) + i, Y = Math.floor(y) + j, d = Math.hypot(X + .5 - x, Y + .5 - y) / r; if (d >= 1) continue;
      const k = ((Y + L) % L) * L + (X + L) % L, v = h * (1 - d * d * (.35 + .65 * d)); if (v > alt[k]) { alt[k] = v; tin[k] = t; }
    }
  }
  /* ciuffi: distanza dal centro piu' vicino, bordi morbidi */
  const n = 7, c = []; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) c.push([(i + .15 + .7 * caso()) / n, (j + .15 + .7 * caso()) / n, caso()]);
  const d = new Uint8Array(L * L * 4);
  for (let y = 0; y < L; y++) for (let x = 0; x < L; x++) {
    let a = 9; for (const q of c) { let dx = Math.abs(x / L - q[0]), dy = Math.abs(y / L - q[1]); dx = Math.min(dx, 1 - dx); dy = Math.min(dy, 1 - dy); a = Math.min(a, Math.hypot(dx, dy) * n * (.8 + .4 * q[2])); }
    const k = y * L + x; d[k * 4] = alt[k] * 255; d[k * 4 + 1] = tin[k] * 255; d[k * 4 + 2] = Math.max(0, 1 - a * a * 1.15) * 255; d[k * 4 + 3] = 255;
  }
  trama = new T.DataTexture(d, L, L); trama.wrapS = trama.wrapT = T.RepeatWrapping; trama.magFilter = T.LinearFilter; trama.minFilter = T.LinearMipmapLinearFilter; trama.generateMipmaps = true; trama.anisotropy = 4; trama.needsUpdate = true;
  return trama;
}

/* luce avvolgente e controluce: il pelo chiaro si accende sul contorno */
const LUCE_PRIMA = 'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );';
const LUCE_DOPO = `float nl_ = dot( geometryNormal, directLight.direction );
	float dotNL = saturate( ( nl_ + uAvvolge ) / ( 1. + uAvvolge ) );
	float orlo_ = 1. - saturate( dot( geometryNormal, geometryViewDir ) );
	dotNL += uControluce * orlo_ * orlo_ * pow( saturate( dot( - geometryViewDir, directLight.direction ) * .6 + .4 ), 3. );`;
/* il riflesso resta legato alla luce diretta vera: con quella ammorbidita, sul contorno (n.l = 0, n.v = 0) la formula GGX divide per quasi zero */
const RIFLESSO = 'reflectedLight.directSpecular += irradiance * BRDF_GGX(';
const luceMorbida = f => f.replace('#include <lights_physical_pars_fragment>', T.ShaderChunk.lights_physical_pars_fragment.replace(LUCE_PRIMA, LUCE_DOPO).replace(RIFLESSO, 'reflectedLight.directSpecular += saturate( nl_ ) * directLight.color * BRDF_GGX('));

function materialeGusci(base, U) {
  const m = base.clone(); m.name = base.name + '_gusci'; m.alphaToCoverage = true; m.transparent = false; m.side = T.FrontSide; m.roughness = Math.max(.7, m.roughness);
  if (m.normalScale) m.normalScale = m.normalScale.clone().multiplyScalar(.7);
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute float lungPelo; attribute vec3 versoPelo; uniform float uStrati, uFitto, uAspetto, uGonfia;
      varying float vStrato, vLung; varying vec2 vUvP; varying vec3 vVerso;`)
      .replace('#include <begin_vertex>', `
      float k_ = ( float( gl_InstanceID ) + 1. ) / uStrati, l_ = lungPelo * uGonfia;
      vStrato = k_; vLung = lungPelo; vUvP = vec2( uv.x * uAspetto, uv.y ) * uFitto + step( 0., position.x ) * vec2( .37, .61 );
      /* il pelo esce dalla pelle e poi si corica lungo il verso; quello lungo cade */
      vec3 fuori_ = normal * ( .66 * k_ - .24 * k_ * k_ ) + versoPelo * ( .30 * k_ + .46 * k_ * k_ ) + vec3( 0., -1., 0. ) * k_ * k_ * .42 * smoothstep( .018, .045, lungPelo );
      vec3 transformed = position + fuori_ * l_;
      #ifdef USE_SKINNING
        vVerso = normalize( normalMatrix * ( skinMatrix * vec4( versoPelo, 0. ) ).xyz + vec3( 0., 1e-4, 0. ) );
      #else
        vVerso = normalize( normalMatrix * versoPelo + vec3( 0., 1e-4, 0. ) );
      #endif`)
      /* dove non c'e' pelo il guscio sparisce: triangolo degenere, niente frammenti */
      .replace('#include <project_vertex>', '#include <project_vertex>\n if ( lungPelo < .0012 ) gl_Position = vec4( 0., 0., 2., 0. );');
    s.fragmentShader = luceMorbida(s.fragmentShader).replace('#include <common>', `#include <common>
      uniform sampler2D uTrama; uniform float uStrati, uRadice, uAvvolge, uControluce, uSpesso;
      varying float vStrato, vLung; varying vec2 vUvP; varying vec3 vVerso;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      vec4 pelo_ = texture2D( uTrama, vUvP ), ciocca_ = texture2D( uTrama, vUvP * .27 + .17 ), ciuffo_ = texture2D( uTrama, vUvP * .125 + .31 );
      /* ciocche di mezzo centimetro a punta, fatte di peli fini, piu' o meno alte a ciuffi */
      float alt_ = ( ciocca_.r * ( .52 + .66 * pelo_.r ) + .10 * pelo_.r ) * mix( .74, 1.14, ciuffo_.b ) * uSpesso, passo_ = length( fwidth( vUvP ) ) * 40.;
      float sfuma_ = max( fwidth( alt_ ) * .9, mix( .05, .34, saturate( ( passo_ - .3 ) * .6 ) ) );
      float a_ = saturate( ( alt_ - vStrato * .94 ) / sfuma_ + .5 );
      if ( a_ < .06 ) discard;
      diffuseColor.a = a_;
      /* buio alla radice, punte piu' chiare, ogni pelo con la sua tinta */
      float corto_ = smoothstep( .0016, .0085, vLung );
      diffuseColor.rgb *= mix( 1., mix( uRadice, 1.10, pow( vStrato, .66 ) ), corto_ ) * mix( 1., mix( .88, 1.10, pelo_.g ) * mix( .82, 1.08, ciocca_.g ) * mix( .88, 1.04, ciuffo_.b ), corto_ );`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec3 lato_ = normalize( cross( normal, vVerso ) + 1e-4 );
      normal = normalize( normal + lato_ * ( ( pelo_.g - .5 ) * .5 + ( ciocca_.g - .5 ) * .9 ) * smoothstep( .0016, .0085, vLung ) + vVerso * ( .10 + .22 * vStrato ) );`);
  };
  m.customProgramCacheKey = () => 'pelo-gusci-4'; return m;
}
/* la pelle sotto il pelo sta in ombra */
function ombreggiaPelle(mesh) {
  const m = mesh.material = mesh.material.clone(), prima = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    prima?.call(m, s, r);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n attribute float _pelo; varying float vLung;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vLung = _pelo;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n varying float vLung;').replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= mix( 1., .46, smoothstep( .003, .013, vLung ) );');
  };
  m.customProgramCacheKey = () => 'pelo-pelle-1'; m.userData.sottoPelo = true;
}

export function faiPelo(mesh, { strati = 16, densita = 1, lunghezza = 1, radice = .34, avvolge = .32, controluce = .24 } = {}) {
  const g = mesh.geometry, nome = mesh.name + '_gusci', comandi = o => ({
    gusci: o, uniformi: o.material.userData.U,
    strati(n) { n = Math.max(0, Math.round(n)); o.geometry.instanceCount = n; o.material.userData.U.uStrati.value = Math.max(1, n); o.visible = n > 0; },
    visibile(v) { o.visible = !!v; },
    libera() { o.removeFromParent(); o.material.dispose(); }
  });
  if (!g.attributes._pelo || !g.attributes._verso) throw new Error('mancano gli attributi _pelo e _verso');
  /* capra clonata: i gusci sono gia' nel clone, con il loro scheletro */
  const gia = mesh.parent?.children.find(c => c.name === nome); if (gia) return comandi(gia);
  const q = new T.InstancedBufferGeometry(); q.index = g.index; q.instanceCount = strati; q.boundingSphere = g.boundingSphere; q.boundingBox = g.boundingBox;
  for (const k in g.attributes) if (k !== '_pelo' && k !== '_verso') q.setAttribute(k, g.attributes[k]);
  q.setAttribute('lungPelo', g.attributes._pelo); q.setAttribute('versoPelo', g.attributes._verso);
  const im = mesh.material.map?.image, U = { uTrama: { value: faiTrama() }, uStrati: { value: strati }, uFitto: { value: 26 * densita }, uAspetto: { value: im?.width && im?.height ? im.width / im.height : 1 }, uGonfia: { value: lunghezza }, uRadice: { value: radice }, uAvvolge: { value: avvolge }, uControluce: { value: controluce }, uSpesso: { value: 1 } };
  const m = materialeGusci(mesh.material, U); m.userData = { U };
  const o = mesh.isSkinnedMesh ? new T.SkinnedMesh(q, m) : new T.Mesh(q, m); if (mesh.isSkinnedMesh) { o.bindMode = mesh.bindMode; o.bind(mesh.skeleton, mesh.bindMatrix); }
  o.name = nome; o.userData.guscio = true; o.castShadow = false; o.receiveShadow = true; o.frustumCulled = false; o.layers.mask = mesh.layers.mask; o.position.copy(mesh.position); o.quaternion.copy(mesh.quaternion); o.scale.copy(mesh.scale); o.renderOrder = mesh.renderOrder;
  if (!mesh.material.userData.sottoPelo) ombreggiaPelle(mesh);
  /* ciocche a nastro della stessa capra: bordi sfumati e stessa luce del pelo */
  mesh.parent?.traverse(c => { if (c.isMesh && c.material.name === 'capra_ciocche') { const k = c.material = c.material.clone(); k.alphaToCoverage = true; k.alphaTest = .32; k.onBeforeCompile = s => { s.uniforms.uAvvolge = U.uAvvolge; s.uniforms.uControluce = U.uControluce; s.fragmentShader = luceMorbida(s.fragmentShader).replace('#include <common>', '#include <common>\n uniform float uAvvolge, uControluce;'); }; k.customProgramCacheKey = () => 'pelo-ciocche-1'; } });
  mesh.parent?.add(o); return comandi(o);
}
