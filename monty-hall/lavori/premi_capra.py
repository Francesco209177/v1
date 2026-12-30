# Capra, seconda parte: specchia, mette ossa e pesi, chiude la bocca, aggiunge ciocche e movimenti, esporta il GLB grezzo.
# Comando: blender -b --factory-startup -t 2 -P premi_capra.py -- CARTELLA_DI_LAVORO     (dopo premi_maglia.py e premi_pittura.py)
import bpy, sys, os, math, time, numpy as np
from mathutils import Matrix, Quaternion, Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import premi_forma as PF, premi_pezzi as PZ, premi_corpo as PC
LAV = sys.argv[sys.argv.index('--') + 1].rstrip('/') + '/'; TT, MT, n_, ss = PF.testa_mondo, PF.mondo_testa, PZ.n_, PC.ss; t0 = time.time(); FPS = 30
SP = np.array([-1., 1, 1])
bpy.ops.wm.read_factory_settings(use_empty=True); S = bpy.context.scene; S.render.fps = FPS

# ---------- specchio ----------
def specchia(P, centro=True):
    """meta' destra -> intera; i vertici con x=0 restano unici"""
    m = (np.abs(P.V[:, 0]) < 1e-7) & (P.d.get('orecchio', np.zeros(len(P.V))) < .5) if centro else np.zeros(len(P.V), bool); mp = np.arange(len(P.V)); k = np.nonzero(~m)[0]; mp = mp.copy(); mp[k] = len(P.V) + np.arange(len(k)); Q = PZ.Pezzo(np.r_[P.V, P.V[k] * SP], list(P.F) + [tuple(int(mp[i]) for i in f[::-1]) for f in P.F], list(P.UV) + [u[::-1] for u in P.UV])
    for n, v in P.d.items(): Q.d[n] = np.r_[v, v[k] * SP if n == 'verso' else v[k]]
    Q.lato = np.r_[np.where(m, 0, 1), -np.ones(len(k))]; Q.origine = np.r_[np.arange(len(P.V)), k]; return Q
P = PC.meta(LAV); wj = PC.peso_mandibola(P.V) * (1 - P.d['orecchio']); P.dato('w_mandibola', wj); P.V = PC.chiudi(P.V, wj); P.V[(np.abs(P.V[:, 0]) < 1e-7), 0] = 0; C = specchia(P); print('pelle', len(C.V), C.triangoli())

# ---------- scheletro ----------
Mc = lambda p: TT(np.array(p, float)); L_ = P.linea_ore; g = PF.SGUARDO
mezzo = [('radice', None, (0, 0, 0), (0, 0, .1)), ('bacino', 'radice', (0, .19, .655), (0, .32, .650)), ('lombi', 'radice', (0, .19, .655), (0, .02, .650)), ('torace', 'lombi', (0, .02, .650), (0, -.20, .640)), ('costato', 'torace', (0, -.08, .54), (0, .02, .54)),
    ('collo1', 'torace', (0, -.215, .600), None), ('collo2', 'collo1', None, None), ('collo3', 'collo2', None, None), ('testa', 'collo3', tuple(PF.NUCA + [0, -.004, .014]), tuple(Mc([0, -125, 60]))), ('mandibola', 'testa', tuple(Mc(PF.ATM)), tuple(Mc([0, -196, -4]))), ('barba', 'mandibola', tuple(Mc([0, -168, -22])), tuple(Mc([0, -158, -90]))),
    ('lingua1', 'mandibola', tuple(Mc([0, -112, -2])), tuple(Mc([0, -152, 0]))), ('lingua2', 'lingua1', tuple(Mc([0, -152, 0])), tuple(Mc([0, -196, 3]))), ('coda1', 'bacino', (0, .355, .670), (0, .405, .690)), ('coda2', 'coda1', (0, .405, .690), (0, .432, .765))]
