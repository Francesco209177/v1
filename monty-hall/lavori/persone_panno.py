"""Una maglia 'da sarto': vertici, quadrati (un triangolo ripete l'ultimo vertice), trame per angolo, pesi, nome del pezzo per faccia.
Operazioni: suddividere, tagliare lungo una curva, saldare, unire, orli con spessore. Solo numpy."""
import numpy as np
class Panno:
    def __init__(s,V,F,UC=None,W=None,I=None,A=None):
        s.V=np.asarray(V,float);s.F=np.asarray(F,int)
        if s.F.ndim==2 and s.F.shape[1]==3:s.F=np.c_[s.F,s.F[:,2]]
        s.UC=np.zeros((len(s.F),4,2)) if UC is None else np.asarray(UC,float)
        if s.UC.ndim==3 and s.UC.shape[1]==3:s.UC=np.concatenate([s.UC,s.UC[:,2:3]],1)
        s.W=np.zeros((len(s.V),0)) if W is None else np.asarray(W,float);s.I=np.zeros(len(s.F),int) if I is None else np.asarray(I,int);s.A={} if A is None else {k:np.asarray(v,float) for k,v in A.items()}
    def copia(s):return Panno(s.V.copy(),s.F.copy(),s.UC.copy(),s.W.copy(),s.I.copy(),{k:v.copy() for k,v in s.A.items()})
    def tri_(s):return s.F[:,2]==s.F[:,3]
    def spigoli(s):
        """spigoli unici, facce->spigoli (4, -1 se nullo), quante facce per spigolo"""
        E=np.stack([s.F,np.roll(s.F,-1,1)],2);E=np.sort(E,2).reshape(-1,2);nul=E[:,0]==E[:,1];u,ix=np.unique(E,axis=0,return_inverse=True);ix=ix.ravel().copy();c=np.bincount(ix[~nul],minlength=len(u));ix[nul]=-1;return u,ix.reshape(-1,4),c
    def bordo(s):
        u,_,c=s.spigoli();return u[c==1]
    def pulisci(s,tieni=None):
        """toglie facce indicate, facce nulle e vertici non usati; rende la vecchia numerazione dei vertici rimasti"""
        if tieni is not None:s.F,s.UC,s.I=s.F[tieni],s.UC[tieni],s.I[tieni]
        ok=(s.F[:,0]!=s.F[:,1])&(s.F[:,1]!=s.F[:,2])&(s.F[:,0]!=s.F[:,2])&(s.F[:,0]!=s.F[:,3]);s.F,s.UC,s.I=s.F[ok],s.UC[ok],s.I[ok]
        u,ix=np.unique(s.F,return_inverse=True);s.F=ix.reshape(-1,4);s.V=s.V[u];s.W=s.W[u];s.A={k:v[u] for k,v in s.A.items()};return u
    def normali(s):
        a,b,c,d=(s.V[s.F[:,i]] for i in range(4));n=np.cross(c-a,d-b);t=s.tri_();n[t]=np.cross(b-a,c-a)[t];N=np.zeros_like(s.V)
        for i in range(4):
            q=~t if i==3 else np.ones(len(s.F),bool);np.add.at(N,s.F[q,i],n[q])
        return N/np.maximum(np.linalg.norm(N,axis=1,keepdims=True),1e-12)
    def suddividi(s,giri=1,liscia=1.):
        """Catmull-Clark (liscia=1) o semplice (0). I vertici di prima tengono il loro numero."""
        for _ in range(giri):
            n,m=len(s.V),len(s.F);t=s.tri_();u,fe,c=s.spigoli();k=np.where(t,3,4)[:,None]
            def fp(X):
                Y=X[s.F].astype(float);return (Y[:,:3].sum(1)+np.where(t[:,None],0,Y[:,3]))/k
            ne=len(u);usati=c>0
            def nuovi(X,l):
                Fp=fp(X);Mid=(X[u[:,0]]+X[u[:,1]])/2;Ep=Mid.copy();Xn=X.copy()
                if l>0:
                    S=np.zeros_like(Mid);g=fe.ravel();q=g>=0;fi=np.repeat(np.arange(m),4);np.add.at(S,g[q],Fp[fi[q]]);i2=c==2;Ep[i2]=Mid[i2]*(1-.5*l)+S[i2]/2*(.5*l)
                    val=np.bincount(u[usati].ravel(),minlength=n).astype(float);R=np.zeros_like(X);np.add.at(R,u[usati,0],Mid[usati]);np.add.at(R,u[usati,1],Mid[usati]);R/=np.maximum(val,1)[:,None]
                    Q=np.zeros_like(X);nf=np.zeros(n)
                    for i in range(4):
                        q=~t if i==3 else np.ones(m,bool);np.add.at(Q,s.F[q,i],Fp[q]);np.add.at(nf,s.F[q,i],1)
                    Q/=np.maximum(nf,1)[:,None];b=np.zeros(n,bool);be=u[c==1];b[be.ravel()]=1;v=np.maximum(val,3)[:,None];In=(Q+2*R+(v-3)*X)/v;Xn=np.where(b[:,None],X,X+(In-X)*l)
                    B=np.zeros_like(X);nb=np.zeros(n);np.add.at(B,be[:,0],X[be[:,1]]);np.add.at(B,be[:,1],X[be[:,0]]);np.add.at(nb,be.ravel(),1);q=b&(nb==2)
                    # agli angoli vivi il bordo non si arrotonda
                    Bm=B/np.maximum(nb,1)[:,None];ang=np.linalg.norm(Bm-X,axis=1);lu=np.zeros(n);le=np.linalg.norm(X[be[:,0]]-X[be[:,1]],axis=1);np.add.at(lu,be[:,0],le);np.add.at(lu,be[:,1],le);lu/=np.maximum(nb,1);q&=ang<.45*np.maximum(lu,1e-9);Xn[q]=X[q]+(.75*X[q]+.25*Bm[q]-X[q])*l
                return np.concatenate([Xn,Ep,Fp])
            V=nuovi(s.V,liscia);W=nuovi(s.W,0) if s.W.shape[1] else np.zeros((len(V),0));A={q:(nuovi(v,0) if v.ndim>1 else nuovi(v[:,None],0)[:,0]) for q,v in s.A.items()}
            ce=n+ne+np.arange(m);uc=s.UC.copy();uf=(uc[:,:3].sum(1)+np.where(t[:,None],0,uc[:,3]))/k;F=[];UC=[];I=[];r=np.arange(m)
            for i in range(4):
                q=~t if i==3 else np.ones(m,bool);j=np.full(m,(i+1)%4);h=np.full(m,(i-1)%4);j=np.where(t&(i==2),0,j);h=np.where(t&(i==0),2,h)
                e1=np.where(t&(i==2),fe[:,3],fe[:,i]);e0=np.where(t&(i==0),fe[:,3],fe[:,(i-1)%4])
                F.append(np.stack([s.F[:,i],n+e1,ce,n+e0],1)[q]);UC.append(np.stack([uc[:,i],(uc[:,i]+uc[r,j])/2,uf,(uc[:,i]+uc[r,h])/2],1)[q]);I.append(s.I[q])
            s.V,s.W,s.A,s.F,s.UC,s.I=V,W,A,np.concatenate(F),np.concatenate(UC),np.concatenate(I);tot=len(V);us=np.zeros(tot,bool);us[s.F.ravel()]=1;us[:n]=1;rn=np.cumsum(us)-1;s.V,s.W=s.V[us],s.W[us];s.A={q:v[us] for q,v in s.A.items()};s.F=rn[s.F]
        return s
    def taglia(s,phi,zone=None):
        """tiene la parte con phi>=0. I vertici vicini alla linea scivolano sulla linea, lungo lo spigolo che la attraversa. zone: facce interessate (le altre restano)"""
        phi=np.asarray(phi,float).copy();n=len(s.V);zf=np.ones(len(s.F),bool) if zone is None else np.asarray(zone,bool);u,fe,c=s.spigoli();zv=np.zeros(n,bool);zv[s.F[zf].ravel()]=1
        k=zv[u[:,0]]&zv[u[:,1]]&(phi[u[:,0]]*phi[u[:,1]]<0);a,b=u[k].T;t=phi[a]/(phi[a]-phi[b]);d=np.where(t<.5,t,1-t);vi=np.where(t<.5,a,b);ve=np.where(t<.5,b,a);mosso=np.full(n,-1);fr=np.zeros(n)
        for j in np.argsort(d):  # il piu' vicino vince; uno spigolo gia' sistemato non si tocca piu'
            x,y=vi[j],ve[j]
            if mosso[x]>=0 or mosso[y]>=0:continue
            mosso[x]=y;fr[x]=d[j]
        # spigoli che attraversano ancora: succede quando il vicino si e' mosso; va bene, un capo e' a zero
        q=np.nonzero(mosso>=0)[0];w=mosso[q];f=fr[q][:,None];V0,W0=s.V.copy(),s.W.copy();um={}
        for fi in np.nonzero(np.isin(s.F,q).any(1))[0]:
            for x in set(s.F[fi].tolist()):
                if mosso[x]>=0:um.setdefault((x,s.I[fi]),[]).append(fi)
        for (x,isl),L in um.items():  # trame: lo stesso scivolamento
            y=mosso[x];du=None
            for fi in L:
                z=np.nonzero(s.F[fi]==y)[0]
                if len(z):i=np.nonzero(s.F[fi]==x)[0][0];du=(s.UC[fi,z[0]]-s.UC[fi,i])*fr[x];break
            if du is None:
                fi=L[0];p=V0[s.F[fi,:3]];e=np.stack([p[1]-p[0],p[2]-p[0]],1);co=np.linalg.lstsq(e,(V0[y]-V0[x])*fr[x],rcond=None)[0];du=(s.UC[fi,1]-s.UC[fi,0])*co[0]+(s.UC[fi,2]-s.UC[fi,0])*co[1]
            for fi in L:
                for i in np.nonzero(s.F[fi]==x)[0]:s.UC[fi,i]=s.UC[fi,i]+du
        s.V[q]=V0[q]+(V0[w]-V0[q])*f
        if s.W.shape[1]:s.W[q]=W0[q]+(W0[w]-W0[q])*f
        for k_,v in list(s.A.items()):v=v.copy();f_=f if v.ndim>1 else f[:,0];v[q]=v[q]+(v[w]-v[q])*f_;s.A[k_]=v
        phi[q]=0;P=phi[s.F];e=1e-12;neg=(P<-e).any(1)&zf;pos=(P>e).any(1);F2,U2,I2=[],[],[]
        for fi in np.nonzero(neg&pos)[0]:  # quadrato con la diagonale sulla linea: resta mezzo
            p=phi[s.F[fi]]
            for d1 in((0,1,2,3),(1,2,3,0)):
                if abs(p[d1[0]])<e and abs(p[d1[2]])<e:
                    for c_ in((d1[0],d1[1],d1[2]),(d1[0],d1[2],d1[3])):
                        if (p[list(c_)]>=-e).all():c4=list(c_)+[c_[2]];F2.append(s.F[fi][c4]);U2.append(s.UC[fi][c4]);I2.append(s.I[fi])
                    break
            else:
                for c_ in((0,1,2),(0,2,3),(0,1,3),(1,2,3)):  # tre vertici buoni: triangolo
                    if s.F[fi][2]!=s.F[fi][3] and (p[list(c_)]>=-e).all():c4=list(c_)+[c_[2]];F2.append(s.F[fi][c4]);U2.append(s.UC[fi][c4]);I2.append(s.I[fi]);break
        s.A['_linea']=(np.abs(phi)<e).astype(float);t=~neg
        if F2:s.F=np.concatenate([s.F[t],np.array(F2)]);s.UC=np.concatenate([s.UC[t],np.array(U2)]);s.I=np.concatenate([s.I[t],np.array(I2)])
        else:s.F,s.UC,s.I=s.F[t],s.UC[t],s.I[t]
        return s.pulisci()
    def unisci(s,o):
        """aggiunge un altro pezzo; rende lo scarto degli indici"""
        n=len(s.V);k=max(s.W.shape[1],o.W.shape[1]);pad=lambda W,m:np.c_[W,np.zeros((m,k-W.shape[1]))];s.W=np.concatenate([pad(s.W,n),pad(o.W,len(o.V))]);A={}
        for q in set(s.A)|set(o.A):
            v=s.A.get(q);w=o.A.get(q);sh=(v if v is not None else w).shape[1:];A[q]=np.concatenate([v if v is not None else np.zeros((n,)+sh),w if w is not None else np.zeros((len(o.V),)+sh)])
        s.A=A;s.V=np.concatenate([s.V,o.V]);s.F=np.concatenate([s.F,o.F+n]);s.UC=np.concatenate([s.UC,o.UC]);s.I=np.concatenate([s.I,o.I]);return n
    def salda(s,coppie):
        """b diventa a per ogni coppia (a,b)"""
        m=np.arange(len(s.V))
        for a,b in coppie:m[b]=a
        s.F=m[s.F];return s.pulisci()
    def triangoli(s):
        """triangoli (indici), trame per angolo, pezzo; i quadrati si dividono sulla diagonale piu' corta"""
        t=s.tri_();F,U=s.F,s.UC;d1=np.linalg.norm(s.V[F[:,0]]-s.V[F[:,2]],axis=1);d2=np.linalg.norm(s.V[F[:,1]]-s.V[F[:,3]],axis=1);q=(~t)&(d2<d1*.98);p=(~t)&~q
        T=[F[t][:,:3],F[p][:,[0,1,2]],F[p][:,[0,2,3]],F[q][:,[0,1,3]],F[q][:,[1,2,3]]];K=[U[t][:,:3],U[p][:,[0,1,2]],U[p][:,[0,2,3]],U[q][:,[0,1,3]],U[q][:,[1,2,3]]];I=[s.I[t],s.I[p],s.I[p],s.I[q],s.I[q]];return np.concatenate(T),np.concatenate(K),np.concatenate(I)
    def salva(s,f,**k):np.savez_compressed(f,V=s.V,F=s.F,UC=s.UC,W=s.W,I=s.I,**{'A_'+q:v for q,v in s.A.items()},**k)
    @staticmethod
    def carica(f):
        z=np.load(f,allow_pickle=False);return Panno(z['V'],z['F'],z['UC'],z['W'],z['I'],{k[2:]:z[k] for k in z.files if k.startswith('A_')})
def catene(E):
    """spigoli -> elenco di giri ordinati (indici), con vero se chiuso"""
    ad={}
    for x,y in np.asarray(E).tolist():ad.setdefault(x,[]).append(y);ad.setdefault(y,[]).append(x)
    vis=set();R=[]
    for s in sorted(ad,key=lambda x:len(ad[x])):
        if s in vis:continue
        l=[s];vis.add(s)
        while True:
            n=[z for z in ad[l[-1]] if z not in vis]
            if not n:break
            vis.add(n[0]);l.append(n[0])
        R.append((l,l[0] in ad[l[-1]] and len(l)>2))
    return R
def griglia(nu,nv,chiusa=False):
    """facce di una griglia di nu x nv vertici (indice = v*nu+u)"""
    F=[];C=[];mu=nu if chiusa else nu-1
    for v in range(nv-1):
        for u in range(mu):u1=(u+1)%nu;F.append([v*nu+u,v*nu+u1,(v+1)*nu+u1,(v+1)*nu+u]);C.append([[u/mu,v/(nv-1)],[(u+1)/mu,v/(nv-1)],[(u+1)/mu,(v+1)/(nv-1)],[u/mu,(v+1)/(nv-1)]])
    return np.array(F),np.array(C,float)
