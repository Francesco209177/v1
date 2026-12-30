"""Monta il conduttore: maglie leggere, trame, scheletro, movimenti -> cache/conduttore_grezzo.glb (poi persone_chiudi.sh lo comprime).
Uso: python3 persone_conduttore.py"""
import sys,os,subprocess,struct
from persone_pezzi import *
from persone_moti import Attore,NODI,PADRI,AIUTI,LCANNA,QCODA
from persone_cuoci import *
from persone_glb import Glb,vertici,quattro
from persone_frac import completo,scala_uv
import persone_maschera as ma
ATT=os.environ.get('ATTREZZI','/tmp/claude-0/s/348297197493/scratchpad/attrezzi');TX=CA+'/trame';os.makedirs(TX,exist_ok=True);NI={b:i for i,b in enumerate(NODI)}
def leggera(V,T,X,pesi,quanti,err=.02,blocca=None):
    """indici dei triangoli rimasti"""
    a,b=CA+f'/s{os.getpid()}.bin',CA+f'/t{os.getpid()}.bin';X=np.asarray(X,'f4').reshape(len(V),-1);L=np.zeros(len(V)) if blocca is None else blocca
    with open(a,'wb') as f:
        f.write(struct.pack('<3i',len(V),T.size,X.shape[1]))
        for z,t in((T,'<u4'),(V,'<f4'),(X,'<f4'),(np.array(pesi),'<f4'),(L,'u1')):f.write(np.asarray(z).astype(t).tobytes())
    r=subprocess.run(['node',os.path.dirname(os.path.abspath(__file__))+'/persone_sempl.mjs',ATT,a,b,str(quanti),str(err)],capture_output=True,text=True)
    if r.returncode:raise SystemExit(r.stderr[-2000:])
    print('  leggera',r.stdout.strip());o=np.fromfile(b,'<u4').reshape(-1,3).astype(int);os.remove(a);os.remove(b);return o
def ossa_nuove(W,p=None):
    """dai pesi sulle 51 ossa a quelli con le ossa d'aiuto: mezza spalla e code"""
    N=np.zeros((len(W),len(NODI)));N[:,:len(OSSA)]=W
    for q in'sd':
        a=W[:,IO['braccio_'+q]];t=W[:,IO['clavicola_'+q]]+W[:,IO['petto']]+W[:,IO['schiena']];s=a+t;h=np.where(s>1e-6,2.6*a*t/np.maximum(s,1e-6),0)*.62;h=np.minimum(h,.8*s);f=h/np.maximum(s,1e-9)
        for b in('braccio_'+q,'clavicola_'+q,'petto','schiena'):N[:,NI[b]]-=N[:,NI[b]]*f if b[-2]=='_' else N[:,NI[b]]*f*(W[:,IO['braccio_'+q]]>0)
        N[:,NI['spalla_'+q]]+=h
    if p is not None and 'riga' in p.A:
        for q,n in(('s','codaS'),('d','codaD')):
            k=np.zeros(len(W),bool);k[np.unique(p.F[p.I==PZ[n]])]=1;r=p.A['riga'];k&=r>=0;w1=1-ss(.20,.44,r);w3=ss(.53,.78,r);w0=1-ss(.0,.09,r);N[k]=0
            for b,w in(('bacino',w0),('coda1_'+q,w1*(1-w0)),('coda2_'+q,(1-w1-w3)*(1-w0)),('coda3_'+q,w3*(1-w0))):N[k,NI[b]]=w[k]
    return N/np.maximum(N.sum(1,keepdims=True),1e-9)
class Montaggio:
    def __init__(s):
        s.A=Attore();s.c=s.A.c;s.R,s.X,_=riposo(s.A.S0);s.P={}
        for f in os.listdir(CA):
            if f.startswith('pz_'):s.P[f[3:-4]]=Panno.carica(CA+'/'+f)
    def a_riposo(s,p):q=p.copia();q.V=s.A.S0.pelle(p.V,p.W[:,:len(OSSA)],s.R,s.X);return q
    def abito(s,f):a=s.c.abito(f);p=Panno(a.V,a.F,a.U[a.FU],pesi_nostri(s.c,a.W));return s.a_riposo(p),a
