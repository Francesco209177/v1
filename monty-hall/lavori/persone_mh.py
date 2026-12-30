"""Lettura dei dati liberi di MakeHuman (CC0) e dei capi della comunita' (CC0 o CC BY): forma del corpo, scheletro, pesi, abiti che seguono la forma.
Solo numpy. Uscita in metri, assi glTF: x a destra vista dal pubblico, y in alto, z verso il pubblico (il personaggio guarda +z).
Si usa dagli altri programmi 'persone_*'. Cartella dei grezzi: variabile PERSONE (vedi persone_fai.sh)."""
import os,re,gzip,json,glob
import numpy as np
LAV=os.environ.get('PERSONE','/tmp/claude-0/s/348297197493/scratchpad/lavoro/persone')
MP=LAV+'/mh/mpfb/mpfb/data'
MH=LAV+'/mh/mh120/x/makehuman/data'
COM=LAV+'/comunita'

def leggi_obj(f):
    """obj -> V, F (quadrati, un triangolo ripete l'ultimo), U, FU, G (gruppo per faccia), N (nomi dei gruppi)"""
    V,U,F,FU,G,N=[],[],[],[],[],[];g=0
    for l in open(f,errors='replace'):
        q=l.split()
        if not q:continue
        if q[0]=='v':V.append([float(x) for x in q[1:4]])
        elif q[0]=='vt':U.append([float(x) for x in q[1:3]])
        elif q[0] in('g','o') and not f.endswith('base.obj') or q[0]=='g':
            n=q[1] if len(q)>1 else ''
            if n not in N:N.append(n)
            g=N.index(n)
        elif q[0]=='f':
            a=[x.split('/') for x in q[1:]];i=[int(x[0]) for x in a];t=[int(x[1]) if len(x)>1 and x[1] else 1 for x in a]
            i=[x-1 if x>0 else len(V)+x for x in i];t=[x-1 if x>0 else len(U)+x for x in t]
            for k in range(1,len(i)-1,2):
                j=[0,k,k+1,min(k+2,len(i)-1)];F.append([i[z] for z in j]);FU.append([t[z] for z in j]);G.append(g)
    return np.array(V,float),np.array(F),np.array(U or [[0,0]],float),np.array(FU),np.array(G),N

_t={}
def forma(k):
    """spostamenti di una forma di MakeHuman: indici e vettori"""
    if k not in _t:
        f=f'{MP}/targets/{k}.target.gz'
        if not os.path.exists(f):
            raise SystemExit('forma ignota: '+k+'\n'+' '.join(sorted(os.path.basename(x)[:-10] for x in glob.glob(os.path.dirname(f)+'/*')))[:3000])
        q=[l.split() for l in gzip.open(f,'rt') if l.strip() and l[0]!='#']
        _t[k]=(np.array([int(x[0]) for x in q],int),np.array([[float(y) for y in x[1:4]] for x in q],float).reshape(-1,3))
    return _t[k]

def due(k,w):
    """la stessa forma a sinistra e a destra"""
    a,b=k.split('/');return {f'{a}/l-{b}':w,f'{a}/r-{b}':w}

def leggi_mhclo(f):
    """abito del sito: riferimenti ai vertici del corpo, pesi, scostamenti, scala, vertici da togliere"""
    R=[];D=set();sc={};st=''
    for l in open(f,errors='replace'):
        q=l.split('#')[0].split()
        if not q:continue
        if q[0] in('x_scale','y_scale','z_scale'):sc['xyz'.index(q[0][0])]=(int(q[1]),int(q[2]),float(q[3]))
        elif q[0]=='verts':st='v'
        elif q[0]=='delete_verts':st='d'
        elif st=='v' and re.match(r'^\d+$',q[0]):R.append([int(q[0]),0,1,1,0,0,0,0,0] if len(q)==1 else [int(q[0]),int(q[1]),int(q[2])]+[float(x) for x in q[3:9]])
        elif st=='d' and re.match(r'^\d+$',q[0]):
            p=l.replace('-',' - ').split();i=0
            while i<len(p):
                if i+2<len(p) and p[i+1]=='-':D|=set(range(int(p[i]),int(p[i+2])+1));i+=3
                else:D.add(int(p[i]));i+=1
        elif not re.match(r'^-?\d',q[0]):st=''
    return np.array(R,float),D,sc

