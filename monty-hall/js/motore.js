/*
 * Disegno a schermo: scena in luce lineare, alone delle luci forti, sfocato, resa da pellicola.
 * Si regola da solo: se il computer fatica abbassa prima la definizione, poi gli effetti.
 */
import * as T from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const VS = 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,1.,1.);}';
const sm = (fragmentShader, uniforms, o = {}) => new T.ShaderMaterial({ vertexShader: VS, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...o });

export function creaMotore(tela) {
  const R = new T.WebGLRenderer({ canvas: tela, antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' });
  R.toneMapping = T.NoToneMapping;
  R.shadowMap.enabled = true;
  R.shadowMap.type = T.PCFSoftShadowMap;
  R.info.autoReset = false;
  const gl = R.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const scheda = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';
  const lenta = /swiftshader|llvmpipe|software|basic render/i.test(scheda);

  const HF = T.HalfFloatType;
  let rt = null, larg = 0, alt = 0;
  const catena = [];
  const q = new FullScreenQuad();
  const bianco = new T.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); bianco.needsUpdate = true;

  const giu = sm(`varying vec2 v;uniform sampler2D t;uniform vec2 px;uniform float primo;
    /* un valore che non e' un numero non deve diventare un lampo */
    float n_(float x){return x>=0.?min(x,60.):0.;}
    vec3 s(vec2 d){vec3 c=texture2D(t,v+d*px).rgb;return vec3(n_(c.r),n_(c.g),n_(c.b));}
    vec3 g(vec3 c){float l=max(c.r,max(c.g,c.b));float k=max(0.,l-.92);k=k*k/(k+.5);return c*k/max(l,1e-4);}
    void main(){vec3 a=s(vec2(-2.,2.)),b=s(vec2(0.,2.)),c=s(vec2(2.,2.)),d=s(vec2(-2.,0.)),e=s(vec2(0.)),f=s(vec2(2.,0.)),h=s(vec2(-2.,-2.)),i=s(vec2(0.,-2.)),l=s(vec2(2.,-2.)),m=s(vec2(-1.,1.)),n=s(vec2(1.,1.)),o=s(vec2(-1.,-1.)),p=s(vec2(1.,-1.));
    vec3 r;if(primo>.5){vec3 A=(a+b+d+e)*.25,B=(b+c+e+f)*.25,C=(d+e+h+i)*.25,D=(e+f+i+l)*.25,E=(m+n+o+p)*.25;
      #define W(x) (x/(1.+max(x.r,max(x.g,x.b))))
      #define P(x) (1./(1.+max(x.r,max(x.g,x.b))))
      r=(W(A)*.125+W(B)*.125+W(C)*.125+W(D)*.125+W(E)*.5)/(P(A)*.125+P(B)*.125+P(C)*.125+P(D)*.125+P(E)*.5);r=g(r);}
    else r=e*.125+(a+c+h+l)*.03125+(b+d+f+i)*.0625+(m+n+o+p)*.125;gl_FragColor=vec4(r,1.);}`, { t: { value: null }, px: { value: new T.Vector2() }, primo: { value: 0 } });
  const suv = sm(`varying vec2 v;uniform sampler2D t;uniform vec2 px;uniform float k;void main(){vec3 c=texture2D(t,v).rgb*4.;
    c+=(texture2D(t,v+px*vec2(1.,0.)).rgb+texture2D(t,v+px*vec2(-1.,0.)).rgb+texture2D(t,v+px*vec2(0.,1.)).rgb+texture2D(t,v+px*vec2(0.,-1.)).rgb)*2.;
    c+=texture2D(t,v+px).rgb+texture2D(t,v-px).rgb+texture2D(t,v+px*vec2(1.,-1.)).rgb+texture2D(t,v+px*vec2(-1.,1.)).rgb;gl_FragColor=vec4(c/16.*k,1.);}`, { t: { value: null }, px: { value: new T.Vector2() }, k: { value: 1 } }, { blending: T.AdditiveBlending, transparent: true });

  /* sfocato dell'obiettivo: raccoglie attorno al pixel quanto dice la distanza dal piano a fuoco */
  const sfo = sm(`varying vec2 v;uniform sampler2D t,z;uniform vec2 px;uniform float fuoco,apre,vicino,lontano,mx;
    float dist(vec2 p){float d=texture2D(z,p).r;return vicino*lontano/(lontano-d*(lontano-vicino));}
    float coc(float d){return clamp((1.-fuoco/d)*apre,-mx,mx);}
    void main(){float c0=coc(dist(v));vec3 s=texture2D(t,v).rgb;float w=1.;float a=0.;
      for(int i=1;i<=40;i++){float r=sqrt(float(i)/40.)*mx;a+=2.39996;vec2 p=v+vec2(cos(a),sin(a))*r*px;float c=coc(dist(p));
        /* un punto entra solo se la sua macchia arriva fin qui; il fondo non sporca chi e' a fuoco davanti */
        float cc=c>c0?min(abs(c),abs(c0)*2.+.6):abs(c);float k=smoothstep(r-.8,r+.8,cc);vec3 x=min(texture2D(t,p).rgb,vec3(24.));s+=x*k;w+=k;}
      gl_FragColor=vec4(s/w,1.);}`, { t: { value: null }, z: { value: null }, px: { value: new T.Vector2() }, fuoco: { value: 10 }, apre: { value: 0 }, vicino: { value: .1 }, lontano: { value: 100 }, mx: { value: 9 } });
  let rtS = null;

  const U = {
    t: { value: null }, b: { value: null }, alone: { value: .9 }, esp: { value: 1 }, nero: { value: 0 }, vig: { value: 1 }, tempo: { value: 0 }, grana: { value: 1 }, ab: { value: 1 }, ris: { value: new T.Vector2(1, 1) },
    ombre: { value: new T.Vector3(.0, .0, .0) }, luci: { value: new T.Vector3(1, 1, 1) }, satura: { value: 1.04 }, caldo: { value: 0 }
  };
  const fine = sm(`varying vec2 v;uniform sampler2D t,b;uniform float alone,esp,nero,vig,tempo,grana,ab,satura,caldo;uniform vec2 ris;uniform vec3 ombre,luci;
    vec3 aces(vec3 c){const mat3 A=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777),B=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
      c=A*c;c=(c*(c+.0245786)-.000090537)/(c*(.983729*c+.4329510)+.238081);return clamp(B*c,0.,1.);}
    float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
    void main(){vec2 d=v-.5;float r2=dot(d*vec2(ris.x/ris.y*.62,1.),d*vec2(ris.x/ris.y*.62,1.));vec3 c;
      vec2 o=d*r2*.0075*ab;c=vec3(texture2D(t,v-o).r,texture2D(t,v).g,texture2D(t,v+o).b);
      vec3 g=texture2D(b,v).rgb;c+=g*alone;
      c*=esp*(1.-nero);c*=mix(1.,smoothstep(1.02,.10,r2*1.55),vig*.72);
      c*=mix(vec3(1.),vec3(1.07,1.,.90),caldo);
      c=aces(c*1.45);
      float l=dot(c,vec3(.2126,.7152,.0722));c=mix(vec3(l),c,satura);
      c=c*luci+ombre*(1.-c)*(1.-c)*.05;
      float n=(h(gl_FragCoord.xy+fract(tempo*7.13)*vec2(311.,173.))+h(gl_FragCoord.xy+fract(tempo*3.71+.37)*vec2(97.,241.))-1.);
      c+=n*.016*grana*(.35+.65*(1.-l))*smoothstep(0.,.06,l+.02);
      c=mix(c*12.92,1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,step(vec3(.0031308),c));
      c+=(h(gl_FragCoord.xy+7.7)-.5)/255.;gl_FragColor=vec4(c,1.);}`, U);

  /* livelli: definizione massima, campioni per i bordi, effetti */
  const LIV = [{ pr: 2, ms: 4, sfo: 1, rif: 1, om: 2048 }, { pr: 1.35, ms: 4, sfo: 1, rif: 1, om: 2048 }, { pr: 1, ms: 4, sfo: 0, rif: 1, om: 1024 }, { pr: .8, ms: 2, sfo: 0, rif: 0, om: 1024 }, { pr: .55, ms: 0, sfo: 0, rif: 0, om: 0 }];
  let liv = window.LIVELLO ?? (lenta ? 4 : 0), L = 1, H = 1, media = 14, conta = 0, bloccato = false;
  const cambia = new Set();

  function misura() {
    L = tela.clientWidth || innerWidth; H = tela.clientHeight || innerHeight;
    const V = LIV[liv], pr = Math.min(devicePixelRatio || 1, V.pr, 2560 / L);
    R.setPixelRatio(1);
    larg = Math.max(2, Math.round(L * pr)); alt = Math.max(2, Math.round(H * pr));
    R.setSize(larg, alt, false);
    rt?.dispose(); rt?.depthTexture?.dispose(); rtS?.dispose(); rtS = null;
    rt = new T.WebGLRenderTarget(larg, alt, { type: HF, samples: V.ms, depthBuffer: true, stencilBuffer: false });
    if (V.sfo) { rt.depthTexture = new T.DepthTexture(larg, alt, T.UnsignedIntType); rtS = new T.WebGLRenderTarget(larg, alt, { type: HF, depthBuffer: false }); }
    catena.splice(0).forEach(c => c.dispose());
    let w = larg, h = alt;
    for (let i = 0; i < 6; i++) { w = Math.max(2, w >> 1); h = Math.max(2, h >> 1); catena.push(new T.WebGLRenderTarget(w, h, { type: HF, depthBuffer: false })); }
    U.ris.value.set(larg, alt);
    cambia.forEach(f => f(L, H));
  }
  const passa = (m, a, aut = true) => { q.material = m; R.setRenderTarget(a); R.autoClear = aut; q.render(R); R.autoClear = true; };

  const M = {
    R, U, scheda, lenta, get livello() { return LIV[liv]; }, get liv() { return liv; }, get L() { return L; }, get H() { return H; },
    quando: f => { cambia.add(f); f(L, H); }, misura, sfocato: { fuoco: 10, apre: 0 },
    blocca(n) { bloccato = true; liv = n; misura(); },
    disegna(S, cam) {
      R.info.reset();
      R.setRenderTarget(rt); R.clear(); R.render(S, cam);
      let im = rt.texture;
      if (rtS && M.sfocato.apre > .05) {
        const u = sfo.uniforms; u.t.value = im; u.z.value = rt.depthTexture; u.px.value.set(1 / larg, 1 / alt); u.fuoco.value = M.sfocato.fuoco; u.apre.value = M.sfocato.apre * alt / 1080; u.mx.value = Math.min(14, 9 * alt / 1080 + 1); u.vicino.value = cam.near; u.lontano.value = cam.far;
        passa(sfo, rtS); im = rtS.texture;
      }
      let prima = im, pw = larg, ph = alt;
      catena.forEach((c, i) => { giu.uniforms.t.value = prima; giu.uniforms.px.value.set(1 / pw, 1 / ph); giu.uniforms.primo.value = i ? 0 : 1; passa(giu, c); prima = c.texture; pw = c.width; ph = c.height; });
      for (let i = catena.length - 1; i > 0; i--) { suv.uniforms.t.value = catena[i].texture; suv.uniforms.px.value.set(1.1 / catena[i].width, 1.1 / catena[i].height); suv.uniforms.k.value = .82; passa(suv, catena[i - 1], false); }
      U.t.value = im; U.b.value = catena[0].texture;
      passa(fine, null);
    },
    /* tiene d'occhio i fotogrammi: dt in millisecondi */
    veglia(dt) {
      if (bloccato || document.hidden || dt > 500) return;
      media += (dt - media) * .06;
      if (++conta < 50) return;
      if (media > 27 && liv < LIV.length - 1) { liv++; conta = 0; media = 16; misura(); }
    },
    stato: () => ({ liv, media: Math.round(media * 10) / 10, larg, alt, chiamate: R.info.render.calls, triangoli: R.info.render.triangles, scheda })
  };
  addEventListener('resize', misura);
  misura();
  return M;
}

/* riflessi e luce d'ambiente da un panorama (valore = (luce / scala) alla 1/3) */
export function faiAmbiente(R, tex, scala) {
  const rt = new T.WebGLRenderTarget(tex.image.width, tex.image.height, { type: HF_, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false });
  const q = new FullScreenQuad(sm('varying vec2 v;uniform sampler2D t;uniform float s;void main(){vec3 c=texture2D(t,v).rgb;gl_FragColor=vec4(c*c*c*s,1.);}', { t: { value: tex }, s: { value: scala } }));
  R.setRenderTarget(rt); q.render(R); R.setRenderTarget(null);
  rt.texture.mapping = T.EquirectangularReflectionMapping;
  const p = new T.PMREMGenerator(R), e = p.fromEquirectangular(rt.texture).texture;
  rt.dispose(); p.dispose(); q.dispose();
  return e;
}
const HF_ = T.HalfFloatType;