def carica_frac():
    """il frac posato dalla simulazione; il bavero dietro si allarga di mezzo centimetro per lasciar vedere il colletto"""
    f=Panno.carica(CA+'/frac1.npz');dy=f.V[:,1].max()-1.619;y=f.V[:,1]-dy;d=f.V[:,[0,2]]-[0,.020];r=np.linalg.norm(d,axis=1,keepdims=True);k=ss(1.578,1.606,y)*ss(.125,.095,r[:,0]);f.V[:,[0,2]]+=d/np.maximum(r,1e-6)*(.0062*k)[:,None];return f
def pochette(f):
    """fazzoletto bianco nel taschino sinistro: due punte morbide"""
    z=f.copia();z.pulisci(np.isin(z.I,[PZ['davS']]));from scipy.spatial import cKDTree
    t=cKDTree(z.V[:,:2]);N=z.normali();dy=f.V[:,1].max()-1.619;V=[];U=[];nx,ny=9,5;W=[]
    for j in range(ny):
        v=j/(ny-1)
        for i in range(nx):
            u=i/(nx-1);cima=.0135+.0125*math.exp(-((u-.30)/.17)**2)+.0085*math.exp(-((u-.74)/.15)**2);x=.1395+(u-.5)*(.036-.006*v);y=1.4330+dy+v*cima+.004*(u-.5);_,q=t.query([x,y],k=4);p=z.V[q].mean(0);n=nor(N[q].mean(0));P=np.array([x,y,p[2]]);V.append(P+n*(.0016+.0042*math.sin(math.pi*min(1,v*.86+.10))+.0022*math.sin(u*9+v*2)*v));U.append([u*.036,v*.03]);W.append(z.W[q].mean(0))
    F,_=griglia(nx,ny);p=Panno(V,F,np.array(U)[F],W)
    if p.normali()[:,2].sum()<0:p.F=p.F[:,::-1];p.UC=p.UC[:,::-1]
    return p
def frac(m):
    """frac e calzoni: un foglio solo. Il modello fine e' la simulazione; le cuciture vengono dalla mappa del cartamodello"""
    f=carica_frac();b0=Panno.carica(CA+'/frac0.npz');n0=len(b0.V);low=Panno(f.V[:n0],b0.F,b0.UC,f.W[:n0],b0.I,{k:v[:n0] for k,v in f.A.items()});cal=m.a_riposo(Panno.carica(CA+'/calzoni0.npz'));cal0=cal.copia()
    # orlo dei calzoni un poco piu' lungo, posato sulla scarpa
    y=cal.V[:,1];cal.V[:,1]=y-.030*ss(.30,.095,y);cal.V[:,2]+=.006*ss(.16,.09,y);U0=low.UC.copy();n=len(low.F);tut=low.copia();sc=tut.unisci(cal);vecchie=tut.UC.copy();M=foglio(tut);low.UC=tut.UC[:n];cal.UC=tut.UC[n:];W_=H_=2048
    # la maglia fine: stesse facce suddivise, quindi stesse trame spostate
    hi=f.copia()
    for k,(a,s_,q) in M.items():g=hi.I==k;hi.UC[g]=(hi.UC[g]-a)*s_+q
    HN,_=normali_alte(hi,W_,H_);S,mk=normali_foglio(low,HN,W_,H_)
    # cuciture, tasca, asole e bottoniere: dalla mappa del completo (solo il dettaglio fine sul frac, tutta sui calzoni)
    nr=np.asarray(Image.open(COM+'/390/M_Suit_01_NRM.png').convert('RGB').resize((4096,4096))).astype('f4')/127.5-1;from scipy.ndimage import gaussian_filter as g_;fin=nr.copy()
    for i in(0,1):fin[...,i]=nr[...,i]-g_(nr[...,i],26)
    T,K,I=tut.triangoli();Kv=Panno(tut.V,tut.F,vecchie,None,tut.I).triangoli()[1];O,Q=raster(np.stack([K[...,0]*W_,(1-K[...,1])*H_],-1),Kv,W_,H_);pz=np.where(Q>=0,I[np.maximum(Q,0)],-1);cz=np.isin(pz,[PZ[x] for x in('pdS','pdD','ppS','ppD')]);co=np.isin(pz,[PZ['codaS'],PZ['codaD']]);v=campiona(nr,O[...,0],1-O[...,1]);d=campiona(fin,O[...,0],1-O[...,1])
    S2=S.copy();S2[...,:2]+=np.where(((pz>=0)&~cz&~co)[...,None],d[...,:2]*.9,0);S2=np.where(cz[...,None],v,S2);S2/=np.maximum(np.linalg.norm(S2,axis=-1,keepdims=True),1e-9);ok=pz>=0;S2=riempi(S2,ok);S2/=np.maximum(np.linalg.norm(S2,axis=-1,keepdims=True),1e-9);salva(S2*.5+.5,TX+'/frac_n.png')
    low.W=ossa_nuove(low.W,low);cal.W=ossa_nuove(cal.W);return low,cal
