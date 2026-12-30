# Ritratti per i cento palchi e i testi: capra (luce fredda) e auto (luce calda), Cycles, fondo trasparente.
# Comando: blender -b --factory-startup -t 2 -P premi_icone.py -- LAVORO/capra LAVORO/auto USCITA.webp [capra|auto|tutto] [campioni] [lato]
import bpy, sys, os, math, numpy as np
from mathutils import Vector
a = sys.argv[sys.argv.index('--') + 1:]; LC, LA, OUT = a[0].rstrip('/') + '/', a[1].rstrip('/') + '/', a[2]; cosa = a[3] if len(a) > 3 else 'tutto'; CAMP = int(a[4]) if len(a) > 4 else 64; LATO = int(a[5]) if len(a) > 5 else 512
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
def scena(S):
    S.render.engine = 'CYCLES'; S.cycles.samples = CAMP; S.cycles.use_denoising = True; S.cycles.use_adaptive_sampling = True; S.render.film_transparent = True; S.render.threads_mode = 'FIXED'; S.render.threads = 2; S.render.resolution_x = S.render.resolution_y = LATO; S.render.resolution_percentage = 100; S.view_settings.view_transform = 'AgX'; S.view_settings.look = 'AgX - Medium High Contrast'; S.render.image_settings.file_format = 'PNG'; S.render.image_settings.color_mode = 'RGBA'; S.cycles.max_bounces = 6; S.cycles.transparent_max_bounces = 128
    w = bpy.data.worlds.new('w'); S.world = w; w.use_nodes = True; return w.node_tree.nodes['Background']
def luce(S, pos, mira, w, col, lato=1.):
    l = bpy.data.lights.new('l', 'AREA'); l.energy = w; l.color = col; l.size = lato; o = bpy.data.objects.new('l', l); o.location = pos; o.rotation_euler = (Vector(mira) - Vector(pos)).to_track_quat('-Z', 'Y').to_euler(); S.collection.objects.link(o)
def camera(S, pos, mira, mm):
    c = bpy.data.cameras.new('c'); c.lens = mm; o = bpy.data.objects.new('c', c); o.location = pos; o.rotation_euler = (Vector(mira) - Vector(pos)).to_track_quat('-Z', 'Y').to_euler(); S.collection.objects.link(o); S.camera = o; c.clip_start = .02
