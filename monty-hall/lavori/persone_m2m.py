"""Lettura dei movimenti Mesh2Motion (CC0) gia' scompattati e riporto sul nostro scheletro. Solo numpy."""
import json,struct
from persone_posa import *
CT={5120:'i1',5121:'u1',5122:'i2',5123:'u2',5125:'u4',5126:'f4'};NC=dict(SCALAR=1,VEC2=2,VEC3=3,VEC4=4,MAT4=16)
nz=lambda v:v/np.maximum(np.linalg.norm(v,axis=-1,keepdims=True),1e-12)
class Glb:
    def __init__(s,p):
        b=open(p,'rb').read();o=12;s.B=b''
        while o<len(b):
            n,t=struct.unpack('<II',b[o:o+8]);d=b[o+8:o+8+n];o+=8+n
            if t==0x4E4F534A:s.J=json.loads(d)
            elif t==0x004E4942:s.B=d
        s.N=s.J['nodes'];s.pa=[-1]*len(s.N)
        for i,n in enumerate(s.N):
            for c in n.get('children',[]):s.pa[c]=i
        s.nome={n.get('name'):i for i,n in enumerate(s.N)};s.ord=[]
        def giu(i):
            s.ord.append(i)
            for c in s.N[i].get('children',[]):giu(c)
        for i,p_ in enumerate(s.pa):
            if p_<0:giu(i)
    def acc(s,i):
        a=s.J['accessors'][i];n=NC[a['type']];dt=np.dtype('<'+CT[a['componentType']]);v=s.J['bufferViews'][a['bufferView']];o=v.get('byteOffset',0)+a.get('byteOffset',0);st=v.get('byteStride',0) or n*dt.itemsize;c=a['count']
        x=np.frombuffer(s.B,dt,c*n,o).reshape(c,n) if st==n*dt.itemsize else np.stack([np.frombuffer(s.B,dt,n,o+k*st) for k in range(c)]);return x.astype(float)/np.iinfo(dt).max if a.get('normalized') else x.astype(float)
    def durata(s):return max(s.acc(q['input']).max() for q in s.J['animations'][0]['samplers'])
    def mondo(s,tt):
        """rotazioni e posizioni nel mondo di ogni nodo agli istanti tt"""
        n=len(tt);T=[np.repeat(np.array(q.get('translation',[0,0,0]),float)[None],n,0) for q in s.N];Q=[np.repeat(np.array(q.get('rotation',[0,0,0,1]),float)[None],n,0) for q in s.N];a=s.J['animations'][0]
        for c in a['channels']:
            q=a['samplers'][c['sampler']];t=s.acc(q['input'])[:,0];v=s.acc(q['output']);i=c['target']['node'];p=c['target']['path']
            if p=='scale':continue
            k=np.clip(np.searchsorted(t,tt,side='right')-1,0,len(t)-1);k2=np.minimum(k+1,len(t)-1);f=np.where(t[k2]>t[k],(tt-t[k])/np.maximum(t[k2]-t[k],1e-9),0).clip(0,1)[:,None]
            if q.get('interpolation')=='STEP':f=f*0
            A,B=v[k],v[k2]
            if p=='rotation':B=B*np.where((A*B).sum(1,keepdims=True)<0,-1,1);Q[i]=nz(A+(B-A)*f)
            else:T[i]=A+(B-A)*f
        R=[None]*len(s.N);P=[None]*len(s.N)
        for i in s.ord:
            m=q2m(Q[i]);p=s.pa[i]
            if p<0:R[i],P[i]=m,T[i]
            else:R[i]=R[p]@m;P[i]=P[p]+(R[p]@T[i][:,:,None])[:,:,0]
        return R,P
class Riporto:
    """S = scheletro nella posa di riposo (giunti X, rotazioni zero). clip() rende rotazioni nel mondo rispetto al riposo e posizione del bacino"""
    def __init__(s,S,cart=LAV+'/moti_aperti'):
        s.S=S;s.cart=cart;J=S.J;g=Glb(cart+'/rest-pose.glb');R,P=g.mondo(np.array([0.]));s.R0={b:R[g.nome[q]][0] for b,q in SORG.items()};p={n:P[i][0] for n,i in g.nome.items() if n};s.P0=p;s.A={b:np.eye(3) for b in OSSA}
        for q,l in(('s','l'),('d','r')):
            for a,b,c,d in(('braccio_','avambraccio_','upperarm_','lowerarm_'),('avambraccio_','mano_','lowerarm_','hand_'),('coscia_','gamba_','thigh_','calf_'),('gamba_','piede_','calf_','foot_')):s.A[a+q]=porta(J[b+q]-J[a+q],p[d+l]-p[c+l])
            M=telaio(p['middle_01_'+l]-p['hand_'+l],p['index_01_'+l]-p['pinky_01_'+l])@telaio(J['medio1_'+q]-J['mano_'+q],J['indice1_'+q]-J['mignolo1_'+q]).T;s.A['mano_'+q]=M
            for d in('pollice','indice','medio','anulare','mignolo'):
                e=dict(pollice='thumb',indice='index',medio='middle',anulare='ring',mignolo='pinky')[d]
                for k in(1,2,3):
                    a=J[f'{d}{k+1}_{q}']-J[f'{d}{k}_{q}'];b=(p[f'{e}_0{k+1}_{l}'] if k<3 else p.get(f'{e}_04_leaf_{l}',p[f'{e}_03_{l}']+p[f'{e}_03_{l}']-p[f'{e}_02_{l}']))-p[f'{e}_0{k}_{l}'];s.A[f'{d}{k}_{q}']=porta(M@a,b)@M
        s.k=(J['coscia_s'][1]-J['piede_s'][1])/(p['thigh_l'][1]-p['foot_l'][1])
    def clip(s,f,fps=30,t0=0.,t1=None,giro=True):
        g=Glb(f'{s.cart}/{f}.glb');D=g.durata();t1=D if t1 is None else t1;n=max(2,round((t1-t0)*fps));tt=t0+(t1-t0)*np.arange(n+(0 if giro else 1))/n;R,P=g.mondo(tt);o=[]
        for i in range(len(tt)):o.append(({b:R[g.nome[m]][i]@s.R0[b].T@s.A[b] for b,m in SORG.items()},s.S.J['bacino']+s.k*(P[g.nome['pelvis']][i]-s.P0['pelvis']),{q:s.k*P[g.nome['foot_'+l]][i] for q,l in(('s','l'),('d','r'))},{q:s.k*P[g.nome['ball_'+l]][i] for q,l in(('s','l'),('d','r'))}))
        return o,n/(t1-t0)
