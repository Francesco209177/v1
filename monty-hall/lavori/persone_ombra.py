"""Occlusione ambientale del conduttore in posa di riposo, cotta con Cycles nel foglio di ogni materiale.
Uso: blender -b -P persone_ombra.py -- [materiale ...]   legge cache/finale.npz, scrive cache/trame/<materiale>_ao.png"""
import sys,os,time
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from persone_bl import *
LAV=os.environ.get('PERSONE','/tmp/claude-0/s/348297197493/scratchpad/lavoro/persone');CA=LAV+'/cache'
LATI=dict(frac=1024,raso=512,camicia=1024,guanti=512,maschera=768,cilindro=512,pelle=512,capelli=256,benda=512,scarpe=512)
solo=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [];z=np.load(CA+'/finale.npz',allow_pickle=False);nomi=[str(x) for x in z['nomi']];s=vuoto();O={}
s.cycles.samples=48;s.cycles.use_denoising=False;w=bpy.data.worlds.new('w');s.world=w;w.light_settings.distance=.22
for n in nomi:
    V,F,UC=z[n+'_V'],z[n+'_F'],z[n+'_UC'];m=bpy.data.materials.new(n);m.use_nodes=True;o=maglia(n,V,F,UC.reshape(-1,2),np.arange(len(F)*4).reshape(-1,4),m);O[n]=o
# il palco sotto i piedi
maglia('palco',np.array([[-3,0,-3],[3,0,-3],[3,0,3],[-3,0,3.]]),np.array([[3,2,1,0]]))
for n in nomi:
    if n not in LATI or (solo and n not in solo):continue
    t=time.time();l=LATI[n];im=bpy.data.images.new(n,l,l,float_buffer=False);im.colorspace_settings.name='Non-Color';nt=O[n].active_material.node_tree;q=nt.nodes.new('ShaderNodeTexImage');q.image=im;nt.nodes.active=q
    # la benda fa ombra solo a se stessa: nel sito si accende e si spegne
    O['benda'].hide_render=n!='benda';bpy.ops.object.select_all(action='DESELECT');O[n].select_set(True);bpy.context.view_layer.objects.active=O[n];s.render.bake.margin=6;s.render.bake.use_clear=True;bpy.ops.object.bake(type='AO');im.filepath_raw=CA+f'/trame/{n}_ao.png';im.file_format='PNG';im.save();a=np.array(im.pixels[:]).reshape(l,l,4)[...,0];print(n,l,'media',a[a>0].mean().round(3),round(time.time()-t),'s',flush=True)
