# Capra, prima parte: dalla forma a una mezza maglia pulita con coordinate UV (Blender 4.5).
# Comando: blender -b --factory-startup -P premi_maglia.py -- CARTELLA_DI_LAVORO
import bpy, bmesh, sys, os, time, heapq, numpy as np
QUI = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, QUI)
import premi_forma as PF
LAV = sys.argv[sys.argv.index('--') + 1].rstrip('/') + '/' if '--' in sys.argv else './'
TT = PF.testa_mondo; MT = PF.mondo_testa

# ---------- spazio deformato: testa x2,4, occhio e naso ancora di piu', stinchi x1,55 ----------
B0 = np.array([0, -.30, .66]); DIR = np.array([0, -.6, .8])
_t = np.linspace(0, 1.2, 2401); _x = np.clip((_t - .04) / .24, 0, 1); _s = 1 + 1.4 * (_x * _x * (3 - 2 * _x))
_q = np.r_[0, np.cumsum((_s[1:] + _s[:-1]) / 2 * np.diff(_t))]
LENTI = [(TT(np.array([0, -212., 34.])), .50, .036)]     # centro, scala, raggio
def _zampa(z): x = np.clip((.35 - z) / .09, 0, 1); return 1 + .55 * x * x * (3 - 2 * x)
def _asse(p): return np.stack([np.where(p[:, 0] < 0, -.083, .083), np.where(p[:, 1] < .06, -.240, .356)], 1)
def U(q):
    """dallo spazio deformato a quello vero"""
    q = np.array(q, float); p = q.copy(); t = (q - B0) @ DIR; m = t > 0
    tp = np.interp(t[m], _q, _t); s = np.interp(tp, _t, _s); r = q[m] - B0 - np.outer(t[m], DIR); p[m] = B0 + np.outer(tp, DIR) + r / s[:, None]
    for c, a, R in LENTI:
        for sg in ((1, -1) if c[0] > 1e-6 else (1,)):
            E = c * np.array([sg, 1, 1]); v = p - E; r = np.linalg.norm(v, axis=1); k = r < R; p[k] = E + v[k] * (a + (1 - a) * (r[k] / R))[:, None]
    m = q[:, 2] < .35; A = _asse(q[m]); p[m, :2] = A + (q[m, :2] - A) / _zampa(q[m, 2])[:, None]; return p
def W(p):
    p = np.array(p, float); q = p.copy(); t = (p - B0) @ DIR; m = t > 0; r = p[m] - B0 - np.outer(t[m], DIR)
    q[m] = B0 + np.outer(np.interp(t[m], _t, _q), DIR) + r * np.interp(t[m], _t, _s)[:, None]; return q

def pezzo_grande(bm):
    vis, pz = set(), []
    for v in bm.verts:
        if v in vis: continue
        st, c = [v], []; vis.add(v)
        while st:
            x = st.pop(); c.append(x)
            for e in x.link_edges:
                y = e.other_vert(x)
                if y not in vis: vis.add(y); st.append(y)
        pz.append(c)
    pz.sort(key=len); bmesh.ops.delete(bm, geom=[v for c in pz[:-1] for v in c], context='VERTS')

def rifai(f, facce, h=.0055):
    """campo nello spazio deformato -> quadrati uniformi li', adattati qui"""
    c = np.array([[x, y, z] for x in (-.08, .08) for y in (-.73, -.45) for z in (.78, 1.05)]); wc = W(c); nx = int(np.ceil(.31 / h))
    lo = np.array([-nx * h + h / 2, wc[:, 1].min() - .02, -.02]); hi = np.array([nx * h, .48, wc[:, 2].max() + .02])
    A, o = PF.griglia(f, lo, hi, h, 3, extra=lambda q: f.val(U(q))); V, T, Q = PF.maglia(A, o, h)
    me = bpy.data.meshes.new('q'); me.from_pydata((V * 100).tolist(), [], [list(map(int, x)) for x in T] + [list(map(int, x)) for x in Q])
    ob = bpy.data.objects.new('q', me); bpy.context.scene.collection.objects.link(ob)
    bm = bmesh.new(); bm.from_mesh(me); pezzo_grande(bm); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    bpy.context.view_layer.objects.active = ob; ob.select_set(True); me.use_mirror_x = True
    print(bpy.ops.object.quadriflow_remesh(use_mesh_symmetry=True, use_preserve_sharp=False, use_preserve_boundary=False, smooth_normals=False, mode='FACES', target_faces=facce, seed=1))
    return ob

def dijkstra(bm, partenze, arrivi, costo):
    d = {v: 0. for v in partenze}; pr = {}; h = [(0., v.index, v) for v in partenze]; arr = set(arrivi)
    while h:
        c, _, v = heapq.heappop(h)
        if c > d.get(v, 1e9): continue
        if v in arr:
            r = []
            while v in pr: e, u = pr[v]; r.append(e); v = u
            return r
        for e in v.link_edges:
            u = e.other_vert(v); n = c + costo(e)
            if n < d.get(u, 1e9): d[u] = n; pr[u] = (e, v); heapq.heappush(h, (n, u.index, u))
    return []

