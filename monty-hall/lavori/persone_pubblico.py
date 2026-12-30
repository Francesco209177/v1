"""Il pubblico: sei spettatori seduti, uomini e donne in abito da sera, visti quasi sempre di spalle. Corpi, completi e capelli di MakeHuman (CC0) e della sua comunita',
messi a sedere, fusi in una pelle sola, alleggeriti e colorati nei vertici con l'ombra calcolata.  Uso: blender -b -P persone_pubblico.py -> cache/pubblico_grezzo.glb
Ogni figura e' un nodo seduto_NN: origine al centro del sedile, y=0 piano del sedile, fronte verso +z."""
import sys,os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from persone_bl import *
from persone_posa import *
from persone_panno import *
from persone_raster import campiona
from persone_glb import Glb
from mathutils.bvhtree import BVHTree
from mathutils import kdtree
from PIL import Image
CA=LAV+'/cache';ss=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((np.asarray(x,float)-a)/(b-a),0,1));D2=math.radians
lin=lambda r,g,b:((np.array([r,g,b])/255+.055)/1.055)**2.4
AB=MH+'/clothes/';HA=MH+'/hair/'
# corpo: sesso, eta' giovane, muscoli, peso, statura, altezza; abiti; capelli (file, tinta); posa: inclinazione busto, testa (su,gira,lato), mani
GENTE=[
 dict(c=('male',.7,.1,.0,.1,1.77),ab=[(AB+'male_elegantsuit01/male_elegantsuit01','completo',(34,34,40))],cap=(HA+'short02/short02',(52,36,26)),pelle=(214,166,138),busto=3,testa=(-4,6,-2),mani='grembo',foto='short02'),
 dict(c=('female',.75,-.2,-.1,.2,1.66),ab=[(COM+'/806/eveninggown.mhclo','tinta',(120,20,36))],cap=(COM+'/2001/elv_50supdo1.mhclo',(92,58,34)),pelle=(224,180,154),busto=-1,testa=(-5,-9,3),mani='grembo'),
 dict(c=('male',.15,-.2,.55,-.1,1.72),ab=[(AB+'male_elegantsuit01/male_elegantsuit01','completo',(40,38,38))],cap=(HA+'short04/short04',(150,146,140)),pelle=(212,162,136),busto=6,testa=(-3,-4,1),mani='braccioli'),
 dict(c=('female',.6,-.1,.05,.0,1.63),ab=[(AB+'female_elegantsuit01/female_elegantsuit01','tinta',(24,62,56))],cap=(HA+'bob02/bob02',(38,26,20)),pelle=(206,158,130),busto=2,testa=(-6,10,-3),mani='incrociate'),
 dict(c=('male',.9,.2,-.3,.4,1.84),ab=[(AB+'male_elegantsuit01/male_elegantsuit01','completo',(26,30,46))],cap=(HA+'short01/short01',(26,20,17)),pelle=(150,102,76),busto=0,testa=(-2,-12,4),mani='grembo'),
 dict(c=('female',.35,-.1,.2,-.1,1.61),ab=[(COM+'/379/cocktaildress.mhclo','tinta',(38,34,44))],cap=(COM+'/3542/Messy_Bun.mhclo',(120,84,46)),pelle=(220,176,150),busto=4,testa=(-4,3,0),mani='braccioli')]
