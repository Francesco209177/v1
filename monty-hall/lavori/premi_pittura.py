# Capra, texture dipinte punto per punto nello spazio (colore, normali, ruvidita') e texture di corna, occhi, ciocche.
# Comando: python3 premi_pittura.py CARTELLA_DI_LAVORO      (dopo premi_maglia.py)
import numpy as np, os, sys, time
from PIL import Image
from scipy import ndimage as nd
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import premi_forma as PF, premi_corpo as PC, premi_pezzi as PZ
LAV = sys.argv[1].rstrip('/') + '/'; H, W = 2048, 1280; rng = np.random.default_rng(7); ss, n_, gauss = PC.ss, PZ.n_, PC.gauss; t0 = time.time()
srgb = lambda c: np.array(c, float) / 255
_tab = rng.random((3, 32, 32, 32)).astype(np.float32)
def rumore(p, f, k=0):
    """rumore di valore 3D, 0..1"""
    q = np.asarray(p, np.float32) * f + 17.3 * (k + 1); i = np.floor(q).astype(int); u = q - i; u = u * u * (3 - 2 * u); r = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1): r = r + _tab[k % 3][(i[..., 0] + a) % 32, (i[..., 1] + b) % 32, (i[..., 2] + c) % 32] * (u[..., 0] if a else 1 - u[..., 0]) * (u[..., 1] if b else 1 - u[..., 1]) * (u[..., 2] if c else 1 - u[..., 2])
    return r
def frat(p, f, n=4, k=0): return sum(rumore(p, f * 2 ** i, k + i) * .5 ** i for i in range(n)) / sum(.5 ** i for i in range(n))
def mix(a, b, m): m = np.asarray(m)[..., None]; return a * (1 - m) + np.asarray(b) * m
def salva(a, nome): Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(LAV + nome)
def allarga(a, pieno, giri=14):
    """riempie il fuori con il colore piu' vicino, cosi' le mipmap non sporcano i bordi"""
    i = nd.distance_transform_edt(~pieno, return_distances=False, return_indices=True); return a[i[0], i[1]]
