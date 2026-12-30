"""Il panneggio: il frac (cache/frac0.npz) si posa sul corpo mentre le braccia scendono dalla posa di MakeHuman a quella di riposo.
Simulazione di stoffa di Blender. Uso: blender -b -P persone_drappo.py -- [suddivisioni] [fotogrammi]   -> cache/frac1.npz (posa di riposo)"""
import sys,os,struct,time
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from persone_bl import *
from persone_posa import *
from persone_panno import *
from persone_frac import CA,PZ,posa0
A=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [];SUD=int(A[0]) if A else 1;NF=int(A[1]) if len(A)>1 else 115;GIU=60
ss=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((np.asarray(x,float)-a)/(b-a),0,1))
def pc2(f,frames):
    with open(f,'wb') as h:
        h.write(struct.pack('<12siiffi',b'POINTCACHE2\0',1,len(frames[0]),1.,1.,len(frames)))
        for P in frames:h.write(B(P).astype('<f4').tobytes())
def movim(o,f):
    m=o.modifiers.new('cache','MESH_CACHE');m.cache_format='PC2';m.filepath=f;m.frame_start=1;m.interpolation='LINEAR';m.forward_axis='POS_Y';m.up_axis='POS_Z';return m
def pose(S):
    """dalla posa iniziale a quella di riposo"""
    R0,X0,p0=posa0(S);R1,X1,p1=riposo(S);o=[]
    for k in range(GIU+1):
        t=float(ss(0,1,k/GIU));R={b:misto(R0[b],R1[b],t) for b in OSSA};o.append((R,S.pos(R,p0+(p1-p0)*t)))
    return o
def imbottito(c):
    """il corpo che sta sotto il frac: camicia, gilet, spalline, maniche di camicia"""
    V=c.V[:c.nc].copy();E=spigoli(c.F);N=normali(V,c.F);W=pesi_nostri(c,c.W)[:c.nc];x=np.abs(V[:,0]);y=V[:,1];z=V[:,2];br=W[:,[IO[b] for b in OSSA if b[:4] in('brac','avam')]].sum(1);ma=W[:,[IO[b] for b in OSSA if b[-1] in'sd' and b[:4] in('mano','poll','indi','medi','anul','mign')]].sum(1)
    d=.004+.006*ss(-.02,.06,z)*ss(1.05,1.12,y)*ss(1.60,1.50,y);d=d*(1-br)+.0005*br;d=d*(1-ma)*ss(1.66,1.60,y);return liscia(V+N*d[:,None],E,len(V),2,.5),W
def pezzo_v(p,n):
    k=np.zeros(len(p.V),bool);k[np.unique(p.F[np.isin(p.I,[PZ[x] for x in n])])]=1;return k
def pesi_posa(p):
    """pesi usati solo per arrivare alla posa di riposo: la spalla imbottita non segue il braccio che scende"""
    W=p.W.copy();bu=pezzo_v(p,['davS','davD','dieS','dieD']);x=np.abs(p.V[:,0]);y=p.V[:,1]
    for q in'sd':
        for b in('braccio_','avambraccio_'):i=IO[b+q];m=np.where(bu,W[:,i]*(.82*ss(1.40,1.47,y)+.35*(1-ss(1.40,1.47,y))),0);W[:,i]-=m;W[:,IO['clavicola_'+q]]+=m*.6;W[:,IO['petto']]+=m*.4
    return W
def vincoli(p,S):
    """quanto ogni punto resta fermo sul corpo: busto, collo e attaccatura delle maniche si', maniche e code no"""
    V=p.V;ma=pezzo_v(p,['manS','manD','sotS','sotD']);co=pezzo_v(p,['codaS','codaD']);bu=pezzo_v(p,['davS','davD','dieS','dieD','collo']);w=np.zeros(len(V));J=S.J
    for q in'sd':
        a,b=J['braccio_'+q],J['avambraccio_'+q];d=nor(b-a);t=(V-a)@d;k=ma&(V[:,0]*(1 if q=='s' else -1)>0);w=np.where(k,1-ss(.035,.135,t),w)
    x=np.abs(V[:,0]);w=np.where(ma&(x>.475),np.maximum(w,.35*ss(.475,.53,x)),w);w=np.where(co,1-ss(.0,.06,p.A['riga']),w);w[bu]=1.;return np.clip(w,0,1)