c0, c3 = np.array([0, -.215, .600]), PF.NUCA + np.array([0, -.004, .014]); cc = [c0 + (c3 - c0) * k + np.array([0, .010, -.006]) * math.sin(math.pi * k) for k in (0, .36, .70, 1)]
for i in range(3): k = [m[0] for m in mezzo].index(f'collo{i + 1}'); mezzo[k] = (f'collo{i + 1}', mezzo[k][1], tuple(cc[i]), tuple(cc[i + 1]))
lato = [('orecchio1', 'testa', tuple(L_[0]), tuple(L_[6])), ('orecchio2', 'orecchio1', tuple(L_[6]), tuple(L_[-1])), ('palpebra_su', 'testa', tuple(Mc(PF.OCCHIO)), tuple(Mc(PF.OCCHIO + g * 22))), ('palpebra_giu', 'testa', tuple(Mc(PF.OCCHIO)), tuple(Mc(PF.OCCHIO + g * 22))), ('occhio', 'testa', tuple(Mc(PF.OCCHIO)), tuple(Mc(PF.OCCHIO + g * 26))),
    ('spalla', 'torace', (.045, -.190, .700), (.095, -.300, .505)), ('braccio', 'spalla', (.095, -.300, .505), (.100, -.207, .434)), ('avambraccio', 'braccio', (.100, -.207, .434), (.0845, -.245, .250)), ('stinco_a', 'avambraccio', (.0845, -.245, .250), (.082, -.238, .098)), ('piede_a', 'stinco_a', (.082, -.238, .098), (.081, -.285, .012)),
    ('coscia', 'bacino', (.078, .262, .600), (.110, .180, .450)), ('gamba', 'coscia', (.110, .180, .450), (.086, .362, .280)), ('stinco_p', 'gamba', (.086, .362, .280), (.0825, .347, .100)), ('piede_p', 'stinco_p', (.0825, .347, .100), (.0815, .300, .012))]
ossa = mezzo + [(n + s, (p + s if p in {q[0] for q in lato} else p), tuple(np.array(a) * (SP if s == '_s' else 1)), tuple(np.array(b) * (SP if s == '_s' else 1))) for s in ('_d', '_s') for n, p, a, b in lato]
ar = bpy.data.armatures.new('scheletro'); arm = bpy.data.objects.new('capra', ar); S.collection.objects.link(arm); bpy.context.view_layer.objects.active = arm; bpy.ops.object.mode_set(mode='EDIT')
for n, p, a, b in ossa: e = ar.edit_bones.new(n); e.head, e.tail = a, b; e.roll = 0; e.parent = ar.edit_bones[p] if p else None
bpy.ops.object.mode_set(mode='OBJECT'); AUTO = {'bacino', 'lombi', 'torace', 'collo1', 'collo2', 'collo3', 'testa', 'coda1', 'coda2'} | {n + s for n in ('spalla', 'braccio', 'avambraccio', 'stinco_a', 'piede_a', 'coscia', 'gamba', 'stinco_p', 'piede_p') for s in ('_d', '_s')}

# ---------- oggetti ----------
def oggetto(nome, Q, mat, pesi, col=None, norm=None):
    me = bpy.data.meshes.new(nome); me.from_pydata(Q.V.tolist(), [], Q.F); ob = bpy.data.objects.new(nome, me); S.collection.objects.link(ob)
    uv = me.uv_layers.new(name='UVMap'); uv.data.foreach_set('uv', np.array([c for f in Q.UV for c in f], np.float32).ravel()); me.shade_smooth(); me.materials.append(mat)
    c = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT'); c.data.foreach_set('color', np.c_[np.ones((len(Q.V), 3)) if col is None else col, np.ones(len(Q.V))].astype(np.float32).ravel()); me.color_attributes.active_color = c; me.color_attributes.render_color_index = 0
    if norm is not None: me.normals_split_custom_set_from_vertices(norm.tolist())
    for b, w in pesi.items():
        v = ob.vertex_groups.new(name=b); w = np.asarray(w, float)
        for i in np.nonzero(w > 1e-3)[0]: v.add([int(i)], float(w[i]), 'REPLACE')
    ob.parent = arm; mo = ob.modifiers.new('Armature', 'ARMATURE'); mo.object = arm; return ob
def materiale(nome, colore=None, normali=None, orm=None, f=None, **k):
    m = bpy.data.materials.new(nome); m.use_nodes = True; nt = m.node_tree; b = nt.nodes['Principled BSDF']; b.inputs['Metallic'].default_value = 0; b.inputs['Roughness'].default_value = k.get('ruv', .6); b.inputs['Base Color'].default_value = (*k.get('tinta', (1, 1, 1)), 1)
    def im(n, dati): t = nt.nodes.new('ShaderNodeTexImage'); t.image = bpy.data.images.load(LAV + n, check_existing=True); t.image.colorspace_settings.name = 'Non-Color' if dati else 'sRGB'; return t
    if colore: t = im(colore, False); nt.links.new(t.outputs[0], b.inputs['Base Color']); k.get('alfa') and nt.links.new(t.outputs[1], b.inputs['Alpha'])
    if normali: t = im(normali, True); q = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(t.outputs[0], q.inputs['Color']); nt.links.new(q.outputs[0], b.inputs['Normal']); q.inputs[0].default_value = k.get('forza', 1.)
    if orm: t = im(orm, True); s = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(t.outputs[0], s.inputs[0]); nt.links.new(s.outputs['Green'], b.inputs['Roughness'])
    if k.get('lucido'): b.inputs['Coat Weight'].default_value = 1; b.inputs['Coat Roughness'].default_value = .02
    m.use_backface_culling = not k.get('doppia', False); return m