def stendi(P, W, H, campi):
    """triangoli uv -> per ogni punto: posizione, normale e dati interpolati"""
    tri, tuv = [], []
    for f, u in zip(P.F, P.UV):
        for i in range(1, len(f) - 1): tri.append((f[0], f[i], f[i + 1])); tuv.append((u[0], u[i], u[i + 1]))
    tri = np.array(tri); tuv = np.array(tuv) * [W, H]; ch = np.concatenate([campi[k].reshape(len(P.V), -1) for k in campi], 1); out = np.zeros((H, W, ch.shape[1]), np.float32); pieno = np.zeros((H, W), bool); Tu = np.zeros((H, W, 3), np.float32); Tv = np.zeros((H, W, 3), np.float32)
    for t, q in zip(tri, tuv):
        x0, y0 = np.floor(q.min(0) - .6).astype(int); x1, y1 = np.ceil(q.max(0) + .6).astype(int); x0, y0 = max(x0, 0), max(y0, 0); x1, y1 = min(x1, W), min(y1, H)
        if x1 <= x0 or y1 <= y0: continue
        X, Y = np.meshgrid(np.arange(x0, x1) + .5, np.arange(y0, y1) + .5); a, b, c = q; D = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(D) < 1e-9: continue
        w1 = ((X - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (Y - a[1])) / D; w2 = ((b[0] - a[0]) * (Y - a[1]) - (X - a[0]) * (b[1] - a[1])) / D; w0 = 1 - w1 - w2; m = (w0 > -.02) & (w1 > -.02) & (w2 > -.02)
        if not m.any(): continue
        yy, xx = Y[m].astype(int), X[m].astype(int); out[yy, xx] = w0[m][:, None] * ch[t[0]] + w1[m][:, None] * ch[t[1]] + w2[m][:, None] * ch[t[2]]; pieno[yy, xx] = True
        e1, e2 = P.V[t[1]] - P.V[t[0]], P.V[t[2]] - P.V[t[0]]; d1, d2 = b - a, c - a; Tu[yy, xx] = (e1 * d2[1] - e2 * d1[1]) / D; Tv[yy, xx] = (e2 * d1[0] - e1 * d2[0]) / D       # metri per punto
    r, i = {}, 0
    for k in campi: n = campi[k].reshape(len(P.V), -1).shape[1]; r[k] = out[..., i:i + n] if n > 1 else out[..., i]; i += n
    return r, pieno, Tu, Tv
def lic(flusso, passi=16, sigma=.55, seme=1, k=1.25):
    """rumore bianco strisciato lungo il verso del pelo"""
    h, w = flusso.shape[:2]; R = nd.gaussian_filter(np.random.default_rng(seme).random((h, w)).astype(np.float32), sigma, mode='wrap'); s = R.copy(); n = 1.
    for sg in (1, -1):
        y, x = np.mgrid[0:h, 0:w].astype(np.float32)
        for i in range(passi):
            f = flusso[np.clip(y, 0, h - 1).astype(int), np.clip(x, 0, w - 1).astype(int)]; x = x + sg * k * f[..., 0]; y = y + sg * k * f[..., 1]; p = 1 - i / (passi + 1); s += p * R[np.clip(y, 0, h - 1).astype(int), np.clip(x, 0, w - 1).astype(int)]; n += p
    s /= n; m, d = s.mean(), s.std(); return np.clip((s - m) / (d * 5) + .5, 0, 1)

def corpo():
    P = PC.meta(LAV); N = P.normali(); campi = {'p': P.V, 'n': N, 'v': P.d['verso'], 'pelo': P.d['pelo'], 'bocca': P.d['bocca'], 'pal': P.d['palpebra'], 'umido': P.d['umido'], 'ore': P.d['orecchio'], 'ou': P.d['orecchio_u'], 'ov': P.d['orecchio_v'], 'od': P.d['orecchio_dentro']}
    g, pieno, Tu, Tv = stendi(P, W, H, campi); I = np.nonzero(pieno); print('stesa', round(time.time() - t0, 1), 'coperto', pieno.mean().round(3)); p = g['p'][I].astype(float); n = n_(g['n'][I]); v = g['v'][I]; tu, tv = Tu[I].astype(float), Tv[I].astype(float); mpp = np.sqrt(np.maximum(np.linalg.norm(np.cross(tu, tv), axis=1), 1e-14))
    # normale vera della scultura (non per orecchie e palpebre, gia' precise)
    f = PF.capra(False); ore = g['ore'][I] > .5; liscio = ore | (g['umido'][I] > .02) | (np.linalg.norm(PF.mondo_testa(p) - PF.OCCHIO, axis=1) < 19); i = np.nonzero(~liscio)[0]; ns = n.copy(); mem = LAV + 'scultura.npy'      # il calcolo lungo si tiene da parte finche' la maglia non cambia
    if os.path.exists(mem) and os.path.getmtime(mem) > max(os.path.getmtime(LAV + 'mezza.npz'), os.path.getmtime(PF.__file__)) and np.load(mem, mmap_mode='r').shape == ns.shape: ns = np.load(mem)
    else:
        def fai(a): q = f.posa(p[a], 2, .012); k = f.grad(q, .0009); ok = (k * n[a]).sum(1) > .35; ns[a[ok]] = k[ok]
        with ThreadPoolExecutor(2) as ex: list(ex.map(fai, np.array_split(i, max(1, len(i) // 60000))))
        np.save(mem, ns)
    print('normali', round(time.time() - t0, 1)); T = PF.mondo_testa(p); M = PF.ruota_mand(T, -PF.APRE); x, y, z = p.T; tx, ty, tz = np.abs(T[:, 0]), T[:, 1], T[:, 2]; r = PF.rima(np.c_[tx, ty, tz]); do = np.linalg.norm(np.c_[tx, ty, tz] - PF.OCCHIO, axis=1); pelo = g['pelo'][I]
    # striature lungo il verso
    Fl = np.zeros((H, W, 2), np.float32); a = (v * tu).sum(1) / mpp; b = (v * tv).sum(1) / mpp; k = np.hypot(a, b) + 1e-6; Fl[I[0], I[1]] = np.stack([a / k, b / k], 1); Fl = allarga(Fl, pieno); L1 = lic(Fl, 18, .55, 1); L2 = lic(Fl, 34, 1.5, 2, 1.6); s1, s2 = L1[I], L2[I]; print('striature', round(time.time() - t0, 1))
    su_t = ss(-ty, -6, 26) * ss(tz, -95, -60); alto = ss(ns[:, 2], .25, .85); fr = frat(p, 9., 4); fr2 = frat(p, 34., 3, 1); gamba = ss(z, .43, .30) * (1 - ss(z, .335, .37) * ss(.062 - x, 0, .02))
    crema, chiaro, fulvo, grigio, scuro = map(srgb, ((232, 220, 200), (244, 238, 225), (201, 172, 136), (134, 121, 107), (92, 77, 65)))
    C = np.tile(crema, (len(p), 1)); C = mix(C, chiaro, .75 * ss(-ns[:, 2], .0, .8) * (1 - gamba)); C = mix(C, fulvo, .30 * ss(fr, .48, .68) * (1 - su_t)); dorso = np.exp(-(x / (.020 + .020 * fr2)) ** 2) * alto * (1 - su_t) * ss(-y, -.40, -.33); C = mix(C, grigio, .62 * dorso); C = mix(C, fulvo, .28 * np.exp(-(x / .075) ** 2) * alto * (1 - su_t))
    C = mix(C, fulvo, gamba * (.22 + .30 * ss(z, .30, .10))); C = mix(C, scuro, gamba * .34 * ss(-ns[:, 1], .1, .8) * ss(z, .235, .12) * ss(fr2, .30, .60)); C = mix(C, srgb((122, 100, 82)), .75 * gauss(np.c_[x, y, z], (.0855, -.268, .252), (.016, .012, .020)) * ss(fr2, .2, .5))
    C = mix(C, scuro, .55 * ss(z, .058, .034) * gamba)
    # testa: ciuffo e tempie grigio fulvi, sopracciglia chiare, muso piu' scuro
    C = mix(C, srgb((168, 142, 116)), su_t * .42 * ss(tz, 78, 108) * ss(fr2, .25, .6)); fascia = np.exp(-(((ty + 122) * .45 + (tz - 48) * .9 - 6) / 15.) ** 2) * ss(tx, 26, 40) * ss(-ty, 60, 95) * ss(-ty, 190, 160); C = mix(C, srgb((172, 144, 116)), su_t * .34 * fascia); C = mix(C, srgb((188, 160, 132)), su_t * (.34 + .26 * fr2) * ss(tz, -30, 20)); C = mix(C, srgb((172, 142, 116)), su_t * .62 * ss(-ty, 150, 206))
    na = PC.naso(np.c_[tx, ty, tz]); la = PC.labbra(np.c_[tx, ty, tz], np.c_[tx, M[:, 1], M[:, 2]]); C = mix(C, srgb((150, 118, 100)), su_t * .55 * ss(PC.naso(np.c_[np.maximum(tx - 4, 0), ty - 5, tz]), .1, .8)); mac = frat(T, .22, 3, 2)
    cuoio = mix(np.tile(srgb((154, 104, 92)), (len(p), 1)), srgb((112, 76, 68)), .55 * ss(mac, .44, .70)); C = mix(C, cuoio, na); C = mix(C, srgb((146, 100, 90)), .85 * la); narice = np.minimum(1, np.exp(-(np.linalg.norm((np.c_[tx, ty, tz] - [10.2, -211, 37.5]) / [8.6, 9.5, 5.2], axis=1) / 1.0) ** 4)); C = mix(C, srgb((34, 20, 19)), narice * ss(-ns @ (PF.RT @ np.array([0, -1., .1])), -.86, -.55) * .92)
    C = mix(C, srgb((178, 146, 120)), .55 * ss(r, 13, 4) * ss(do, 34, 24)); C = mix(C, srgb((74, 52, 45)), .92 * ss(r, 3.0, .7) * (do < 26)); lac = gauss(np.c_[tx, ty, tz], PF.OCCHIO + np.array([6, -22, -9]), (7, 7, 7)); C = mix(C, srgb((128, 98, 82)), .55 * lac)
    um = g['umido'][I]; C = mix(C, srgb((50, 29, 27)), np.clip(um * 1.2, 0, 1)); bo = g['bocca'][I]; C = mix(C, mix(np.tile(srgb((150, 88, 82)), (len(p), 1)), srgb((74, 34, 34)), ss(-ty, 185, 135)), bo)
    # orecchie
    ou, ov, od = g['ou'][I], g['ov'][I], g['od'][I]; CO = mix(np.tile(crema, (len(p), 1)), grigio, .25 * ss(ou, .55, 1.) + .12 * fr); vene = np.abs(np.sin(ov * 9 + np.sin(ou * 7) * .6)) ** 14; CI = mix(np.tile(srgb((206, 158, 136)), (len(p), 1)), srgb((112, 62, 52)), ss(ou, .62, .05) * (1 - .55 * np.abs(ov) ** 2)); CI = mix(CI, srgb((170, 104, 92)), .35 * vene * ss(ou, .1, .3)); CI = mix(CI, crema, ss(np.abs(ov), .62, .96)); C = np.where(ore[:, None], mix(CO, CI, ss(od, .55, .9)), C)
    # ciocche: contrasto lungo il pelo, piu' forte dove il pelo e' lungo
    f_ = np.clip(pelo / .018, .0, 1.25) * (1 - na) * (1 - bo); corto = 1 - ss(pelo, .005, .014); C = C * (1 + (.30 * (s1 - .5) + .34 * (s2 - .5)) * (.30 + .70 * f_) * (1 - .35 * su_t))[:, None]; C *= (.95 - (.15 + .07 * su_t) * corto * (1 - na) * (1 - la) * (1 - bo))[:, None]; C = mix(C, fulvo * .82, .30 * f_ * ss(s2, .46, .20)); C *= (1 + .05 * (fr2 - .5))[:, None]
    # rilievo (mm): pelo, rughe del naso, pieghe delle palpebre, increspature delle labbra
    h = (.38 * (s1 - .5) + .75 * (s2 - .5)) * np.clip(f_, .18, 1); cel = frat(T, .75, 2, 1); h += na * .55 * np.abs(cel - .5) * 2; h += (do < 30) * .34 * np.sin(r * 2 * np.pi / 2.7 + 1.2 * fr2 * 6) * ss(r, 11, 5) * ss(r, .9, 2.4); h += la * .22 * np.sin(np.arctan2(tx, 60) * 150 + mac * 6)
    Hh = np.zeros((H, W), np.float32); Hh[I] = h; Hh = allarga(Hh, pieno); gx = nd.sobel(Hh, 1) / 8; gy = nd.sobel(Hh, 0) / 8; k = 1e-3 / mpp
    Tn, Bn = n_(tu - (tu * n).sum(1, keepdims=True) * n), n_(tv - (tv * n).sum(1, keepdims=True) * n); nt = np.stack([(ns * Tn).sum(1), (ns * Bn).sum(1), np.maximum((ns * n).sum(1), .2)], 1); nt = nt / nt[:, 2:]; nt[:, 0] -= gx[I] * k; nt[:, 1] -= gy[I] * k; nt = n_(np.c_[np.clip(nt[:, :2], -1.6, 1.6), nt[:, 2]])
    rough = np.full(len(p), .82); rough = rough * (1 - na) + (.40 + .14 * cel) * na; rough = rough * (1 - la) + .42 * la; rough = np.where(ore, .82 - .22 * od, rough); rough = rough * (1 - bo) + .34 * bo; rough = np.where((r < 2.2) & (do < 26), .34, rough); rough = np.where(um > .3, .50, rough)
    def img(a, d): o = np.zeros((H, W) + a.shape[1:], np.float32); o[I] = a; return allarga(o, pieno)
    salva(img(C, 3)[::-1], 'capra_colore.png'); salva(img(nt * .5 + .5, 3)[::-1], 'capra_normali.png'); R = img(rough[:, None], 1)[..., 0]; R = nd.zoom(R, .5, order=1); salva(np.dstack([np.ones_like(R), R, np.zeros_like(R)])[::-1], 'capra_orm.png'); print('corpo', round(time.time() - t0, 1))

def corno():
    """sinistra 3/4: corno srotolato (u attorno, v dalla base alla punta); destra 1/4: zoccolo"""
    w, h = 512, 1024; wc = 384; v, u = np.mgrid[0:h, 0:w]; v = (v + .5) / h; uc = (u + .5) / wc; f = 2 * np.pi * uc; P3 = np.stack([np.cos(f), np.sin(f), v * 7], -1); liv = .995; s = v * liv; fa = PZ.FASE(s); an = (.5 + .5 * np.cos(2 * np.pi * (fa + .05 * (rumore(P3, 2.2) - .5)))) ** 1.5; att = np.clip(1 - s / .84, 0, 1) ** .6
    lun = nd.gaussian_filter(rng.random((h, w)), (26, .7), mode='wrap'); lun = (lun - lun.mean()) / lun.std(); gr = frat(P3, 2.6, 4); fine = nd.gaussian_filter1d(rng.random((h, w)), .9, 0); fine = nd.gaussian_filter1d(fine, 5, 1, mode='wrap'); fine = (fine - fine.mean()) / fine.std()
    C = mix(np.tile(srgb((158, 128, 94)), (h, w, 1)), srgb((104, 80, 58)), ss(gr, .40, .66) * .8); C = mix(C, srgb((74, 58, 46)), ss(s, .45, .98) * .8); C = mix(C, srgb((60, 45, 34)), (1 - an) * att * .50); C = mix(C, srgb((192, 166, 128)), an * att * .30 * ss(gr, .3, .6)); C *= (1 + .055 * lun + .05 * fine * att)[..., None]; C = mix(C, srgb((180, 158, 130)), ss(s, .05, .0) * .5)
    hh = .30 * an * att + .035 * lun + .05 * fine * (.3 + att); ro = .52 - .10 * an * att + .10 * (gr - .5) - .08 * s
    z = u >= wc + 4; uz = (u - wc) / 128.; vv = 1 - v; PZ3 = np.stack([np.cos(uz * 6.28), np.sin(uz * 6.28), v * 3], -1); gz = frat(PZ3, 3, 3); fib = nd.gaussian_filter(rng.random((h, w)), (30, .9)); fib = (fib - fib.mean()) / fib.std(); CZ = mix(np.tile(srgb((74, 62, 52)), (h, w, 1)), srgb((132, 112, 88)), ss(gz, .45, .7) * .6); CZ = mix(CZ, srgb((168, 146, 120)), ss(v, .82, .98) * .5); CZ = mix(CZ, srgb((120, 104, 86)), ss(v, .16, .02) * .6); CZ *= (1 + .07 * fib)[..., None]
    C = np.where(z[..., None], CZ, C); hh = np.where(z, .05 * fib + .16 * np.sin(v * 38 + gz * 3) * ss(v, .2, .4), hh); ro = np.where(z, .60 + .1 * (gz - .5), ro); gx, gy = nd.sobel(hh, 1) / 8, nd.sobel(hh, 0) / 8; kx, ky = 1 / .24, 1 / .33; n = n_(np.dstack([-gx * kx * 1.0, -gy * ky * 1.4, np.ones((h, w))]))
    salva(C[::-1], 'corno_colore.png'); salva((n * .5 + .5)[::-1], 'corno_normali.png'); salva(np.dstack([np.ones((h, w)), ro, np.zeros((h, w))])[::-1], 'corno_orm.png')

def occhio(S=512):
    v, u = np.mgrid[0:S, 0:S]; a, b = (u + .5) / S * 2 - 1, (v + .5) / S * 2 - 1; r = np.hypot(a, b); th = np.degrees(r * np.radians(104)); f = np.arctan2(b, a); rl = 54.; q = th / rl; P3 = np.stack([np.cos(f) * 3, np.sin(f) * 3, q * .8], -1); fib = nd.gaussian_filter(rng.random((S, S)), .5); raggi = rumore(np.stack([np.cos(f) * 14, np.sin(f) * 14, q * 1.2], -1), 1.) * .6 + rumore(np.stack([np.cos(f) * 30, np.sin(f) * 30, q * 1.5], -1), 1., 1) * .4
    I = mix(np.tile(srgb((212, 158, 72)), (S, S, 1)), srgb((168, 104, 36)), ss(q, .42, .86)); I = I * (.66 + .62 * raggi)[..., None]; I = mix(I, srgb((58, 34, 16)), ss(q, .82, .99)); I = mix(I, srgb((224, 184, 104)), .35 * ss(q, .62, .40) * ss(raggi, .4, .7))
    sc = mix(np.tile(srgb((96, 74, 60)), (S, S, 1)), srgb((40, 27, 22)), ss(th, 74, 56)); C = np.where((q < 1.)[..., None], I, sc); C = mix(C, srgb((30, 19, 13)), np.exp(-((q - 1.0) / .05) ** 2))
    X, Y = np.sin(np.radians(th)) * np.cos(f), np.sin(np.radians(th)) * np.sin(f); mw, mh = .545, .165; ond = .016 * np.sin(X * 34) + .010 * np.sin(X * 61 + 1); d = np.hypot(np.maximum(np.abs(X) - (mw - .085), 0), np.maximum(np.abs(Y) - (mh - .085) - ond, 0)) - .085; C = mix(C, srgb((7, 7, 11)), ss(d, .012, -.012)); C = mix(C, srgb((92, 56, 22)), .55 * np.exp(-((d - .028) / .022) ** 2) * (q < 1))
    # iride concava sotto la cornea: solo nella mappa delle normali
    inc = np.where(q < 1, -.42 * np.sin(np.radians(th)) / math_sin(rl), 0); n = n_(np.dstack([inc * np.cos(f) + .10 * (raggi - .5) * (q < 1) * -np.sin(f), inc * np.sin(f) + .10 * (raggi - .5) * (q < 1) * np.cos(f), np.ones((S, S))])); salva(C[::-1], 'occhio_colore.png'); salva((n * .5 + .5)[::-1], 'occhio_normali.png')
def math_sin(g): return np.sin(np.radians(g))

def ciocche(S=1024):
    """4 ciocche affiancate, dalla piu' piena alla piu' rada: radice in alto, punta in basso; chiare, la tinta la da' il vertice"""
    from PIL import ImageDraw
    K = 3; w = S * K / 8; A = Image.new('L', (S * K // 2, S * K), 0); C = Image.new('L', (S * K // 2, S * K), 225); da, dc = ImageDraw.Draw(A), ImageDraw.Draw(C)
    for c in range(4):
        r = np.random.default_rng(200 + c); n = (64, 50, 38, 24)[c]; cx = (c + .5) * w; piu = (.40, .40, .36, .34)[c]; nc = (7, 6, 5, 4)[c]; cen = r.uniform(-1, 1, nc) * w * piu * .75; pun = cen * r.uniform(.25, .75, nc) + r.normal(0, w * .05, nc); lc = r.uniform(.66, 1., nc)
        for prof in np.sort(r.random(n)):
            k = r.integers(nc); x0 = np.clip(cen[k] + r.normal(0, w * .10), -w * .43, w * .43); x1 = pun[k] + r.normal(0, w * .022); lung = lc[k] * r.uniform(.72, .99); t = np.linspace(0, 1, 44); o = r.normal(0, w * .020); xs = cx + x0 + (x1 - x0) * t ** .85 + o * np.sin(t * np.pi * r.uniform(1, 2.2)) + r.normal(0, w * .03) * t ** 2.2; ys = (t * lung * .985) * S * K; g = 150 + 92 * prof + r.normal(0, 10); s0 = r.uniform(3.4, 6.2) * K / 2
            for j in range(43): L_ = max(1, int(round(s0 * (1 - (j / 43) ** 1.8 * .85)))); q = [(xs[j], ys[j]), (xs[j + 1], ys[j + 1])]; da.line(q, fill=255, width=L_); dc.line(q, fill=int(np.clip(g * (.74 + .32 * j / 43), 0, 255)), width=L_ + 3)
    A = np.asarray(A.resize((S // 2, S), Image.LANCZOS)) / 255.; C = np.asarray(C.resize((S // 2, S), Image.LANCZOS)) / 255.; pieno = A > .3; C = allarga(C[..., None], pieno)[..., 0]; Image.fromarray((np.dstack([C, C, C, A]) * 255).astype(np.uint8)).save(LAV + 'ciocche.png')
if __name__ == '__main__':
    q = sys.argv[2:] or ['corpo', 'corno', 'occhio', 'ciocche']
    for k in q: globals()[k]()
    print('fatto', round(time.time() - t0, 1))
