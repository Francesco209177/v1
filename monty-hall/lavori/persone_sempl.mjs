/* node persone_sempl.mjs CARTELLA_ATTREZZI ENTRATA.bin USCITA.bin triangoli errore : versione leggera di una maglia (meshoptimizer); i vertici restano gli stessi.
   Entrata: Int32 [nv, ni, na], indici Uint32, posizioni Float32x3, attributi Float32 x na, pesi degli attributi Float32 x na, bloccati Uint8 */
import {readFileSync,writeFileSync} from 'fs';import {pathToFileURL} from 'url';
const [,,M,A,B,t,e]=process.argv,{MeshoptSimplifier:S}=await import(pathToFileURL(M+'/node_modules/meshoptimizer/meshopt_simplifier.module.js').href);await S.ready;S.useExperimentalFeatures=true;
const b=readFileSync(A),h=new Int32Array(b.buffer.slice(b.byteOffset,b.byteOffset+12)),[nv,ni,na]=h;let o=b.byteOffset+12;const f=(T,n)=>{const r=new T(b.buffer.slice(o,o+n*T.BYTES_PER_ELEMENT));o+=n*T.BYTES_PER_ELEMENT;return r};
const I=f(Uint32Array,ni),P=f(Float32Array,nv*3),X=f(Float32Array,nv*na),W=f(Float32Array,na),L=f(Uint8Array,nv);
const [r,err]=S.simplifyWithAttributes(I,P,3,X,na,[...W],L,Math.floor(+t)*3,+e||.02,[]);console.log(ni/3,'->',r.length/3,'errore',err.toFixed(4));writeFileSync(B,Buffer.from(r.buffer,r.byteOffset,r.byteLength));
