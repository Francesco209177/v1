"""Il frac: dal cartamodello del completo 'M Suit 01' di Mindfront (CC BY 4.0) si ricavano davanti aperto, vita, code vere, revers a lancia.
Tutto nella posa di MakeHuman; il panneggio lo fa persone_drappo.py. Uso: python3 persone_frac.py (scrive cache/frac0.npz e cache/calzoni0.npz)"""
import os,sys
from persone_posa import *
from persone_panno import *
CA=LAV+'/cache';os.makedirs(CA,exist_ok=True)
SUIT=COM+'/390/m_suit_01.mhclo'
# pezzi del cartamodello (numeri nostri)
PEZZI=['davS','davD','manS','manD','sotS','sotD','dieS','dieD','collo','revS','revD','codaS','codaD','pdS','pdD','ppS','ppD','cinta']
PZ={n:i for i,n in enumerate(PEZZI)}
def isole(n,F):
    p=np.arange(n)
    def f(x):
        while p[x]!=x:p[x]=p[p[x]];x=p[x]
        return x
    for q in F:
        for b in q[1:]:p[f(b)]=f(q[0])
    return np.array([f(i) for i in range(n)])
def completo(c):
    """i pezzi del completo, col nome giusto: si riconoscono dal centro della loro trama"""
    a=c.abito(SUIT);iu=isole(len(a.U),a.FU)[a.FU[:,0]];W=pesi_nostri(c,a.W);I=np.full(len(a.F),-1)
    CEN={'davS':(.56,.79),'davD':(.366,.79),'manS':(.731,.83),'manD':(.2,.83),'sotS':(.875,.83),'sotD':(.058,.83),'dieS':(.81,.417),'dieD':(.936,.417),'collo':(.908,.647),'pdS':(.477,.315),'pdD':(.288,.315),'ppS':(.67,.32),'ppD':(.10,.32)}
    for k in np.unique(iu):
        u=a.U[a.FU[iu==k]].reshape(-1,2);m=(u.min(0)+u.max(0))/2;d={n:np.hypot(*(m-q)) for n,q in CEN.items()};n=min(d,key=d.get)
        if d[n]<.035:I[iu==k]=PZ[n]
    return a,I,W
def spezzata(P,q):
    """distanza con segno dalla spezzata P (positiva a destra andando avanti) dei punti q; rende anche l'ascissa"""
    P=np.asarray(P,float);best=np.full(len(q),1e9);sg=np.zeros(len(q));asc=np.zeros(len(q));L=0
    for a,b in zip(P[:-1],P[1:]):
        d=b-a;l=np.linalg.norm(d);t=np.clip(((q-a)@d)/l**2,0,1);v=q-(a+t[:,None]*d);r=np.linalg.norm(v,axis=1);k=r<best-1e-12;best[k]=r[k];sg[k]=np.sign(d[1]*v[k,0]-d[0]*v[k,1]);asc[k]=L+t[k]*l;L+=l
    return best*np.where(sg==0,1,sg),asc