class Abito:
    """un capo adattato al corpo: V vertici, F quadrati, U uv, FU quadrati uv, W pesi (vertici x ossa), ref riferimenti"""
    pass

_b=None
def base():
    global _b
    if _b is None:_b=leggi_obj(MP+'/3dobjs/base.obj')
    return _b

class Corpo:
    """corpo di MakeHuman con le forme date, portato all'altezza voluta (metri, senza scarpe), piedi a quota 'suola'"""
    def __init__(s,forme,altezza,suola=0.):
        V,F,U,FU,G,N=base();V=V.copy()
        for k,w in forme.items():
            i,d=forma(k);V[i]+=d*w
        s.dm=V.copy();s.G=G;s.N=N;s.U=U;s.F0=F;s.FU0=FU;b=G==N.index('body');s.F=F[b];s.FU=FU[b];s.nc=int(s.F.max())+1
        y=V[np.unique(s.F),1];s.k=altezza/(y.max()-y.min());s.y0=y.min()-suola/s.k;s.V=s.metri(V)
        rg=json.load(open(MP+'/rigs/standard/rig.game_engine.json'));gv={n:np.unique(F[G==i]) for i,n in enumerate(N)}
        def punto(e):
            t=e['strategy'];return s.V[gv[e['cube_name']]].mean(0) if t=='CUBE' else s.V[e['vertex_index']] if t=='VERTEX' else s.V[e['vertex_indices']].mean(0)
        s.ossa=list(rg);s.padre={k:v['parent'] or None for k,v in rg.items()};s.testa={k:punto(v['head']) for k,v in rg.items()};s.coda={k:punto(v['tail']) for k,v in rg.items()}
        pm=json.load(open(MP+'/rigs/standard/weights.game_engine.json'))['weights'];W=np.zeros((len(V),len(s.ossa)))
        for m,l in pm.items():
            if len(l):a=np.array(l);W[a[:,0].astype(int),s.ossa.index(m)]=a[:,1]
        s.W=W/np.maximum(W.sum(1,keepdims=True),1e-9)
    def metri(s,V):return (V-[0,s.y0,0])*s.k
    def abito(s,percorso,scala=1.):
        """percorso: file .mhclo della comunita' oppure cartella/nome della raccolta di base (npz + mhpxy)"""
        a=Abito()
        if percorso.endswith('.mhclo'):
            R,D,sc=leggi_mhclo(percorso);d=os.path.dirname(percorso);o=[x for x in glob.glob(d+'/*.obj')][0];V,a.F,a.U,a.FU,a.G,a.N=leggi_obj(o)
            I=R[:,:3].astype(int);w=R[:,3:6];of=R[:,6:9];S=np.array([abs(s.dm[sc[k][0],k]-s.dm[sc[k][1],k])/sc[k][2] if k in sc else .1 for k in range(3)])
        else:
            z=np.load(percorso+'.npz',allow_pickle=False);p=np.load(percorso+'.mhpxy',allow_pickle=False);V=z['coord'];a.F=z['fvert'].astype(int);a.U=z['texco'].astype(float);a.FU=z['fuvs'].astype(int);a.G=z['group'].astype(int);a.N=[]
            I=p['ref_vIdxs'].astype(int);w=p['weights'].astype(float);I=I.reshape(len(I),-1);w=w.reshape(len(w),-1);of=p['offsets'].astype(float) if 'offsets' in p.files else np.zeros((len(I),3));D=set(np.nonzero(p['deleteVerts'])[0].tolist()) if 'deleteVerts' in p.files else set()
            S=np.ones(3)*.1
            if 'tmat_scale' in p.files:t=p['tmat_scale'];q=p['tmat_scale_idx'].reshape(3,2).astype(int);S=np.array([abs(s.dm[q[k,0],k]-s.dm[q[k,1],k])/t[k] if t[k] else .1 for k in range(3)])
        if len(I)!=len(V):raise SystemExit(f'{percorso}: {len(I)} riferimenti per {len(V)} vertici')
        a.V=s.metri((s.dm[I]*w[...,None]).sum(1)+of*S*scala);W=np.maximum((s.W[I]*w[...,None]).sum(1),0);a.W=W/np.maximum(W.sum(1,keepdims=True),1e-9);a.via=D;a.ref=(I,w);return a

