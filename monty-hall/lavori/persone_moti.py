"""I movimenti del conduttore. Pose chiave risolte con la cinematica inversa, passaggi morbidi osso per osso (la testa anticipa, polsi e dita seguono), piedi inchiodati,
passo da Mesh2Motion 'walk-formal' (CC0) con i piedi in appoggio che scorrono a velocita' costante, code del frac simulate.  Uso: python3 persone_moti.py -> cache/moti.npz"""
import sys,os
from scipy.interpolate import PchipInterpolator
from persone_m2m import *
CA=LAV+'/cache';FPS=30;D2=math.radians;ss=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((np.asarray(x,float)-a)/(b-a),0,1))
AIUTI=[('spalla_s','clavicola_s'),('spalla_d','clavicola_d')]+[(f'coda{k}_{q}','bacino' if k==1 else f'coda{k-1}_{q}') for q in'sd' for k in(1,2,3)]
QCODA=[1.095,.920,.740,.560]                                   # quote dei giunti delle code a riposo
LCANNA=.925                                                     # dal collo del pomo alla punta
def scheletro():
    """scheletro nella posa di riposo: giunti e ossa d'aiuto"""
    c=corpo();S0=Schele.da(c);R,X,_=riposo(S0);J={b:X[b] for b in OSSA}
    for q in'sd':
        for d in('pollice','indice','medio','anulare','mignolo'):J[f'{d}4_{q}']=X[f'{d}3_{q}']+R[f'{d}3_{q}']@(S0.J[f'{d}4_{q}']-S0.J[f'{d}3_{q}'])
        J['dito_'+q]=X['punta_'+q]+R['punta_'+q]@(S0.J['dito_'+q]-S0.J['punta_'+q]);J['spalla_'+q]=X['braccio_'+q];e=1 if q=='s' else -1;dy=X['bacino'][1]-S0.J['bacino'][1]
        for k in(1,2,3):J[f'coda{k}_{q}']=np.array([e*.085,QCODA[k-1]+dy,-.100-.012*(k>1)])
        J[f'coda4_{q}']=np.array([e*.075,QCODA[3]+dy,-.112])
    J['cima']=X['testa']+S0.J['cima']-S0.J['testa'];return c,S0,Schele(J)