MP = materiale('capra_pelo', 'capra_colore.png', 'capra_normali.png', 'capra_orm.png'); MC = materiale('capra_corno', 'corno_colore.png', 'corno_normali.png', 'corno_orm.png'); MO = materiale('capra_occhio', 'occhio_colore.png', 'occhio_normali.png', ruv=.35, lucido=True); MB = materiale('capra_bocca', ruv=.32); MK = materiale('capra_ciocche', 'ciocche.png', ruv=.78, alfa=True, doppia=True)

# pesi automatici per il corpo, poi a mano testa, mandibola, palpebre, orecchie, respiro
nc = C.d['orecchio'] < .5; T = MT(C.V * np.where(C.V[:, :1] < 0, SP, 1.)); x, y, z = C.V.T
tmp = bpy.data.meshes.new('tmp'); idx = np.nonzero(nc)[0]; inv = -np.ones(len(C.V), int); inv[idx] = np.arange(len(idx)); tmp.from_pydata(C.V[idx].tolist(), [], [tuple(int(inv[i]) for i in f) for f in C.F if nc[f[0]]]); to = bpy.data.objects.new('tmp', tmp); S.collection.objects.link(to)
for b in ar.bones: b.use_deform = b.name in AUTO
bpy.ops.object.select_all(action='DESELECT'); to.select_set(True); arm.select_set(True); bpy.context.view_layer.objects.active = arm; bpy.ops.object.parent_set(type='ARMATURE_AUTO'); G = {v.index: v.name for v in to.vertex_groups}; Wt = {n: np.zeros(len(C.V)) for n in AUTO}
for v in tmp.vertices:
    for q in v.groups: Wt[G[q.group]][idx[v.index]] = q.weight
for b in ar.bones: b.use_deform = b.name != 'radice'
bpy.data.objects.remove(to); tot = sum(Wt.values()); vuoti = (tot < .2) & nc; print('pesi automatici, vertici scoperti:', int(vuoti.sum()))
su_t = ss(-T[:, 1], 2, 34) * ss(T[:, 2] + .55 * -T[:, 1], -52, -12)                        # tutto cio' che e' davanti alla nuca segue la testa
for n in Wt: Wt[n] = Wt[n] / np.maximum(tot, 1e-6); Wt[n] *= 1 - su_t
Wt['testa'] += su_t; Wt['testa'][vuoti] = 1
W = dict(Wt); wj = C.d['w_mandibola']; tst = W['testa'].copy(); W['mandibola'] = tst * wj; W['testa'] = tst * (1 - wj); pu, pg = C.d['w_pal_su'], C.d['w_pal_giu']
for s, seg in (('_d', 1), ('_s', -1)):
    m = C.lato == seg; W['palpebra_su' + s] = np.where(m, W['testa'] * pu, 0); W['palpebra_giu' + s] = np.where(m, W['testa'] * pg, 0); u = C.d['orecchio_u']; o = (~nc) & m; a, b = ss(u, .02, .16), ss(u, .34, .72)
    for n in W: W[n] = np.where(o, 0, W[n])
    W['testa'] = np.where(o, 1 - a, W['testa']); W['orecchio1' + s] = np.where(o, a * (1 - b), 0); W['orecchio2' + s] = np.where(o, a * b, 0)
