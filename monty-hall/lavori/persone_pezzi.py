"""Tutto quello che il conduttore porta oltre al frac: camicia, colletto diplomatico, papillon, gilet, revers di raso, cilindro, benda, bastone, pelle e capelli.
Forme costruite sulle misure del corpo, posa di MakeHuman, assi glTF, metri. Ogni pezzo e' un Panno con i pesi delle ossa; trame in metri (si impacchettano dopo)."""
import sys,os
from scipy.ndimage import gaussian_filter as gf
from persone_posa import *;from persone_panno import *;from persone_raster import *
from persone_frac import CA,PZ,curva,spezzata,PIEGA
ss=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((np.asarray(x,float)-a)/(b-a),0,1))
class Cilindrata:
    """superficie letta come raggio attorno a un asse verticale (x=0,z=z0): r(angolo,quota)"""
    def __init__(s,V,F,z0,th,y0,y1,w,h,min_=False):
        p=Panno(V,F);p.pulisci();T,_,_=p.triangoli();a=np.arctan2(p.V[:,0],p.V[:,2]-z0);r=np.hypot(p.V[:,0],p.V[:,2]-z0);P=np.stack([(a+th)/(2*th)*w,(y1-p.V[:,1])/(y1-y0)*h],1)[T];q=np.ptp(P[:,:,0],1)<w*.4;O,Q=raster(P[q],r[T][q][...,None],w,h,prof=0);s.M=Q>=0;s.R=riempi(O[...,0].astype(float),s.M);s.z0,s.th,s.y0,s.y1,s.w,s.h=z0,th,y0,y1,w,h
    def liscia(s,m):
        """m in metri"""
        k=(m/((s.y1-s.y0)/s.h),m/(2*s.th*.13/s.w));s.R=gf(s.R,k,mode='nearest');return s
    def r(s,a,y):return campiona(s.R,(np.asarray(a)+s.th)/(2*s.th),(s.y1-np.asarray(y))/(s.y1-s.y0),False)
    def P(s,a,y,d=0.):r=s.r(a,y)+d;return np.stack([np.sin(a)*r,np.broadcast_to(y,np.shape(r)),s.z0+np.cos(a)*r],-1)
def pesi_da(c,V,solo=None,k=6):
    """pesi presi dal corpo piu' vicino; solo = ossa ammesse"""
    from scipy.spatial import cKDTree
    W=pesi_nostri(c,c.W)[:c.nc];ok=np.ones(c.nc,bool)
    if solo:
        n=[IO[b] for b in solo];W2=np.zeros_like(W);W2[:,n]=W[:,n];ok=W2.sum(1)>.4;W=W2/np.maximum(W2.sum(1,keepdims=True),1e-9)
    t=cKDTree(c.V[:c.nc][ok]);d,i=t.query(V,k=k);w=1/(d+.004)**2;w/=w.sum(1,keepdims=True);return (W[ok][i]*w[...,None]).sum(1)
def rigido(n,osso):W=np.zeros((n,len(OSSA)));W[:,IO[osso]]=1;return W
BUSTO=['bacino','vita','schiena','petto','collo']
def busto(c):
    W=pesi_nostri(c,c.W)[:c.nc];br=W[:,[IO[b] for b in OSSA if b[:4] in('brac','avam','mano','poll','indi','medi','anul','mign')]].sum(1);k=(br[c.F]<.35).all(1)&(np.abs(c.V[c.F][:,:,0]).max(1)<.24)&(c.V[c.F][:,:,1].max(1)<1.66)&(c.V[c.F][:,:,1].min(1)>.98)
    return Cilindrata(c.V,c.F[k],-.012,math.radians(110),1.00,1.65,440,330).liscia(.011)