def pelliccia(S, ob, n, semi=3):
    """capelli veri di Cycles sulla posa corrente, con la lunghezza e il verso dei gusci"""
    dg = bpy.context.evaluated_depsgraph_get(); e = ob.evaluated_get(dg); me = e.to_mesh(); me.calc_loop_triangles(); V = np.empty(len(me.vertices) * 3); me.vertices.foreach_get('co', V); V = V.reshape(-1, 3); N = np.empty(len(me.vertices) * 3); me.vertices.foreach_get('normal', N); N = N.reshape(-1, 3); T = np.empty(len(me.loop_triangles) * 3, int); me.loop_triangles.foreach_get('vertices', T); T = T.reshape(-1, 3); TL = np.empty(len(me.loop_triangles) * 3, int); me.loop_triangles.foreach_get('loops', TL); TL = TL.reshape(-1, 3)
    uv = np.empty(len(me.loops) * 2); me.uv_layers[0].data.foreach_get('uv', uv); uv = uv.reshape(-1, 2); src = ob.data; L = np.empty(len(V)); src.attributes['_PELO'].data.foreach_get('value', L); D = np.empty(len(V) * 3); src.attributes['_VERSO'].data.foreach_get('vector', D); D = D.reshape(-1, 3); D = np.stack([D[:, 0], -D[:, 2], D[:, 1]], 1); R0 = np.empty(len(V) * 3); src.vertices.foreach_get('co', R0); R0 = R0.reshape(-1, 3); Nr = np.empty(len(V) * 3); src.vertices.foreach_get('normal', Nr); Nr = Nr.reshape(-1, 3)
    # verso nella posa: stessa rotazione della normale (approssimata per triangolo)
    def base(P, T): u = P[T[:, 1]] - P[T[:, 0]]; v = P[T[:, 2]] - P[T[:, 0]]; w = np.cross(u, v); u /= np.linalg.norm(u, axis=1, keepdims=True) + 1e-12; w /= np.linalg.norm(w, axis=1, keepdims=True) + 1e-12; return np.stack([u, np.cross(w, u), w], 2)
    Rt = base(V, T) @ np.transpose(base(R0, T), (0, 2, 1)); A = np.linalg.norm(np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]]), axis=1) / 2; Lt = L[T].mean(1); rg = np.random.default_rng(semi); p = A * (Lt > .0012) * (.6 + .012 / np.maximum(Lt, .004)); t = rg.choice(len(T), n, p=p / p.sum()); b = rg.dirichlet((1, 1, 1), n); P0 = (V[T[t]] * b[..., None]).sum(1); n0 = (N[T[t]] * b[..., None]).sum(1); l = (L[T[t]] * b).sum(1); d = (D[T[t]] * b[..., None]).sum(1); d = np.einsum('nij,nj->ni', Rt[t], d); uvp = (uv[TL[t]] * b[..., None]).sum(1)
    im = bpy.data.images['capra_colore.png']; w, h = im.size; px = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(px); px = px.reshape(h, w, 4); C = px[np.clip((uvp[:, 1] * h).astype(int), 0, h - 1), np.clip((uvp[:, 0] * w).astype(int), 0, w - 1), :3]
    # ciuffi: i peli vicini convergono
    cella = np.floor(P0 / .011).astype(int); h_ = (cella @ np.array([73856093, 19349663, 83492791])) % 4096; tab = rg.normal(0, 1, (4096, 3)); cen = (cella + .5) * .011 + tab[h_] * .003; l = l * rg.uniform(.62, 1.12, n); K = 6; k = np.linspace(0, 1, K); X = np.empty((n, K, 3)); r = (rg.normal(0, .16, (n, 3)) + tab[h_] * .14) * np.clip(l / .012, .35, 1)[:, None]
    for i, s in enumerate(k): giu = np.array([0, 0, -1.]) * (.42 * s * s * np.clip((l - .018) / .027, 0, 1))[:, None]; X[:, i] = P0 + (n0 * (.66 * s - .24 * s * s) + d * (.30 * s + .46 * s * s) + r * s * .9 + giu) * l[:, None]; tira = (cen + (X[:, i] - P0) - X[:, i]); X[:, i] += (tira - (tira * n0).sum(1, keepdims=True) * n0) * (.45 * s)
    hc = bpy.data.hair_curves.new('pelliccia'); hc.add_curves([K] * n); hc.points.foreach_set('position', X.astype(np.float32).ravel()); rad = np.tile(.00033 * (1 - .82 * k ** 1.5), n); hc.points.foreach_set('radius', rad.astype(np.float32)); ca = hc.attributes.new('tinta', 'FLOAT_COLOR', 'CURVE'); lum = rg.uniform(.82, 1.12, n)[:, None]; ca.data.foreach_set('color', np.c_[np.clip(np.where(C <= .0031308, C, C) * 1.0 * lum, 0, 1), np.ones(n)].astype(np.float32).ravel())
    o = bpy.data.objects.new('pelliccia', hc); S.collection.objects.link(o); m = bpy.data.materials.new('pelliccia'); m.use_nodes = True; nt = m.node_tree; pr = nt.nodes['Principled BSDF']; at = nt.nodes.new('ShaderNodeAttribute'); at.attribute_name = 'tinta'; ga = nt.nodes.new('ShaderNodeGamma'); ga.inputs[1].default_value = 1.; nt.links.new(at.outputs['Color'], ga.inputs[0]); nt.links.new(ga.outputs[0], pr.inputs['Base Color']); pr.inputs['Roughness'].default_value = .62; pr.inputs['Specular IOR Level'].default_value = .35
    tr = nt.nodes.new('ShaderNodeBsdfTranslucent'); mx = nt.nodes.new('ShaderNodeMixShader'); mx.inputs[0].default_value = .30; nt.links.new(ga.outputs[0], tr.inputs[0]); nt.links.new(pr.outputs[0], mx.inputs[1]); nt.links.new(tr.outputs[0], mx.inputs[2]); nt.links.new(mx.outputs[0], nt.nodes['Material Output'].inputs[0]); hc.materials.append(m); e.to_mesh_clear(); return o
