/*
 * Carica i file della cartella dati/.
 * Dal web usa fetch; nella versione da chiavetta (un file solo) li trova gia' in window.DATI_CHIUSI, in base64.
 */
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { MeshoptDecoder as RISERVA } from './meshopt_di_riserva.js';

const CHIUSI = window.DATI_CHIUSI, PESI = window.PESI || {};
const attesi = new Map();          // nome -> promessa: ogni file si scarica una volta sola
let presi = 0, totale = 0;
const ascolta = new Set();
export const avanzamento = f => ascolta.add(f);
const avvisa = () => ascolta.forEach(f => f(totale ? presi / totale : 0));

async function scarica(nome) {
  if (CHIUSI) {
    const s = CHIUSI[nome];
    if (!s) throw new Error('manca ' + nome);
    const r = await fetch('data:application/octet-stream;base64,' + s).catch(() => null);
    if (r) return r.arrayBuffer();
    const b = atob(s), u = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u.buffer;
  }
  const peso = PESI[nome] || 0;
  totale += peso;
  for (let prova = 0; ; prova++) {
    let fatto = 0;
    try {
      const r = await fetch('dati/' + nome);
      if (!r.ok) throw new Error(r.status + ' ' + nome);
      if (!r.body) { const b = await r.arrayBuffer(); presi += peso; avvisa(); return b; }
      const pezzi = [], l = r.body.getReader();
      for (;;) {
        const { done, value } = await l.read();
        if (done) break;
        pezzi.push(value);
        const n = Math.min(value.length, peso - fatto);
        fatto += n; presi += n; avvisa();
      }
      presi += peso - fatto; avvisa();
      return await new Blob(pezzi).arrayBuffer();
    } catch (e) {
      presi -= fatto;
      if (prova >= 2) throw e;
      await new Promise(f => setTimeout(f, 600 * (prova + 1)));
    }
  }
}
/* nella versione online i modelli .glb stanno in un .json, in base64: sui link pubblici un .glb non verrebbe servito */
function sciogli(b) {
  const s = atob(JSON.parse(new TextDecoder().decode(b))), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u.buffer;
}
export function prendi(nome) {
  if (!attesi.has(nome)) attesi.set(nome, PESI[nome + '.json'] ? scarica(nome + '.json').then(sciogli) : scarica(nome));
  return attesi.get(nome);
}
export const json = async nome => JSON.parse(new TextDecoder().decode(await prendi(nome)));

/* ---------- texture ---------- */
let ANISO = 8;
export const anisotropia = n => { ANISO = n; };
const fatte = new Map();
export function texture(nome, { colore = false, ripeti = true, ribalta = true } = {}) {
  const k = nome + (colore ? 'c' : '') + (ribalta ? 'r' : '');
  if (fatte.has(k)) return fatte.get(k);
  /* un pixel di colore medio finche' l'immagine non arriva */
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const g = c.getContext('2d');
  g.fillStyle = /_n\./.test(nome) ? '#8080ff' : '#404040';
  g.fillRect(0, 0, 1, 1);
  const v = new T.Texture(c);
  v.colorSpace = colore ? T.SRGBColorSpace : T.NoColorSpace; v.flipY = false; v.needsUpdate = true;
  v.wrapS = v.wrapT = ripeti ? T.RepeatWrapping : T.ClampToEdgeWrapping;
  v.anisotropy = ripeti ? ANISO : 1;
  v.userData.pronta = prendi(nome).then(b => createImageBitmap(new Blob([b], { type: 'image/webp' }), { imageOrientation: ribalta ? 'flipY' : 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })).then(im => { v.dispose(); v.image = im; v.needsUpdate = true; return v; });
  v.userData.pronta.catch(e => console.warn('texture', e.message));
  fatte.set(k, v);
  return v;
}

/* quando tutte le immagini chieste finora sono arrivate */
export const pronte = () => Promise.allSettled([...fatte.values()].map(v => v.userData.pronta));

/* ---------- modelli ---------- */
const lettore = new GLTFLoader();
/* le immagini dentro i modelli si leggono con <img>: chiederle con fetch a un indirizzo blob: puo' essere vietato dalla pagina che ospita il sito */
lettore.register(p => { p.textureLoader = new T.TextureLoader(p.options.manager); return { name: 'immagini' }; });
/* il decodificatore veloce usa WebAssembly; dove e' vietato c'e' quello di riserva, solo JavaScript */
let scelto = null;
const decodificatore = () => scelto ||= (MeshoptDecoder.ready || Promise.reject()).then(() => MeshoptDecoder, () => RISERVA);
export async function modello(nome) {
  const b = await prendi(nome);
  lettore.setMeshoptDecoder(await decodificatore());
  return new Promise((si, no) => lettore.parse(b, '', si, no));
}