def curva(P,n=60):
    """curva morbida (Catmull-Rom) per i punti P"""
    P=np.asarray(P,float);Q=np.concatenate([[2*P[0]-P[1]],P,[2*P[-1]-P[-2]]]);o=[]
    for i in range(1,len(Q)-2):
        for t in np.linspace(0,1,n//(len(P)-1)+1)[:-1]:
            a,b,c,d=Q[i-1:i+3];o.append(.5*((2*b)+(c-a)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t**3))
    o.append(P[-1]);return np.array(o)
# ── linee del modello sul davanti sinistro, vista frontale (x,y); a destra sono specchiate
PIEGA=[(.0575,1.602),(.0545,1.570),(.0545,1.530),(.0580,1.470),(.0640,1.400),(.0720,1.330),(.0815,1.260),(.0905,1.190),(.0985,1.125)]   # piega del revers: finisce all'angolo davanti
ORLO=[(.0985,1.125),(.1010,1.098),(.1060,1.083),(.1160,1.0755),(.1350,1.0745),(.1650,1.0790),(.2000,1.0890),(.2350,1.1000)]                # punta e orlo davanti; l'ascissa gira attorno al fianco
VITA=1.100                                                                                                                            # cucitura di vita sui fianchi e dietro
CODA=.560;LCODA=.156                                                                                                                  # quota dell'orlo delle code e loro larghezza in fondo
def davanti():return np.concatenate([[(.0600,1.75)],curva(PIEGA,48),curva(ORLO,42)[1:],[(.60,1.1000)]])
def ascissa(V):return np.abs(V[:,0])+np.maximum(0,.105-V[:,2])*.9
def giacca(c):
    a,I,W=completo(c);q=np.isin(I,[PZ[n] for n in PEZZI[:9]]);p=Panno(a.V,a.F[q],a.U[a.FU[q]],W,I[q]);p.pulisci();print('verso giacca',np.sign((p.normali()[:,[0,2]]*p.V[:,[0,2]])[np.abs(p.V[:,0])<.2].sum()));p.suddividi(1,1.)
    dav=np.isin(p.I,[PZ['davS'],PZ['davD']]);vd=np.zeros(len(p.V),bool);vd[p.F[dav].ravel()]=1
    D=davanti();X=np.c_[np.where(p.V[:,1]>1.13,np.abs(p.V[:,0]),ascissa(p.V)),p.V[:,1]];f1,_=spezzata(D[::-1],X);f2=p.V[:,1]-VITA;phi=np.where(vd&(p.V[:,2]>-.02),f1,f2)
    p.taglia(phi,np.isin(p.I,[PZ[n] for n in('davS','davD','dieS','dieD')]));return p,a,I,W
def scala_uv(V,F,U):
    """metri per unita' di trama"""
    a=np.linalg.norm(np.cross(V[F[:,2]]-V[F[:,0]],V[F[:,3]]-V[F[:,1]]),axis=1).sum();d=lambda i,j:U[:,j]-U[:,i];x,y=d(0,2),d(1,3);b=np.abs(x[:,0]*y[:,1]-x[:,1]*y[:,0]).sum();return float(np.sqrt(a/b))
def guscio(V,quote,margine):
    """sezioni dei calzoni alle quote date (dall'alto in basso): raggio dal centro, avvolte come una tenda che scende dal punto piu' largo"""
    from scipy.spatial import ConvexHull
    zc=-.005;A=np.radians(np.arange(0,181,3));R=[]
    for y in quote:
        q=V[np.abs(V[:,1]-y)<.014][:,[0,2]];h=q[ConvexHull(q).vertices];d=np.stack([np.sin(A),-np.cos(A)],1);r=np.zeros(len(A));n=len(h)
        for i in range(n):  # raggio per ogni angolo (0 dietro, 180 davanti) dal lato sinistro
            p0=h[i]-[0,zc];e=h[(i+1)%n]-h[i];de=d[:,0]*e[1]-d[:,1]*e[0]
            with np.errstate(all='ignore'):t=(p0[0]*e[1]-p0[1]*e[0])/de;u=(p0[0]*d[:,1]-p0[1]*d[:,0])/de
            k=(np.abs(de)>1e-12)&(t>0)&(u>=-1e-6)&(u<=1+1e-6);r[k]=np.maximum(r[k],t[k])
        R.append(r+margine)
    R=np.array(R);R=np.maximum.accumulate(R,0)
    for _ in range(3):R[1:-1]=(R[:-2]+2*R[1:-1]+R[2:])/4
    return zc,A,R
def coda(p,lato,VC,VG,righe=35):
    """una coda del frac: parte dalla cucitura di vita, segue la falda della giacca fin sotto i fianchi e poi cade; si apre dietro, sormontata.
    VC calzoni, VG giacca intera (con la falda)"""
    e=1 if lato=='s' else -1;V=p.V;lin=np.nonzero((np.abs(V[:,1]-VITA)<1e-6)&(p.A['_linea']>0))[0]
    an=lambda P:np.arctan2(e*P[:,0],-(P[:,2]+.005));t=an(V[lin]);k=(t>-.03)&(V[lin,2]<.052);idx=lin[k][np.argsort(t[k])];P=V[idx];s=np.r_[0,np.cumsum(np.linalg.norm(np.diff(P,axis=0),axis=1))]
    # quello che passa oltre il centro: sopra a sinistra, sotto a destra
    t2=an(V[lin]);k2=(t2<-.03)&(t2>-.36);i2=lin[k2][np.argsort(-t2[k2])][:2];P2=V[i2];quote=np.r_[VITA,VITA-(VITA-CODA)*np.linspace(0,1,righe)[1:]];zc,A,R=guscio(VC,quote,.010)
    alti=quote>1.004;_,_,RG=guscio(VG,quote[alti],.0);R[alti]=np.maximum(RG+.001,R[alti]-.012);R=np.maximum.accumulate(R,0)
    for _ in range(4):R[1:-1]=(R[:-2]+2*R[1:-1]+R[2:])/4
    rs=np.hypot(P[:,0],P[:,2]-zc);ts=an(P);Rs=np.interp(A,ts,rs);G=[];U=[];sT=s[-1];nc=len(P)+2;sg=.0035 if e>0 else -.0030
    for j,y in enumerate(quote):
        b=j/(righe-1);mis=np.clip((VITA-y)/.045,0,1);mis=mis*mis*(3-2*mis);r=R[j]*mis+Rs*(1-mis);fine=np.radians(np.linspace(-30,175,420));rf=np.interp(np.abs(fine),A,r);C=np.stack([np.sin(fine)*rf,np.full(420,y),zc-np.cos(fine)*rf],1);l=np.r_[0,np.cumsum(np.linalg.norm(np.diff(C,axis=0),axis=1))];l-=np.interp(0,fine,l)
        larg=LCODA+(sT-LCODA)*(1-b)**1.30;a_=s/sT*larg;ov=np.array([-.0125,-.0250])*min(1,.55+b*3);L=np.r_[ov[::-1],a_];Q=np.stack([np.interp(L,l,C[:,i]) for i in range(3)],1)
        if j==0:Q=np.r_[P2[::-1]*[e,1,1],P*[e,1,1]]
        else:  # un poco di spessore dove le code si sormontano
            n=np.c_[Q[:,0],np.zeros(nc),Q[:,2]-zc];n/=np.linalg.norm(n,axis=1,keepdims=True);w=np.exp(-np.maximum(L,0)/.03)*min(1,j/3);Q=Q+n*(sg*w)[:,None]
        G.append(Q*[e,1,1]);U.append(np.c_[e*L,np.full(nc,y)])
    G=np.array(G);F,_=griglia(nc,righe);gg=Panno(G.reshape(-1,3),F);nn=gg.normali();F=F[:,::-1] if (nn[:,[0,2]]*gg.V[:,[0,2]]).sum()<0 else F
    G[-1,-1]=G[-1,-1]*.4+G[-2,-2]*.6;U[-1][-1]=U[-1][-1]*.4+U[-2][-2]*.6;U=np.concatenate(U)   # l'angolo davanti in fondo e' appena tondo
    q=Panno(G.reshape(-1,3),F,U[F],None,np.full(len(F),PZ['coda'+lato.upper()]));W=np.zeros((len(q.V),len(OSSA)));W[:,IO['bacino']]=1;q.W=W;q.A={'riga':np.repeat(np.arange(righe)/(righe-1.),nc),'col':np.tile(np.r_[-.09,-.045,s/sT],righe)};return q,idx,nc
def posa0(S):
    """gambe della posa di riposo, busto e braccia di MakeHuman"""
    R,X,p=riposo(S);R0={b:(R[b] if b[:4] in('cosc','gamb','pied','punt') else np.eye(3)) for b in OSSA};return R0,S.pos(R0,p),p
def riempi_petto(c,p):
    """i davanti passano sopra camicia e gilet senza toccarli"""
    from persone_pezzi import busto
    Z=busto(c);k=np.zeros(len(p.V),bool);k[np.unique(p.F[np.isin(p.I,[PZ['davS'],PZ['davD']])])]=1;th=np.arctan2(p.V[:,0],p.V[:,2]-Z.z0);r=np.hypot(p.V[:,0],p.V[:,2]-Z.z0);ss=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((x-a)/(b-a),0,1));y=p.V[:,1]
    m=(.0165*ss(math.radians(88),math.radians(58),np.abs(th))+.002)*ss(1.60,1.54,y);d=np.where(k&(np.abs(th)<math.radians(88))&(y<1.60),np.maximum(0,Z.r(th,y)+m-r),0);d=liscia(d[:,None],spigoli(p.F),len(p.V),8,.7,k.astype(float))[:,0]*1.12;d*=k;p.V[:,0]+=np.sin(th)*d;p.V[:,2]+=np.cos(th)*d;return p