def main():
    t0 = time.time(); os.makedirs(LAV, exist_ok=True); bpy.ops.wm.read_factory_settings(use_empty=True); f = PF.capra(False)
    ob = rifai(f, 8000); me = ob.data; print('rifatta', len(me.polygons), round(time.time() - t0, 1))
    bm = bmesh.new(); bm.from_mesh(me)
    for v in bm.verts: v.co *= .01
    # tieni la meta' destra, bordo esattamente su x=0
    bmesh.ops.delete(bm, geom=[g for g in bm.faces if g.calc_center_median().x < 0], context='FACES')
    for v in bm.verts:
        if v.is_boundary or v.co.x < 1e-4: v.co.x = 0
    q = np.array([v.co for v in bm.verts]); mezzo = np.array([v.is_boundary for v in bm.verts]); p = U(q); p[mezzo, 0] = 0
    p = f.posa(p, 5); p[mezzo, 0] = 0
    # rilassa un poco sulla superficie (i quadrati piu' regolari si deformano meglio), poi riappoggia
    vic = [[e.other_vert(v).index for e in v.link_edges] for v in bm.verts]; testa_ = MT(p)
    fermi = mezzo
    for _ in range(3):
        m = np.array([p[n].mean(0) for n in vic]); p[~fermi] += .35 * (m - p)[~fermi]
        a = p[mezzo].copy(); p = f.posa(p, 2); p[mezzo] = a; p[mezzo] = f.posa(p[mezzo], 1); p[mezzo, 0] = 0
    lq = bm.verts.layers.float_vector.new('q')
    for v, a, b in zip(bm.verts, p, q): v[lq] = b; v.co = a
    pezzo_grande(bm); bm.normal_update(); print('mezza maglia', len(bm.verts), len(bm.faces))
    # ---- regioni per il taglio delle UV: 0 fianco, 1 zampa davanti, 2 zampa dietro, 3 interno bocca
    lr = bm.faces.layers.int.new('regione'); FC = np.array([g.calc_center_median() for g in bm.faces]); tt = MT(FC); mm = PF.ruota_mand(tt, -PF.APRE)
    cav = np.minimum(np.abs(PF.ellisse((0, -160, 5), (15.5, 40, 9))[0](tt.astype(np.float32))), np.abs(PF.ellisse((0, -156, 1), (13.5, 36, 9))[0](mm.astype(np.float32))))
    for g, c, k, t_ in zip(bm.faces, FC, cav, tt):
        z = 0
        if c[2] < .405 and np.hypot(c[0] - .093, c[1] + .228) < .062: z = 1
        elif c[2] < .402 and c[1] > .15 and c[0] > .035: z = 2
        elif k < 1.6 and t_[1] < -118: z = 3
        g[lr] = z
    # ripulisci isole di una o due facce
    for _ in range(4):
        for g in bm.faces:
            v = [h[lr] for e in g.edges for h in e.link_faces if h is not g]
            if v and max(set(v), key=v.count) != g[lr] and v.count(max(set(v), key=v.count)) >= 3: g[lr] = max(set(v), key=v.count)
    for e in bm.edges: e.seam = len(e.link_faces) == 2 and e.link_faces[0][lr] != e.link_faces[1][lr]
    for z in (1, 2):                                       # taglio lungo l'interno della zampa, dall'anello al piede
        fz = [g for g in bm.faces if g[lr] == z]; vz = {v for g in fz for v in g.verts}; anello = {v for e in bm.edges if e.seam and any(g[lr] == z for g in e.link_faces) for v in e.verts}
        fondo = [min(vz, key=lambda v: v.co.z)]
        cx = .082
        def costo(e, vz=vz):
            if e.verts[0] not in vz or e.verts[1] not in vz: return 1e6
            m = (e.verts[0].co + e.verts[1].co) * .5; return e.calc_length() * (1 + 40 * max(0, (m.x - cx + .010) / .02) ** 2)
        for e in dijkstra(bm, list(anello), fondo, costo): e.seam = True
    bm.to_mesh(me); bm.free(); ob.name = 'mezza'
    # ---- UV nello spazio deformato: densita' che cresce verso la testa senza salti
    v = np.empty(len(me.vertices) * 3); me.vertices.foreach_get('co', v); q = np.empty(len(me.vertices) * 3); me.attributes['q'].data.foreach_get('vector', q)
    me.vertices.foreach_set('co', q); me.uv_layers.new(name='UVMap'); me.update()
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.unwrap(method='ANGLE_BASED', fill_holes=False, margin=.002); bpy.ops.uv.unwrap(method='MINIMUM_STRETCH', fill_holes=False, iterations=60, margin=.002)
    bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode='OBJECT')
    me.vertices.foreach_set('co', v); me.update(); me.shade_smooth()
    uv = np.empty(len(me.loops) * 2); me.uv_layers[0].data.foreach_get('uv', uv); reg = np.empty(len(me.polygons), int); me.attributes['regione'].data.foreach_get('value', reg)
    F = np.full((len(me.polygons), 6), -1); L = np.full((len(me.polygons), 6), -1)
    for p in me.polygons: F[p.index, :len(p.vertices)] = list(p.vertices); L[p.index, :len(p.vertices)] = list(p.loop_indices)
    np.savez(LAV + 'mezza.npz', V=v.reshape(-1, 3), F=F, L=L, uv=uv.reshape(-1, 2), regione=reg)
    bpy.ops.wm.save_as_mainfile(filepath=LAV + 'mezza.blend'); print('fatto', round(time.time() - t0, 1))
if __name__ == '__main__': main()
