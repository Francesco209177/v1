"""Scrive un file GLB (scheletro, maglie con pesi, materiali, movimenti) partendo da numeri. Solo numpy."""
import json,struct,io
import numpy as np
from PIL import Image
class Glb:
    def __init__(s,nome):
        s.J=dict(asset=dict(version='2.0',generator='persone_glb.py'),scene=0,scenes=[dict(nodes=[])],nodes=[],meshes=[],accessors=[],bufferViews=[],buffers=[{}],materials=[],animations=[]);s.B=bytearray();s.mat={};s.img={}
    def vista(s,b,target=None):
        while len(s.B)%4:s.B+=b'\0'
        v=dict(buffer=0,byteOffset=len(s.B),byteLength=len(b));s.B+=b
        if target:v['target']=target
        s.J['bufferViews'].append(v);return len(s.J['bufferViews'])-1
    def acc(s,a,tipo,ct,target=None,mm=False,norm=False):
        a=np.asarray(a);d={5126:'<f4',5123:'<u2',5125:'<u4',5121:'u1',5122:'<i2'}[ct];a=a.astype(d);x=dict(bufferView=s.vista(a.tobytes(),target),componentType=ct,count=len(a),type=tipo)
        if mm:z=a.reshape(len(a),-1);x['min']=[float(v) for v in z.min(0)];x['max']=[float(v) for v in z.max(0)]
        if norm:x['normalized']=True
        s.J['accessors'].append(x);return len(s.J['accessors'])-1
    def nodo(s,nome,padre=None,**k):
        s.J['nodes'].append(dict(name=nome,**k));i=len(s.J['nodes'])-1
        if padre is None:s.J['scenes'][0]['nodes'].append(i)
        else:s.J['nodes'][padre].setdefault('children',[]).append(i)
        return i
    def immagine(s,f):
        if f not in s.img:
            b=open(f,'rb').read();v=s.vista(b);s.J.setdefault('images',[]).append(dict(bufferView=v,mimeType='image/png' if f.endswith('png') else 'image/webp' if f.endswith('webp') else 'image/jpeg',name=f.split('/')[-1].split('.')[0]));s.J.setdefault('samplers',[dict(magFilter=9729,minFilter=9987,wrapS=10497,wrapT=10497)]);s.J.setdefault('textures',[]).append(dict(source=len(s.J['images'])-1,sampler=0));s.img[f]=len(s.J['textures'])-1
        return s.img[f]
    def materiale(s,nome,colore=(1,1,1),met=0.,ruv=1.,img=None,orm=None,nor=None,forza=1.,due=False,alfa=None,est=None,ao=False,taglio=.5):
        if nome in s.mat:return s.mat[nome]
        p=dict(baseColorFactor=[*map(float,colore),1.],metallicFactor=float(met),roughnessFactor=float(ruv));m=dict(name=nome,pbrMetallicRoughness=p)
        if img:p['baseColorTexture']=dict(index=s.immagine(img))
        if orm:p['metallicRoughnessTexture']=dict(index=s.immagine(orm))
        if orm and ao:m['occlusionTexture']=dict(index=s.immagine(orm),strength=1.)
        if nor:m['normalTexture']=dict(index=s.immagine(nor),scale=float(forza))
        if due:m['doubleSided']=True
        if alfa:m['alphaMode']=alfa
        if alfa=='MASK':m['alphaCutoff']=taglio
        if est:
            m['extensions']=est
            for e in est:s.J.setdefault('extensionsUsed',[]);s.J['extensionsUsed']+=[e] if e not in s.J['extensionsUsed'] else []
        s.J['materials'].append(m);s.mat[nome]=len(s.J['materials'])-1;return s.mat[nome]
    def primitiva(s,V,N,U,T,mat,B_=None,W=None,C=None):
        a=dict(POSITION=s.acc(V,'VEC3',5126,34962,True),NORMAL=s.acc(N,'VEC3',5126,34962))
        if U is not None:a['TEXCOORD_0']=s.acc(U,'VEC2',5126,34962)
        if B_ is not None:a['JOINTS_0']=s.acc(B_,'VEC4',5121,34962);a['WEIGHTS_0']=s.acc(W,'VEC4',5126,34962)
        if C is not None:a['COLOR_0']=s.acc(C,'VEC4' if C.shape[1]==4 else 'VEC3',5126,34962)
        return dict(attributes=a,indices=s.acc(T.ravel(),'SCALAR',5123 if len(V)<65536 else 5125,34963),material=mat)
    def maglia(s,nome,prim):s.J['meshes'].append(dict(name=nome,primitives=prim));return len(s.J['meshes'])-1
    def scrivi(s,f):
        while len(s.B)%4:s.B+=b'\0'
        s.J['buffers'][0]['byteLength']=len(s.B)
        for k in('animations','materials','meshes'):
            if not s.J[k]:del s.J[k]
        j=json.dumps(s.J,separators=(',',':')).encode();j+=b' '*((4-len(j)%4)%4);open(f,'wb').write(struct.pack('<4sII',b'glTF',2,28+len(j)+len(s.B))+struct.pack('<II',len(j),0x4E4F534A)+j+struct.pack('<II',len(s.B),0x004E4942)+bytes(s.B))
def quattro(W):
    """i quattro pesi piu' forti, somma 1"""
    o=np.argsort(-W,1)[:,:4];w=np.take_along_axis(W,o,1);w=w/np.maximum(w.sum(1,keepdims=True),1e-9);w=np.where(w<.004,0,w);w/=w.sum(1,keepdims=True);o=np.where(w>0,o,0);return o,w
def vertici(p,N=None,W=None,piega=None):
    """da Panno a vertici unici (posizione+trama): V,N,U,T,W. piega: angolo oltre il quale lo spigolo resta vivo"""
    T,K,I=p.triangoli();N=p.normali() if N is None else N;k=np.c_[T.ravel(),np.round(K.reshape(-1,2)*32768).astype(int)];u,ix=np.unique(k,axis=0,return_inverse=True);i=u[:,0];U=u[:,1:]/32768.;U=np.c_[U[:,0],1-U[:,1]];T2=ix.reshape(-1,3);ok=(T2[:,0]!=T2[:,1])&(T2[:,1]!=T2[:,2])&(T2[:,0]!=T2[:,2]);return p.V[i],N[i],U,T2[ok],(p.W if W is None else W)[i] if (p.W.shape[1] or W is not None) else None,i
