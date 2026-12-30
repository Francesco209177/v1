"""Disegno di triangoli nel piano delle trame e riempimento dei bordi. Solo numpy e scipy."""
import numpy as np
def raster(P,X,w,h,prof=None,qualsiasi=False):
    """P (t,3,2) triangoli in pixel (x a destra, y in giu', centri a .5), X (t,3,k) valori agli angoli. prof=indice della colonna di X che fa da profondita': vince il valore piu' grande.
    Rende immagine (h,w,k), triangolo per pixel (-1 fuori)"""
    P=np.asarray(P,float);X=np.asarray(X,float);k=X.shape[2];O=np.zeros((h,w,k),'f4');Q=np.full((h,w),-1,int);Z=np.full((h,w),-1e30) if prof is not None else None
    lo=np.floor(P.min(1)-.5).astype(int);hi=np.ceil(P.max(1)-.5).astype(int);lo=np.maximum(lo,0);hi=np.minimum(hi,[w-1,h-1]);a,b,c=P[:,0],P[:,1],P[:,2];d=(b[:,0]-a[:,0])*(c[:,1]-a[:,1])-(b[:,1]-a[:,1])*(c[:,0]-a[:,0]);ok=np.nonzero((np.abs(d)>1e-12)&(hi>=lo).all(1))[0];e=1e-6
    for t in ok:
        x0,y0=lo[t];x1,y1=hi[t];xs=np.arange(x0,x1+1)+.5;ys=np.arange(y0,y1+1)[:,None]+.5;A,B_,C=a[t],b[t],c[t];D=d[t]
        w1=((xs-A[0])*(C[1]-A[1])-(ys-A[1])*(C[0]-A[0]))/D;w2=((B_[0]-A[0])*(ys-A[1])-(B_[1]-A[1])*(xs-A[0]))/D;w0=1-w1-w2;m=(w0>=-e)&(w1>=-e)&(w2>=-e)
        if not m.any():continue
        v=w0[...,None]*X[t,0]+w1[...,None]*X[t,1]+w2[...,None]*X[t,2];s=(slice(y0,y1+1),slice(x0,x1+1))
        if prof is not None:z=v[...,prof];m&=z>Z[s];Zs=Z[s];Zs[m]=z[m]
        Os=O[s];Os[m]=v[m];Qs=Q[s];Qs[m]=t
    return O,Q
def riempi(a,m,giri=None):
    """spande i colori fuori dalle isole (piramide), cosi' i bordi non si sporcano"""
    a=a.astype('f4');s2=a.ndim==2
    if s2:a=a[...,None]
    a=a*m[...,None];w=m.astype('f4');L=[(a,w)]
    while min(L[-1][1].shape)>2:
        a,w=L[-1];h,l=w.shape;h2,l2=(h+1)//2,(l+1)//2;A=np.zeros((h2,l2,a.shape[2]),'f4');W=np.zeros((h2,l2),'f4')
        for i in(0,1):
            for j in(0,1):s=a[i::2,j::2];A[:s.shape[0],:s.shape[1]]+=s;s=w[i::2,j::2];W[:s.shape[0],:s.shape[1]]+=s
        k=np.maximum(W,1);L.append((A/k[...,None],W/k))
    a,w=L[-1];p=a/np.maximum(w,1e-6)[...,None]
    for a,w in L[-2::-1]:
        h,l=w.shape;p=np.repeat(np.repeat(p,2,0),2,1)[:h,:l];q=np.pad(p,((1,1),(1,1),(0,0)),'edge');p=(q[:-2,1:-1]+q[2:,1:-1]+q[1:-1,:-2]+q[1:-1,2:]+2*q[1:-1,1:-1])/6;p=p*(1-np.clip(w,0,1))[...,None]+a
    return p[...,0] if s2 else p
def rumore(w,h,r,seme=1,wrap=False):
    """rumore liscio, media 0 e scarto 1; r = raggio in pixel"""
    from scipy.ndimage import gaussian_filter,zoom
    g=np.random.default_rng(seme);k=max(1,int(r/3));h2,w2=h//k+3,w//k+3;q=gaussian_filter(g.standard_normal((h2,w2)).astype('f4'),r/k,mode='wrap')
    if k>1:q=zoom(q,k,order=1)
    q=q[:h,:w];return (q-q.mean())/max(q.std(),1e-9)
def campiona(im,u,v,ripeti=True):
    """legge un'immagine (h,w,k) alle coordinate u,v in unita' di immagine (v in giu'), interpolazione lineare"""
    h,w=im.shape[:2];x=u*w-.5;y=v*h-.5;x0=np.floor(x).astype(int);y0=np.floor(y).astype(int);fx=(x-x0);fy=(y-y0)
    if im.ndim==3:fx=fx[...,None];fy=fy[...,None]
    g=(lambda a,n:a%n) if ripeti else (lambda a,n:np.clip(a,0,n-1));a=im[g(y0,h),g(x0,w)];b=im[g(y0,h),g(x0+1,w)];c=im[g(y0+1,h),g(x0,w)];d=im[g(y0+1,h),g(x0+1,w)];return (a*(1-fx)+b*fx)*(1-fy)+(c*(1-fx)+d*fx)*fy
