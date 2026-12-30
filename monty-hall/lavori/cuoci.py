"""Blender: legge un .npz fatto dal kit, fa anteprime oppure cuoce la mappa di luce.

blender -b -t N -P lavori/cuoci.py -- FILE.npz foto USCITA.png "x,y,z" "x,y,z" fov [set,set] [campioni] [LARGO ALTO]
blender -b -t N -P lavori/cuoci.py -- FILE.npz luce USCITA.npy LATO campioni set
blender -b -t N -P lavori/cuoci.py -- FILE.npz giro USCITA.npy "x,y,z" set[,set] campioni        (panorama 512x256 per i riflessi)
blender -b -P lavori/cuoci.py -- INGRESSO.npy pulisci USCITA.npy                                  (toglie la grana)
"""
import glob
import json
import os
import sys
import time

import bpy
import numpy as np

a = sys.argv[sys.argv.index('--') + 1:]


def pulisci(x):
    """toglie la grana con il filtro di Blender (Open Image Denoise)"""
    h, w = x.shape[:2]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    im = bpy.data.images.new('x', w, h, alpha=False, float_buffer=True)
    im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(np.dstack([x, np.ones((h, w))]).astype(np.float32).ravel())
    im.update()
    s.render.resolution_x, s.render.resolution_y = w, h
    s.view_layers[0].use = False
    c = bpy.data.objects.new('c', bpy.data.cameras.new('c'))
    s.collection.objects.link(c)
    s.camera = c
    s.use_nodes = True
    t = s.node_tree
    t.nodes.clear()
    i, d, o = t.nodes.new('CompositorNodeImage'), t.nodes.new('CompositorNodeDenoise'), t.nodes.new('CompositorNodeOutputFile')
    i.image = im
    d.use_hdr = True
    f = '/tmp/pulisci_%d_' % os.getpid()
    o.base_path, o.file_slots[0].path = '/tmp', os.path.basename(f)
    o.format.file_format, o.format.color_depth, o.format.color_mode = 'OPEN_EXR', '32', 'RGB'
    t.links.new(i.outputs[0], d.inputs[0])
    t.links.new(d.outputs[0], o.inputs[0])
    bpy.ops.render.render()
    f = glob.glob(f + '*')[0]
    r = bpy.data.images.load(f)
    y = np.empty(w * h * 4, np.float32)
    r.pixels.foreach_get(y)
    os.remove(f)
    return y.reshape(h, w, -1)[..., :3]


if a[1] == 'pulisci':
    np.save(a[2], pulisci(np.load(a[0])))
    print('FATTO pulisci', a[2])
    sys.exit()
D = np.load(a[0], allow_pickle=False)
modo, out = a[1], a[2]
B = lambda p: (p[0], -p[2], p[1])

# colore medio e ruvidita' di ogni materiale: servono al rimbalzo della luce e alle anteprime
MAT = dict(
    ottone=(.62, .42, .18, .3, 1), ottone_scuro=(.25, .16, .07, .4, 1), oro=(.66, .43, .16, .38, 1), lacca_nera=(.02, .017, .02, .15, 0), lacca_rossa=(.16, .012, .016, .15, 0),
    noce=(.13, .055, .025, .3, 0), velluto_rosso=(.20, .008, .014, .9, 0), velluto_nero=(.012, .01, .012, .95, 0), marmo_nero=(.03, .028, .03, .15, 0), marmo_chiaro=(.55, .48, .40, .3, 0),
    stucco=(.52, .44, .33, .7, 0), moquette=(.13, .008, .012, .95, 0), legno_palco=(.10, .055, .03, .4, 0), ferro=(.05, .05, .055, .5, 1), vetro=(.6, .65, .65, .05, 0), specchio=(.8, .8, .8, .02, 1), carta=(.7, .62, .5, .8, 0),
    damasco=(.17, .010, .014, .75, 0), parapetto=(.56, .42, .24, .5, 0), cornicione=(.60, .40, .16, .4, 1), fregio=(.55, .40, .20, .45, 0), affresco=(.45, .38, .32, .7, 0),
    buio=(.004, .004, .005, 1, 0), quadrante=(.5, .44, .34, .5, 0),
)
LUCE = dict(luce_calda=(1, .62, .30, 14), luce_blu=(.2, .42, 1, 10), luce_ambra=(1, .55, .12, 10), luce_rossa=(1, .06, .04, 10))

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.use_denoising = True
sc.cycles.max_bounces = 6
sc.cycles.diffuse_bounces = 5
sc.cycles.glossy_bounces = 3
sc.cycles.caustics_reflective = sc.cycles.caustics_refractive = False
sc.cycles.sample_clamp_indirect = 8
sc.view_settings.view_transform = 'AgX'
w = bpy.data.worlds.new('m')
sc.world = w
w.use_nodes = True
extra = json.loads(str(D['extra']))
w.node_tree.nodes['Background'].inputs[0].default_value = (*extra.get('cielo', [0, 0, 0]), 1)

F, M = D['F'], D['M']
me = bpy.data.meshes.new('insieme')
me.vertices.add(len(D['P']))
me.vertices.foreach_set('co', np.stack([D['P'][:, 0], -D['P'][:, 2], D['P'][:, 1]], 1).ravel())
me.loops.add(len(F) * 3)
me.loops.foreach_set('vertex_index', F.ravel())
me.polygons.add(len(F))
me.polygons.foreach_set('loop_start', np.arange(len(F)) * 3)
me.polygons.foreach_set('material_index', M)
me.polygons.foreach_set('use_smooth', np.ones(len(F), bool))
for nome, k in (('UVMap', 'U'), ('Luce', 'UL')):
    uv = me.uv_layers.new(name=nome)
    uv.data.foreach_set('uv', D[k][F.ravel()].ravel())
