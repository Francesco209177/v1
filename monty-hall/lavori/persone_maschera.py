"""La maschera veneziana 'volto': la forma nasce dal viso di MakeHuman (CC0) riletto come rilievo attorno alla testa, poi levigato, idealizzato e scolpito;
craquelure, filetti d'oro consumati e patina sono disegnati nello stesso piano. Uso: python3 persone_maschera.py -> cache/maschera.npz (rilievo e maglie) e cache/maschera_*.png
Assi e quote: posa di MakeHuman, metri."""
import sys,os
from scipy.ndimage import gaussian_filter as gf,distance_transform_edt as dist,binary_erosion,zoom
from scipy.spatial import cKDTree
from persone_posa import *;from persone_panno import *;from persone_raster import *
from PIL import Image
CA=LAV+'/cache';ss=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((np.asarray(x,float)-a)/(b-a),0,1))
Z0=.045;TH=math.radians(96);Y0,Y1=1.596,1.846;GW,GH=1280,1000          # piano del rilievo: angolo e quota
OC=np.array([.0312,1.7490])                                             # centro dell'occhio
def piano(P):th=np.arctan2(P[...,0],P[...,2]-Z0);return (th+TH)/(2*TH)*GW,(Y1-P[...,1])/(Y1-Y0)*GH
def dal_piano(th,y,r):return np.stack([np.sin(th)*r,y,Z0+np.cos(th)*r],-1)
def rilievo(c):
    p=Panno(c.V,c.F);y=p.V[:,1][p.F];z=p.V[:,2][p.F];p.pulisci((y.min(1)>1.585)&(z.max(1)>.0));p.suddividi(2);T,_,_=p.triangoli();x,yy=piano(p.V);r=np.hypot(p.V[:,0],p.V[:,2]-Z0);P=np.stack([x,yy],1)[T];q=np.ptp(P[:,:,0],1)<GW*.3
    O,Q=raster(P[q],r[T][q][...,None],GW,GH,prof=0);R=O[...,0].astype(float);M=Q>=0;R=riempi(R,M);return R,M
