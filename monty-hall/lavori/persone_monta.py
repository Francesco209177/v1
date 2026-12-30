"""Ultimo passo del conduttore: colori, ruvidita' e ombre dei fogli, scheletro, maglie con pesi, benda e bastone come nodi a parte, movimenti -> cache/conduttore_grezzo.glb
Uso: python3 persone_monta.py   (prima: persone_conduttore.py, persone_ombra.py, persone_moti.py)"""
from persone_conduttore import *
from scipy.ndimage import median_filter
srgb=lambda a:np.where(a<=.0031308,a*12.92,1.055*np.maximum(a,1e-9)**(1/2.4)-.055);lin=lambda a:np.where(a<=.04045,a/12.92,((a+.055)/1.055)**2.4)
apri=lambda f,l=None:np.asarray((Image.open(f).convert('RGB') if l is None else Image.open(f).convert('RGB').resize(l if isinstance(l,tuple) else (l,l),Image.LANCZOS))).astype('f4')/255
def ombra(n,l):
    a=apri(TX+f'/{n}_ao.png')[...,0];a=gf(median_filter(a,3),.7);h=l if isinstance(l,tuple) else (l,l);return np.asarray(Image.fromarray((np.clip(a,0,1)*255).astype('u1')).resize(h,Image.BICUBIC)).astype('f4')/255
def trame(z):
    """le immagini di ogni materiale; rende gli argomenti per Glb.materiale"""
    def orm(n,l,ru,met=0.,ao=None):a=ombra(n,l) if ao is None else ao;ru=np.broadcast_to(ru,a.shape);met=np.broadcast_to(met,a.shape);f=TX+f'/{n}_o.png';salva(np.stack([a,ru,met],-1),f);return f
    M={};L=1024;a=ombra('frac',L);M['frac']=dict(colore=(.0098,.0098,.0118),orm=orm('frac',L,.84+.05*rumore(L,L,5,1)*.5+.03*rumore(L,L,40,2)),nor=TX+'/frac_n.png',due=True)
    L=512;M['raso']=dict(colore=(.0068,.0068,.0082),orm=orm('raso',L,.26+.012*rumore(L,L,6,3)),due=True)
    # bianchi: l'ombra entra anche nel colore, altrimenti sotto il faro spariscono pieghe e bordi
    L=1024;a=ombra('camicia',L);f=TX+'/camicia_c.png';c=np.array([.74,.725,.69])*(1-.55*(1-a[...,None])**1.15)*(1+.012*rumore(L,L,30,4))[...,None];salva(srgb(c),f);M['camicia']=dict(img=f,orm=orm('camicia',512,.74),due=True)
    L=512;a=ombra('guanti',L);f=TX+'/guanti_c.png';c=np.array([.78,.77,.735])*(1-.62*(1-a[...,None]))*(1+.015*rumore(L,L,18,5))[...,None];salva(srgb(c),f);M['guanti']=dict(img=f,orm=orm('guanti',L,.60+.04*rumore(L,L,6,6)))
    M['scarpe']=dict(colore=(.0055,.0055,.0062),orm=orm('scarpe',256,.11),nor=TX+'/scarpe_n.png')
    w,h=ma.FW,ma.FH;a=ombra('maschera',(w,h)) if False else np.asarray(Image.fromarray((gf(median_filter(apri(TX+'/maschera_ao.png')[...,0],3),1.)*255).astype('u1')).resize((w,h),Image.BICUBIC)).astype('f4')/255;c=lin(apri(TX+'/maschera_c.png'));o=apri(TX+'/maschera_o.png');f=TX+'/maschera_c2.png';salva(srgb(c*.90*(1-.45*(1-a[...,None]))),f);g=TX+'/maschera_o2.png';salva(np.stack([a,np.clip(o[...,1]+.03,0,1),o[...,2]],-1),g);Image.open(g).resize((1024,624),Image.LANCZOS).save(g);n_=Image.open(TX+'/maschera_n.png').resize((1536,936),Image.LANCZOS);n_.save(TX+'/maschera_n2.png');M['maschera']=dict(met=1.,img=f,orm=g,nor=TX+'/maschera_n2.png',due=True)
    # seta del cilindro: pelo coricato, riflessi mossi
    L=512;r=gf(np.random.default_rng(7).standard_normal((L,L)),(1.2,14));r/=r.std();M['cilindro']=dict(colore=(.0050,.0050,.0064),orm=orm('cilindro',L,np.clip(.26+.018*r+.02*rumore(L,L,30,8),.15,.5)),due=True)
    # pelle: la foto di MakeHuman, spenta e quasi nera dentro i fori degli occhi
    L=768;a=np.asarray(Image.fromarray((gf(apri(TX+'/pelle_ao.png')[...,0],1.)*255).astype('u1')).resize((L,L),Image.BICUBIC)).astype('f4')/255;c=lin(apri(MH+'/skins/textures/young_lightskinned_male_diffuse.png',L));f=TX+'/pelle_c.png';salva(srgb(c*np.array([.62,.55,.51])*(1-.92*(1-a[...,None])**.8)),f);M['pelle']=dict(img=f,ruv=.55)
    L=256;st=gf(np.random.default_rng(9).standard_normal((L,L)),(9,.55),mode='wrap');st/=st.std();f=TX+'/capelli_c.png';salva(srgb(np.array([.020,.013,.009])*(1+.55*np.clip(st,-1.2,2.4))[...,None]*(1-.6*(1-ombra('capelli',L)))[...,None]),f);g=TX+'/capelli_n.png';S=np.zeros((L,L,3));S[...,2]=1;salva(rilievo_in_normale(S,st*.00012,.0016)*.5+.5,g);M['capelli']=dict(img=f,nor=g,ruv=.40)
    M['occhi']=dict(colore=(.30,.30,.30),img=TX+'/occhi_c.png',ruv=.10)
    L=512;a=ombra('benda',L);f=TX+'/benda_c.png';st=gf(np.random.default_rng(3).standard_normal((L,L)),(1.,9));st/=st.std();salva(srgb(np.array([.33,.0065,.0105])*(1-.75*(1-a[...,None]))*(1+.05*st)[...,None]),f);M['benda']=dict(img=f,orm=orm('benda',L,np.clip(.36+.03*st,.2,.6)),due=True);M['bastone']=dict(colore=(.0048,.0042,.0040),ruv=.12);M['argento']=dict(colore=(.78,.76,.72),met=1.,ruv=.20);return M