def orlo(p,sp=.0026,dentro=.014,scelta=None):
    """spessore ai bordi: il tessuto gira verso l'interno. Rende il pezzo aggiunto"""
    N=p.normali();out=None
    for l,ch in catene(p.bordo()):
        if len(l)<4:continue
        l=np.array(l);L=len(l);nx=l[(np.arange(L)+1)%L] if ch else l[1:];pr=l[(np.arange(L)-1)%L];t=p.V[l[(np.arange(L)+1)%L]]-p.V[pr];t/=np.maximum(np.linalg.norm(t,axis=1,keepdims=True),1e-9);b=np.cross(N[l],t)
        # verso l'interno del pannello
        vi={}
        for f in p.F[np.isin(p.F,l).any(1)]:
            ce=p.V[f].mean(0)
            for i in f:vi.setdefault(i,[]).append(ce)
        ce=np.array([np.mean(vi[i],0) for i in l]);sg=np.sign(((ce-p.V[l])*b).sum(1));sg=np.where(sg==0,1,sg)
        if np.median(sg)<0:sg=-np.ones(L)
        else:sg=np.ones(L)
        b=b*sg[:,None];A=p.V[l];B_=A-N[l]*sp-b*.0004;C=A-N[l]*(sp+.0006)+b*dentro;V=np.concatenate([A,B_,C]);W=np.concatenate([p.W[l]]*3);F=[];k=L if ch else L-1
        for j in(0,1):
            for i in range(k):i1=(i+1)%L;F.append([j*L+i,j*L+i1,(j+1)*L+i1,(j+1)*L+i])
        F=np.array(F);uv={};[uv.setdefault(v,p.UC[fi,z]) for fi in np.nonzero(np.isin(p.F,l).any(1))[0] for z,v in enumerate(p.F[fi])];U=np.array([uv[i] for i in l]);U=np.concatenate([U,U+.0008,U+.0016]);q=Panno(V,F,U[F],W);nn=q.normali();out_=((nn[:L])*(-b)).sum()
        if out_<0:q.F=q.F[:,::-1];q.UC=q.UC[:,::-1]
        if out is None:out=q
        else:out.unisci(q)
    return out
def maschera(m):
    D=ma.scolpisci(m.c);b=ma.distanza_bordo(D['AX'],D['YY']);q=ma.maglia_rilievo(D,b,4);T,K,_=q.triangoli();uv=np.zeros((len(q.V),2));uv[q.F.ravel()]=q.UC.reshape(-1,2);N=q.normali();t=leggera(q.V,T,np.c_[N],(.55,.55,.55),3000,.01);p=Panno(q.V,np.c_[t,t[:,2]],uv[np.c_[t,t[:,2]]]);p.A={'uv0':uv[:,0],'uv1':uv[:,1]};p.pulisci();th=p.A['uv0']*2*ma.TH-ma.TH;y=ma.Y0+p.A['uv1']*(ma.Y1-ma.Y0);U=np.c_[ma.u_di(th),(y-ma.YA)/(ma.YB-ma.YA)];p.UC=U[p.F];p.W=rigido(len(p.V),'testa')
    o=orlo(p,.0030,.0045);dy=m.X['bacino']-m.A.S0.J['bacino']
    # foglio: colore, ruvidita', normali dal rilievo fine
    G=ma.dipingi(D,b);w,h=ma.FW,ma.FH;P=G['P'].astype(float);gy=np.gradient(P,axis=0);gx=np.gradient(P,axis=1);nn=np.cross(gx,gy);nn/=np.linalg.norm(nn,axis=2,keepdims=True);nn*=np.sign((nn*(P-[0,0,ma.Z0]))[...,[0,2]].sum());H=gf(G['H'],1.)*.36;P2=P+nn*H[...,None];gy=np.gradient(P2,axis=0);gx=np.gradient(P2,axis=1);hn=np.cross(gx,gy);hn/=np.linalg.norm(hn,axis=2,keepdims=True);hn*=np.where((hn*nn).sum(2,keepdims=True)<0,-1,1);S,mk=normali_foglio(p,hn,w,h);S=riempi(S,mk);S/=np.linalg.norm(S,axis=-1,keepdims=True)
    srgb=lambda a:np.where(a<=.0031308,a*12.92,1.055*np.maximum(a,1e-9)**(1/2.4)-.055);salva(srgb(riempi(G['C'],mk)),TX+'/maschera_c.png');salva(riempi(np.stack([np.ones_like(G['ruv']),G['ruv'],G['met']],-1),mk),TX+'/maschera_o.png');salva(S*.5+.5,TX+'/maschera_n.png')
    p.unisci(o);p.V=p.V+(m.X['testa']-m.A.S0.J['testa']);p.W=ossa_nuove(p.W);return p