def scolpisci(c):
    R,M=rilievo(c);dy=(Y1-Y0)/GH;dt=2*TH/GW;th=(np.arange(GW)+.5)*dt-TH;y=Y1-(np.arange(GH)+.5)*dy;TT,YY=np.meshgrid(th,y);AX=TT*.118;px=lambda m:(m/dy,m/(dt*.118))   # metri -> pixel (righe, colonne)
    R=gf(R,px(.0006))
    # occhi chiusi: la zona delle palpebre si ricuce con una superficie tesa e un poco gonfia
    a=math.radians(7)
    def occhio(kx,ky,cx=OC[0],cy=OC[1]):
        x=np.abs(AX)-cx/ .118*.118*1.0;u=(x*math.cos(a)+(YY-cy)*math.sin(a))/kx;v=(-x*math.sin(a)+(YY-cy)*math.cos(a))/ky;return u,v
    # l'angolo dell'occhio visto dall'asse: ascissa sul cilindro
    xe=math.atan2(OC[0],.1455-Z0)*.118
    u=((np.abs(AX)-xe)*math.cos(a)+(YY-OC[1])*math.sin(a));v=(-(np.abs(AX)-xe)*math.sin(a)+(YY-OC[1])*math.cos(a));rho=np.hypot(u/.0255,v/.0150);buco=rho<1
    X=R.copy();X[buco]=np.nan;W=~buco;X=riempi(np.nan_to_num(X),W)
    for s in(.006,.004,.003,.002,.0015,.001):
        for _ in range(14):X=np.where(buco,gf(X,px(s)),R)
    R=X+np.where(rho<1.25,.0020*np.clip(1-(rho/1.25)**2,0,1)**1.5,0)
    # sformabile come la cartapesta vera: niente sottosquadri (narici, angoli della bocca, sotto il naso)
    for it in range(2):
        s=1.9*dy
        for i in range(GH-2,-1,-1):pass
        for i in range(1,GH):R[i]=np.maximum(R[i],R[i-1]-s)          # scendendo
        for i in range(GH-2,-1,-1):R[i]=np.maximum(R[i],R[i+1]-1.5*dy)
        s=2.6*dt*.118
        for j in range(1,GW):R[:,j]=np.maximum(R[:,j],R[:,j-1]-s)
        for j in range(GW-2,-1,-1):R[:,j]=np.maximum(R[:,j],R[:,j+1]-s)
    # levigatura: guance e fronte come porcellana, naso labbra e arcate restano nitidi
    A1=gf(R,px(.0011));A3=gf(R,px(.0030));A6=gf(R,px(.0065));A14=gf(R,px(.014));an=np.abs(AX)
    naso=ss(.026,.012,an)*ss(1.688,1.698,YY)*ss(1.772,1.758,YY);bocca=np.exp(-((AX/.030)**2+((YY-1.6795)/.0125)**2)**1.5);arco=np.exp(-((v-.0185-.10*np.abs(u)**1.2)/.006)**2)*ss(.034,.024,np.abs(u));k=np.clip(naso+bocca+.75*arco+.5*np.exp(-((rho-1.1)/.35)**2),0,1);k=gf(k,px(.003))
    S=A6*(1-k)+(A1*.65+A3*.35)*k;S=S+.42*(A3-A14)*k+.18*(A6-A14)*(1-k)    # un poco piu' scolpita del vero
    # zigomi alti, guance appena incavate, mento netto: il volto ideale del teatro
    zig=np.exp(-(((an-.054)/.017)**2+((YY-1.7230)/.011)**2));inc=np.exp(-(((an-.052)/.018)**2+((YY-1.6880)/.018)**2));men=np.exp(-((AX/.016)**2+((YY-1.6480)/.010)**2));S=S+.0020*zig-.0026*inc+.0010*men
    # orlo rilevato attorno agli occhi e piega della palpebra
    fo=np.hypot(np.abs(u/.0178)**1.0,v/(.0072*np.sqrt(np.clip(1-(np.abs(u)/.0178)**2.0,.02,1))*1.0+1e-6)) if False else None
    d=forma_occhio(u,v);S=S+.0011*np.exp(-((d-.0016)/.0013)**2)-.0007*np.exp(-((d-.0052)/.0012)**2)*ss(-.002,.003,v)
    # labbra: si trova il solco del viso, si richiude e se ne incide uno solo, netto, con gli angoli appena all'insu'
    D3=R-gf(R,px(.0035));kk=(YY[:,0]>1.6735)&(YY[:,0]<1.6835);xs=[];ys=[]
    for j in np.nonzero(np.abs(AX[0])<.0215)[0]:i=np.nonzero(kk)[0][np.argmin(D3[kk,j])];xs.append(abs(AX[0,j]));ys.append(YY[i,0])
    co=np.polyfit(xs,ys,4);ly=np.polyval(co,np.minimum(an,.0225))+.0009*ss(.012,.026,an);lz=ss(.0300,.0240,an)
    q=np.exp(-((YY-ly)/.0021)**2)*lz;chiusa=np.maximum(S,gf(S,px(.0022))+.0004);S=S*(1-q)+chiusa*q;S=gf(S,px(.0007))*np.exp(-((YY-ly)/.004)**2)*lz+S*(1-np.exp(-((YY-ly)/.004)**2)*lz)
    S=S-.0019*np.exp(-(np.abs(YY-ly)/.00085)**1.4)*ss(.0275,.018,an)
    S=gf(S,px(.0004))+.0072;return dict(R=S,TT=TT,YY=YY,AX=AX,u=u,v=v,d=d,ly=ly,xe=xe,dy=dy,dt=dt,px=px)
def forma_occhio(u,v):
    """distanza (metri, positiva fuori) dal foro a mandorla: due archi, angolo esterno piu' affilato"""
    # arco sopra e arco sotto: circonferenze che passano per gli angoli (+-.0178,0)
    a=.0178
    def arco(h,s):c=(a*a-h*h)/(2*h);r=h+c;return np.hypot(u,v*s+c)-r
    s=np.maximum(arco(.0078,1),arco(.0062,-1));return np.maximum(s,-9)