def monta():
    z=np.load(CA+'/finale.npz',allow_pickle=False);A=Attore();J=A.J;g=Glb('conduttore');nodi={};extra=dict(velocita=float(np.load(CA+'/moti.npz')['cammina_v']),altezza=1.86);rad=g.nodo('conduttore',extras=extra);nr=g.nodo('radice',rad);g.J['scenes'][0]['extras']=extra
    for b in NODI:q=PADRI[b];t=J[b]-(J[q] if q else np.zeros(3));nodi[b]=g.nodo(b,nr if q is None else nodi[q],translation=[float(x) for x in t])
    ib=np.zeros((len(NODI),4,4))
    for i,b in enumerate(NODI):ib[i]=np.eye(4);ib[i,3,:3]=-J[b]
    g.J['skins']=[dict(joints=[nodi[b] for b in NODI],skeleton=nodi['bacino'],inverseBindMatrices=g.acc(ib.reshape(-1,16),'MAT4',5126))];TR=trame(z);tr={};pri=[]
    def mat(n):k=dict(TR[n]);return g.materiale(n,k.pop('colore',(1,1,1)),k.pop('met',1. if n=='maschera' else 0.),k.pop('ruv',1.),ao='orm' in k,**k)
    for n in[str(x) for x in z['nomi']]:
        p=Panno(z[n+'_V'],z[n+'_F'],z[n+'_UC'],z[n+'_W']);V,N,U,T,W,_=vertici(p);tr[n]=len(T)
        if n=='benda':x=g.nodo('benda',nodi['testa'],mesh=g.maglia('benda',[g.primitiva(V-J['testa'],N,U,T,mat(n))]));continue
        o,w=quattro(W);pri.append(g.primitiva(V,N,U,T,mat(n),o,w))
    g.nodo('corpo',rad,mesh=g.maglia('conduttore',pri),skin=0);bp=[]
    for n,mt in(('canna','bastone'),('argento','argento')):V,N,U,T,_,_=vertici(Panno.carica(CA+f'/pz_{n}.npz'));tr[n]=len(T);bp.append(g.primitiva(V,N,U,T,mat(mt)))
    nb=g.nodo('bastone',nodi['mano_s'],mesh=g.maglia('bastone',bp));print('triangoli',tr,sum(tr.values()));z=np.load(CA+'/moti.npz',allow_pickle=False);FPS=30
    for n in('fermo','cammina','indica_destra','indica_sinistra','presenta','inchino'):
        Q,PP,BQ,BP=(z[f'{n}_{k}'] for k in('Q','P','BQ','BP'));k=len(Q);ti=g.acc((np.arange(k)/FPS)[:,None],'SCALAR',5126,None,True);an=dict(name=n,samplers=[],channels=[])
        def can(nodo,path,v,tipo):an['samplers'].append(dict(input=ti,output=g.acc(v,tipo,5126),interpolation='LINEAR'));an['channels'].append(dict(sampler=len(an['samplers'])-1,target=dict(node=nodo,path=path)))
        for j,b in enumerate(NODI):can(nodi[b],'rotation',Q[:,j],'VEC4')
        can(nodi['bacino'],'translation',PP,'VEC3');can(nb,'rotation',BQ,'VEC4');can(nb,'translation',BP,'VEC3');ex=dict(giro=bool(z[f'{n}_giro']),durata=round((k-1)/FPS,3))
        if n=='cammina':ex['velocita']=float(z['cammina_v'])
        if n=='indica_destra':ex['verso']='x positiva (destra vista dal pubblico)'
        if n=='indica_sinistra':ex['verso']='x negativa (sinistra vista dal pubblico)'
        an['extras']=ex;g.J['animations'].append(an)
    g.J['nodes'][nb]['rotation']=[float(x) for x in z['fermo_BQ'][0]];g.J['nodes'][nb]['translation']=[float(x) for x in z['fermo_BP'][0]];g.scrivi(CA+'/conduttore_grezzo.glb');print('grezzo',os.path.getsize(CA+'/conduttore_grezzo.glb')//1024,'KB')
if __name__=='__main__':monta()