def camicia_gilet(c):
    Z=busto(c);O={}
    # sparato della camicia: liscio e un poco bombato
    a=np.radians(np.linspace(-31,31,13));y=np.linspace(1.250,1.603,15);A,Y=np.meshgrid(a,y);P=Z.P(A,Y,.0050+.0035*np.cos(A*1.6)*ss(1.25,1.33,Y)*ss(1.60,1.52,Y));F,_=griglia(13,15);p=Panno(P.reshape(-1,3),F,np.stack([A*.14,Y],-1).reshape(-1,2)[F]);O['camicia']=p
    # gilet: scollo profondo, due punte in basso; ai lati si assottiglia e finisce sotto i davanti del frac
    G_=np.concatenate([curva(PIEGA,48),[(.100,1.06),(.100,1.03)]]);xp=lambda y:np.interp(-np.asarray(y),-G_[:,1],G_[:,0])
    sotto=lambda X,Y:.0105-.0190*ss(-.006,.022,np.abs(X)-xp(Y))
    a=np.radians(np.linspace(-66,66,43));y=np.linspace(1.040,1.610,49);A,Y=np.meshgrid(a,y);X0=Z.P(A,Y,.0)[...,0];P=Z.P(A,Y,sotto(X0,Y)+.002*np.exp(-(A/.05)**2));F,_=griglia(43,49);p=Panno(P.reshape(-1,3),F,np.stack([A*.14,Y],-1).reshape(-1,2)[F]);x=np.abs(p.V[:,0]);q=np.c_[x,p.V[:,1]]
    V_=curva([(.0790,1.640),(.0735,1.585),(.0655,1.500),(.0530,1.420),(.0320,1.345),(.0,1.288)],50);V_=np.r_[V_,[(-.05,1.262)]];f1,_=spezzata(V_[::-1],q);giu=np.interp(x,[0,.010,.036,.075,.120,.170],[1.092,1.082,1.0615,1.0720,1.0900,1.1050]);p.taglia(np.minimum(np.minimum(f1,(p.V[:,1]-giu)*.96),xp(p.V[:,1])+.022-x));O['gilet']=p
    # revers del gilet: una striscia lungo lo scollo
    L=curva([(.0735,1.585),(.0655,1.500),(.0530,1.420),(.0320,1.345),(.0025,1.2895)],56);d=np.gradient(L,axis=0);d/=np.linalg.norm(d,axis=1,keepdims=True);n=np.c_[-d[:,1],d[:,0]];n=n*np.sign(n[:,:1]+1e-9) if n[:,0].mean()>0 else -n;R=[]
    s=np.linspace(0,1,len(L));lar=.030*ss(-.02,.12,s)*(1-.55*ss(.78,1.,s))
    for t in(0,.12,.5,1.,1.0):R.append(L+n*(lar*t)[:,None])
    R=np.array(R);h=[.0135,.0165,.0160,.0145,.0112];pz=[]
    for e in(1,-1):
        X,Y=R[...,0],R[...,1];zc=Z.z0;A=np.zeros_like(X)
        for _ in range(12):r=Z.r(A,Y)+.012;A=np.arcsin(np.clip(X/r,-1,1))
        P=np.stack([Z.P(A[k],Y[k],np.minimum(h[k],sotto(X[k],Y[k])+h[k]-.0105)) for k in range(5)]);P[...,0]*=e;F,_=griglia(len(L),5);U=np.stack([np.broadcast_to(s*.32,X.shape),np.array([0,.0036,.015,.030,.0335])[:,None]*np.ones_like(X)],-1).reshape(-1,2);q=Panno(P.reshape(-1,3),F,U[F]);
        if q.normali()[:,2].sum()<0:q.F=q.F[:,::-1];q.UC=q.UC[:,::-1]
        pz.append(q)
    pz[0].unisci(pz[1]);O['reversg']=pz[0]
    # bottoni del gilet e perle della camicia
    bt=None
    for y,r,d_ in((1.250,.0062,.0125),(1.190,.0062,.0125),(1.130,.0062,.0125),(1.340,.0040,.0085),(1.405,.0040,.0085)):
        C=Z.P(np.array(0.),np.array(y),d_);a=np.linspace(0,2*np.pi,11)[:-1];V=[C+[0,0,.0032]];V+=[C+[math.cos(t)*r*.72,math.sin(t)*r*.72,.0028] for t in a]+[C+[math.cos(t)*r,math.sin(t)*r,.0010] for t in a]+[C+[math.cos(t)*r,math.sin(t)*r,-.002] for t in a];F=[[0,1+k,1+(k+1)%10,1+(k+1)%10] for k in range(10)]
        for j in(0,10):F+=[[1+j+k,11+j+k,11+j+(k+1)%10,1+j+(k+1)%10] for k in range(10)]
        V=np.array(V);F=np.array(F);u=V[:,:2]-C[:2];q=Panno(V,F,u[F])
        if bt is None:bt=q
        else:bt.unisci(q)
    O['bottoni']=bt
    for k,p in O.items():p.W=pesi_da(c,p.V,BUSTO)
    return O,Z