BORDO=[(0,1.8160),(22,1.8155),(42,1.8080),(58,1.7920),(68.5,1.7680),(72.5,1.7400),(71.5,1.7100),(66.5,1.6840),(57,1.6615),(44,1.6435),(28,1.6300),(13,1.6235),(0,1.6220)]
def distanza_bordo(AX,YY):
    """positiva dentro la maschera"""
    from persone_frac import curva,spezzata
    P=curva([(math.radians(a)*.118,y) for a,y in BORDO],96);d,_=spezzata(P,np.c_[np.abs(AX).ravel(),YY.ravel()]);return d.reshape(AX.shape)
def maglia_rilievo(D,b,passo,margine=0.):
    """griglia di quadrati tagliata sull'orlo e sui fori degli occhi; trama = posizione nel piano (0..1)"""
    R=D['R'];h,w=R.shape;ii=np.arange(0,h,passo);jj=np.arange(0,w,passo);P=dal_piano(D['TT'],D['YY'],R)[np.ix_(ii,jj)];phi=np.minimum(b-margine,D['d']-margine)[np.ix_(ii,jj)];F,_=griglia(len(jj),len(ii));U=np.stack(np.meshgrid((jj+.5)/w,1-(ii+.5)/h),-1).reshape(-1,2)
    q=Panno(P.reshape(-1,3),F[:,::-1],U[F[:,::-1]]);f=phi.ravel();k=(f[q.F]>-.006).any(1);q.A={'phi':f};q.pulisci(k);q.taglia(q.A['phi']);return q
# ── il foglio della maschera: u piu' fitto al centro (naso, occhi, bocca), v = quota
TM=math.radians(76.5);YA,YB=1.6185,1.8195;KU=.45;FW,FH=2048,1248
def u_di(th):s=th/TM;return .5+.5*(s+KU*np.sin(math.pi*np.clip(s,-1,1))/math.pi)
_sx=np.linspace(-1,1,4001);_ux=_sx+KU*np.sin(math.pi*_sx)/math.pi
def th_di(u):return np.interp(2*u-1,_ux,_sx)*TM
def leggi(M,th,y):  # valore del rilievo (GH,GW) ad angolo e quota
    return campiona(M,(th+TH)/(2*TH),(Y1-y)/(Y1-Y0),False)
def linea(L,Q,w0,w1):
    """distanza dai punti Q (n,2) alla curva L (m,2) meno la mezza larghezza, che va da w0 a w1"""
    t=cKDTree(L);d,i=t.query(Q,k=1,distance_upper_bound=.006);i=np.minimum(i,len(L)-1);w=w0+(w1-w0)*(i/(len(L)-1.));return np.where(np.isfinite(d),d-w/2,1.)
def spirale(cx,cy,r0,r1,a0,giri,n=160):
    t=np.linspace(0,1,n);r=r0*(r1/r0)**(t**.9);a=a0+t*giri*2*math.pi;return np.c_[cx+np.cos(a)*r,cy+np.sin(a)*r]
def fregi():
    """curve dei filetti, lato sinistro del viso (ascissa sul cilindro, quota)"""
    from persone_frac import curva
    xe=math.atan2(OC[0],.1455-Z0)*.118;S1=spirale(.0725,1.7655,.0088,.0011,math.radians(-112),1.42);C1=np.r_[curva([(xe+.0150,1.7492),(xe+.0205,1.7514),(.0635,1.7545),S1[0]],70)[:-1],S1]
    S2=spirale(.0705,1.7475,.0046,.0009,math.radians(118),-1.25);C2=np.r_[curva([(.0590,1.7530),(.0640,1.7528),S2[0]],40)[:-1],S2]
    S3=spirale(.0190,1.7838,.0050,.0009,math.radians(-95),1.35);C3=np.r_[curva([(.0016,1.7665),(.0050,1.7720),(.0110,1.7776),S3[0]],60)[:-1],S3]
    S4=spirale(.0098,1.7690,.0032,.0008,math.radians(120),-1.15);C4=np.r_[curva([(.0030,1.7695),(.0058,1.7722),S4[0]],40)[:-1],S4]
    return [(C1,.00135,.00050),(C2,.00090,.00040),(C3,.00120,.00045),(C4,.00080,.00038)]
