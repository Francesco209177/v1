"""Scheletro del conduttore: nomi semplici, cinematica diretta e inversa, posa di riposo. Solo numpy, assi glTF, metri.
Lati: _s = sinistra del personaggio (x positiva, destra vista dal pubblico), _d = destra del personaggio."""
import math
import numpy as np
from persone_mh import *
# osso nostro <- osso di MakeHuman 'game_engine' (gli stessi nomi li usa Mesh2Motion)
NOMI=[('bacino',None,'pelvis'),('vita','bacino','spine_01'),('schiena','vita','spine_02'),('petto','schiena','spine_03'),('collo','petto','neck_01'),('testa','collo','head')]
for s,q in(('s','l'),('d','r')):
    NOMI+=[('clavicola_'+s,'petto','clavicle_'+q),('braccio_'+s,'clavicola_'+s,'upperarm_'+q),('avambraccio_'+s,'braccio_'+s,'lowerarm_'+q),('mano_'+s,'avambraccio_'+s,'hand_'+q)]
    for d,e in(('pollice','thumb'),('indice','index'),('medio','middle'),('anulare','ring'),('mignolo','pinky')):
        for k in(1,2,3):NOMI.append((f'{d}{k}_{s}',f'mano_{s}' if k==1 else f'{d}{k-1}_{s}',f'{e}_0{k}_{q}'))
for s,q in(('s','l'),('d','r')):NOMI+=[('coscia_'+s,'bacino','thigh_'+q),('gamba_'+s,'coscia_'+s,'calf_'+q),('piede_'+s,'gamba_'+s,'foot_'+q),('punta_'+s,'piede_'+s,'ball_'+q)]
OSSA=[b for b,_,_ in NOMI];PADRE={b:p for b,p,_ in NOMI};SORG={b:q for b,_,q in NOMI};IO={b:i for i,b in enumerate(OSSA)}
nor=lambda v:np.asarray(v,float)/max(np.linalg.norm(v),1e-12)
def asse(a,t):
    a=nor(a);x,y,z=a;c,s=math.cos(t),math.sin(t);K=np.array([[0,-z,y],[z,0,-x],[-y,x,0]]);return np.eye(3)+s*K+(1-c)*K@K
RX=lambda t:asse([1,0,0],t);RY=lambda t:asse([0,1,0],t);RZ=lambda t:asse([0,0,1],t)
def porta(a,b):
    """rotazione minima che porta la direzione a sulla direzione b"""
    a,b=nor(a),nor(b);v=np.cross(a,b);s=np.linalg.norm(v);c=float(a@b)
    if s<1e-9:return np.eye(3) if c>0 else asse(np.cross(a,[1,0,0]) if abs(a[0])<.9 else np.cross(a,[0,1,0]),math.pi)
    return asse(v/s,math.atan2(s,c))
def telaio(f,l):
    """terna: prima colonna f, seconda l raddrizzata"""
    f=nor(f);l=np.asarray(l,float);l=nor(l-f*(l@f));return np.stack([f,l,np.cross(f,l)],1)
def m2q(m):
    t=np.trace(m)
    if t>0:s=math.sqrt(t+1)*2;q=[(m[2,1]-m[1,2])/s,(m[0,2]-m[2,0])/s,(m[1,0]-m[0,1])/s,s/4]
    else:
        i=int(np.argmax(np.diag(m)));j,k=(i+1)%3,(i+2)%3;s=math.sqrt(max(m[i,i]-m[j,j]-m[k,k]+1,1e-12))*2;q=[0]*4;q[i]=s/4;q[3]=(m[k,j]-m[j,k])/s;q[j]=(m[j,i]+m[i,j])/s;q[k]=(m[k,i]+m[i,k])/s
    q=np.array(q);return q/np.linalg.norm(q)
def q2m(q):
    x,y,z,w=np.moveaxis(np.asarray(q,float),-1,0);return np.stack([np.stack([1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],-1),np.stack([2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],-1),np.stack([2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)],-1)],-2)
def slerp(a,b,t):
    d=float(a@b)
    if d<0:b=-b;d=-d
    if d>.9995:q=a+(b-a)*t;return q/np.linalg.norm(q)
    o=math.acos(d);return (math.sin((1-t)*o)*a+math.sin(t*o)*b)/math.sin(o)
def misto(A,B,t):
    """miscela di due rotazioni"""
    return q2m(slerp(m2q(A),m2q(B),t))