me.uv_layers.active = me.uv_layers['Luce']
me.update()
me.validate(clean_customdata=False)
N = np.stack([D['N'][:, 0], -D['N'][:, 2], D['N'][:, 1]], 1)
me.normals_split_custom_set(N[F.ravel()])
ob = bpy.data.objects.new('insieme', me)
sc.collection.objects.link(ob)
sets = (a[6] if modo == 'foto' and len(a) > 6 else a[5] if modo == 'luce' else a[4] if modo == 'giro' else '').split(',')
emett = extra.get('emette', {})
for n in D['mats']:
    n = str(n)
    m = bpy.data.materials.new(n)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    if n in LUCE:
        r, g, bl, e = LUCE[n]
        b.inputs['Base Color'].default_value = (0, 0, 0, 1)
        b.inputs['Emission Color'].default_value = (r, g, bl, 1)
        b.inputs['Emission Strength'].default_value = e if modo != 'luce' or emett.get(n, sets[0]) in sets else 0
    else:
        r, g, bl, ru, me_ = MAT.get(n, (.5, .5, .5, .6, 0))
        b.inputs['Base Color'].default_value = (r, g, bl, 1)
        b.inputs['Roughness'].default_value = ru
        # nella cottura tutto e' opaco: ai riflessi pensa il sito
        b.inputs['Metallic'].default_value = 0 if modo == 'luce' else me_
        if modo == 'luce':
            b.inputs['Specular IOR Level'].default_value = 0
    me.materials.append(m)

for l in json.loads(str(D['luci'])):
    if sets != [''] and l.get('set') not in sets:
        continue
    t = l['t']
    d = bpy.data.lights.new('l', dict(punto='POINT', sfera='POINT', area='AREA', faretto='SPOT', sole='SUN')[t])
    d.energy, d.color = l['e'], l['c']
    if t in ('punto', 'sfera', 'faretto'):
        d.shadow_soft_size = l['r']
    if t == 'faretto':
        d.spot_size, d.spot_blend = l['a'], l.get('b', .5)
    if t == 'area':
        d.shape = 'RECTANGLE'
        d.size, d.size_y = l['d']
    if t == 'sole':
        d.angle = l.get('r', .02)
    q = bpy.data.objects.new('l', d)
    q.location = B(l['p'])
    if 'v' in l:
        from mathutils import Matrix, Vector
        z = -Vector(B(l['v'])).normalized()
        x = Vector(B(l.get('u', [1, 0, 0]))).normalized()
        if abs(x.dot(z)) > .99:
            x = Vector((0, 1, 0))
        yv = z.cross(x).normalized()
        x = yv.cross(z).normalized()
        q.matrix_world = Matrix.Translation(q.location) @ Matrix((x, yv, z)).transposed().to_4x4()
    q.visible_camera = modo == 'giro'
    sc.collection.objects.link(q)

t0 = time.time()
if modo in ('foto', 'giro'):
    from mathutils import Vector
    c = bpy.data.cameras.new('c')
    co = bpy.data.objects.new('c', c)
    sc.collection.objects.link(co)
    sc.camera = co
    p = Vector(B([float(v) for v in a[3].split(',')]))
    co.location = p
    if modo == 'foto':
        co.rotation_euler = (Vector(B([float(v) for v in a[4].split(',')])) - p).to_track_quat('-Z', 'Y').to_euler()
        c.sensor_fit = 'VERTICAL'
        c.angle = np.radians(float(a[5]))
        sc.cycles.samples = int(a[7]) if len(a) > 7 else 48
        sc.render.resolution_x, sc.render.resolution_y = (int(a[8]), int(a[9])) if len(a) > 9 else (960, 540)
        sc.render.filepath = out
    else:
        c.type = 'PANO'
        c.panorama_type = 'EQUIRECTANGULAR'
        co.rotation_euler = (np.pi / 2, 0, 0)
        sc.cycles.samples = int(a[5])
        sc.render.resolution_x, sc.render.resolution_y = 512, 256
        sc.render.image_settings.file_format = 'OPEN_EXR'
        sc.render.image_settings.color_depth = '32'
        sc.render.filepath = out.replace('.npy', '.exr')
    bpy.ops.render.render(write_still=True)
    if modo == 'giro':
        im = bpy.data.images.load(sc.render.filepath)
        x = np.empty(len(im.pixels), np.float32)
        im.pixels.foreach_get(x)
        np.save(out, x.reshape(256, 512, -1)[::-1, :, :3])
else:
    lato, camp = int(a[3]), int(a[4])
    im = bpy.data.images.new('luce', lato, lato, alpha=False, float_buffer=True)
    im.colorspace_settings.name = 'Non-Color'
    for m in me.materials:
        n = m.node_tree.nodes.new('ShaderNodeTexImage')
        n.image = im
        m.node_tree.nodes.active = n
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    sc.cycles.samples = camp
    sc.render.bake.margin = 0
    sc.render.bake.use_clear = True
    # sotto le pezze resta zero: la maschera serve poi per allargare i bordi
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, margin=0)
    x = np.empty(lato * lato * 4, np.float32)
    im.pixels.foreach_get(x)
    np.save(out, x.reshape(lato, lato, 4)[..., :3])
print('FATTO', modo, out, round(time.time() - t0, 1), 's')