def dipingi(D,b,w=FW,h=FH):
    """colore (lineare), metallo, ruvidita', rilievo fine (metri) e posizione di ogni punto del foglio"""
    U,VV=np.meshgrid((np.arange(w)+.5)/w,(np.arange(h)+.5)/h);th=th_di(U);y=YB-VV*(YB-YA);AX=th*.118;an=np.abs(AX);g=lambda M:leggi(M,th,y);R=g(D['R']);dd=g(D['d']);bb=g(b);P=dal_piano(th,y,R);px=.125/1000*1.0;mm=lambda m:m/((YB-YA)/h)
    nz_=lambda r,s:rumore(w,h,mm(r),s)
    n1,n2,n3,n4,n5=nz_(.0006,1),nz_(.0022,2),nz_(.007,3),nz_(.022,4),nz_(.00028,5)
    cav=g(gf(D['R'],D['px'](.0032))-D['R'])/.0011;cav2=g(gf(D['R'],D['px'](.010))-D['R'])/.004;conv=np.clip(-cav,0,1.5)
    # craquelure: reti di Voronoi sulla superficie vera, piegate dal rumore; grande ovunque, fitta a chiazze
    W3=np.stack([nz_(.0030,11),nz_(.0030,12),nz_(.0030,13)],-1)*.00075+np.stack([nz_(.0009,14),nz_(.0009,15),nz_(.0009,16)],-1)*.00016;Q=(P+W3).reshape(-1,3)
    def rete(cella,seme):
        r=np.random.default_rng(seme);area=.33*.20;n=int(area/cella**2);k=r.integers(0,len(Q),n*3);S=Q[k];t=cKDTree(S);tieni=np.ones(len(S),bool)
        for i,j in sorted(t.query_pairs(cella*.55)):
            if tieni[i] and tieni[j]:tieni[j]=False
        S=S[tieni];t=cKDTree(S);_,i=t.query(Q,k=4,workers=2);A=S[i[:,0]];o=np.full(len(Q),1.)
        for z in(1,2,3):B_=S[i[:,z]];e=B_-A;l=np.linalg.norm(e,axis=1);o=np.minimum(o,np.abs(((Q-(A+B_)/2)*e).sum(1))/np.maximum(l,1e-9))
        return o.reshape(h,w),(i[:,0]*7919%1000/1000.).reshape(h,w)
    e1,c1=rete(.0074,3);e2,c2=rete(.0031,4)
    f1=ss(-1.2,.5,n4+.5*n3);largh=.00005+.000035*np.clip(n3,-1,1.5);k1=(1-ss(largh,largh+.00011,e1))*np.clip(.50+.30*n2+.22*n3,.12,.95);zona=ss(.25,.95,n4*.8+.55*n3+.5*np.clip(cav2,-.5,1));k2=(1-ss(.00003,.00012,e2))*zona*np.clip(.45+.32*n2,.05,.8);crepe=np.clip(np.maximum(k1*f1,k2),0,1)
    cupp=(np.exp(-e1/.0007)*f1*.000045+np.exp(-e2/.0004)*zona*.00002)     # le scaglie si alzano ai bordi
    # avorio: gesso dipinto e verniciato, ingiallito nei solchi
    lin=lambda *q:((np.array(q)/255+.055)/1.055)**2.4;av=lin(228,212,180);giallo=lin(198,166,116);bruno=lin(98,68,42);chiaro=lin(243,234,214)
    C=np.ones((h,w,3))*av;C=C*(1+.030*n4+.022*n3+.012*n2+.010*n5)[...,None];t=np.clip(.16+.34*np.clip(cav2,0,1.5)+.42*np.clip(cav,0,1.3)+.09*n3+.10*n4+.05*(c1-.5),0,.92)[...,None];C=C*(1-t)+giallo*t;t=np.clip(.55*np.clip(cav-.35,0,1.2)+.35*np.exp(-np.maximum(bb,0)/.0022)+.42*np.exp(-np.maximum(dd,0)/.0011),0,.80)*np.clip(.75+.3*n2,0,1.2);t=np.clip(t,0,.85)[...,None];C=C*(1-t)+bruno*t;t=np.clip(conv*.16,0,.25)[...,None];C=C*(1-t)+chiaro*t
    C=C*(1-.68*crepe[...,None])+lin(66,44,28)*(.68*crepe[...,None])
    ruv=.40+.05*n3+.035*n2+.03*n4+.16*np.clip(cav,0,1)+.35*crepe;H=cupp-.00011*crepe+.000006*n5+.000012*n1
    # scheggiature: poche, sull'orlo e sui rilievi; si vede la cartapesta
    # (seguono le scaglie della craquelure fitta)
    sch=np.maximum(np.exp(-np.maximum(bb,0)/.0021),np.exp(-np.maximum(dd,0)/.0006)*.62);sc=c2*.55+.45*(.5+.25*n3);m=ss(.02,.08,sch*(.70+.18*n3)+.02*n1+np.where(conv>.9,.13,0)-(.30+.55*sc))*ss(.00004,.00016,e2);cart=lin(150,122,88)*(1+.10*n1+.10*n5)[...,None];C=C*(1-m[...,None])+cart*m[...,None];ruv=ruv*(1-m)+.86*m;H=H-.00020*m+.00001*n5*m;CR=crepe*(1-m)
    # oro: filetti lungo l'orlo, attorno agli occhi, fregi e labbra; consumato dove si tocca
    q2=np.stack([an,y],-1).reshape(-1,2);g_=np.minimum(np.abs(bb-.0052)-.00085,np.abs(bb-.0083)-.00032);g_=np.minimum(g_,np.abs(dd-.0040)-.00052)
    for L,a0,a1 in fregi():g_=np.minimum(g_,linea(L,q2,a0,a1).reshape(h,w))
    lo=np.abs(an/.0030)+np.abs(y-1.7640)/.0042-1;g_=np.minimum(g_,np.where(lo<3,lo*.0024,1))              # losanga in mezzo alla fronte
    use=.62*n2+.55*n3+.40*n1+.55*np.clip(conv,0,1)-.35*np.clip(cav,0,1);or_=(1-ss(-.00006,.00010,g_))*(1-ss(.62,1.05,use))*(1-.75*CR)
    ly=np.interp(AX[0],D['AX'][0],D['ly'][0])[None];x=an/.0232;su=.0062*np.clip(1-x**1.7,0,1)**.95*(1-.24*np.exp(-(an/.0026)**2)+.10*np.exp(-((an-.0062)/.004)**2));giu=.0072*np.clip(1-x**1.9,0,1)**.95;la=np.minimum(su-(y-ly),(y-ly)+giu);lab=ss(-.0001,.0005,la)*(1-ss(.30,.85,.75*n2+.45*n3+.35*n1+.35*np.clip(conv,0,1)))*(1-.7*CR)
    oro=np.clip(np.maximum(or_,lab*.95),0,1);co=np.array([.70,.440,.130])*(1+.10*n2+.08*n1)[...,None];co=co*(1-.45*np.clip(cav,0,1)[...,None]);C=C*(1-oro[...,None])+co*oro[...,None];ruv=ruv*(1-oro)+(.33+.07*n2+.05*n1)*oro;H=H+.00010*np.clip(or_,0,1)+.00003*lab
    return dict(C=np.clip(C,0,1),met=oro*.55,ruv=np.clip(ruv,.18,.95),H=H,P=P,R=R,th=th,y=y)
if __name__=='__main__':
    c=corpo();D=scolpisci(c);b=distanza_bordo(D['AX'],D['YY']);np.savez_compressed(CA+'/rilievo.npz',R=D['R'].astype('f4'));q=maglia_rilievo(D,b,4);q.salva(CA+'/maschera_prova.npz');print('prova',len(q.V),len(q.F))
    T=dipingi(D,b);srgb=lambda a:np.where(a<=.0031308,a*12.92,1.055*np.maximum(a,1e-9)**(1/2.4)-.055);sal=lambda a,f:Image.fromarray((np.clip(a,0,1)*255+.5).astype('u1')).save(f)
    sal(srgb(T['C']),CA+'/maschera_colore.png');sal(np.stack([np.ones_like(T['ruv']),T['ruv'],T['met']],-1),CA+'/maschera_orm.png');np.savez(CA+'/maschera_dati.npz',H=T['H'].astype('f4'),P=T['P'].astype('f4'));print('foglio fatto')