W['testa'] = np.where(nc, W['testa'] * (1 - pu - pg), W['testa']); r = np.exp(-(((C.V - [0, -.01, .545]) / [.22, .185, .165]) ** 2).sum(1)) * .95; r = r * ss(z, .355, .37); W['costato'] = r * (W['torace'] + W['lombi']); W['torace'] = W['torace'] * (1 - r); W['lombi'] = W['lombi'] * (1 - r)
tutti = np.stack(list(W.values())); ord_ = np.argsort(-tutti, 0)[4:]; np.put_along_axis(tutti, ord_, 0, 0); tutti /= np.maximum(tutti.sum(0), 1e-9); W = {n: tutti[i] for i, n in enumerate(W)}
# tinta leggera e asimmetrica: spezza la simmetria della texture specchiata, occlusione morbida sotto il ventre e fra le zampe
rg = np.random.default_rng(5); fasi = rg.random((9, 4)) * 6.28; onde = sum(np.sin(C.V @ (rg.normal(0, 1, 3) * f) + fasi[i, 0]) / (i + 2) for i, f in enumerate((9, 13, 18, 25, 34, 48, 66)));  onde /= np.abs(onde).max(); N = C.normali(); sotto = ss(-N[:, 2], .1, .9) * ss(z, .32, .40) * ss(.7 - z, 0, .1); col = np.ones((len(C.V), 3)) * (1 + .055 * onde)[:, None]; col *= (1 - .16 * sotto)[:, None]; col *= 1 - np.outer(np.maximum(-onde, 0) * .10, [0, .35, 1]); col = np.clip(col, 0, 1)
pelle = oggetto('capra_pelle', C, MP, W, col); me = pelle.data
a = me.attributes.new('_PELO', 'FLOAT', 'POINT'); a.data.foreach_set('value', C.d['pelo'].astype(np.float32)); a = me.attributes.new('_VERSO', 'FLOAT_VECTOR', 'POINT'); vb = C.d['verso']; a.data.foreach_set('vector', np.stack([vb[:, 0], vb[:, 2], -vb[:, 1]], 1).astype(np.float32).ravel())          # gia' negli assi glTF

# corna e zoccoli, occhi, bocca
def due(P, nomi): Q = specchia(P, False); return Q, {n + s: np.where(Q.lato == seg, w, 0) for n, w in nomi.items() for s, seg in (('_d', 1), ('_s', -1))}
K = PZ.corno((0, 0, .75, .995)); Q, _ = due(K, {}); pz = {'testa': np.ones(len(Q.V))}; k = Q.lato < 0; q = MT(Q.V[k]); r = np.maximum(q[:, 2] - 96, 0) / 100; q[:, 0] -= 5.0 * r ** 1.4; q[:, 1] += 4.0 * r ** 1.6; Q.V[k] = TT(q)      # il corno sinistro diverge un filo di piu'
for cx, cy, b in ((.081, -.266, 'piede_a'), (.0815, .318, 'piede_p')):
    Z, w = due(PZ.zoccolo(cx, cy, (.7675, .012, .992, .985), 'piede'), {b: 1.}); n = len(Q.V); Q.unisci(Z)
    for d in pz: pz[d] = np.r_[pz[d], np.zeros(len(Z.V))]
    for d in w: pz[d] = np.r_[np.zeros(n), w[d]]
    m_ = len(Q.V)
    for d in pz: pz[d] = np.r_[pz[d], np.zeros(m_ - len(pz[d]))]
oggetto('capra_corna', Q, MC, pz); B, w = due(PZ.bulbo(), {'occhio': 1.}); oggetto('capra_occhi', B, MO, w); G_ = PZ.lingua_denti(); G_.V = TT(PC._ruota_pesata(MT(G_.V), np.full(len(G_.V), -PF.APRE * .965))); oggetto('capra_bocca', G_, MB, {n[2:]: G_.d[n] for n in ('w_mandibola', 'w_lingua1', 'w_lingua2')}, G_.d['colore'])