def revers_posati(f):
    """i revers a lancia seguono l'orlo vero del davanti (posa di riposo)"""
    q=f.copia();dv={'s':PZ['davS'],'d':PZ['davD']};out=None
    k=np.isin(q.I,[PZ['davS'],PZ['davD'],PZ['collo']]);z=q.copia();z.pulisci(k);T,_,_=z.triangoli();w,h=840,1240;x0,x1,y0,y1=-.21,.21,1.04,1.66;P=np.stack([(z.V[:,0]-x0)/(x1-x0)*w,(y1-z.V[:,1])/(y1-y0)*h],1)[T];O_,Q=raster(P,z.V[:,2][T][...,None],w,h,prof=0);Zc=gf(riempi(O_[...,0].astype(float),Q>=0),2.);zz=lambda X,Y:campiona(Zc,(X-x0)/(x1-x0),(y1-Y)/(y1-y0),False);ns=30;P0,L0=curva(PIEGA,ns*3),curva(LANCIA,ns*3);ar=lambda C:np.r_[0,np.cumsum(np.linalg.norm(np.diff(C,axis=0),axis=1))];lu=lambda C,t:np.stack([np.interp(t*ar(C)[-1],ar(C),C[:,i]) for i in range(2)],1);s=np.linspace(0,1,ns);A0,B0=lu(P0,s),lu(L0,s);bo=np.unique(q.bordo());dy=f.V[:,1].max()-1.619
    from scipy.spatial import cKDTree
    kt=cKDTree(z.V)
    for l,e in(('s',1),('d',-1)):
        vi=np.unique(q.F[q.I==dv[l]]);vi=vi[np.isin(vi,bo)&(q.V[vi,1]>1.10+dy)&(q.V[vi,2]>.03)];vi=vi[np.argsort(-q.V[vi,1])];xb=lambda y:np.interp(-np.asarray(y),-q.V[vi,1],np.abs(q.V[vi,0]));A=A0.copy();A[:,1]+=dy;sh=xb(A[:,1])-A[:,0];sh=gf(sh,1.5);A[:,0]+=sh;B_=B0.copy();B_[:,1]+=dy;B_[:,0]+=sh*.8
        T_=np.array([0,.045,.12,.26,.45,.66,.86,1.,1.004]);al=np.array([.0006,.0056,.0074,.0062,.0046,.0038,.0034,.0032,-.0010]);V=[];U=[]
        for i in range(ns):
            d=B_[i]-A[i];lar=np.linalg.norm(d);sc=np.clip(lar/.07,.12,1)
            for t,h_ in zip(T_,al):
                x,y=A[i]+d*t;y=y-.0060*math.sin(math.pi*min(t,1))*math.exp(-i/1.6);V.append([e*x,y,float(zz(np.array(e*x),np.array(y)))+h_*(.55+.45*sc)*(1+.35*math.exp(-((s[i]-.72)/.22)**2)*(t<.5)*(h_>.001))]);U.append([t*lar+(0 if e>0 else .13),s[i]*.52])
        F,_=griglia(len(T_),ns);r=Panno(V,F,np.array(U)[F])
        if r.normali()[:,2].sum()<0:r.F=r.F[:,::-1];r.UC=r.UC[:,::-1]
        # spinge fuori dove il raso entrerebbe nella stoffa
        _,i=kt.query(r.V,k=5);w_=1/(np.linalg.norm(z.V[i]-r.V[:,None],axis=2)+.002);w_/=w_.sum(1,keepdims=True);r.W=(z.W[i]*w_[...,None]).sum(1)
        if out is None:out=r
        else:out.unisci(r)
    return out