def collo_colletto(c,p0=None):
    """colletto diplomatico rigido con le due alette, e papillon"""
    W=pesi_nostri(c,c.W)[:c.nc];k=(W[c.F][:,:,[IO['collo'],IO['petto'],IO['testa']]].sum(2)>.6).all(1)&(c.V[c.F][:,:,1].max(1)<1.665)&(c.V[c.F][:,:,1].min(1)>1.545);z0=.020;N=Cilindrata(c.V,c.F[k],z0,math.pi,1.55,1.66,360,110);N.R=gf(N.R,(6,10),mode=('nearest','wrap'))
    n=52;a=np.linspace(-math.pi,math.pi,n+1)[:-1];av=.5+.5*np.cos(a);su=1.6400-.0185*av**1.5;giu=1.596-.022*av;o={};R=[]
    base=np.minimum(N.r(a,1.605),.090)+.0040-.0030*(1-av)
    if p0 is not None:
        k=p0.I==PZ['collo'];q=Panno(p0.V,p0.F[k]);q.pulisci();dy_=p0.V[:,1].max()-1.619;q.V[:,1]-=dy_;G_=Cilindrata(q.V,q.F,z0,math.pi,1.55,1.66,360,110);bav=np.array([np.where(G_.M[:,int((x+math.pi)/(2*math.pi)*360)%360],G_.R[:,int((x+math.pi)/(2*math.pi)*360)%360],9).min() for x in a]);bav=gf(np.minimum(bav,.2),1.5,mode='wrap');base=np.minimum(base,bav-.0045)
    def riga(t,d):y=giu+(su-giu)*t;r=base+d+.0012*t;return np.stack([np.sin(a)*r,y,z0+np.cos(a)*r],-1)
    R=np.array([riga(0,0),riga(.5,.0004),riga(1,.0),riga(1.,-.0022),riga(.35,-.0024)]);F,_=griglia(n,5,True);U=np.stack([np.broadcast_to(a*.075,(5,n)),np.array([0,.022,.044,.047,.075])[:,None]*np.ones((5,n))],-1).reshape(-1,2);UC=U[F];w=np.ptp(UC[...,0],1)>.2;UC[w,:,0]=np.where(UC[w,:,0]<0,UC[w,:,0]+2*math.pi*.075,UC[w,:,0]);p=Panno(R.reshape(-1,3),F,UC)
    for e in(1,-1):  # alette: triangoli ripiegati in avanti
        A=np.array([.0050,1.6215]);B_=np.array([.0440,1.6235]);C_=np.array([.0290,1.5945]);G=[]
        for i in range(5):
            for j in range(4):
                u,v=i/4,j/3;q=(A*(1-u)+B_*u)*(1-v)+(C_+(u-.5)*np.array([.0085,.0030]))*v;th=math.asin(min(q[0]/(base[n//2]+.004),.99));r=np.interp(th,a,base)+.0016+.0085*v**1.2+.0020*math.sin(math.pi*u)*v;G.append([e*math.sin(th)*r,q[1],z0+math.cos(th)*r])
        F,_=griglia(4,5);U=np.array([[.36+e*.03+j/3*.034,i/4*.040] for i in range(5) for j in range(4)]);p.unisci(Panno(G,F if e>0 else F[:,::-1],U[F if e>0 else F[:,::-1]]))
    p.W=pesi_da(c,p.V,['petto','collo'])*0;p.W[:,IO['petto']]=.45;p.W[:,IO['collo']]=.55;o['colletto']=p
    zf=z0+base[n//2]+.0045;yc=1.5875;pz=None
    def onda(e,strato):
        nu,nv=10,8;V=[];gi=.05*strato*e
        for i in range(nu+1):
            u=i/nu
            for j in range(nv+1):
                v=j/nv*2-1;hh=(.0098+.0165*u**.85-.0035*max(0,u-.86)/.14)+(.0015 if strato else 0);x=.0062+u*(.0560+.003*strato);y=v*hh*(1+.03*math.sin(9*u+e));g=.0095*math.sin(math.pi*min(1,.12+u*.93))**.8*(1-abs(v)**2.6)+.0016*math.cos(v*9+u*2+e)*(1-u)**1.4*(1-v*v);z=(g+.0020 if not strato else -.0035-.3*g)-.020*(u*.9)**2;x2=x*math.cos(gi)-y*math.sin(gi);y2=x*math.sin(gi)+y*math.cos(gi);V.append([e*x2,yc+y2,zf+z+.006])
        F,_=griglia(nv+1,nu+1);U=np.array([[i/nu*.062*e+(.07 if strato else 0),(j/nv-.5)*.05] for i in range(nu+1) for j in range(nv+1)]);a_=Panno(V,F[:,::-1] if e>0 else F,U[F[:,::-1] if e>0 else F]);b_=a_.copia();b_.V[:,2]=np.minimum(b_.V[:,2]-.0012,zf+.0005+(b_.V[:,2]-zf)*.15);b_.F=b_.F[:,::-1];b_.UC=b_.UC[:,::-1];m=len(a_.V);ch=catene(a_.bordo())[0][0];a_.unisci(b_);L=len(ch);F3=[[ch[k],ch[(k+1)%L],ch[(k+1)%L]+m,ch[k]+m] for k in range(L)];q=Panno(a_.V,np.array(F3),np.zeros((L,4,2))+.01);nn=q.normali();s_=np.sign(((q.V-[e*.034,yc,zf])*nn)[ch].sum());a_.F=np.concatenate([a_.F,np.array(F3) if s_>0 else np.array(F3)[:,::-1]]);a_.UC=np.concatenate([a_.UC,np.zeros((L,4,2))+[.02*e,.01]]);a_.I=np.zeros(len(a_.F),int);return a_
    for st in(1,0):
        for e in(1,-1):
            q=onda(e,st)
            if pz is None:pz=q
            else:pz.unisci(q)
    m=12;V=[]
    for i in range(m+1):
        t=i/m*2*math.pi
        for j in range(5):v=j/4*2-1;V.append([math.cos(t)*(.0092+.0008*v*v),yc+v*.0125,zf+.0120+math.sin(t)*(.0075-.0012*v*v)])
    F,_=griglia(5,m+1);U=np.array([[.14+i/m*.05,(j/4-.5)*.025] for i in range(m+1) for j in range(5)]);k_=Panno(V,F,U[F]);k_.F=k_.F if ((k_.normali()*(k_.V-[0,yc,zf+.012])).sum()>0) else k_.F[:,::-1];pz.unisci(k_);pz.W=np.zeros((len(pz.V),len(OSSA)));pz.W[:,IO['petto']]=.5;pz.W[:,IO['collo']]=.5;o['papillon']=pz;return o
LANCIA=[(.1400,1.5480),(.1345,1.5270),(.1320,1.4900),(.1290,1.4300),(.1230,1.3650),(.1155,1.2980),(.1080,1.2300),(.1015,1.1650),(.0980,1.1230)]   # orlo esterno del revers, dalla punta della lancia
def revers(p0,ns=30):
    """revers a lancia di raso, posati sul davanti del frac (p0 = frac nella posa iniziale)"""
    k=np.isin(p0.I,[PZ['davS'],PZ['davD'],PZ['collo']]);q=p0.copia();q.pulisci(k);T,_,_=q.triangoli();w,h=420,620;x0,x1,y0,y1=-.21,.21,1.04,1.66;P=np.stack([(q.V[:,0]-x0)/(x1-x0)*w,(y1-q.V[:,1])/(y1-y0)*h],1)[T];O_,Q=raster(P,q.V[:,2][T][...,None],w,h,prof=0);M=Q>=0;Zc=gf(riempi(O_[...,0].astype(float),M),3);z=lambda X,Y:campiona(Zc,(X-x0)/(x1-x0),(y1-Y)/(y1-y0),False);dy=p0.V[:,1].max()-1.619
    I=curva(PIEGA,ns*3);O=curva(LANCIA,ns*3);s=np.linspace(0,1,ns);ar=lambda C:np.r_[0,np.cumsum(np.linalg.norm(np.diff(C,axis=0),axis=1))]
    def lungo(C,t):l=ar(C);return np.stack([np.interp(t*l[-1],l,C[:,i]) for i in range(2)],1)
    A,B_=lungo(I,s),lungo(O,s);A[:,1]+=dy;B_[:,1]+=dy;T_=np.array([0,.045,.12,.26,.45,.66,.86,1.,1.004]);al=np.array([.0008,.0062,.0078,.0066,.0050,.0042,.0038,.0036,.0002]);V=[];U=[]
    for i in range(ns):
        d=B_[i]-A[i];lar=np.linalg.norm(d);sc=np.clip(lar/.07,.12,1)
        for t,h_ in zip(T_,al):x,y=A[i]+d*t;y=y-.0060*math.sin(math.pi*min(t,1))*math.exp(-i/1.6);V.append([x,y,float(z(np.array(x),np.array(y)))+h_*(.55+.45*sc)*(1+.35*math.exp(-((s[i]-.72)/.22)**2)*(t<.5)*(h_>.001))]);U.append([t*lar,s[i]*.52])
    F,_=griglia(len(T_),ns);out=None
    for e in(1,-1):
        G=np.array(V)*[e,1,1];r=Panno(G,F,np.array(U)[F]+[0 if e>0 else .12,0]);r.F=r.F if (r.normali()[:,2]).sum()>0 else r.F[:,::-1];r.UC=r.UC if r.F is not None else r.UC
        if (Panno(G,F).normali()[:,2]).sum()<=0:r.UC=(np.array(U)[F]+[0 if e>0 else .12,0])[:,::-1]
        if out is None:out=r
        else:out.unisci(r)
    from scipy.spatial import cKDTree
    d,i=cKDTree(q.V).query(out.V,k=4);w_=1/(d+.002);w_/=w_.sum(1,keepdims=True);out.W=(q.W[i]*w_[...,None]).sum(1);return out
def cilindro():
    """cappello a cilindro: cupola ovale appena a campana, tesa arricciata, nastro"""
    n=52;a=np.linspace(0,2*math.pi,n+1)[:-1];cz,ax,az=.0565,.0870,.1085;cx=np.cos(a);sz=np.sin(a);lat=np.abs(cx)**1.6;H=.138;y0=1.7900;prof=[]
    def anello(r,y,cur=0.):return np.stack([cx*(ax+r),y+cur*(lat*.0165-.0035*(1-lat)),cz+sz*(az+r)],1)
    camp=lambda t:-.0062*math.sin(math.pi*min(1,t*1.02))+.0012*t**3
    # tesa, da sotto a dentro verso fuori e poi sopra
    righe=[('s',-.004,-.0012,0,0),('s',.016,-.0022,.10,0),('s',.034,-.0010,.50,0),('s',.0465,.0018,1.,0),('s',.0490,.0040,1.10,0),('s',.0485,.0062,1.10,0),('s',.0440,.0060,.92,0),('s',.028,.0022,.38,0),('s',.013,.0008,.08,0),('s',.0014,.0022,0,0)]
    R=[anello(r,y0+y,c_) for _,r,y,c_,_ in righe];U=[];acc=0;T_=[None]*len(R)
    for t in(.02,.20,.42,.64,.84,.945):R.append(anello(camp(t),y0+.003+H*t))
    R.append(anello(camp(1.)-.0008,y0+.003+H*.985));R.append(anello(camp(1.)-.0038,y0+.003+H*1.0));R.append(anello(-.020,y0+.003+H*.9985));R.append(anello(-.058,y0+.003+H*.990));R.append(anello(-.0855,y0+.003+H*.988))
    R=np.array(R);m=len(R);F,_=griglia(n,m,True);l=np.r_[0,np.cumsum(np.linalg.norm(np.diff(R[:,0],axis=0),axis=1))];U=np.stack([np.broadcast_to(a*.1,(m,n)),np.broadcast_to(l[:,None],(m,n))],-1).reshape(-1,2);UC=U[F];w=np.ptp(UC[...,0],1)>.3;UC[w,:,0]=np.where(UC[w,:,0]<.1,UC[w,:,0]+2*math.pi*.1,UC[w,:,0]);p=Panno(R.reshape(-1,3),F,UC);k=(p.normali()*(p.V-[0,y0+.07,cz])).sum()
    if k<0:p.F=p.F[:,::-1];p.UC=p.UC[:,::-1]
    # nastro di gros-grain
    N=np.array([anello(camp(.03)+.0016,y0+.0050),anello(camp(.12)+.0024,y0+.0210),anello(camp(.25)+.0020,y0+.0385),anello(camp(.25)+.0002,y0+.0388)]);F,_=griglia(n,4,True);U=np.stack([np.broadcast_to(a*.1,(4,n)),np.broadcast_to(np.array([0,.016,.034,.036])[:,None],(4,n))],-1).reshape(-1,2);UC=U[F];w=np.ptp(UC[...,0],1)>.3;UC[w,:,0]=np.where(UC[w,:,0]<.1,UC[w,:,0]+2*math.pi*.1,UC[w,:,0]);b=Panno(N.reshape(-1,3),F,UC)
    if (b.normali()*(b.V-[0,y0+.02,cz])).sum()<0:b.F=b.F[:,::-1];b.UC=b.UC[:,::-1]
    # il cappello sta un poco inclinato: calato sulla fronte e su un lato
    Q=RX(math.radians(-2.5))@RZ(math.radians(-2.2));C=np.array([0,y0,cz])
    for z in(p,b):z.V=(z.V-C)@Q.T+C;z.W=rigido(len(z.V),'testa')
    return p,b
def attorno_testa(c,mas,cap):
    """raggio massimo di testa, capelli e maschera attorno al centro della testa, teso come una fascia (inviluppo convesso a ogni quota)"""
    from scipy.spatial import ConvexHull
    W=pesi_nostri(c,c.W)[:c.nc];k=(W[c.F][:,:,IO['testa']]>.5).all(1);z0=.045;H=Cilindrata(c.V,c.F[k],z0,math.pi,1.62,1.85,360,230);M=Cilindrata(mas.V,mas.F,z0,math.pi,1.62,1.85,360,230);K=Cilindrata(cap.V,cap.F,z0,math.pi,1.62,1.85,360,230);R=np.where(M.M,np.maximum(M.R,H.R),H.R);R=np.where(K.M,np.maximum(R,K.R),R);a=(np.arange(360)+.5)/360*2*math.pi-math.pi
    for i in range(R.shape[0]):
        P=np.c_[np.sin(a)*R[i],np.cos(a)*R[i]];h=P[ConvexHull(P).vertices];an=np.arctan2(h[:,0],h[:,1]);o=np.argsort(an);h=h[o];n=len(h);r=np.zeros(360);d=np.c_[np.sin(a),np.cos(a)]
        for j in range(n):
            p0=h[j];e=h[(j+1)%n]-p0;de=d[:,0]*e[1]-d[:,1]*e[0]
            with np.errstate(all='ignore'):t=(p0[0]*e[1]-p0[1]*e[0])/de;u=(p0[0]*d[:,1]-p0[1]*d[:,0])/de
            q=(np.abs(de)>1e-12)&(t>0)&(u>=-1e-6)&(u<=1+1e-6);r[q]=np.maximum(r[q],t[q])
        R[i]=np.maximum(r,R[i]*.0+r)
    H.R=gf(R,(4,3),mode=('nearest','wrap'));return H
def benda(c,mas,cap):
    """fascia di seta attorno alla testa, sopra la maschera, annodata dietro"""
    H=attorno_testa(c,mas,cap);n=60;a=np.linspace(-math.pi,math.pi,n+1)[:-1];righe=11;R=[];die=.5-.5*np.cos(a)
    for j in range(righe):
        t=j/(righe-1);y=1.7255+t*.0470;y=y+(-.0060+.010*t)*0+die*(-.010-.012*(t-.5));gonf=.0034+.0019*np.sin(t*math.pi*3.1+a*1.1+.6)*np.sin(math.pi*t)+.0011*np.sin(t*math.pi*6.2-a*2.3);r=np.maximum.reduce([H.r(a,y-.004),H.r(a,y),H.r(a,y+.004)])+gonf+(-.0022 if j in(0,righe-1) else 0);R.append(np.stack([np.sin(a)*r,y,H.z0+np.cos(a)*r],-1))
    R=np.array(R);F,_=griglia(n,righe,True);U=np.stack([np.broadcast_to(a*.1,(righe,n)),np.broadcast_to(np.linspace(0,.05,righe)[:,None],(righe,n))],-1).reshape(-1,2);UC=U[F];w=np.ptp(UC[...,0],1)>.3;UC[w,:,0]=np.where(UC[w,:,0]<0,UC[w,:,0]+2*math.pi*.1,UC[w,:,0]);p=Panno(R.reshape(-1,3),F,UC)
    if (p.normali()*(p.V-[0,1.75,H.z0])).sum()<0:p.F=p.F[:,::-1];p.UC=p.UC[:,::-1]
    zn=H.z0-float(H.r(np.array(math.pi-.001),np.array(1.738)))-.010;yn=1.7385;V=[];m=12
    for i in range(m+1):
        t=i/m*2*math.pi
        for j in range(7):v=j/6*2-1;q=math.sqrt(max(0,1-v*v*.86));V.append([.0165*v,yn+math.cos(t)*.0135*q*(1+.12*math.sin(3*t+2*v)),zn+math.sin(t)*.0100*q])
    F,_=griglia(7,m+1);U=np.array([[i/m*.06+.3,j/6*.03+.06] for i in range(m+1) for j in range(7)]);k=Panno(V,F,U[F]);k.F=k.F if (k.normali()*(k.V-[0,yn,zn])).sum()>0 else k.F[:,::-1];p.unisci(k)
    for e,l,ap in((1,.205,.34),(-1,.165,.52)):  # i due capi che pendono
        V=[];U=[];nr=13
        for i in range(nr):
            t=i/(nr-1);x=e*(.008+ap*.055*t**.8+.004*math.sin(5*t));y=yn-.008-l*t+.012*math.sin(math.pi*t)*(1-t);z=zn-.004-.020*math.sin(math.pi*min(1,t*1.4))*.55+.016*t;la=.0085+.0140*ss(0,.35,t)
            for j in range(5):v=j/4*2-1;V.append([x+v*la*math.cos(.5+t*1.1*e),y-.010*(v*.5+.5)*(t>.95),z+v*la*math.sin(.5+t*1.1*e)*.7+.0028*math.cos(v*4+t*6)]);U.append([.4+e*.03+v*la,t*l+.06])
        F,_=griglia(5,nr);p.unisci(Panno(V,F,np.array(U)[F]))
    p.W=rigido(len(p.V),'testa');return p
def bastone(L=.915):
    """canna laccata nera e pomo d'argento; l'origine e' sotto il pomo, dove sta la mano, l'asse scende lungo -y"""
    def tornio(P,n,uy=0.):
        a=np.linspace(0,2*math.pi,n+1)[:-1];R=np.array([np.stack([np.cos(a)*r,np.full(n,y),np.sin(a)*r],1) for r,y in P]);F,_=griglia(n,len(P),True);U=np.stack([np.broadcast_to(a/(2*math.pi)*.06,(len(P),n)),np.broadcast_to(np.array([y for _,y in P])[:,None],(len(P),n))],-1).reshape(-1,2);UC=U[F];w=np.ptp(UC[...,0],1)>.03;UC[w,:,0]=np.where(UC[w,:,0]<.015,UC[w,:,0]+.06,UC[w,:,0]);p=Panno(R.reshape(-1,3),F,UC);N=p.normali();m=p.V*[1,0,1]
        if (N*m).sum()<0:p.F=p.F[:,::-1];p.UC=p.UC[:,::-1]
        return p
    canna=tornio([(.0098,-.012),(.0096,-.10),(.0088,-.35),(.0078,-.62),(.0068,-L+.034)],12);pomo=[(.0001,.0400)]+[(math.sin(t)*.0215,.0190+math.cos(t)*.0205) for t in np.linspace(.32,2.45,8)]+[(.0112,.0005),(.0122,-.0030),(.0122,-.0075),(.0106,-.0100),(.0112,-.0125),(.0112,-.0170),(.0099,-.0185)];arg=tornio(pomo,18);punta=tornio([(.0069,-L+.036),(.0078,-L+.033),(.0076,-L+.006),(.0060,-L),(.0001,-L)],12);arg.unisci(punta);return canna,arg
def testa(c):
    """pelle che si vede (orecchie, tempie, collo, contorno degli occhi) e capelli corti pettinati indietro, sotto il cappello"""
    W=pesi_nostri(c,c.W)[:c.nc];p=Panno(c.V[:c.nc],c.F,c.U[c.FU],W);m=p.V[p.F].mean(1);a=np.abs(np.degrees(np.arctan2(m[:,0],m[:,2]-.045)));te=(W[p.F][:,:,[IO['testa'],IO['collo'],IO['petto']]].sum(2)>.8).all(1);oc=np.array([.0305,1.7494,.150]);do=np.linalg.norm(m*[1,1,1]-np.c_[np.sign(m[:,0])*oc[0],np.full(len(m),oc[1]),np.full(len(m),oc[2])],axis=1);u=p.UC.mean(1);fuori=(u[:,0]>.63)|(m[:,1]<1.70)
    from persone_maschera import distanza_bordo
    af=np.arctan2(m[:,0],m[:,2]-.045);dm=distanza_bordo(af*.118,m[:,1]);k=te&(m[:,1]>1.560)&(m[:,1]<1.836)&((dm<.010)|(do<.030)|(m[:,2]<.045));q=p.copia();q.pulisci(k)
    # via l'interno della bocca e le cavita': restano solo le facce che guardano fuori
    f=q.V[q.F].mean(1);n=np.cross(q.V[q.F[:,2]]-q.V[q.F[:,0]],q.V[q.F[:,3]]-q.V[q.F[:,1]]);q.pulisci(((n*(f-[0,0,.045]))[:,[0,2]].sum(1)>0)|(np.abs(f[:,0])>.075)|(f[:,2]>.12))
    # capelli: la calotta sollevata, dall'attaccatura della nuca alle basette
    h=p.copia();s=c.V[:c.nc];nuca=lambda a_:np.interp(a_,[60,72,84,92,100,112,126,150,180],[1.83,1.800,1.760,1.735,1.765,1.728,1.690,1.6725,1.6700]);h.pulisci(te&(m[:,1]>1.62)&(m[:,1]<1.845)&(np.abs(m[:,0])<.0885));h.suddividi(1);av=np.abs(np.degrees(np.arctan2(h.V[:,0],h.V[:,2]-.045)));ph=h.V[:,1]-nuca(av);ph=np.where((h.V[:,2]>.072),-.01,ph);ore=np.hypot((h.V[:,2]-.026)/.021,(h.V[:,1]-1.735)/.036)-1;ph=np.minimum(ph,np.where(np.abs(h.V[:,0])>.062,ore*.03,1));N=h.normali();h.A['phi']=ph;h.V=h.V+N*(.0062*ss(-.001,.018,ph)+.0004)[:,None];h.taglia(h.A['phi']);an=np.arctan2(h.V[:,0],h.V[:,2]-.045);U=np.c_[an*.085,h.V[:,1]];h.UC=U[h.F];w=np.ptp(h.UC[...,0],1)>.2;h.UC[w,:,0]=np.where(h.UC[w,:,0]<0,h.UC[w,:,0]+2*math.pi*.085,h.UC[w,:,0]);h.W=rigido(len(h.V),'testa');h.W[:]=0;h.W[:,IO['testa']]=1
    e=c.abito(MH+'/eyes/low-poly/low-poly');o=Panno(e.V,e.F,e.U[e.FU],rigido(len(e.V),'testa'));return q,h,o
