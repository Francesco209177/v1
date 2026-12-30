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
def frac(m):
    """frac e calzoni: un foglio solo. Il modello fine e' la simulazione; le cuciture vengono dalla mappa del cartamodello"""
    f=Panno.carica(CA+'/frac1.npz');b0=Panno.carica(CA+'/frac0.npz');n0=len(b0.V);low=Panno(f.V[:n0],b0.F,b0.UC,f.W[:n0],b0.I,{k:v[:n0] for k,v in f.A.items()});cal=m.a_riposo(Panno.carica(CA+'/calzoni0.npz'));cal0=cal.copia()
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
    D=ma.scolpisci(m.c);b=ma.distanza_bordo(D['AX'],D['YY']);q=ma.maglia_rilievo(D,b,4);T,K,_=q.triangoli();uv=np.zeros((len(q.V),2));uv[q.F.ravel()]=q.UC.reshape(-1,2);N=q.normali();t=leggera(q.V,T,np.c_[N],(.55,.55,.55),3300,.01);p=Panno(q.V,np.c_[t,t[:,2]],uv[np.c_[t,t[:,2]]]);p.A={'uv0':uv[:,0],'uv1':uv[:,1]};p.pulisci();th=p.A['uv0']*2*ma.TH-ma.TH;y=ma.Y0+p.A['uv1']*(ma.Y1-ma.Y0);U=np.c_[ma.u_di(th),(y-ma.YA)/(ma.YB-ma.YA)];p.UC=U[p.F];p.W=rigido(len(p.V),'testa')
    o=orlo(p,.0030,.0045);dy=m.X['bacino']-m.A.S0.J['bacino']
    # foglio: colore, ruvidita', normali dal rilievo fine
    G=ma.dipingi(D,b);w,h=ma.FW,ma.FH;P=G['P'].astype(float);gy=np.gradient(P,axis=0);gx=np.gradient(P,axis=1);nn=np.cross(gx,gy);nn/=np.linalg.norm(nn,axis=2,keepdims=True);nn*=np.where((nn*(P-[0,0,ma.Z0])).sum(2,keepdims=True)<0,-1,1);P2=P+nn*G['H'][...,None]*1.6;gy=np.gradient(P2,axis=0);gx=np.gradient(P2,axis=1);hn=np.cross(gx,gy);hn/=np.linalg.norm(hn,axis=2,keepdims=True);hn*=np.where((hn*nn).sum(2,keepdims=True)<0,-1,1);S,mk=normali_foglio(p,hn,w,h);S=riempi(S,mk);S/=np.linalg.norm(S,axis=-1,keepdims=True)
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
def fai():
    m=Montaggio();P=m.P;g=Glb('conduttore');nodi={};A=m.A;J=A.J
    rad=g.nodo('conduttore');nr=g.nodo('radice',rad)
    for b in NODI:
        q=PADRI[b];t=J[b]-(J[q] if q else np.zeros(3));nodi[b]=g.nodo(b,nr if q is None else nodi[q],translation=[float(x) for x in t])
    ib=np.zeros((len(NODI),4,4));
    for i,b in enumerate(NODI):ib[i]=np.eye(4);ib[i,3,:3]=-J[b]   # colonne: traslazione in fondo
    g.J['skins']=[dict(joints=[nodi[b] for b in NODI],skeleton=nodi['bacino'],inverseBindMatrices=g.acc(ib.reshape(-1,16),'MAT4',5126))]
    low,cal=frac(m);fr=Panno.carica(CA+'/frac1.npz');rv=revers_posati(fr);ms=maschera(m);tot=0;pr={}
    Image.open(COM+'/620/Shoes_Oxford_NRM.png').convert('RGB').resize((512,512),Image.LANCZOS).save(TX+'/scarpe_n.png')
    sk=Image.open(MH+'/skins/textures/young_lightskinned_male_diffuse.png').convert('RGB').resize((1024,1024),Image.LANCZOS);sk.save(TX+'/pelle_c.png');Image.open(MH+'/eyes/materials/brown_eye.png').convert('RGB').resize((128,128),Image.LANCZOS).save(TX+'/occhi_c.png')
    M=dict(frac=g.materiale('frac',(.0105,.0105,.0125),0,.86,nor=TX+'/frac_n.png',forza=1.,due=True),raso=g.materiale('raso',(.0075,.0075,.009),0,.27,due=True),camicia=g.materiale('camicia',(.70,.685,.65),0,.72,due=True),guanti=g.materiale('guanti',(.74,.73,.70),0,.62),scarpe=g.materiale('scarpe',(.006,.006,.007),0,.10,nor=TX+'/scarpe_n.png'),
      maschera=g.materiale('maschera',(1,1,1),1.,1.,img=TX+'/maschera_c.png',orm=TX+'/maschera_o.png',nor=TX+'/maschera_n.png',due=True),cilindro=g.materiale('cilindro',(.0055,.0055,.007),0,.26,due=True),pelle=g.materiale('pelle',(.55,.50,.47),0,.52,img=TX+'/pelle_c.png'),capelli=g.materiale('capelli',(.012,.0085,.007),0,.42),occhi=g.materiale('occhi',(.55,.55,.55),0,.12,img=TX+'/occhi_c.png'),
      benda=g.materiale('benda',(.30,.006,.010),0,.38,due=True),bastone=g.materiale('bastone',(.005,.0045,.004),0,.12),argento=g.materiale('argento',(.78,.76,.72),1.,.20))
    def metti(mat,p,rip=True):
        nonlocal tot
        q=m.a_riposo(p) if rip else p.copia()
        if q.W.shape[1]!=len(NODI):q.W=ossa_nuove(q.W)
        V,N,U,T,W,_=vertici(q);o,w=quattro(W);pr.setdefault(mat,[]).append((V,N,U,T,o,w))
    o1=orlo(low);o2=orlo(cal);metti('frac',low,False);metti('frac',o1,False);metti('frac',cal,False);metti('frac',o2,False);metti('raso',rv,False);metti('raso',P['nastro'])
    for n in('camicia','gilet','reversg','bottoni','colletto','papillon'):metti('camicia',P[n])
    a,I,W=completo(m.c);iu=a.U[a.FU].mean(1)
    for ce in((.744,.646),(.108,.643)):k=(np.abs(iu-ce)<[.075,.032]).all(1);q=Panno(a.V,a.F[k],a.U[a.FU[k]],W);q.pulisci();metti('camicia',q)
    gu,_=m.abito(COM+'/1852/gloves_hand.mhclo');metti('guanti',gu,False);sc,_=m.abito(COM+'/620/shoes_oxford_male.mhclo');T,K,_=sc.triangoli();metti('scarpe',sc,False)
    metti('maschera',ms,False);metti('cilindro',P['cilindro']);metti('pelle',P['pelle']);metti('capelli',P['capelli']);metti('occhi',P['occhi'])
    pri=[];tr={}
    for mat,L in pr.items():
        o=0;Z=[[] for _ in range(6)]
        for V,N,U,T,b,w in L:
            for z,x in zip(Z,(V,N,U,T+o,b,w)):z.append(x)
            o+=len(V)
        V,N,U,T,b,w=[np.concatenate(z) for z in Z];tr[mat]=len(T);pri.append(g.primitiva(V,N,U,T,M[mat],b,w))
    me=g.maglia('conduttore',pri);g.nodo('corpo',rad,mesh=me,skin=0)
    # la benda segue la testa, il bastone la mano sinistra
    be=m.a_riposo(P['benda']);V,N,U,T,_,_=vertici(be);tr['benda']=len(T);x=g.nodo('benda',nodi['testa']);g.J['nodes'][x]['mesh']=g.maglia('benda',[g.primitiva(V-J['testa'],N,U,T,M['benda'])])
    bp=[]
    for n,mt in(('canna','bastone'),('argento','argento')):V,N,U,T,_,_=vertici(P[n]);tr[n]=len(T);bp.append(g.primitiva(V,N,U,T,M[mt]))
    nb=g.nodo('bastone',nodi['mano_s'],mesh=g.maglia('bastone',bp));print('triangoli',tr,sum(tr.values()))
    # movimenti
    z=np.load(CA+'/moti.npz',allow_pickle=False);FPS=30
    for n in('fermo','cammina','indica_destra','indica_sinistra','presenta','inchino'):
        Q,PP,BQ,BP=(z[f'{n}_{k}'] for k in('Q','P','BQ','BP'));k=len(Q);ti=g.acc((np.arange(k)/FPS)[:,None],'SCALAR',5126,None,True);an=dict(name=n,samplers=[],channels=[]);
        def can(nodo,path,v,tipo):an['samplers'].append(dict(input=ti,output=g.acc(v,tipo,5126),interpolation='LINEAR'));an['channels'].append(dict(sampler=len(an['samplers'])-1,target=dict(node=nodo,path=path)))
        for j,b in enumerate(NODI):can(nodi[b],'rotation',Q[:,j],'VEC4')
        can(nodi['bacino'],'translation',PP,'VEC3');can(nb,'rotation',BQ,'VEC4');can(nb,'translation',BP,'VEC3');ex=dict(giro=bool(z[f'{n}_giro']),durata=round((k-1)/FPS,3))
        if n=='cammina':ex['velocita']=float(z['cammina_v'])
        if n=='indica_destra':ex['verso']='x positiva (destra vista dal pubblico)'
        if n=='indica_sinistra':ex['verso']='x negativa (sinistra vista dal pubblico)'
        an['extras']=ex;g.J['animations'].append(an)
    # posa di partenza dei nodi: il primo fotogramma di 'fermo' per il bastone
    g.J['nodes'][nb]['rotation']=[float(x) for x in z['fermo_BQ'][0]];g.J['nodes'][nb]['translation']=[float(x) for x in z['fermo_BP'][0]];g.scrivi(CA+'/conduttore_grezzo.glb');print('grezzo',os.path.getsize(CA+'/conduttore_grezzo.glb')//1024,'KB')
if __name__=='__main__':fai()