def corpo():
    """il corpo del conduttore: alto 1,86 m con le scarpe, snello, gambe lunghe"""
    f=corporatura('male','caucasian',('young',.65),.15,-.35,.45,.6)
    return Corpo(f,1.838,.022)
class Schele:
    """giunti a riposo J (posa di MakeHuman) e pose come rotazioni nel mondo rispetto a quella posa"""
    def __init__(s,J):s.J={k:np.asarray(v,float) for k,v in J.items()}
    @staticmethod
    def da(c):
        J={b:c.testa[q] for b,_,q in NOMI}
        for q,l in(('s','l'),('d','r')):
            for d,e in(('pollice','thumb'),('indice','index'),('medio','middle'),('anulare','ring'),('mignolo','pinky')):J[f'{d}4_{q}']=c.coda[f'{e}_03_{l}']
            J['dito_'+q]=c.coda['ball_'+l]
        J['cima']=c.coda['head'];return Schele(J)
    def pos(s,R,p=None):
        X={'bacino':s.J['bacino'].copy() if p is None else np.asarray(p,float)}
        for b in OSSA[1:]:q=PADRE[b];X[b]=X[q]+R[q]@(s.J[b]-s.J[q])
        return X
    def pelle(s,V,W,R,X):
        """W vertici x OSSA"""
        O=np.zeros_like(V)
        for i,b in enumerate(OSSA):
            w=W[:,i:i+1]
            if (w>0).any():O+=w*((V-s.J[b])@R[b].T+X[b])
        return O
def pesi_nostri(c,W):
    """pesi di MakeHuman riordinati nelle nostre ossa"""
    O=np.zeros((len(W),len(OSSA)))
    for b,_,q in NOMI:O[:,IO[b]]+=W[:,c.ossa.index(q)]
    O[:,0]+=W[:,c.ossa.index('Root')];return O/np.maximum(O.sum(1,keepdims=True),1e-9)
def figli(b):
    r=[b]
    for x in OSSA[1:]:
        if PADRE[x] in r and x not in r:r.append(x)
    return r
def riposo(S,t=1.):
    """la posa di riposo del modello (t=1): braccia quasi lungo i fianchi, gomiti morbidi, piedi vicini. t=0 posa di MakeHuman"""
    J=S.J;R={b:np.eye(3) for b in OSSA}
    for q,e in(('s',1),('d',-1)):
        br=nor([e*math.sin(math.radians(17)),-math.cos(math.radians(17)),-.02]);A=porta(J['avambraccio_'+q]-J['braccio_'+q],br)
        # il gomito guarda indietro: avambraccio poco piegato in avanti
        av=nor([e*.12,-1.,.30]);d0=J['mano_'+q]-J['avambraccio_'+q];n0=nor(np.cross(J['avambraccio_'+q]-J['braccio_'+q],d0));n1=nor(np.cross(br,av));A=telaio(br,n1)@telaio(J['avambraccio_'+q]-J['braccio_'+q],n0).T
        F=telaio(av,n1)@telaio(d0,n0).T
        # mano: dita in giu', palmo verso la coscia
        f0=J['medio1_'+q]-J['mano_'+q];l0=J['indice1_'+q]-J['mignolo1_'+q];M=telaio(nor([e*.03,-1.,.16]),nor([e*.05,.10,1.]))@telaio(f0,l0).T
        R['clavicola_'+q]=RZ(-e*math.radians(3.5));R['braccio_'+q]=A;R['avambraccio_'+q]=misto(F,M,.30) if False else F;R['mano_'+q]=M
        for b in figli('mano_'+q)[1:]:R[b]=M
        H,P=J['coscia_'+q],J['piede_'+q];C=porta(P-H,np.array([e*.118,P[1],J['piede_'+q][2]-.012])-H);G=C
        R['coscia_'+q]=C;R['gamba_'+q]=G;R['piede_'+q]=RY(e*math.radians(4));R['punta_'+q]=R['piede_'+q]
    if t<1:R={b:misto(np.eye(3),R[b],t) for b in OSSA}
    X=S.pos(R);X['bacino'][1]+=0
    # i piedi restano a terra
    dy=min(X['piede_s'][1],X['piede_d'][1])-J['piede_s'][1];p=J['bacino']-[0,dy,0];return R,S.pos(R,p),p