def polsini(low,A):
    """i polsini della camicia spuntano un dito dalla manica: nascono dall'orlo della manica, quindi non la bucano mai"""
    out=None
    for l,ch in catene(low.bordo()):
        v=low.V[l]
        if not ch or v[:,1].mean()>1.12 or np.abs(v[:,0].mean())<.2 or len(l)>80:continue
        q='s' if v[0,0]>0 else 'd';l=np.array(l);d=nor(A.J['mano_'+q]-A.J['avambraccio_'+q]);c=v.mean(0);L=len(l);v=np.stack([gf(v[:,i],2.,mode='wrap') for i in range(3)],1);t=(v-c)@d;r=v-c-t[:,None]*d;R=[]
        # segue l'orlo obliquo della manica: spunta uguale tutto attorno
        for k,(av,st) in enumerate(((-.022,.885),(.0,.895),(.0125,.885),(.0140,.865),(.002,.82))):R.append(c+d*(t[:,None]+av)+r*st)
        F,U=griglia(L,5,True);p=Panno(np.concatenate(R),F,U*[.24,.05]);nn=(p.normali()*(p.V-c-((p.V-c)@d)[:,None]*d))[L:3*L].sum();p.F,p.UC=(p.F,p.UC) if nn>0 else (p.F[:,::-1],p.UC[:,::-1]);W=np.zeros((len(p.V),len(OSSA)));W[:,IO['avambraccio_'+q]]=1;p.W=W
        if out is None:out=p
        else:out.unisci(p)
    return out
def isole_uv(p):
    """pezzi della trama: facce che si toccano con la stessa trama"""
    k=np.c_[p.F.ravel(),np.round(p.UC.reshape(-1,2)*20000).astype(int)];_,ix=np.unique(k,axis=0,return_inverse=True);F=ix.reshape(-1,4);q=np.arange(F.max()+1)
    def f(x):
        while q[x]!=x:q[x]=q[q[x]];x=q[x]
        return x
    for a in F:
        r=f(a[0])
        for b in a[1:]:q[f(b)]=r
    return np.array([f(a) for a in F[:,0]])
def banda(cal,m):
    """banda di raso lungo la cucitura esterna dei calzoni"""
    out=None;N=cal.normali()
    for a,b_,e in(('pdS','ppS',1),('pdD','ppD',-1)):
        va,vb=np.unique(cal.F[cal.I==PZ[a]]),np.unique(cal.F[cal.I==PZ[b_]]);co=np.intersect1d(va,vb);bo=co[e*cal.V[co,0]>=np.interp(cal.V[co,1],np.sort(cal.V[va,1]),np.zeros(len(va)))]
        # lato esterno: a ogni quota il punto piu' lontano dal centro
        x0=m.X['coscia_'+('s' if e>0 else 'd')][0];ex=co[e*(cal.V[co,0]-x0)>0];ex=ex[np.argsort(-cal.V[ex,1])];P=cal.V[ex];n=N[ex];t=np.gradient(P,axis=0);t/=np.linalg.norm(t,axis=1,keepdims=True);b=np.cross(n,t);b/=np.linalg.norm(b,axis=1,keepdims=True);W=cal.W[ex];ok=np.r_[True,np.linalg.norm(np.diff(P,axis=0),axis=1)>1e-4];P,n,b,W=P[ok],n[ok],b[ok],W[ok]
        for _ in range(2):P[1:-1]=(P[:-2]+2*P[1:-1]+P[2:])/4;b[1:-1]=(b[:-2]+2*b[1:-1]+b[2:])/4
        h=.0016;V=np.concatenate([P-b*.0105-n*.0012,P-b*.0085+n*h,P+n*(h+.0002),P+b*.0085+n*h,P+b*.0105-n*.0012]);L=len(P);F,_=griglia(L,5);l=np.r_[0,np.cumsum(np.linalg.norm(np.diff(P,axis=0),axis=1))];U=np.c_[np.tile(l,5),np.repeat([0,.0025,.011,.0195,.022],L)];q=Panno(V,F,U[F],np.concatenate([W]*5))
        if (q.normali()[2*L:3*L]*n).sum()<0:q.F=q.F[:,::-1];q.UC=q.UC[:,::-1]
        if out is None:out=q
        else:out.unisci(q)
    return out