# ---------- ciocche a nastro ----------
rg = np.random.default_rng(11); NV = C.normali(); quad = PZ.Pezzo(); nor_, col_, pes = [], [], []; VC = C.V; SEG = 4; BN = list(W)
WM = np.stack([W[n] for n in BN], 1)
def cerca(p): return int(np.argmin(((VC - p) ** 2).sum(1)))
def ciocca(i, lung, larg, giu=.5, alza=.5, tipo=None, tinta=(1, 1, 1), osso=None, dirz=None, rolla=.6, verso_fin=(0, 0, -1), base=None, dentro=.004):
    n = NV[i]; v = C.d['verso'][i] if dirz is None else n_(dirz); p = (VC[i] if base is None else np.array(base, float)) - n * dentro; d0 = n_(v * (1 - alza) + n * alza + rg.normal(0, .10, 3)); vf = n_(np.array(verso_fin, float) + rg.normal(0, .10, 3)); la = n_(np.cross(d0, n)); a = rg.normal(0, rolla); la = n_(la * math.cos(a) + n * math.sin(a)); tl = tipo if tipo is not None else int(rg.integers(0, 4)); n0 = len(quad.V); V = []; spec = rg.random() < .5
    for k in range(SEG + 1):
        t = k / SEG; d = n_(d0 * (1 - giu * t ** .8) + vf * giu * t ** .8); la = n_(la - d * (la @ d)); w = larg * (1 - .12 * t) * .5; V += [p - la * w, p + la * w]; p = p + d * lung / SEG
    F, U = [], []
    for k in range(SEG):
        F.append((n0 + 2 * k, n0 + 2 * k + 1, n0 + 2 * k + 3, n0 + 2 * k + 2)); u0, u1 = tl * .25 + .012, tl * .25 + .238; u0, u1 = (u1, u0) if spec else (u0, u1); v0, v1 = 1 - k / SEG, 1 - (k + 1) / SEG; U.append(((u0, v0), (u1, v0), (u1, v1), (u0, v1)))
    quad.V = np.r_[quad.V, np.array(V)]; quad.F += F; quad.UV += U; nn = np.array([n[0], n[1], max(n[2], -.05)]); nn = n_(np.array([VC[i][0] * 22, -.75, .30])) if osso == 'barba' else n_(nn / (np.linalg.norm(nn) + .2) + np.array([0, 0, .28])); nor_.extend([nn] * len(V)); c = np.array(tinta) * rg.uniform(.84, 1.04); col_.extend([np.clip(c * (.50 + .50 * min(1, (j // 2) / SEG * 1.5)), 0, 1) for j in range(len(V))]); w = np.zeros(len(BN) + 1) if osso else np.r_[WM[i], 0]
    if osso: w[-1] = 1
    pes.extend([w] * len(V))
lin = lambda c: tuple((np.array(c) / 255) ** 2.2 * 1.12); CREMA, FULVO, GRIGIO, CHIARO = lin((236, 224, 204)), lin((214, 188, 152)), lin((170, 152, 132)), lin((246, 240, 228))
def scegli(cond, n):
    k = np.nonzero(cond & nc)[0]
    if not len(k): return []
    p = C.d['pelo'][k] + .004; return rg.choice(k, n, replace=len(k) < n, p=p / p.sum())
mk = PF.mondo_testa(VC); ax = np.abs(mk[:, 0]); punta = Mc([0, -150, -150])
for i in scegli((ax < 15) & (mk[:, 1] < -146) & (mk[:, 1] > -192) & (mk[:, 2] < -14) & (mk[:, 2] > -60) & (NV[:, 2] < -.2), 34): d = punta - VC[i]; ciocca(i, rg.uniform(.105, .155), rg.uniform(.022, .032), .75, .12, tinta=FULVO if rg.random() < .45 else CREMA, osso='barba', dirz=d, rolla=1.2, verso_fin=n_(d) * .7 + np.array([0, .25, -.7]))
for i in scegli((ax < 28) & (mk[:, 1] > -140) & (mk[:, 1] < -20) & (mk[:, 2] < -30) & (NV[:, 2] < -.3) & (y < -.40), 12): ciocca(i, rg.uniform(.030, .045), .022, .5, .35, tinta=CREMA)
for i in scegli((z > .56) & (z < .84) & (NV[:, 1] < -.55) & (np.abs(x) < .04) & (y < -.28) & (mk[:, 1] > 0), 16): ciocca(i, rg.uniform(.045, .065), .028, .55, .35, tinta=CREMA)
for i in scegli((z > .41) & (z < .56) & (y < -.27) & (NV[:, 1] < -.15) & (np.abs(x) < .09), 34): ciocca(i, rg.uniform(.050, .080), .030, .6, .35, tinta=CREMA)
for i in scegli((z > .34) & (z < .42) & (NV[:, 2] < -.55) & (np.abs(x) < .10) & (y > -.17) & (y < .17), 84): ciocca(i, rg.uniform(.026, .058), rg.uniform(.018, .028), .55, .34, tinta=CHIARO, verso_fin=(0, .55, -.8))
for i in scegli((z > .40) & (z < .64) & (y > .30) & (NV[:, 1] > .25), 64): ciocca(i, rg.uniform(.038, .072), rg.uniform(.018, .028), .6, .30, tinta=CREMA)
for i in scegli((z > .38) & (z < .47) & (y > -.215) & (y < -.13) & (np.abs(x) > .06) & (NV[:, 1] > .2), 14): ciocca(i, rg.uniform(.030, .045), .022, .6, .35, tinta=CREMA)
for i in scegli((np.abs(x) < .020) & (NV[:, 2] > .55) & (y > -.40) & (y < .36), 58): ciocca(i, rg.uniform(.028, .044), .026, .30, .26, tipo=int(rg.integers(1, 4)), tinta=GRIGIO if rg.random() < .6 else FULVO, verso_fin=(0, .9, -.3), rolla=1.1)
for i in scegli((y > .392) & (z > .675), 78): ciocca(i, rg.uniform(.036, .066), rg.uniform(.016, .024), .62, .34, tipo=int(rg.integers(1, 4)), tinta=CHIARO if rg.random() < .5 else CREMA, verso_fin=(rg.normal(0, .35), .80, .10), rolla=1.3)
for i in scegli((ax < 17) & (mk[:, 1] > -100) & (mk[:, 1] < -58) & (mk[:, 2] > 94), 34): dz = np.array([rg.normal(0, .55), -.70, .10]); ciocca(i, rg.uniform(.024, .046), rg.uniform(.014, .022), .70, .34, tipo=int(rg.integers(2, 4)), tinta=FULVO if rg.random() < .6 else GRIGIO, dirz=dz, verso_fin=(0, -.45, -.9))
for cx, cy in ((.082, -.214), (.0825, .372)):
    for s in (1, -1):
        for _ in range(4): ciocca(cerca(np.array([s * cx + rg.normal(0, .007), cy, .103])), rg.uniform(.022, .030), .016, .6, .45, tinta=CREMA, verso_fin=(0, .25, -1))
pes = np.array(pes); wk = {n: pes[:, i] for i, n in enumerate(BN) if pes[:, i].max() > 1e-3}; wk['barba'] = pes[:, -1]; nq = len(quad.V); quad.V = np.r_[quad.V, quad.V]; quad.F += [tuple(i + nq for i in f[::-1]) for f in quad.F]; quad.UV += [u[::-1] for u in quad.UV]; wk = {n: np.r_[v, v] for n, v in wk.items()}      # retro con la stessa normale: la luce non cambia girando il nastro
cio = oggetto('capra_ciocche', quad, MK, wk, np.array(col_ * 2), np.array(nor_ * 2)); print('ciocche', quad.triangoli())

# ---------- movimenti ----------
for b in arm.pose.bones: b.rotation_mode = 'QUATERNION'
RB = {b.name: b.matrix_local.to_3x3() for b in ar.bones}
def rot(gx=0, gy=0, gz=0): return Matrix.Rotation(math.radians(gz), 3, 'Z') @ Matrix.Rotation(math.radians(gy), 3, 'Y') @ Matrix.Rotation(math.radians(gx), 3, 'X')      # assi del mondo: x abbassa il muso, z gira verso +x, y inclina
def metti(posa):
    for pb in arm.pose.bones:
        q, l, s = posa.get(pb.name, (None, None, None)); R = RB[pb.name]; pb.rotation_quaternion = (R.transposed() @ q @ R).to_quaternion() if q is not None else Quaternion(); pb.location = R.transposed() @ Vector(l) if l is not None else Vector(); pb.scale = s if s is not None else (1, 1, 1)
# piedi fermi: cinematica inversa verso bersagli a terra
VIN = []
for s in ('_d', '_s'):
    for st, pi, nk in (('stinco_a', 'piede_a', 4), ('stinco_p', 'piede_p', 3)):
        e = bpy.data.objects.new('T' + st + s, None); S.collection.objects.link(e); e.matrix_world = Matrix.Translation(ar.bones[pi + s].head_local); k = arm.pose.bones[st + s].constraints.new('IK'); k.target = e; k.chain_count = nk; k.iterations = 80; f = bpy.data.objects.new('R' + pi + s, None); S.collection.objects.link(f); f.matrix_world = ar.bones[pi + s].matrix_local; h = arm.pose.bones[pi + s].constraints.new('COPY_ROTATION'); h.target = f; VIN += [e, f]
def chiavi(t, tt, vv, T=None):
    """valori tenuti e transizioni morbide"""
    i = int(np.clip(np.searchsorted(tt, t) - 1, 0, len(tt) - 2)); u = np.clip((t - tt[i]) / (tt[i + 1] - tt[i]), 0, 1); u = u * u * u * (u * (6 * u - 15) + 10); return vv[i] * (1 - u) + vv[i + 1] * u
colpo = lambda t, c, d: math.sin(math.pi * np.clip((t - c) / d, 0, 1)) ** 2
def chiudi_occhio(t, c): u = (t - c) / .20; return 0 if u < 0 or u > 1 else min(1, math.sin(math.pi * u) * 1.35)
def fermo(t, T=7.):
    f = 2 * math.pi * t / T; r = .5 - .5 * math.cos(2 * f); yaw = chiavi(t, (0, .7, 1.15, 2.45, 2.95, 3.75, 4.20, 5.55, 6.05, 7), (0, 0, 17, 19, 4, 3, -15, -17, 0, 0)); pit = chiavi(t, (0, .7, 1.15, 2.45, 2.95, 3.75, 4.20, 5.55, 6.05, 7), (0, 0, -4, -3, 4, 5, -3, -4, 0, 0)); rol = chiavi(t, (0, .8, 1.35, 2.4, 3.0, 4.0, 4.5, 5.5, 6.1, 7), (0, 0, 5, 5, 0, 0, -6, -5, 0, 0)); rit = lambda d: chiavi((t - d) % T, (0, .7, 1.15, 2.45, 2.95, 3.75, 4.20, 5.55, 6.05, 7), (0, 0, 17, 19, 4, 3, -15, -17, 0, 0))
    mas = ss(t, 2.7, 3.0) * ss(5.3 - t, 0, .4); mf = 2 * math.pi * 1.55 * t; ap = mas * (1.9 - 1.9 * math.cos(mf)); occ = max(chiudi_occhio(t, c) for c in (.62, 2.62, 4.02, 5.72)); ed = 24 * colpo(t, .95, .20) + 15 * colpo(t, 1.17, .18) + 20 * colpo(t, 5.60, .22) + 7 * math.sin(f); es = 26 * colpo(t, 3.30, .20) + 13 * colpo(t, 3.52, .20) + 18 * colpo(t, 5.66, .22) - 5 * math.sin(f + .8); cod = 26 * math.sin(2 * math.pi * 4.6 * (t - 1.75)) * colpo(t, 1.75, .95) + 16 * math.sin(2 * math.pi * 4.6 * (t - 4.7)) * colpo(t, 4.7, .6) + 3 * math.sin(f)
    p = {'bacino': (rot(0, .5 * math.sin(f), .5 * math.sin(f + .7)), (.006 * math.sin(f), .002 * math.sin(f + 1), -.0015 + .0015 * math.cos(f)), None), 'lombi': (rot(.25 * r, .35 * math.sin(f + .3), 0), (.006 * math.sin(f), .002 * math.sin(f + 1), -.0015 + .0015 * math.cos(f)), None), 'torace': (rot(-.35 * r, -.4 * math.sin(f + .3), 0), None, None), 'costato': (None, None, (1 + .026 * r, 1, 1 + .022 * r)),
        'collo1': (rot(.12 * pit + .5 * r, 0, .14 * yaw), None, None), 'collo2': (rot(.20 * pit, .1 * rol, .22 * yaw), None, None), 'collo3': (rot(.25 * pit, .25 * rol, .27 * yaw), None, None), 'testa': (rot(.43 * pit - .5 * r, .65 * rol, .37 * yaw), None, None), 'mandibola': (rot(ap, 0, 1.6 * mas * math.sin(mf + .6)), None, None), 'lingua1': (rot(-1.2 * mas * math.sin(mf)), None, None),
        'barba': (rot(-.6 * ap + 1.5 * math.sin(f * 2 + .5), .55 * (rit(.0) - rit(.14)) * -1.0, 0), None, None), 'coda1': (rot(-4 * abs(cod) / 26, .55 * cod, 0), None, None), 'coda2': (rot(0, .75 * cod, 0), None, None)}
    for s, e, k in (('_d', ed, 1), ('_s', es, -1)):
        p['orecchio1' + s] = (rot(0, k * e * .55, k * -e * .35), None, None); p['orecchio2' + s] = (rot(0, k * e * .40, k * -e * .45), None, None); p['palpebra_su' + s], p['palpebra_giu' + s] = palp(k, occ); yo = .30 * (yaw - rit(.10)) * -1.0; p['occhio' + s] = (rot(0, 0, np.clip(yo * -1.6, -7, 7)), None, None)
    return p
def palp(k, q):
    """rotazione delle palpebre attorno all'asse orizzontale dell'occhio"""
    g, t, v = PF._occhio_assi(); ax = Vector(PF.RT @ (t * np.array([k, 1, 1]))); return (Matrix.Rotation(math.radians(-36 * q * k * -1), 3, ax), None, None), (Matrix.Rotation(math.radians(9 * q * k * -1), 3, ax), None, None)
def bela(t, T=1.4):
    e = ss(t, .10, .34) * ss(T - t, .02, .36); i = colpo(t, 0, .30); tr = math.sin(2 * math.pi * 8.6 * t) * e; gola = ss(t, .30, 1.05) * ss(T - t, 0, .34)
    p = {'bacino': (rot(.4 * e), (0, -.004 * e, -.002 * e), None), 'lombi': (rot(.8 * e), (0, -.004 * e, -.002 * e), None), 'torace': (rot(1.2 * e - .8 * i), None, None), 'costato': (None, None, (1 + .035 * i - .030 * gola + .005 * tr, 1, 1 + .030 * i - .026 * gola + .004 * tr)), 'collo1': (rot(11 * e - 3 * i), None, None), 'collo2': (rot(3 * e - 2 * i), None, None), 'collo3': (rot(-9 * e + .35 * tr), None, None), 'testa': (rot(-13 * e + 2 * i + .7 * tr, 0, 1.0 * math.sin(6.28 * t / T)), None, None),
        'mandibola': (rot(16.5 * e + 1.9 * tr), None, None), 'lingua1': (rot(-5 * e - 1.2 * tr), None, None), 'lingua2': (rot(-13 * e - 3.0 * tr), None, None), 'barba': (rot(-9 * e - 1.6 * math.sin(2 * math.pi * 8.6 * t - .9) * e), None, None), 'coda1': (rot(-9 * e, 6 * math.sin(6.28 * 2.2 * t) * e, 0), None, None), 'coda2': (rot(-7 * e, 9 * math.sin(6.28 * 2.2 * t - .6) * e, 0), None, None)}
    for s, k in (('_d', 1), ('_s', -1)): p['orecchio1' + s] = (rot(0, k * 15 * e, k * 20 * e), None, None); p['orecchio2' + s] = (rot(0, k * 9 * e, k * 10 * e + k * 1.0 * tr), None, None); p['palpebra_su' + s], p['palpebra_giu' + s] = palp(k, .30 * e + .10 * i)
    return p
def registra(nome, fun, T):
    n = int(round(T * FPS)); pose = []; dg = bpy.context.evaluated_depsgraph_get()
    for f in range(n + 1):
        metti(fun(0. if f == n and nome == 'fermo' else f / FPS)); bpy.context.view_layer.update(); pose.append({pb.name: arm.convert_space(pose_bone=pb, matrix=pb.matrix, from_space='POSE', to_space='LOCAL').decompose() for pb in arm.pose.bones})
    return nome, pose
clip = [registra('fermo', fermo, 7.), registra('bela', bela, 1.4)]
for pb in arm.pose.bones:
    for k in list(pb.constraints): pb.constraints.remove(k)
for e in VIN: bpy.data.objects.remove(e)
arm.animation_data_create()
for nome, pose in clip:
    ac = bpy.data.actions.new(nome); ac.use_fake_user = True; arm.animation_data.action = ac; prec = {}
    for f, po in enumerate(pose):
        for n, (l, q, s) in po.items():
            pb = arm.pose.bones[n]
            if n in prec and prec[n].dot(q) < 0: q = -q
            prec[n] = q.copy(); pb.rotation_quaternion = q; pb.keyframe_insert('rotation_quaternion', frame=f)
            if n in ('bacino', 'lombi'): pb.location = l; pb.keyframe_insert('location', frame=f)
            if n == 'costato': pb.scale = s; pb.keyframe_insert('scale', frame=f)
    tr = arm.animation_data.nla_tracks.new(); tr.name = nome; tr.strips.new(nome, 0, ac); tr.mute = True
arm.animation_data.action = None; metti({}); bpy.context.view_layer.update()
bpy.ops.wm.save_as_mainfile(filepath=LAV + 'capra.blend'); bpy.ops.object.select_all(action='DESELECT')
for o in [arm] + [o for o in S.objects if o.parent == arm]: o.select_set(True)
for t in arm.animation_data.nla_tracks: t.mute = False
bpy.ops.export_scene.gltf(filepath=LAV + 'capra_grezza.glb', export_format='GLB', use_selection=True, export_yup=True, export_apply=False, export_attributes=True, export_vertex_color='ACTIVE', export_animation_mode='NLA_TRACKS', export_force_sampling=True, export_optimize_animation_size=True, export_image_format='AUTO', export_influence_nb=4, export_extras=False, export_def_bones=False, export_rest_position_armature=True)
print('fatto', round(time.time() - t0, 1), os.path.getsize(LAV + 'capra_grezza.glb') / 1e6, 'MB')
