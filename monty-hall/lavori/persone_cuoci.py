"""Trame: impacchettamento dei pezzi in un foglio, mappe normali dal modello fine a quello leggero (stessa formula di three.js), colori e ruvidita'. Solo numpy/scipy/pillow."""
import numpy as np,math,os
from PIL import Image
from persone_raster import raster,riempi,rumore,campiona
from persone_panno import Panno,catene
Image.MAX_IMAGE_PIXELS=None
def impacca(R,larg=1.,alt=1.,marg=.004):
    """rettangoli (w,h) -> posizioni e scala comune massima per stare in larg x alt (a scaffali, dal piu' alto)"""
    R=np.asarray(R,float);o=np.argsort(-R[:,1])
    def prova(s):
        P=np.zeros((len(R),2));x=y=marg;h=0
        for i in o:
            w,k=R[i]*s
            if x+w+marg>larg:x=marg;y+=h+marg;h=0
            if x+w+marg>larg:return None
            P[i]=(x,y);x+=w+marg;h=max(h,k)
            if y+k+marg>alt:return None
        return P
    a,b=0.,50.
    for _ in range(40):
        m=(a+b)/2
        if prova(m) is None:b=m
        else:a=m
    return prova(a),a
def foglio(p,larg=1.,alt=1.,marg=.004,gruppi=None):
    """dispone i pezzi (p.I, o gruppi) nel foglio: cambia p.UC in coordinate 0..1 (v in su). Rende per ogni pezzo (origine vecchia, scala, origine nuova)"""
    G=p.I if gruppi is None else gruppi;ids=np.unique(G);B=[]
    for k in ids:u=p.UC[G==k].reshape(-1,2);B.append((u.min(0),u.max(0)))
    P,s=impacca([b-a for a,b in B],larg,alt,marg);M={}
    for k,(a,b),q in zip(ids,B,P):m=G==k;p.UC[m]=(p.UC[m]-a)*s+q;M[k]=(a,s,q)
    return M
def tangenti(p):
    """per triangolo: indici, trame, gradiente della trama sulla superficie come lo calcola three.js"""
    T,K,I=p.triangoli();return T,K,I
def normali_foglio(low,hi_n,w,h,N=None,forza=1.):
    """hi_n: immagine (h,w,3) delle normali fini in assi del modello, gia' nel foglio (nan dove manca). low: Panno leggero con trame nel foglio. Rende la mappa normale 0..1"""
    T,K,_=low.triangoli();N=low.normali() if N is None else N;P=low.V[T];UV=np.stack([K[...,0]*w,(1-K[...,1])*h],-1);e1,e2=P[:,1]-P[:,0],P[:,2]-P[:,0];d1,d2=K[:,1]-K[:,0],K[:,2]-K[:,0];n=np.cross(e1,e2);A=np.linalg.norm(n,axis=1,keepdims=True);det=d1[:,0]*d2[:,1]-d1[:,1]*d2[:,0];ng=n/np.maximum(A,1e-12)
    # gradienti di u e v sul triangolo
    r=1/np.maximum(A,1e-12);c1,c2=np.cross(e2,ng),np.cross(ng,e1);gu=(c1*d1[:,:1]+c2*d2[:,:1])*r;gv=(c1*d1[:,1:]+c2*d2[:,1:])*r
    X=np.concatenate([N[T],np.repeat(gu[:,None],3,1),np.repeat(gv[:,None],3,1)],2);O,Q=raster(UV,X,w,h);m=Q>=0;n_=O[...,:3];n_/=np.maximum(np.linalg.norm(n_,axis=-1,keepdims=True),1e-9);U,V=O[...,3:6],O[...,6:9]
    # T e B di three.js: componenti perpendicolari alla normale interpolata, stessa scala
    U=U-n_*(U*n_).sum(-1,keepdims=True);V=V-n_*(V*n_).sum(-1,keepdims=True);s=np.sqrt(np.maximum((U*U).sum(-1),(V*V).sum(-1)))[...,None];U=U/np.maximum(s,1e-9);V=V/np.maximum(s,1e-9);H=np.where(np.isfinite(hi_n),hi_n,n_);H=H/np.maximum(np.linalg.norm(H,axis=-1,keepdims=True),1e-9);H=H+np.maximum(0,.06-(H*n_).sum(-1,keepdims=True))*n_
    # H = U*a + V*b + n*c
    M=np.stack([U,V,n_],-1);det=np.linalg.det(M);k=m&(np.abs(det)>1e-4);S=np.zeros_like(H);S[...,2]=1;S[k]=np.linalg.solve(M[k],H[k][...,None])[...,0];S[...,:2]*=forza;S/=np.maximum(np.linalg.norm(S,axis=-1,keepdims=True),1e-9);S=np.where(m[...,None],S,[0,0,1]);return S,m
def normali_alte(p,w,h,N=None):
    """normali di una maglia fine disegnate nel foglio"""
    T,K,_=p.triangoli();N=p.normali() if N is None else N;O,Q=raster(np.stack([K[...,0]*w,(1-K[...,1])*h],-1),N[T],w,h);O[Q<0]=np.nan;return O,Q>=0
def attributo(p,X,w,h):
    T,K,_=p.triangoli();O,Q=raster(np.stack([K[...,0]*w,(1-K[...,1])*h],-1),X[T],w,h);return O,Q>=0
def salva(a,f):Image.fromarray((np.clip(a,0,1)*255+.5).astype('u1')).save(f)
def rilievo_in_normale(S,H,mm,forza=1.):
    """aggiunge a una mappa normale (tangente) un rilievo H in metri; mm = metri per pixel"""
    gx=np.gradient(H,axis=1)/mm;gy=np.gradient(H,axis=0)/mm;S=S.copy();S[...,0]-=gx*forza*S[...,2];S[...,1]+=gy*forza*S[...,2];return S/np.linalg.norm(S,axis=-1,keepdims=True)