M='macrodetails/'
def corporatura(sesso='male',razza='caucasian',eta=('young',1.),muscoli=0.,peso=0.,statura=0.,prop=0.):
    """mescola le forme generali come fa MakeHuman. muscoli, peso, statura, prop da -1 a 1; eta: ('young',.7) = 70% giovane, il resto anziano"""
    A={};e={'young':eta[1],'old':1-eta[1]}
    mu={'averagemuscle':1-abs(muscoli),('maxmuscle' if muscoli>0 else 'minmuscle'):abs(muscoli)};pe={'averageweight':1-abs(peso),('maxweight' if peso>0 else 'minweight'):abs(peso)}
    for k,w in e.items():
        if w<=0:continue
        for r,q in (razza.items() if isinstance(razza,dict) else {razza:1.}.items()):A[M+f'{r}-{sesso}-{k}']=w*q
        for m,a in mu.items():
            for p,b in pe.items():
                if a*b<=0:continue
                A[M+f'universal-{sesso}-{k}-{m}-{p}']=w*a*b
                if statura:A[M+f'height/{sesso}-{k}-{m}-{p}-{"max" if statura>0 else "min"}height']=w*a*b*abs(statura)
                if prop:A[M+f'proportions/{sesso}-{k}-{m}-{p}-{"ideal" if prop>0 else "uncommon"}proportions']=w*a*b*abs(prop)
    return A

def spigoli(F):
    E=np.concatenate([F[:,[0,1]],F[:,[1,2]],F[:,[2,3]],F[:,[3,0]]]) if F.shape[1]==4 else np.concatenate([F[:,[0,1]],F[:,[1,2]],F[:,[2,0]]])
    E=E[E[:,0]!=E[:,1]];return np.unique(np.sort(E,1),axis=0)
def liscia(X,E,n,giri=1,k=1.,m=None):
    """media coi vicini lungo gli spigoli; m = quanto per vertice"""
    X=X.astype(float).copy();c=np.bincount(E.ravel(),minlength=n).astype(float);f=[-1]+[1]*(X.ndim-1)
    for _ in range(giri):
        Y=np.zeros_like(X);np.add.at(Y,E[:,0],X[E[:,1]]);np.add.at(Y,E[:,1],X[E[:,0]]);q=c>0;Y[q]/=c[q].reshape(f);Y[~q]=X[~q];X=X+(Y-X)*(k if m is None else (k*m).reshape(f))
    return X
def normali(V,F):
    if F.shape[1]==4:n=np.cross(V[F[:,2]]-V[F[:,0]],V[F[:,3]]-V[F[:,1]])
    else:n=np.cross(V[F[:,1]]-V[F[:,0]],V[F[:,2]]-V[F[:,0]])
    N=np.zeros_like(V)
    for i in range(F.shape[1]):np.add.at(N,F[:,i],n)
    return N/np.maximum(np.linalg.norm(N,axis=1,keepdims=True),1e-12)
def tri(F):
    """quadrati -> triangoli, togliendo quelli nulli"""
    if F.shape[1]==3:return F
    T=np.concatenate([F[:,[0,1,2]],F[:,[0,2,3]]]);return T[(T[:,0]!=T[:,1])&(T[:,1]!=T[:,2])&(T[:,0]!=T[:,2])]
blender=lambda V:np.c_[V[:,0],-V[:,2],V[:,1]]   # glTF -> Blender
gltf=lambda V:np.c_[V[:,0],V[:,2],-V[:,1]]      # Blender -> glTF
