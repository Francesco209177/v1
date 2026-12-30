"""Attrezzi per Blender comuni ai programmi 'persone_*': maglie da numeri, materiali semplici, luci di palcoscenico, fotografie di prova."""
import sys,os,math
import numpy as np
import bpy
from mathutils import Vector,Matrix
QUI=os.path.dirname(os.path.abspath(__file__));sys.path.insert(0,QUI)
B=lambda V:np.c_[V[:,0],-V[:,2],V[:,1]]   # glTF -> Blender
G=lambda V:np.c_[V[:,0],V[:,2],-V[:,1]]   # Blender -> glTF

def vuoto():
    bpy.ops.wm.read_factory_settings(use_empty=True);s=bpy.context.scene;s.render.engine='CYCLES';s.cycles.device='CPU';s.render.threads_mode='FIXED';s.render.threads=int(os.environ.get('FILI','2'));return s

def maglia(nome,V,F,U=None,FU=None,mat=None,liscia=True,giagltf=True):
    """V in assi glTF; F triangoli o quadrati (un triangolo puo' ripetere l'ultimo vertice); U per vertice oppure con FU per angolo"""
    P=B(np.asarray(V,float)) if giagltf else np.asarray(V,float);f=[];fu=[]
    F=np.asarray(F)
    for k,q in enumerate(F.tolist()):
        z=[];zz=[]
        for j,i in enumerate(q):
            if i not in z:z.append(i);zz.append(j)
        if len(z)>2:f.append(z);fu.append((k,zz))
    me=bpy.data.meshes.new(nome);me.from_pydata(P.tolist(),[],f)
    if U is not None:
        l=me.uv_layers.new(name='uv');U=np.asarray(U,float);FU=F if FU is None else np.asarray(FU);uv=np.array([U[FU[k,j]] for k,zz in fu for j in zz],'f4');l.data.foreach_set('uv',uv.ravel())
    me.validate(clean_customdata=False)
    if liscia:me.polygons.foreach_set('use_smooth',[True]*len(me.polygons))
    if mat:me.materials.append(mat)
    o=bpy.data.objects.new(nome,me);bpy.context.scene.collection.objects.link(o);return o

def dati(o,valuta=False,gl=True):
    """vertici, facce (elenchi) e uv di un oggetto"""
    if valuta:e=o.evaluated_get(bpy.context.evaluated_depsgraph_get());me=e.to_mesh()
    else:me=o.data
    V=np.empty(len(me.vertices)*3,'f4');me.vertices.foreach_get('co',V);V=V.reshape(-1,3).astype(float);F=[list(p.vertices) for p in me.polygons];U=None
    if me.uv_layers:U=np.empty(len(me.loops)*2,'f4');me.uv_layers.active.data.foreach_get('uv',U);U=U.reshape(-1,2)
    return (G(V) if gl else V),F,U

def mat(nome,colore=(.5,.5,.5),ruv=.6,met=0.,sheen=0.,vernice=0.,img=None,nor=None,forza=1.,alfa=False,sub=0.,due=True):
    m=bpy.data.materials.new(nome);m.use_nodes=True;t=m.node_tree;b=t.nodes['Principled BSDF'];b.inputs['Base Color'].default_value=(*colore,1);b.inputs['Roughness'].default_value=ruv;b.inputs['Metallic'].default_value=met
    b.inputs['Sheen Weight'].default_value=sheen;b.inputs['Coat Weight'].default_value=vernice;b.inputs['Subsurface Weight'].default_value=sub
    if img:
        n=t.nodes.new('ShaderNodeTexImage');n.image=img if not isinstance(img,str) else bpy.data.images.load(img);t.links.new(n.outputs['Color'],b.inputs['Base Color'])
        if alfa:t.links.new(n.outputs['Alpha'],b.inputs['Alpha'])
    if nor:
        n=t.nodes.new('ShaderNodeTexImage');n.image=nor if not isinstance(nor,str) else bpy.data.images.load(nor);n.image.colorspace_settings.name='Non-Color';q=t.nodes.new('ShaderNodeNormalMap');q.inputs['Strength'].default_value=forza;t.links.new(n.outputs['Color'],q.inputs['Color']);t.links.new(q.outputs['Normal'],b.inputs['Normal'])
    m.use_backface_culling=not due;return m

def guarda(o,p):
    d=Vector(p)-o.location;o.rotation_euler=d.to_track_quat('-Z','Y').to_euler()