if __name__=='__main__':
    t0=time.time();s=vuoto();c=corpo();S=Schele.da(c);P=pose(S);p=Panno.carica(CA+'/frac0.npz');p.W=liscia(p.W,spigoli(p.F),len(p.V),1,.5);p.W/=p.W.sum(1,keepdims=True);p.A['pin']=vincoli(p,S);p.A['wp']=pesi_posa(p)
    if SUD:p.suddividi(SUD,1.)
    # la posa iniziale ha solo le gambe diverse: il busto e' traslato
    WP=p.A.pop('wp');fr=[S.pelle(p.V,WP,R,X) for R,X in P];VB,WB=imbottito(c);cal=Panno.carica(CA+'/calzoni0.npz');cal.suddividi(1);cal.V=cal.V-cal.normali()*(.018*ss(.93,1.03,cal.V[:,1])*ss(.09,.05,cal.V[:,2]))[:,None]
    # si simulano solo maniche e code, con un anello di punti fermi; il busto fa da sostegno
    pin=p.A['pin'];lib=(pin[p.F]<.999).any(1);iv,F2=np.unique(p.F[lib],return_inverse=True);F2=F2.reshape(-1,4);sost=(~lib)&(p.V[p.F][:,:,1].max(1)<1.38)&(p.V[p.F][:,:,1].min(1)>1.18)&(p.I!=PZ['collo']);ib,Fb=np.unique(p.F[sost],return_inverse=True);Fb=Fb.reshape(-1,4)
    tmp=LAV+'/cache/';pc2(tmp+'a.pc2',[f[iv] for f in fr]);pc2(tmp+'b.pc2',[S.pelle(VB,WB,R,X) for R,X in P]);pc2(tmp+'c.pc2',[S.pelle(cal.V,cal.W,R,X) for R,X in P]);pc2(tmp+'d.pc2',[f[ib] for f in fr])
    sc=bpy.context.scene;sc.frame_start=1;sc.frame_end=NF;sc.gravity=(0,0,-9.81)
    def urto(nome,V,F,f,sp,at):
        o=maglia(nome,V,F);movim(o,f);o.modifiers.new('u','COLLISION');k=o.collision;k.thickness_outer=sp;k.thickness_inner=.02;k.cloth_friction=at;k.damping=.5;return o
    arti=WB[:,[IO[b] for b in OSSA if b[:4] in('brac','avam','mano','clav')]].sum(1);kf=(arti[c.F]>.6).all(1);urto('braccia',VB,c.F[kf],tmp+'b.pc2',.002,6);urto('calzoni',cal.V,cal.F,tmp+'c.pc2',.003,5);urto('busto',fr[0][ib],Fb,tmp+'d.pc2',.002,5)
    o=maglia('frac',fr[0][iv],F2);g=o.vertex_groups.new(name='pin')
    for i,w in enumerate(pin[iv].tolist()):
        if w>1e-3:g.add([i],w,'REPLACE')
    movim(o,tmp+'a.pc2');m=o.modifiers.new('stoffa','CLOTH');q=m.settings;q.quality=8;q.mass=.35;q.air_damping=2.;q.tension_stiffness=q.compression_stiffness=35;q.shear_stiffness=16;q.bending_model='ANGULAR';q.bending_stiffness=6.;q.tension_damping=q.compression_damping=12;q.shear_damping=12;q.bending_damping=1.;q.vertex_group_mass='pin';q.pin_stiffness=1.
    l=m.collision_settings;l.use_collision=True;l.distance_min=.002;l.collision_quality=3;l.use_self_collision=False;m.point_cache.frame_start=1;m.point_cache.frame_end=NF;print('punti liberi',len(iv),'su',len(p.V),flush=True)
    def leggi():
        e=o.evaluated_get(bpy.context.evaluated_depsgraph_get());V=np.empty(len(iv)*3,'f4');e.data.vertices.foreach_get('co',V);return G(V.reshape(-1,3).astype(float))
    for f in range(1,NF+1):
        sc.frame_set(f)
        if f%20==0:V=leggi();print('fotogramma',f,round(time.time()-t0),'s',V.min(0).round(3),V.max(0).round(3),flush=True)
    p.A['lbs']=fr[-1];V=fr[-1].copy();V[iv]=leggi();p.V=V;p.salva(CA+'/frac1.npz');print('fatto',len(p.V),round(time.time()-t0),'s')