F_=lambda *v:nor(np.array(v,float))
class Attore:
    def __init__(s):
        s.c,s.S0,s.S=scheletro();J=s.S.J;s.J=J;s.L={q:(np.linalg.norm(J['gamba_'+q]-J['coscia_'+q]),np.linalg.norm(J['piede_'+q]-J['gamba_'+q]),np.linalg.norm(J['avambraccio_'+q]-J['braccio_'+q]),np.linalg.norm(J['mano_'+q]-J['avambraccio_'+q])) for q in'sd'};s.T0={q:telaio(J['medio1_'+q]-J['mano_'+q],J['indice1_'+q]-J['mignolo1_'+q]) for q in'sd'}
        s.pie=dict(s=(np.array([.122,J['piede_s'][1],.050]),D2(22)),d=(np.array([-.104,J['piede_d'][1],-.040]),D2(-13)))   # piante a terra, posa d'attesa
        s.canna=np.array([.345,0,.215])                                    # dove poggia la punta del bastone
        s.palmo=(.060,.0345)                                                # centro del pomo rispetto al polso: lungo le dita e fuori dal palmo
        # punti veri delle suole, rispetto alla caviglia: servono a tenere i piedi piantati
        a=s.c.abito(COM+'/620/shoes_oxford_male.mhclo');W=pesi_nostri(s.c,a.W);R_,X_,_=riposo(s.S0);V=s.S0.pelle(a.V,W,R_,X_);s.suole={}
        for q in'sd':w1,w2=W[:,IO['piede_'+q]],W[:,IO['punta_'+q]];k=np.nonzero((w1+w2>.9)&(V[:,1]<V[w1+w2>.9,1].min()+.011))[0];k=k[::max(1,len(k)//90)];t=(w2[k]/(w1+w2)[k])[:,None];s.suole[q]=(V[k]-J['piede_'+q],V[k]-J['punta_'+q],t);s.terra=float(V[:,1].min())
        s.pomo=np.array([.322,LCANNA+.0185,.190])                          # centro del pomo quando e' piantato
    def pos(s,R,p):return s.S.pos(R,p)
    def ik(s,R,X,q,arto,T,polo):
        J=s.J;a,b,c=(('coscia_','gamba_','piede_') if arto=='g' else ('braccio_','avambraccio_','mano_'));a,b,c=a+q,b+q,c+q;L1,L2=s.L[q][:2] if arto=='g' else s.L[q][2:];H=X[a];d=np.asarray(T,float)-H;n=np.linalg.norm(d);n=min(max(n,abs(L1-L2)+.01),(L1+L2)*.9985);u=nor(d);h=np.asarray(polo,float);h=h-u*(h@u);h=nor(h);k=(L1*L1+n*n-L2*L2)/(2*n);K=H+u*k+h*math.sqrt(max(L1*L1-k*k,0));T=H+u*n;v1,v2=K-H,T-K
        # cerniera del ginocchio o del gomito: la rotazione segue il piano dell'arto, senza torsioni strane
        n0=nor(np.cross(J[b]-J[a],J[c]-J[b]));n1=np.cross(v1,v2);n1=nor(n1) if np.linalg.norm(n1)>1e-5 else nor(np.cross(v1,h));R[a]=telaio(v1,n1)@telaio(J[b]-J[a],n0).T;R[b]=telaio(v2,n1)@telaio(J[c]-J[b],n0).T;X[b]=K;X[c]=T
    def mano(s,R,q,f,n):
        """orientamento della mano: f direzione delle dita, n dove guarda il palmo"""
        f=nor(f);n=np.asarray(n,float);n=nor(n-f*(n@f));l=np.cross(n,f) if q=='s' else -np.cross(n,f);R['mano_'+q]=telaio(f,l)@s.T0[q].T
    def dita(s,R,q,C,apri=0.,pol=(0,0,0),op=0.):
        """C: per indice medio anulare mignolo la piega delle tre falangi (gradi) oltre il riposo; apri: a ventaglio; pol: pollice (piega1,piega2,piega3); op: opposizione"""
        M=R['mano_'+q];J=s.J;l=nor(J['indice1_'+q]-J['mignolo1_'+q]);f=nor(J['medio1_'+q]-J['mano_'+q]);n=np.cross(f,l)*(1 if q=='s' else -1);e=1 if q=='s' else -1
        for k,d in enumerate(('indice','medio','anulare','mignolo')):
            a=0.;ax=np.cross(n,f)*-1;ax=nor(np.cross(f,n));v=asse(n,D2(apri*(1.2-k)*(-e)))
            for i in(1,2,3):a+=D2(C[k][i-1]);R[f'{d}{i}_{q}']=M@v@asse(ax,a)
        ax=nor(np.cross(J['pollice3_'+q]-J['pollice1_'+q],n));a=0.;o=asse(f,D2(op*(e)))
        for i in(1,2,3):a+=D2(pol[i-1]);R[f'pollice{i}_{q}']=M@o@asse(ax,a)
    def piedi(s,R,X,dove=None,polo=(0,0,1)):
        for q in'sd':
            P,g=(dove or s.pie)[q];r=RY(g);s.ik(R,X,q,'g',P,r@np.array([(.10 if q=='s' else -.10),0,1.]));R['piede_'+q]=r;R['punta_'+q]=r
    def base(s):return {b:np.eye(3) for b in OSSA}
    def figura(s,pel=(0,0,0),pr=(0,0,0),bu=(0,0,0),te=(0,0,0),ms=None,md=None,ds=None,dd=None,cl=((0,0),(0,0))):
        """una posa intera. pel spostamento del bacino; pr,bu,te inclinazioni in gradi (avanti, gira verso x+, lato) di bacino, busto e testa;
        ms/md mano sinistra e destra: (polso nel mondo, dita, palmo, gomito); ds/dd dita; cl clavicole (su, avanti)"""
        E=lambda a:RY(D2(a[1]))@RX(D2(a[0]))@RZ(D2(-a[2]));R=s.base();R['bacino']=E(pr);b=R['bacino']
        for k,w in(('vita',.28),('schiena',.62),('petto',1.)):R[k]=b@E(np.array(bu)*w)
        T=np.array(te,float);R['collo']=R['petto']@E(T*.45);R['testa']=R['petto']@E(T);p=s.J['bacino']+np.array(pel,float)
        for q,e,m,di,c_ in(('s',1,ms,ds,cl[0]),('d',-1,md,dd,cl[1])):
            R['clavicola_'+q]=R['petto']@RZ(D2(e*c_[0]))@RY(D2(-e*c_[1]))
            for k in figli('clavicola_'+q)[1:]:R[k]=R['clavicola_'+q]
            X=s.pos(R,p)
            if m is not None:
                T_,f,n,polo=m
                # la clavicola accompagna il braccio alto o largo
                d=np.asarray(T_,float)-X['braccio_'+q];su=ss(-.75,.35,nor(d)[1])*14;av=ss(.2,.9,nor(d)[2])*8;R['clavicola_'+q]=R['petto']@RZ(D2(e*(c_[0]+su)))@RY(D2(-e*(c_[1]+av)));X=s.pos(R,p);s.ik(R,X,q,'b',T_,polo);s.mano(R,q,f,n)
            s.dita(R,q,*(di or DITA['molle']))
        return R,p
    def polso_su_pomo(s,f,n,C=None):f=nor(f);n=np.asarray(n,float);n=nor(n-f*(n@f));return (s.pomo if C is None else C)-f*s.palmo[0]-n*s.palmo[1],f,n
    def centro_pomo(s,R,X):
        M=R['mano_s'];J=s.J;f=nor(J['medio1_s']-J['mano_s']);l=J['indice1_s']-J['mignolo1_s'];l=nor(l-f*(l@f));n=np.cross(f,l);return X['mano_s']+M@(f*s.palmo[0]+n*s.palmo[1])
# piega delle dita oltre la posa di riposo: ((indice),(medio),(anulare),(mignolo)), ventaglio, pollice, opposizione
DITA={'molle':(((4,8,4),(7,11,6),(9,13,7),(10,14,8)),0.,(0,2,2),0),
 'pomo':(((18,38,24),(24,42,26),(26,42,26),(24,38,24)),5.,(6,12,14),16),
 'aperta':(((-13,-7,-4),(-7,-2,-2),(-1,3,1),(3,5,3)),5.5,(-10,-6,-4),-6),
 'indice':(((-10,-5,-2),(32,52,30),(38,56,32),(40,56,32)),1.,(10,18,18),22),
 'pugno':(((34,54,32),(38,56,34),(40,58,34),(40,56,34)),0.,(10,20,20),24)}
def quat(M):
    """matrici (...,3,3) -> quaternioni"""
    return np.stack([m2q(m) for m in M.reshape(-1,3,3)]).reshape(M.shape[:-2]+(4,))
def rv(q):  # quaternione -> vettore di rotazione
    q=q*np.where(q[...,3:]<0,-1,1);s=np.linalg.norm(q[...,:3],axis=-1,keepdims=True);a=2*np.arctan2(s,q[...,3:]);return np.where(s>1e-9,q[...,:3]/np.maximum(s,1e-12)*a,2*q[...,:3])
def vr(v):
    a=np.linalg.norm(v,axis=-1,keepdims=True);s=np.where(a>1e-9,np.sin(a/2)/np.maximum(a,1e-12),.5);return np.concatenate([v*s,np.cos(a/2)],-1)
def qm(a,b):
    x1,y1,z1,w1=np.moveaxis(a,-1,0);x2,y2,z2,w2=np.moveaxis(b,-1,0);return np.stack([w1*x2+x1*w2+y1*z2-z1*y2,w1*y2-x1*z2+y1*w2+z1*x2,w1*z2+x1*y2-y1*x2+z1*w2,w1*w2-x1*x2-y1*y2-z1*z2],-1)
qi=lambda q:q*np.array([-1,-1,-1,1.])
RIT=lambda b:(-.07 if b=='testa' else -.045 if b=='collo' else 0. if b in('bacino','vita','schiena','petto') else .01 if b[:4]=='clav' else .025 if b[:7]=='braccio' else .055 if b[:4]=='avam' else .095 if b[:4]=='mano' else .125 if b[-1] in'sd' and b[-3] in'123' else 0.)
def tra(att,chiavi,durata,rit=1.):
    """dalle pose chiave [(istante, (R,p))] ai fotogrammi: ogni osso ha il suo ritardo; partenza e arrivo da fermo"""
    n=round(durata*FPS)+1;tt=np.arange(n)/FPS;tk=np.array([k[0] for k in chiavi]);O=[]
    P=PchipInterpolator(tk,np.array([k[1][1] for k in chiavi]))(tt);Q={}
    for b in OSSA:
        l=[];
        for _,(R,p) in chiavi:l.append(m2q(R[b] if PADRE[b] is None else R[PADRE[b]].T@R[b]))
        l=np.array(l);q0=l[0];v=rv(qm(qi(q0),l));
        for i in range(1,len(v)):  # niente giri lunghi
            a=np.linalg.norm(v[i]);
            if a>1e-6 and np.linalg.norm(v[i]-v[i-1])>np.linalg.norm(v[i]*(1-2*math.pi/a)-v[i-1]):v[i]=v[i]*(1-2*math.pi/a)
        d=RIT(b)*rit;t=np.clip(tt-d*np.sin(np.pi*np.clip(tt/durata,0,1))**.5,0,durata);Q[b]=q2m(qm(q0[None],vr(PchipInterpolator(tk,v)(t))))
    for i in range(n):
        R={}
        for b in OSSA:R[b]=Q[b][i] if PADRE[b] is None else R[PADRE[b]]@Q[b][i]
        O.append((R,P[i].copy()))
    return O
def respiro(att,O,giro,amp=1.,fase=0.):
    """respiro e vita sottile sopra un movimento: petto che si alza, spalle che seguono, testa che corregge"""
    n=len(O);T=giro
    for i,(R,p) in enumerate(O):
        t=i/FPS;a=2*math.pi*t/T*max(1,round(T/3.6))+fase;k=amp*math.sin(a);k2=amp*math.sin(a-.5);G=RX(D2(-.55*k))
        for b in('petto','collo','testa')+tuple(figli('clavicola_s'))+tuple(figli('clavicola_d')):R[b]=G@R[b]
        for q,e in(('s',1),('d',-1)):
            g=RZ(D2(e*.65*k2))
            for b in figli('clavicola_'+q):R[b]=g@R[b]
        R['testa']=RX(D2(.45*k2))@R['testa'];p[1]+=.0012*k
    return O
# ── le pose d'attesa e i gesti
def attesa(A,**k):
    """fermo in scena: peso sulla gamba destra, mano sinistra sul pomo del bastone piantato, destra morbida lungo il fianco"""
    f,n=F_(-.16,-.46,.87),F_(-.05,-.88,-.46);w,f,n=A.polso_su_pomo(f,n)
    P=dict(pel=(-.020,-.0125,.004),pr=(1.5,3,-2.2),bu=(-2.5,-4,2.6),te=(1.5,3,-1.5),ms=(w,f,n,F_(.75,-.35,-.55)),ds=DITA['pomo'],md=(np.array([-.300,.985,.060]),F_(.06,-.97,.20),F_(.93,.05,-.36),F_(-.45,-.1,-.9)),dd=DITA['molle']);P.update(k);return A.figura(**P)
def fermo(A,T=7.2):
    n=round(T*FPS);O=[];w0,f0,n0=A.polso_su_pomo(F_(-.16,-.46,.87),F_(-.05,-.88,-.46));al=2*math.pi
    # sguardo: guarda il pubblico, si sposta appena, torna. Chiavi periodiche
    tk=np.array([0,.10,.24,.34,.52,.62,.80,.90,1.]);gi=np.array([3,3,-9,-9,2,8,8,3,3.]);su=np.array([1.5,1.0,2.2,2.0,.4,.6,1.8,1.5,1.5]);la=np.array([-1.5,-1.4,-2.8,-2.6,-1.,0.2,0.,-1.5,-1.5]);G,U,L=(PchipInterpolator(tk,v) for v in(gi,su,la))
    for i in range(n):
        u=i/n;a=al*u;s1=math.sin(a);c1=math.cos(a);s2=math.sin(2*a+.7);p2=math.sin(3*a+1.9);dx=.0075*s1+.0025*s2;w=np.array([-.300-.004*s1+.004*s2,.985+.002*c1,.060+.010*math.sin(a-.6)+.004*s2])
        fig=attesa(A,pel=(-.020+dx,-.0125-.0010*abs(s1),.004+.0035*s2),pr=(1.5+.25*s2,3+.8*s1,-2.2+1.0*s1),bu=(-2.5+.3*p2,-4-1.0*s1+.4*s2,2.6-1.3*s1),te=(float(U(u)),float(G(u)),float(L(u))),ms=(w0+[.0006*s2,.0008*s1,0],f0,n0,F_(.75,-.35,-.55+.03*s1)),md=(w,F_(.06+.02*s2,-.97,.20+.03*s1),F_(.93,.05,-.36),F_(-.45,-.1,-.9)),dd=mista('molle','aperta',.10+.10*math.sin(a+2.)))
        O.append(fig)
    return respiro(A,O,T)
def mista(a,b,t):
    A,B=DITA[a],DITA[b];m=lambda x,y:tuple(p+(q-p)*t for p,q in zip(x,y));return (tuple(m(x,y) for x,y in zip(A[0],B[0])),A[1]+(B[1]-A[1])*t,m(A[2],B[2]),A[3]+(B[3]-A[3])*t)
def braccio_verso(A,q,d,reach,pel=(0,0,0)):
    """polso a distanza 'reach' (0..1 del braccio teso) dalla spalla a riposo, nella direzione d"""
    return A.J['braccio_'+q]+np.array(pel,float)+nor(np.array(d,float))*reach*(A.L[q][2]+A.L[q][3])
def indica_sinistra(A):
    """braccio destro, palmo aperto, verso x negativa (sinistra del pubblico)"""
    b0=attesa(A);D=(-.88,-.46,.30);pi=lambda f,n:(F_(*f),F_(*n));f1,n1=pi((-.95,-.16,.26),(.02,.72,.62))
    k1=attesa(A,pel=(-.006,-.018,.006),bu=(1.5,4,.6),te=(3,-6,-1),md=(np.array([-.205,1.075,.225]),F_(.50,.10,.86),F_(.35,.90,.0),F_(-.8,-.55,-.1)),dd=mista('molle','aperta',.35))
    k2=attesa(A,pel=(-.047,-.0150,.010),pr=(1.,-5,-3.6),bu=(-4.5,-13,-1.5),te=(1,-34,-5),md=(braccio_verso(A,'d',D,.955,(-.045,0,.01)),F_(-.95,-.04,.26),F_(.05,.80,.56),F_(-.25,-1,-.25)),dd=DITA['aperta'],cl=((0,0),(1,0)))
    k3=attesa(A,pel=(-.043,-.0140,.010),pr=(1.,-4,-3.3),bu=(-4.,-11,-1.2),te=(1.5,-31,-4),md=(braccio_verso(A,'d',(-.88,-.49,.31),.935,(-.043,0,.01)),f1,n1,F_(-.25,-1,-.25)),dd=DITA['aperta'],cl=((0,0),(1,0)))
    k4=attesa(A,pel=(-.041,-.0135,.012),pr=(1.,-3,-3.2),bu=(-4.2,-9,-1.),te=(2.5,2,-3),md=(braccio_verso(A,'d',(-.88,-.47,.33),.94,(-.041,0,.01)),F_(-.95,-.13,.28),F_(.02,.74,.60),F_(-.25,-1,-.25)),dd=DITA['aperta'],cl=((0,0),(1,0)))
    k5=attesa(A,pel=(-.028,-.0140,.006),pr=(1.3,1,-2.6),bu=(-2.5,-5,1.),te=(2,2,-2),md=(np.array([-.400,1.030,.150]),F_(-.25,-.80,.52),F_(.75,.35,.45),F_(-.6,-.6,-.5)),dd=mista('molle','aperta',.4))
    return tra(A,[(0,b0),(.26,k1),(.82,k2),(1.08,k3),(2.35,k4),(2.90,k5),(3.40,b0)],3.4),None
def indica_destra(A):
    """braccio sinistro col bastone, verso x positiva (destra del pubblico): la canna prolunga il gesto"""
    b0=attesa(A);C={};C1=lambda *v:F_(*v)
    k1=attesa(A,pel=(-.030,-.018,.006),bu=(1.,-7,3.2),te=(2,8,-1),ms=(np.array([.262,1.090,.262]),F_(-.10,-.05,.99),F_(-.45,-.85,.10),F_(.85,-.5,-.1)),ds=mista('pomo','pugno',.6))
    k2=attesa(A,pel=(.020,-.0150,.010),pr=(1.,9,1.6),bu=(-4.,9,4.),te=(1,36,4),ms=(braccio_verso(A,'s',(.88,-.40,.30),.955,(.020,0,.01)),F_(.93,-.06,.34),F_(-.30,-.35,.89),F_(.25,-1,-.25)),ds=DITA['indice'],cl=((1,0),(0,0)))
    k3=attesa(A,pel=(.016,-.0140,.010),pr=(1.,8,1.2),bu=(-3.6,7,3.8),te=(1.5,33,3),ms=(braccio_verso(A,'s',(.88,-.43,.31),.940,(.016,0,.01)),F_(.93,-.12,.34),F_(-.30,-.35,.89),F_(.25,-1,-.25)),ds=DITA['indice'],cl=((1,0),(0,0)))
    k4=attesa(A,pel=(.014,-.0135,.012),pr=(1.,7,1.),bu=(-3.8,5,3.4),te=(2.5,0,2),ms=(braccio_verso(A,'s',(.88,-.415,.33),.945,(.014,0,.01)),F_(.93,-.10,.36),F_(-.32,-.35,.88),F_(.25,-1,-.25)),ds=DITA['indice'],cl=((1,0),(0,0)))
    k5=attesa(A,pel=(-.010,-.0140,.006),pr=(1.3,4,-1.),bu=(-2.5,-1,3.),te=(2,3,0),ms=(np.array([.400,1.120,.190]),F_(.25,-.45,.86),F_(-.25,-.80,.40),F_(.8,-.55,-.2)),ds=mista('pomo','indice',.4))
    ca=[(0,None),(.20,None),(.55,F_(.42,-.62,.66)),(.86,F_(.92,-.02,.36)),(1.10,F_(.90,-.10,.38)),(2.45,F_(.90,-.08,.40)),(2.85,F_(.52,-.72,.46)),(3.25,None),(3.6,None)]
    return tra(A,[(0,b0),(.28,k1),(.86,k2),(1.12,k3),(2.45,k4),(3.0,k5),(3.6,b0)],3.6),ca
def presenta(A):
    """raccoglie le mani e apre le braccia al pubblico, petto in fuori"""
    b0=attesa(A)
    k1=attesa(A,pel=(-.010,-.026,.004),pr=(3,1,-1),bu=(6,0,.5),te=(5,0,-1),md=(np.array([-.150,1.130,.290]),F_(.62,.30,.72),F_(.20,.75,-.62),F_(-.9,-.45,-.1)),dd=mista('molle','aperta',.25),ms=(np.array([.235,1.105,.285]),F_(-.30,.02,.95),F_(-.55,-.80,-.15),F_(.9,-.45,-.1)),ds=mista('pomo','pugno',.5))
    ap=lambda q,e,x,y,z,r:braccio_verso(A,q,(e*x,y,z),r,(-.004,0,.012))
    k2=attesa(A,pel=(-.004,-.0125,.016),pr=(-1,0,-.6),bu=(-8.5,0,.5),te=(-3,0,0),md=(ap('d',-1,.80,-.36,.50,.95),F_(-.78,.10,.62),F_(.26,.86,.42),F_(-.3,-1,-.2)),dd=DITA['aperta'],ms=(ap('s',1,.82,-.42,.46,.945),F_(.80,-.02,.60),F_(-.35,.52,.78),F_(.3,-1,-.2)),ds=DITA['pugno'],cl=((1.5,-2),(1.5,-2)))
    k3=attesa(A,pel=(-.004,-.0120,.014),pr=(-.6,0,-.6),bu=(-7.2,0,.5),te=(-1.5,0,0),md=(ap('d',-1,.80,-.41,.50,.93),F_(-.80,-.02,.60),F_(.20,.86,.46),F_(-.3,-1,-.2)),dd=DITA['aperta'],ms=(ap('s',1,.82,-.47,.46,.93),F_(.82,-.10,.57),F_(-.35,.52,.78),F_(.3,-1,-.2)),ds=DITA['pugno'],cl=((1,-2),(1,-2)))
    k4=attesa(A,pel=(-.008,-.0125,.015),pr=(-.4,-2,-1.),bu=(-7.0,3,.8),te=(1.0,-7,1.5),md=(ap('d',-1,.81,-.38,.50,.935),F_(-.80,.03,.60),F_(.22,.87,.44),F_(-.3,-1,-.2)),dd=DITA['aperta'],ms=(ap('s',1,.83,-.45,.46,.935),F_(.82,-.07,.57),F_(-.35,.52,.78),F_(.3,-1,-.2)),ds=DITA['pugno'],cl=((1,-2),(1,-2)))
    k5=attesa(A,pel=(-.016,-.0145,.008),pr=(1,2,-1.8),bu=(-3,-2,2.),te=(2,2,-1),md=(np.array([-.385,1.050,.180]),F_(-.25,-.78,.56),F_(.72,.45,.42),F_(-.6,-.6,-.5)),dd=mista('molle','aperta',.4),ms=(np.array([.385,1.090,.200]),F_(.20,-.45,.87),F_(-.25,-.82,-.30),F_(.8,-.5,-.3)),ds=mista('pomo','pugno',.4))
    ca=[(0,None),(.18,None),(.50,F_(.05,-1,.12)),(.95,F_(.40,-.90,.16)),(1.25,F_(.28,-.95,.10)),(2.7,F_(.30,-.94,.12)),(3.15,F_(.10,-.99,.08)),(3.55,None),(3.9,None)]
    return tra(A,[(0,b0),(.34,k1),(1.00,k2),(1.30,k3),(2.65,k4),(3.25,k5),(3.9,b0)],3.9),ca
def inchino(A):
    """inchino: la destra si apre e poi si raccoglie sulla vita, il busto scende dalle anche, la testa segue"""
    b0=attesa(A);w,f,n=A.polso_su_pomo(F_(-.16,-.46,.87),F_(-.05,-.88,-.46))
    k1=attesa(A,pel=(-.018,-.0125,.010),pr=(-1,-3,-2.),bu=(-6,-8,1.),te=(-2,2,-1),md=(braccio_verso(A,'d',(-.80,-.62,.32),.93,(-.018,0,.01)),F_(-.72,-.45,.52),F_(.35,.55,.75),F_(-.3,-1,-.3)),dd=DITA['aperta'])
    def giu(t,x=0):return attesa(A,pel=(-.012,-.028*t,-.082*t),pr=(27*t,0,-1.5),bu=(27*t,4+x,1.),te=(13*t,2,-1),md=(np.array([.020,1.085-.045*t,.165+.150*t]),F_(.93,-.18,-.30),F_(-.25,-.30,-.92),F_(-.85,-.25,.45)),dd=mista('aperta','molle',.4))
    k5=attesa(A,pel=(-.022,-.0135,.004),pr=(1.,3,-2.2),bu=(-3.5,-5,2.4),te=(-.5,3,-1.5),md=(np.array([-.215,1.040,.200]),F_(.45,-.62,.62),F_(.75,.35,-.30),F_(-.8,-.55,-.2)),dd=mista('molle','aperta',.3))
    return tra(A,[(0,b0),(.42,k1),(1.18,giu(1.)),(1.42,giu(.985,1)),(1.78,giu(1.01)),(2.72,k5),(3.35,b0)],3.35,.8),None
VEL=1.05                                                       # metri al secondo del passo (la pagina usa questo valore)
RAPIDO=1.184                                                   # quanto e' piu' svelto del movimento di partenza
SUOLA=dict(tacco=np.array([0,-.097,-.062]),pianta=np.array([.006,-.097,.142]))   # punti d'appoggio rispetto alla caviglia, posa di riposo
def cammina(A):
    """passo elegante: gambe e busto da 'walk-formal'; il punto della suola che tocca terra scorre all'indietro a velocita' costante; bastone piantato a ogni passo destro"""
    M=Riporto(A.S);C,_=M.clip('walk-formal',fps=FPS/RAPIDO);n=len(C);J=A.J;T=n/FPS;dt=1/FPS;Rk=[{b:m.copy() for b,m in c[0].items()} for c in C];pk=np.array([c[1] for c in C]);pk[:,1]+=J['bacino'][1]-1.0545;pk[:,2]-=pk[:,2].mean()
    for i,R in enumerate(Rk):  # il busto piu' dritto, la testa ferma verso il pubblico
        B=R['bacino']
        for b,k in(('vita',.75),('schiena',.70),('petto',.62)):R[b]=misto(B,R[b],k)
        R['petto']=RX(D2(-2.5))@R['petto'];R['collo']=misto(np.eye(3),R['petto'],.45)@RX(D2(2));R['testa']=misto(np.eye(3),R['petto'],.16)@RX(D2(2.5))
    X=[A.pos(R,p) for R,p in zip(Rk,pk)];cav={};R0={};CP={}
    for q in'sd':
        P=np.array([x['piede_'+q] for x in X]);Rf=np.array([R['piede_'+q] for R in Rk]);Rp=np.array([R['punta_'+q] for R in Rk]);a_,b_,t_=A.suole[q];pu=J['punta_'+q]-J['piede_'+q]
        # quando il piede e' quasi piatto lo diventa del tutto, poi si stacca dal tallone
        for i in range(n):
            su=Rf[i][:,1];inc=math.degrees(math.acos(np.clip(su[1],-1,1)));k=1-float(ss(5,17,inc));pia=porta(su,[0,1,0])@Rf[i];Rf[i]=misto(Rf[i],pia,k);sp=Rp[i][:,1];inc=math.degrees(math.acos(np.clip(sp[1],-1,1)));Rp[i]=misto(Rp[i],porta(sp,[0,1,0])@Rp[i],1-float(ss(8,26,inc)))
        for i,R in enumerate(Rk):R['piede_'+q]=Rf[i];R['punta_'+q]=Rp[i]
        S_=np.array([(a_@Rf[i].T)*(1-t_)+(b_@Rp[i].T+Rf[i]@pu)*t_ for i in range(n)]);CP[q]=(P,Rf,Rp,S_)
    ve=[]
    for q in'sd':
        P,Rf,Rp,S_=CP[q];h=(P[:,None]+S_)[:,:,1].min(1);k=h<np.sort(h)[n//4]+.012;d=(np.roll(P,-1,0)-np.roll(P,1,0))[:,2]/(2*dt);k&=np.array([r[1,1]>.995 for r in Rf]);ve+=list(-d[k])
    v=float(np.median(ve));print('velocita misurata',round(v,4));A.v=VEL;v=A.v;be=A.terra
    for q in'sd':
        P,Rf,Rp,S_=CP[q];P=P.copy();h=(P[:,None]+S_)[:,:,1].min(1);h=h-np.sort(h)[n//5];c=h<.022;best=(0,0)
        for i in range(n):  # un solo tratto d'appoggio per giro: il piu' lungo
            if c[i] and not c[i-1]:
                l=0
                while c[(i+l)%n] and l<n:l+=1
                if l>best[1]:best=(i,l)
        i0,l=best;mid=i0+l//2;Y={};a=P[mid%n].copy();a[1]=be-S_[mid%n][:,1].min();Y[mid]=a
        for sg in(1,-1):
            a=Y[mid].copy();i=mid
            while (i-i0 if sg<0 else i0+l-1-i)>0:
                r0,r1=S_[i%n],S_[(i+sg)%n];m_=np.maximum(r0[:,1]-r0[:,1].min(),r1[:,1]-r1[:,1].min());w=np.exp(-(m_/.0022));w/=w.sum();a=a+((r0-r1)*w[:,None]).sum(0)+np.array([0,0,-v*dt*sg]);a[1]=be-r1[:,1].min();i+=sg;Y[i]=a.copy()
        D=np.zeros((n,3));k0,k1=i0,i0+l-1
        for i in range(k0,k1+1):D[i%n]=Y[i]-P[i%n]
        m=n-l
        for g in range(1,m+1):t=g/(m+1);t=t*t*(3-2*t);D[(k1+g)%n]=D[k1%n]*(1-t)+D[k0%n]*t
        cav[q]=P+D;R0[q]=(i0,l)
        for g in range(1,m+1):  # in volo la suola non tocca il palco
            i=(k1+g)%n;al=.010*math.sin(math.pi*g/(m+1))**.5;low=(cav[q][i]+S_[i])[:,1].min()-be;cav[q][i][1]+=max(0,al-low)
        cav[q][:,0]+=(.004 if q=='s' else -.004)
    A.appoggio=R0;O=[];ca=[];i0=R0['d'][0];LK=LCANNA+.0185
    for i in range(n):
        R,p=Rk[i],pk[i].copy();ph=((i-i0)/n)%1;w=2*math.pi*ph;x=A.pos(R,p)
        # braccio destro: oscilla con la gamba sinistra
        a=math.sin(w-.35);G=R['petto'];sw=RX(D2(-2-15*a));R['clavicola_d']=G@RY(D2(-2.5*a));R['braccio_d']=misto(G,np.eye(3),.5)@RZ(D2(-3.5))@sw;R['avambraccio_d']=R['braccio_d']@RX(D2(-11-9*max(0,a)-3*a));R['mano_d']=R['avambraccio_d']@RX(D2(4+5*math.sin(w-1.1)));A.dita(R,'d',*mista('molle','aperta',.05))
        # bastone nella sinistra: a terra insieme al piede destro, poi si solleva e torna avanti
        cz=.40;z0=.385
        if ph<cz:tip=np.array([.338,0,z0-v*T*ph]);
        else:
            t=(ph-cz)/(1-cz);za=z0-v*T*cz;h=(1-cz)*v*T;t2,t3=t*t,t*t*t;tip=np.array([.338+.018*math.sin(math.pi*t),.150*math.sin(math.pi*t)**1.6*(1-.25*t),(2*t3-3*t2+1)*za+(t3-2*t2+t)*(-h)+(-2*t3+3*t2)*z0+(t3-t2)*(-h)])
        zk=.140+.080*math.cos(w-.25);xk=.322+.004*math.sin(w);yk=math.sqrt(LK**2-(zk-(z0-v*T*min(ph,cz)))**2-(xk-.338)**2)
        if ph>=cz:
            t=(ph-cz)/(1-cz);ya=math.sqrt(LK**2-(.140+.080*math.cos(2*math.pi*cz-.25)-(z0-v*T*cz))**2-.016**2);yb=math.sqrt(LK**2-(.140+.080*math.cos(.25)-z0)**2-.016**2);yk=ya+(yb-ya)*t*t*(3-2*t)+.012*math.sin(math.pi*t)
        K=np.array([xk,yk,zk]);f=F_(-.16,-.42-.10*math.cos(w),.88);nn=F_(-.05,-.88,-.42);W,f,nn=A.polso_su_pomo(f,nn,K);R['clavicola_s']=G@RY(D2(2.0*math.cos(w)));X_=A.pos(R,p);A.ik(R,X_,'s','b',W,F_(.75,-.30,-.60));A.mano(R,'s',f,nn);A.dita(R,'s',*DITA['pomo'])
        X_=A.pos(R,p)
        for q in'sd':A.ik(R,X_,q,'g',cav[q][i],R['coscia_'+q]@np.array([0,0,1.])+[.0,0,.4]) if False else A.ik(R,X_,q,'g',cav[q][i],nor(X_['gamba_'+q]-(X_['coscia_'+q]+cav[q][i])/2)+np.array([(.06 if q=='s' else -.06),0,.35]))
        O.append((R,p));ca.append((tip,K))
    return O,ca,v
def finisci(A,nome,O,canna,giro,v=None):
    """piedi, bastone, code e ossa d'aiuto: da pose a canali. canna: None piantato; elenco di (istante, direzione) o, nel passo, punte e pomi"""
    n=len(O);J=A.J;BR=[];X=[]
    for i,(R,p) in enumerate(O):
        x=A.pos(R,p)
        if nome!='cammina':A.piedi(R,x);x=A.pos(R,p)
        # bastone piantato: la mano resta sul pomo
        if canna is None:
            w0,f0,n0=A.polso_su_pomo(F_(-.16,-.46,.87),F_(-.05,-.88,-.46));A.ik(R,x,'s','b',w0,F_(.75,-.35,-.55))
            f=R['mano_s']@nor(J['medio1_s']-J['mano_s']);A.mano(R,'s',f0,n0);A.dita(R,'s',*DITA['pomo']);x=A.pos(R,p)
        X.append(x)
    # direzione della canna (dal pomo alla punta)
    K=np.array([A.centro_pomo(R,x) for (R,_),x in zip(O,X)]);G_=np.array([0,-1.,0]);dirz=np.zeros((n,3))
    if canna is None:dirz=np.array([nor(A.canna-k) for k in K])
    elif nome=='cammina':dirz=np.array([nor(t-k) for (t,_),k in zip(canna,K)])
    else:
        tk=np.array([c[0] for c in canna]);
        for i in range(n):
            t=i/FPS;j=int(np.clip(np.searchsorted(tk,t,side='right')-1,0,len(tk)-2));a=[nor(A.canna-K[i]) if canna[m][1] is None else canna[m][1] for m in(j,j+1)];dirz[i]=nor(misto_dir(a[0],a[1],float(ss(tk[j],tk[j+1],t)) if False else (t-tk[j])/(tk[j+1]-tk[j])))
        # inerzia: la punta segue in ritardo e si smorza
        d=dirz[0].copy();ve=np.zeros(3);o=[]
        for i in range(n):
            for _ in range(4):ve+=((dirz[i]-d)*160-ve*19)/FPS/4;d=nor(d+ve/FPS/4)
            o.append(d.copy())
        o=np.array(o);w=np.array([ss(0,.25,i/FPS)*(1-ss((n-1)/FPS-.35,(n-1)/FPS-.02,i/FPS)) for i in range(n)])[:,None];pi=np.array([nor(A.canna-k) for k in K]);dirz=o*w+pi*(1-w);dirz/=np.linalg.norm(dirz,axis=1,keepdims=True)
        # la punta non entra nel palco
        for i in range(n):
            y=K[i,1]+dirz[i,1]*(LCANNA+.0185)
            if y<0:e=dirz[i].copy();e[1]=-K[i,1]/(LCANNA+.0185);h=np.hypot(e[0],e[2]);s_=math.sqrt(max(1-e[1]**2,0))/max(h,1e-9);dirz[i]=[e[0]*s_,e[1],e[2]*s_] if h>1e-4 else dirz[i]
    code=simula_code(A,O,X,giro);out=[]
    for i,(R,p) in enumerate(O):
        R=dict(R);x=X[i]
        for q in'sd':
            R['spalla_'+q]=misto(R['clavicola_'+q],R['braccio_'+q],.5)
            for k in(1,2,3):R[f'coda{k}_{q}']=code[q][i][k-1]
        RC=telaio_y(-dirz[i],R['mano_s']);out.append((R,p,RC,K[i]-RC@np.array([0,.0185,0])))
    return out
def misto_dir(a,b,t):
    w=math.acos(np.clip(a@b,-1,1));return a if w<1e-5 else (math.sin((1-t)*w)*a+math.sin(t*w)*b)/math.sin(w)
def telaio_y(y,M):
    """terna con y dato; il resto segue la mano, senza rotolare"""
    z=np.array([0,0,1.]);z=z if abs(z@y)<.95 else np.array([1.,0,0]);x=nor(np.cross(y,z));return np.stack([x,y,np.cross(x,y)],1)
def simula_code(A,O,X,giro):
    """ogni coda e' una catena di tre tratti che pende dalla vita: pendolo smorzato, spinta indietro dalla gamba, mai dentro i calzoni"""
    J=A.J;n=len(O);out={}
    for q in'sd':
        Lk=[QCODA[k]-QCODA[k+1] for k in range(3)];piv=np.array([x['bacino']+R['bacino']@(J[f'coda1_{q}']-J['bacino']) for (R,_),x in zip(O,X)]);acc=np.zeros_like(piv)
        if giro:acc=(np.roll(piv,-1,0)-2*piv+np.roll(piv,1,0))*FPS**2
        else:acc[1:-1]=(piv[2:]-2*piv[1:-1]+piv[:-2])*FPS**2
        th=np.zeros(3);om=np.zeros(3);la=np.zeros(3);ol=np.zeros(3);res=[None]*n
        for passata in range(4 if giro else 1):
            for i in range(n):
                R,_=O[i];x=X[i];bp=math.asin(np.clip(R['bacino'][2,1]*-1,-1,1));sub=6
                # limite: dietro la gamba (retta anca-ginocchio e ginocchio-caviglia) alla quota di ogni giunto
                def limite(y):
                    z=9.
                    for g in'sd':
                        H,K_,P_=x['coscia_'+g],x['gamba_'+g],x['piede_'+g];wt=1. if g==q else .55
                        if y>K_[1]:t=(H[1]-y)/max(H[1]-K_[1],1e-6);zz=H[2]+(K_[2]-H[2])*t;r=.098-.022*np.clip(t,0,1)
                        else:t=(K_[1]-y)/max(K_[1]-P_[1],1e-6);zz=K_[2]+(P_[2]-K_[2])*t;r=.074-.016*np.clip(t,0,1)
                        z=min(z,(zz-r) if g==q else (zz-r)+.02)
                    return z
                for _ in range(sub):
                    h=1/FPS/sub
                    for k in range(3):
                        al=-(9.81+acc[i,1])*math.sin(th[k])/.55-acc[i,2]*math.cos(th[k])*-1/.55*.9
                        rif=th[k-1] if k else bp*.35
                        al+=-(th[k]-rif)*(55 if k==0 else 70)-om[k]*7.5;om[k]+=al*h;th[k]+=om[k]*h
                        al2=-9.81*math.sin(la[k])/.55-acc[i,0]*math.cos(la[k])/.55*.7-(la[k]-(la[k-1] if k else 0))*70-ol[k]*8;ol[k]+=al2*h;la[k]+=ol[k]*h
                    # th positivo = indietro. il giunto in fondo a ogni tratto resta dietro le gambe
                    z,y=piv[i,2],piv[i,1]
                    for k in range(3):
                        zb=z-math.sin(th[k])*Lk[k];yb=y-math.cos(th[k])*Lk[k];lim=limite(yb)-.004+(.0 if k else .012)
                        if zb>lim:
                            s_=np.clip((z-lim)/Lk[k],-1,1);nt=math.asin(s_);om[k]=max(om[k],(nt-th[k])*FPS*.35);th[k]=nt;zb=z-math.sin(th[k])*Lk[k];yb=y-math.cos(th[k])*Lk[k]
                        z,y=zb,yb
                res[i]=[RY(math.atan2(R['bacino'][0,2],R['bacino'][2,2]))@RX(th[k])@RZ(la[k]) for k in range(3)]
        out[q]=res
    return out
CLIP=['fermo','cammina','indica_destra','indica_sinistra','presenta','inchino']
def tutti():
    A=Attore();M={};O=fermo(A);M['fermo']=(finisci(A,'fermo',O,None,True),True,None)
    O,ca,v=cammina(A);M['cammina']=(finisci(A,'cammina',O,ca,True),True,v)
    for n,f in(('indica_destra',indica_destra),('indica_sinistra',indica_sinistra),('presenta',presenta),('inchino',inchino)):O,ca=f(A);O=respiro(A,O,3.6);M[n]=(finisci(A,n,O,ca,False),False,None)
    return A,M
NODI=OSSA+[a for a,_ in AIUTI];PADRI=dict(PADRE,**dict(AIUTI))
def canali(A,M):
    """per il glb: per ogni clip rotazioni locali (fotogrammi,ossa,4), bacino, bastone (posizione e rotazione rispetto alla mano sinistra)"""
    o={}
    for n,(F,g,v) in M.items():
        k=len(F)+(1 if g else 0);F=F+[F[0]] if g else F;Q=np.zeros((k,len(NODI),4));P=np.zeros((k,3));BQ=np.zeros((k,4));BP=np.zeros((k,3))
        for i,(R,p,RC,O) in enumerate(F):
            for j,b in enumerate(NODI):Q[i,j]=m2q(R[b] if PADRI[b] is None else R[PADRI[b]].T@R[b])
            P[i]=p;x=A.pos(R,p);BP[i]=R['mano_s'].T@(O-x['mano_s']);BQ[i]=m2q(R['mano_s'].T@RC)
        for Z in(Q,BQ[:,None]):
            for i in range(1,k):s=(Z[i]*Z[i-1]).sum(-1,keepdims=True);Z[i]*=np.where(s<0,-1,1)
        o[n]=dict(Q=Q,P=P,BQ=BQ,BP=BP,giro=g,v=v or 0)
    return o
if __name__=='__main__':
    A,M=tutti();C=canali(A,M);np.savez(CA+'/moti.npz',nodi=NODI,**{f'{n}_{k}':v for n,c in C.items() for k,v in c.items()},J=np.array([A.J[b] for b in NODI]));print({n:(len(c['Q']),round((len(c['Q'])-1)/FPS,2),c['v']) for n,c in C.items()})
    import pickle;pickle.dump({n:[(R,p,RC,O) for R,p,RC,O in F] for n,(F,g,v) in M.items()},open(CA+'/moti.pkl','wb'))