def bottoni_frac(f,dove,r=.0098):
    """bottoni coperti di raso: dischi bombati posati sulla stoffa. dove: (x,y,verso z)"""
    N=f.normali();out=None
    for x,y,s_ in dove:
        k=np.nonzero(N[:,2]*s_>.2)[0];i=k[np.argmin(np.hypot(f.V[k,0]-x,f.V[k,1]-y))];c,n=f.V[i],N[i];a=nor(np.cross(n,[0,1,0]));b=np.cross(n,a);an=np.linspace(0,2*np.pi,11)[:-1];V=[c+n*.0052]+[c+(a*math.cos(t)+b*math.sin(t))*r*.7+n*.0043 for t in an]+[c+(a*math.cos(t)+b*math.sin(t))*r+n*.0012 for t in an];F=[[0,1+j,1+(j+1)%10,1+(j+1)%10] for j in range(10)]+[[1+j,11+j,11+(j+1)%10,1+(j+1)%10] for j in range(10)];V=np.array(V);U=np.c_[(V-c)@a,(V-c)@b];q=Panno(V,F,U[np.array(F)],np.repeat(f.W[i:i+1],len(V),0))
        if (q.normali()[0]@n)<0:q.F=q.F[:,::-1];q.UC=q.UC[:,::-1]
        if out is None:out=q
        else:out.unisci(q)
    return out
def alleggerita(p,n,pesi=(.5,.5,.5,.3,.3),err=.02):
    """versione con meno triangoli di un pezzo, tenendo trame e pesi"""
    T,K,_=p.triangoli();k=np.c_[T.ravel(),np.round(K.reshape(-1,2)*32768).astype(int)];u,ix=np.unique(k,axis=0,return_inverse=True);i=u[:,0];U=u[:,1:]/32768.;N=p.normali()[i];t=leggera(p.V[i],ix.reshape(-1,3),np.c_[N,U],pesi,n,err);q=Panno(p.V[i],np.c_[t,t[:,2]],U[np.c_[t,t[:,2]]],p.W[i]);q.pulisci();return q
# foglio di ogni materiale: lato in pixel e se le trame sono gia' a posto
FOGLI=dict(frac=(1024,True),raso=(512,False),camicia=(1024,False),guanti=(512,False),maschera=(512,True),cilindro=(512,False),pelle=(512,True),capelli=(256,False),benda=(512,False),scarpe=(512,True))
def pezzi_finali():
    """tutte le maglie del conduttore in posa di riposo, una per materiale, con le trame impacchettate -> cache/finale.npz"""
    m=Montaggio();P=m.P;A=m.A;low,cal=frac(m);fr=carica_frac();Q={}
    def metti(mat,p,rip=True):
        q=m.a_riposo(p) if rip else p.copia()
        if q.W.shape[1]!=len(NODI):q.W=ossa_nuove(q.W)
        q.A={};q.I=np.zeros(len(q.F),int)
        if mat in Q:Q[mat].unisci(q)
        else:Q[mat]=q
    bf=bottoni_frac(low,[(e*x,y+.004,1) for e in(1,-1) for x,y in((.121,1.235),(.124,1.175),(.123,1.118))]+[(.047,1.128,-1),(-.047,1.128,-1)])
    for p in(low,orlo(low),cal,orlo(cal)):metti('frac',p,False)
    for p in(revers_posati(fr),banda(cal,m),bf):metti('raso',p,False)
    metti('raso',P['nastro'])
    for n in('camicia','gilet','reversg','bottoni','colletto','papillon'):metti('camicia',P[n] if n!='papillon' else alleggerita(P[n],1100))
    metti('camicia',polsini(low,A),False);metti('camicia',pochette(fr),False);gu,_=m.abito(COM+'/1852/gloves_hand.mhclo');metti('guanti',gu,False);sc,_=m.abito(COM+'/620/shoes_oxford_male.mhclo');metti('scarpe',alleggerita(sc,2600),False);metti('maschera',maschera(m),False);metti('cilindro',P['cilindro']);metti('pelle',alleggerita(m.a_riposo(P['pelle']),1700),False);metti('capelli',alleggerita(P['capelli'],1100));metti('occhi',P['occhi']);metti('benda',P['benda'])
    for n,(l,pronte) in FOGLI.items():
        if not pronte:foglio(Q[n],marg=3/l,gruppi=isole_uv(Q[n]))
    np.savez(CA+'/finale.npz',nomi=list(Q),**{f'{n}_{k}':v for n,q in Q.items() for k,v in(('V',q.V),('F',q.F),('UC',q.UC),('W',q.W))});print({n:len(q.triangoli()[0]) for n,q in Q.items()},sum(len(q.triangoli()[0]) for q in Q.values()));return m,Q
if __name__=='__main__':pezzi_finali()