def luce(nome,pos,verso,forza,colore,lato=.6,tipo='AREA',cono=40):
    l=bpy.data.lights.new(nome,tipo);l.energy=forza;l.color=colore
    if tipo=='AREA':l.size=lato
    else:l.spot_size=math.radians(cono);l.shadow_soft_size=lato;l.spot_blend=.5
    o=bpy.data.objects.new(nome,l);bpy.context.scene.collection.objects.link(o);o.location=pos;bpy.context.view_layer.update();guarda(o,verso);return o
def palco(k=1.,fondo=(.0015,.0015,.002),pavimento=True,riempi=1.):
    """chiave calda dall'alto, controluce freddo, fondo nero"""
    luce('chiave',(-1.9,-3.4,4.3),(0,0,1.25),420*k,(1.,.80,.58),.55);luce('contro',(1.9,2.9,3.6),(0,0,1.3),520*k,(.55,.72,1.),.5);luce('contro2',(-2.4,2.4,2.4),(0,0,1.2),160*k,(.62,.74,1.),.5);luce('riempi',(2.2,-3.6,1.5),(0,0,1.1),40*k*riempi,(.85,.88,1.),1.8)
    w=bpy.data.worlds.new('m');bpy.context.scene.world=w;w.use_nodes=True;w.node_tree.nodes['Background'].inputs[0].default_value=(*fondo,1);w.node_tree.nodes['Background'].inputs[1].default_value=1.
    if pavimento:maglia('pavimento',np.array([[-6,0,-6],[6,0,-6],[6,0,6],[-6,0,6.]]),np.array([[3,2,1,0]]),mat=mat('pavimento',(.018,.013,.010),.38))
def neutra(k=1.):
    """luce chiara e uniforme per guardare le forme"""
    luce('a',(-2.5,-3.5,3.5),(0,0,1),330*k,(1,.97,.93),1.2);luce('b',(3,-2.,2.2),(0,0,1),130*k,(.9,.95,1),1.5);luce('c',(1.,3.5,3),(0,0,1.2),260*k,(.95,.97,1),1.2);luce('d',(-3,2.5,1.5),(0,0,1),120*k,(1,1,1),1.5)
    w=bpy.data.worlds.new('m');bpy.context.scene.world=w;w.use_nodes=True;w.node_tree.nodes['Background'].inputs[0].default_value=(.10,.105,.115,1);w.node_tree.nodes['Background'].inputs[1].default_value=1.
def camera(pos,mira,mm=70):
    s=bpy.context.scene;c=bpy.data.objects.get('camera')
    if not c:c=bpy.data.objects.new('camera',bpy.data.cameras.new('camera'));s.collection.objects.link(c);s.camera=c
    c.data.lens=mm;c.data.sensor_width=36;c.data.sensor_fit='VERTICAL' if False else 'AUTO';c.location=pos;bpy.context.view_layer.update();guarda(c,mira);return c
def foto(f,w=640,h=960,camp=32,esp=0.,filtro='AgX'):
    s=bpy.context.scene;s.render.resolution_x=w;s.render.resolution_y=h;s.render.resolution_percentage=100;s.cycles.samples=camp;s.cycles.use_denoising=True;s.cycles.denoiser='OPENIMAGEDENOISE';s.cycles.use_adaptive_sampling=True;s.cycles.adaptive_threshold=.03;s.cycles.max_bounces=4;s.cycles.diffuse_bounces=2;s.cycles.glossy_bounces=2;s.cycles.transparent_max_bounces=12
    s.view_settings.view_transform=filtro;s.view_settings.exposure=esp;s.render.image_settings.file_format='PNG';s.render.filepath=f;bpy.ops.render.render(write_still=True)
VISTE={ # nome: posizione camera (Blender), mira, mm, larghezza, altezza
 'fronte':((0,-6.2,1.25),(0,0,.99),95,540,960),'trequarti':((-3.4,-5.1,1.45),(0,0,.99),95,540,960),'spalle':((1.6,5.9,1.5),(0,0,.99),95,540,960),'lato':((6.2,-.3,1.25),(0,0,.99),95,540,960),
 'busto':((-.75,-3.1,1.6),(0,0,1.42),85,720,900),'viso':((-.42,-1.6,1.76),(0,-.02,1.73),85,720,900),'nuca':((.75,1.7,1.78),(0,0,1.66),75,720,900)}
def viste(nomi,cart,pre='',camp=32,scala=1.,**k):
    from PIL import Image
def scatta(nomi,cart,pre='',camp=32,scala=1.,esp=0.):
    for n in nomi:
        p,m,mm,w,h=VISTE[n];camera(p,m,mm);foto(f'{cart}/{pre}{n}.png',int(w*scala),int(h*scala),camp,esp)