def tutto(c):
    S=Schele.da(c);p,a,I,W=giacca(c);riempi_petto(c,p);R0,X0,_=posa0(S);muovi=lambda V,W_:S.pelle(V,W_,R0,X0)
    q=np.isin(I,[PZ[n] for n in('pdS','pdD','ppS','ppD')]);cal=Panno(a.V,a.F[q],a.U[a.FU[q]],W,I[q]);cal.pulisci()
    v=cal.copia();v.V=muovi(v.V,v.W);v.suddividi(1);k=scala_uv(p.V,p.F,p.UC);p.A['cucito']=np.zeros(len(p.V));dy=X0['bacino'][1]-S.J['bacino'][1];p.A['riga']=np.full(len(p.V),-1.);p.A['col']=np.zeros(len(p.V))
    VC=v.V-[0,dy,0];linea=p.A['_linea'].copy()
    g=Panno(a.V,a.F[np.isin(I,[PZ[n] for n in('davS','davD','dieS','dieD')])]);g.pulisci();g.suddividi(1);VG=g.V[g.V[:,2]<.09]
    for l in 'sd':
        z,idx,nc=coda(p,l,VC,VG);z.UC=z.UC/k;n=p.unisci(z);p.A['_linea'][n:]=0;p.salda([(idx[i],n+2+i) for i in range(len(idx))])
    return S,p,cal,k
if __name__=='__main__':
    c=corpo();S,p,cal,k=tutto(c);print('frac',len(p.V),len(p.F),'metri per unita di trama',round(k,4));p.salva(CA+'/frac0.npz',k=k);cal.salva(CA+'/calzoni0.npz',k=k)
    for l,ch in catene(p.bordo()):v=p.V[l];print(len(l),ch,v.min(0).round(3),v.max(0).round(3))