def seduta(c,g):
    """dalla posa di MakeHuman alla poltrona"""
    S=Schele.da(c);J=S.J;R0,X0,_=riposo(S);R={b:np.eye(3) for b in OSSA};E=lambda a,g_=0,l=0:RY(D2(g_))@RX(D2(a))@RZ(D2(-l));b=g['busto'];R['bacino']=E(-13+b*.4);R['vita']=E(-8+b*.6);R['schiena']=E(-3+b*.8);R['petto']=E(1+b,0,g['testa'][2]*.3);a,gi,la=g['testa'];R['collo']=E(5+a*.4+b*.3,gi*.45,la*.5);R['testa']=E(a,gi,la)
    sed=J['bacino'][1]-J['coscia_s'][1];p=np.array([0,.108+(.012 if g['c'][3]>.3 else 0),-.052]);alt=J['piede_s'][1]
    def ik(q,arto,T,polo,X):
        (A,B_,C)=(('coscia_','gamba_','piede_') if arto=='g' else ('braccio_','avambraccio_','mano_'));A,B_,C=A+q,B_+q,C+q;L1=np.linalg.norm(J[B_]-J[A]);L2=np.linalg.norm(J[C]-J[B_]);H=X[A];d=np.asarray(T,float)-H;n=min(np.linalg.norm(d),(L1+L2)*.998);u=nor(d);h=np.asarray(polo,float);h=nor(h-u*(h@u));k=(L1*L1+n*n-L2*L2)/(2*n);K=H+u*k+h*math.sqrt(max(L1*L1-k*k,0));T=H+u*n;n0=nor(np.cross(J[B_]-J[A],J[C]-J[B_]));n1=nor(np.cross(K-H,T-K));R[A]=telaio(K-H,n1)@telaio(J[B_]-J[A],n0).T;R[B_]=telaio(T-K,n1)@telaio(J[C]-J[B_],n0).T
    for q,e in(('s',1),('d',-1)):
        R['clavicola_'+q]=R['petto']@RZ(D2(-e*9))
        for k in figli('clavicola_'+q)[1:]:R[k]=R['clavicola_'+q]
        X=S.pos(R,p);ik(q,'g',(e*.115,-.45+alt,.40+(.03 if e>0 else -.02)),(e*.10,.6,1),X);R['piede_'+q]=R['punta_'+q]=RY(D2(e*9))
        X=S.pos(R,p);M=g['mani'];T,f,n=dict(grembo=((e*.065,.165,.225),(-e*.55,-.18,.82),(0,-1,0)),braccioli=((e*.245,.222,.095),(e*.02,-.10,1),(0,-1,0)),incrociate=((e*.035,.205+.02*e,.205),(-e*.92,-.10,.38),(0,-.9,-.3)))[M];ik(q,'b',T,(e*(.42 if M=='braccioli' else .75),-.60,-.85),X);f=nor(np.array(f,float));n=np.array(n,float);n=nor(n-f*(n@f));l=np.cross(n,f) if q=='s' else -np.cross(n,f);R['mano_'+q]=telaio(f,l)@telaio(J['medio1_'+q]-J['mano_'+q],J['indice1_'+q]-J['mignolo1_'+q]).T
        for k in figli('mano_'+q)[1:]:R[k]=R['mano_'+q]
    return S,R,S.pos(R,p)
def solido(V,F,sp):
    """chiude un foglio (capelli, stoffa) dandogli spessore"""
    o=maglia('s',V,F);m=o.modifiers.new('s','SOLIDIFY');m.thickness=sp;m.offset=0;v,f,_=dati(o,True);bpy.data.objects.remove(o);return v,f
def rifondi(pezzi,passo,liscia_=3):
    """fonde tutto in una pelle sola"""
    V=[];F=[];o=0
    for v,f in pezzi:V.append(v);F+=[[i+o for i in q] for q in f];o+=len(v)
    me=bpy.data.meshes.new('f');me.from_pydata(B(np.concatenate(V)).tolist(),[],F);ob=bpy.data.objects.new('f',me);bpy.context.scene.collection.objects.link(ob);m=ob.modifiers.new('r','REMESH');m.mode='VOXEL';m.voxel_size=passo;k=ob.modifiers.new('l','SMOOTH');k.factor=.5;k.iterations=liscia_;v,f,_=dati(ob,True);bpy.data.objects.remove(ob);return v,np.array([q if len(q)==4 else q+[q[-1]] for q in f])
def alleggerisci(V,F,n):
    o=maglia('d',V,F);m=o.modifiers.new('d','DECIMATE');m.ratio=min(1,n/max(1,len(tri(F))));m.use_collapse_triangulate=True;v,f,_=dati(o,True);bpy.data.objects.remove(o);return v,np.array(f)
def isola_grande(V,F,quota=.02):
    """via le bolle interne e i frammenti"""
    p=np.arange(len(V))
    def g(x):
        while p[x]!=x:p[x]=p[p[x]];x=p[x]
        return x
    for q in F:
        a=g(q[0])
        for b in q[1:]:p[g(b)]=a
    r=np.array([g(i) for i in range(len(V))]);u,c=np.unique(r,return_counts=True);ok=u[c>=c.max()*quota];k=np.isin(r[F[:,0]],ok);F=F[k];u,ix=np.unique(F,return_inverse=True);return V[u],ix.reshape(F.shape)