def capra(uscita, vista=None, n=260000, t=1.6, traccia='fermo'):
    bpy.ops.wm.open_mainfile(filepath=LC + 'capra.blend'); S = bpy.context.scene; arm = bpy.data.objects['capra']
    ad = arm.animation_data
    for k in ad.nla_tracks: k.mute = True
    ad.action = bpy.data.actions[traccia]                      # l'azione diretta aggiorna la posa anche senza interfaccia
    if ad.action_slot is None: ad.action_slot = ad.action.slots[0]
    arm.update_tag(); S.frame_set(0); S.frame_set(int(t * 30)); bpy.context.view_layer.update(); bpy.context.evaluated_depsgraph_get().update(); pelliccia(S, bpy.data.objects['capra_pelle'], n)
    for nome in ('capra_pelo', 'capra_ciocche', 'capra_bocca'):
        m = bpy.data.materials[nome]; nt = m.node_tree; b = nt.nodes['Principled BSDF']; v = nt.nodes.new('ShaderNodeVertexColor'); v.layer_name = 'Col'
        if nome == 'capra_bocca': nt.links.new(v.outputs[0], b.inputs['Base Color'])
        else: l = b.inputs['Base Color'].links[0].from_socket; x = nt.nodes.new('ShaderNodeMix'); x.data_type = 'RGBA'; x.blend_type = 'MULTIPLY'; x.inputs[0].default_value = 1; nt.links.new(l, x.inputs[6]); nt.links.new(v.outputs[0], x.inputs[7]); nt.links.new(x.outputs[2], b.inputs['Base Color'])
    bg = scena(S); bg.inputs[0].default_value = (.10, .16, .28, 1); bg.inputs[1].default_value = .35
    if vista is None: vista = ((1.02, -2.02, 1.10), (.015, -.43, .895), 112)
    luce(S, (-.9, -2.6, 2.5), (0, -.5, .85), 62, (.78, .88, 1.), .7); luce(S, (1.9, .9, 2.0), (0, -.3, .85), 95, (.55, .74, 1.), .6); luce(S, (-1.8, .8, 1.5), (0, -.3, .8), 50, (.60, .76, 1.), .6); luce(S, (2.4, -2.4, .7), (0, -.4, .8), 11, (1, .93, .84), 1.2)
    camera(S, *vista); S.view_settings.exposure = .4; S.render.filepath = uscita; bpy.ops.render.render(write_still=True)
def auto(uscita, vista=None):
    bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=LA + 'auto_grezza.glb'); S = bpy.context.scene; bg = scena(S); nt = S.world.node_tree
    hdr = LA + '../scaricati/theater_01_1k.hdr'
    if os.path.exists(hdr): e = nt.nodes.new('ShaderNodeTexEnvironment'); e.image = bpy.data.images.load(hdr); nt.links.new(e.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = .55; luce(S, (3.2, -4.6, 3.6), (0, -.6, .5), 620, (1, .82, .60), 1.6); luce(S, (-4.2, -2.4, 2.4), (0, -.8, .5), 260, (1, .88, .72), 2.2); luce(S, (-1.5, 4.5, 3.4), (0, 0, .7), 520, (1, .72, .46), 1.5); luce(S, (0, -.5, 5.0), (0, -.3, .6), 260, (1, .9, .76), 3.)
    camera(S, *(vista or ((4.6, -7.0, 1.75), (-.07, -.16, .50), 70))); S.render.filepath = uscita; bpy.ops.render.render(write_still=True)
if __name__ == '__main__':
    if cosa in ('capra', 'tutto'): capra(LC + 'icona_capra.png')
    if cosa in ('auto', 'tutto'): auto(LA + 'icona_auto.png')