def fai(i,g):
    s,e,mu,pe,st,h=g['c'];c=Corpo(corporatura(s,'caucasian',('young',e),mu,pe,st,.3),h,.0);S,R,X=seduta(c,g);fonti=[];solidi=[];W0=pesi_nostri(c,c.W)
    def posa(V,W):return S.pelle(V,W,R,X)
    pelle=lin(*g['pelle']);VB=posa(c.V[:c.nc],W0[:c.nc]);NB=normali(VB,c.F);solidi.append((VB,[list(dict.fromkeys(q)) for q in c.F.tolist()]));lab=np.concatenate([np.repeat(pelle[None],c.nc,0)]);copri=np.zeros(c.nc,bool);fonti.append(None)
    for f,modo,tinta in g['ab']:
        a=c.abito(f);v_=[x for x in a.via if x<c.nc];copri[v_]=1;W=pesi_nostri(c,a.W);p=Panno(a.V,a.F,a.U[a.FU],W);p.suddividi(1);V=posa(p.V,p.W);uv=np.zeros((len(V),2));uv[p.F.ravel()]=p.UC.reshape(-1,2);d=os.path.dirname(f);im=[x for x in sorted(os.listdir(d)) if x.endswith('.png') and not any(z in x.lower() for z in('norm','spec','_ao','bump','setup','nrm'))][0];T=np.asarray(Image.open(d+'/'+im).convert('RGB').resize((512,512))).astype('f4')/255;col=campiona(T,uv[:,0]%1,1-uv[:,1]%1)**2.2;t=lin(*tinta)
        if modo=='completo':L=col@[.3,.59,.11];bi=ss(.20,.45,L)[:,None];C=t*(.7+L[:,None]*1.2)*(1-bi)+np.array([.62,.60,.56])*bi
        else:L=col@[.3,.59,.11];C=t*np.clip(.80+.22*L[:,None]/max(np.median(L),1e-3),.7,1.3)
        fonti.append((V,C));v,q=solido(V,p.F,.012);solidi.append((v,q))
    # la pelle sotto i vestiti non deve tingere la stoffa
    kv=kdtree.KDTree(sum(len(a) for a,_ in fonti[1:]));q_=0
    for a_,_ in fonti[1:]:
        for x in a_.tolist():kv.insert(x,q_);q_+=1
    kv.balance();man=W0[:c.nc][:,[IO[b] for b in OSSA if b[:4] in('mano','poll','indi','medi','anul','mign','test')]].sum(1)
    for j in np.nonzero(~copri&(man<.5))[0]:
        if kv.find(VB[j].tolist())[2]<.016:copri[j]=1
    fonti[0]=((VB+NB*.0005)[~copri],lab[~copri])
    f,tinta=g['cap'];a=c.abito(f);W=pesi_nostri(c,a.W);V=posa(a.V,W);t=lin(*tinta);E=spigoli(a.F);r=np.random.default_rng(i).random(len(V));r=liscia(r[:,None],E,len(V),2)[:,0];fonti.append((V,t*(.70+.9*(r-r.min())/max(np.ptp(r),1e-6))[:,None]));vh,fh=solido(V,a.F,.009)
    # calotta sotto i capelli: la nuca non resta mai scoperta
    te=W0[:c.nc,IO['testa']]>.6;solidi.append((vh,fh));vt,ft=rifondi(solidi,.0080,3);vt,ft=isola_grande(vt,ft);nk=X['collo'][1]+.012
    # testa e spalle contano di piu' (dietro si vedono solo quelle): si ingrandiscono prima di alleggerire e poi si rimettono in scala
    yy=np.linspace(-.6,1.2,1801);sc=1+1.5*ss(nk-.16,nk-.04,yy)-.45*(1-ss(-.22,-.10,yy));y0_=nk-.10;ys=y0_+np.r_[0,np.cumsum((sc[1:]+sc[:-1])/2*np.diff(yy))];ys=ys-np.interp(y0_,yy,ys)+y0_;s_=np.interp(vt[:,1],yy,sc);VS=np.c_[vt[:,0]*s_,np.interp(vt[:,1],yy,ys),vt[:,2]*s_];VS,F=alleggerisci(VS,ft,2850);y_=np.interp(VS[:,1],ys,yy);s_=np.interp(y_,yy,sc);V=np.c_[VS[:,0]/s_,y_,VS[:,2]/s_]
    # colori: dal punto piu' vicino dei pezzi di partenza (fuori vince l'abito e i capelli)
    PH=fonti[-1][0];CH=fonti[-1][1];kh=kdtree.KDTree(len(PH));[kh.insert(x,j) for j,x in enumerate(PH.tolist())];kh.balance();P=np.concatenate([a for a,_ in fonti]);C=np.concatenate([b for _,b in fonti]);kd=kdtree.KDTree(len(P));[kd.insert(x,j) for j,x in enumerate(P.tolist())];kd.balance()
    # normali dalla pelle fine
    NT=normali(vt,ft);kn=kdtree.KDTree(len(vt));[kn.insert(x,j) for j,x in enumerate(vt.tolist())];kn.balance();N=np.array([np.mean([NT[j] for _,j,_ in kn.find_n(x,4)],0) for x in V.tolist()]);N/=np.linalg.norm(N,axis=1,keepdims=True);K=np.zeros((len(V),3))
    for j,(x,n) in enumerate(zip(V,N)):
        L=kd.find_n((x+n*.004).tolist(),5);w=np.array([1/(d+.002) for _,_,d in L]);K[j]=(C[[q for _,q,_ in L]]*w[:,None]).sum(0)/w.sum();H_=kh.find(x);fr=x-X['testa']-[0,.02,0]
        if H_[2]<L[0][2]+(.016 if fr[2]<.075 and x[1]>nk+.045 else .004):K[j]=CH[H_[1]]
    # ombra: raggi sulla semisfera, con la poltrona dietro e sotto
    bv=BVHTree.FromPolygons(vt.tolist(),[list(dict.fromkeys(q)) for q in ft.tolist()]);rg=np.random.default_rng(1);m=72;u=rg.random((m,2));r_=np.sqrt(u[:,0]);D=np.stack([r_*np.cos(2*np.pi*u[:,1]),r_*np.sin(2*np.pi*u[:,1]),np.sqrt(1-u[:,0])],1);ao=np.zeros(len(V))
    for j,(x,n) in enumerate(zip(V,N)):
        t_=nor(np.cross(n,[0,1,0] if abs(n[1])<.9 else [1,0,0]));b_=np.cross(n,t_);W_=D@np.stack([t_,b_,n]);o=x+n*.004;s_=0.
        for d in W_.tolist():
            h_=bv.ray_cast(o.tolist(),d,.6);s_+=1 if h_[0] is None else min(1,h_[3]/.6)**1.5
        ao[j]=s_/m
    K=np.where((V[:,1]<-.375)[:,None],np.array([.012,.011,.011]),K);ao*=np.where((V[:,2]<-.13)&(V[:,1]<.50),.45,1)*ss(-.45,.10,V[:,1])*.6+.4*ao;K=K*np.clip(.18+.92*ao,0,1)[:,None];print(f'seduto_{i:02d}',len(V),len(F),'alto',V[:,1].max().round(3),'indietro',V[:,2].min().round(3),flush=True);return V,N,F,K
if __name__=='__main__':
    solo=[int(x) for x in sys.argv[sys.argv.index('--')+1:]] if '--' in sys.argv else range(1,7);vuoto();g=Glb('pubblico');m=g.materiale('pubblico',(1,1,1),0,.85)
    for i in solo:
        V,N,F,K=fai(i,GENTE[i-1]);np.savez(CA+f'/seduto_{i:02d}.npz',V=V,N=N,F=F,K=K);g.nodo(f'seduto_{i:02d}',mesh=g.maglia(f'seduto_{i:02d}',[g.primitiva(V,N,None,F,m,C=np.clip(K,0,1))]))
    g.scrivi(CA+'/pubblico_grezzo.glb')
