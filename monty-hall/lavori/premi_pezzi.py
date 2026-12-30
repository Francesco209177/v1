# Capra, pezzi costruiti a mano: palpebre, orecchie, corna, zoccoli, occhi, lingua, denti (numpy, si usa da premi_capra.py)
import numpy as np, math
import premi_forma as PF
TT, MT = PF.testa_mondo, PF.mondo_testa
def n_(v): v = np.asarray(v, float); return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)

class Pezzo:
    """maglia semplice: vertici, facce, uv per angolo, dati per vertice"""
    def __init__(s, V=None, F=None, UV=None): s.V = np.zeros((0, 3)) if V is None else np.array(V, float); s.F = [] if F is None else [tuple(f) for f in F]; s.UV = [] if UV is None else [tuple(map(tuple, u)) for u in UV]; s.d = {}
    def dato(s, nome, val): s.d[nome] = np.array(val, float) if not np.isscalar(val) else np.full(len(s.V), float(val))
    def unisci(s, o):
        n, m = len(s.V), len(o.V); s.V = np.r_[s.V, o.V]; s.F += [tuple(i + n for i in f) for f in o.F]; s.UV += o.UV
        for k in set(s.d) | set(o.d):
            a, b = s.d.get(k), o.d.get(k); forma = (a if a is not None else b).shape[1:]
            s.d[k] = np.r_[a if a is not None else np.zeros((n,) + forma), b if b is not None else np.zeros((m,) + forma)]
        return s
    def normali(s):
        N = np.zeros_like(s.V)
        for f in s.F:
            for i in range(1, len(f) - 1): a, b, c = s.V[f[0]], s.V[f[i]], s.V[f[i + 1]]; k = np.cross(b - a, c - a); N[list((f[0], f[i], f[i + 1]))] += k
        return n_(N)
    def triangoli(s): return sum(len(f) - 2 for f in s.F)

def tabella(x, xs, ys): return np.interp(x, xs, ys)

# ---------- palpebre: anelli regolari fra il bordo della maglia e la mandorla ----------
def palpebre(P, fc):
    g, t, v = PF._occhio_assi(); E = PF.OCCHIO; T = MT(P.V); r = PF.rima(T); vicino = (np.linalg.norm(T - E, axis=1) < 27) & (r < 4.4)
    via = [i for i, f in enumerate(P.F) if any(vicino[j] for j in f)]; vs = set(via); resto = [i for i in range(len(P.F)) if i not in vs]
    lati = {}
    for i in via:
        f = P.F[i]
        for a, b in zip(f, f[1:] + f[:1]): lati[(a, b)] = i
    orlo_ = {a: b for (a, b) in lati if (b, a) not in lati}; uvv = {}
    for i in resto:
        for j, u in zip(P.F[i], P.UV[i]): uvv[j] = u
    a0 = next(iter(orlo_)); giro = [a0]
    while orlo_[giro[-1]] != a0: giro.append(orlo_[giro[-1]])
    if len(giro) != len(orlo_): raise RuntimeError('buco dell\'occhio non semplice %d %d' % (len(giro), len(orlo_)))
    q = T[giro] - E; ab = np.stack([q @ t + .3, q @ v], 1); an = np.arctan2(ab[:, 1], ab[:, 0]); N = len(giro)
    iF = int(np.argmin(np.abs(an))); giro = giro[iF:] + giro[:iF]; an = np.r_[an[iF:], an[:iF]]; ab = np.r_[ab[iF:], ab[:iF]]; sopra = an[1] > 0; iR = int(np.argmin(math.pi - np.abs(an)))
    x = np.empty(N); alto = np.empty(N, bool); x[:iR + 1] = np.cos(np.pi * np.arange(iR + 1) / iR); alto[:iR + 1] = sopra; m = N - iR; x[iR:] = -np.cos(np.pi * np.arange(m) / m); alto[iR + 1:] = not sopra
    A = np.empty((N, 2))
    for k in (True, False): a, b = PF.orlo(x[alto == k], k); A[alto == k] = np.stack([a + .3, b], 1)
    def appoggia(ab_):                                         # dal piano dell'occhio alla pelle delle palpebre
        cc = np.linspace(27, 2, 126); Q = E + (ab_[:, 0] - .3)[:, None] * t + ab_[:, 1][:, None] * v; W = Q[:, None] + cc[None, :, None] * g
        d = fc.val(TT(W.reshape(-1, 3))).reshape(len(ab_), -1); k = (d < 0).argmax(1); k = np.clip(k, 1, 125); i = np.arange(len(k)); d0, d1 = d[i, k - 1], d[i, k]; w = d0 / (d0 - d1 + 1e-12); return Q + (cc[k - 1] + (cc[k] - cc[k - 1]) * w)[:, None] * g
    R0 = appoggia(A); B = T[giro]; cen = A.mean(0); anelli, abr, pesi = [], [], []
    M = np.c_[ab, np.ones(N)]; Ub = np.array([uvv[j] for j in giro]); C, *_ = np.linalg.lstsq(M, Ub, rcond=None); aff = lambda z: np.c_[z, np.ones(len(z))] @ C; res = Ub - aff(ab)
    uv = []
    for s_, sp in ((.70, 0), (.42, 0), (.20, .25), (.07, .38)):
        p = R0 * (1 - s_) + B * s_; p = MT(fc.posa(TT(p), 3, .05)); nn = fc.grad(TT(p)) @ PF.RT; p = p + nn * sp; anelli.append(p); z = A * (1 - s_) + ab * s_; uv.append(aff(z) + res * s_); pesi.append(s_)
    fuori = A - cen; fuori /= np.linalg.norm(fuori, axis=1, keepdims=True) + 1e-9; w3 = fuori[:, :1] * t + fuori[:, 1:] * v
    giu_ = cen + (A - cen) * .84 - [.3, 0]; rb = np.sqrt(np.maximum((PF.R_OCCHIO - .9) ** 2 - (giu_ ** 2).sum(1), 1.)); R2 = E + giu_[:, :1] * t + giu_[:, 1:] * v + rb[:, None] * g
    anelli += [R0, R0 * .72 + R2 * .28 - w3 * .1, R2]; uv += [aff(A), aff(cen + (A - cen) * .86), aff(cen + (A - cen) * .70)]; pesi += [0, 0, 0]
    n0 = len(P.V); Vn = TT(np.concatenate(anelli)); idx = [giro] + [[n0 + k * N + i for i in range(N)] for k in range(len(anelli))]; uvr = [Ub] + uv
    P.F = [P.F[i] for i in resto]; P.UV = [P.UV[i] for i in resto]
    for k in range(len(idx) - 1):
        for i in range(N): j = (i + 1) % N; P.F.append((idx[k][i], idx[k][j], idx[k + 1][j], idx[k + 1][i])); P.UV.append(tuple(map(tuple, (uvr[k][i], uvr[k][j], uvr[k + 1][j], uvr[k + 1][i]))))
    m0 = len(P.V); P.V = np.r_[P.V, Vn]
    for k in P.d: P.d[k] = np.r_[P.d[k], np.zeros((len(Vn),) + P.d[k].shape[1:])]
    # pesi per chiudere gli occhi: 1 sull'orlo, sfuma in su e in giu'
    T = MT(P.V); q = T - E; b = q @ v; vic = np.linalg.norm(q, axis=1) < 30; rr = np.maximum(PF.rima(T), 0); inn = np.zeros(len(P.V), bool); inn[m0 + (len(anelli) - 3) * N:] = True; rr[inn] = 0
    w = np.clip(1 - rr / 11.5, 0, 1); w = w * w * (3 - 2 * w); w[~vic] = 0; an_ = np.clip(1 - np.abs((q @ t + .3) / 15.8) ** 4, 0, 1); mid = -.6 * np.clip((q @ t + .3) / 14.2, -1, 1)
    P.dato('w_pal_su', np.where(b > mid, w * an_, 0)); P.dato('w_pal_giu', np.where(b <= mid, w * an_, 0)); P.dato('palpebra', np.where(vic, np.clip(1 - rr / 3.2, 0, 1), 0)); P.dato('umido', np.where(inn, 1., 0.))
    P.pulisci = True; return P

def compatta(P):
    usati = sorted({i for f in P.F for i in f}); mp = {j: i for i, j in enumerate(usati)}; P.V = P.V[usati]; P.F = [tuple(mp[i] for i in f) for f in P.F]
    for k in P.d: P.d[k] = P.d[k][usati]
    return P

# ---------- orecchio: foglia a coppa, tubolare alla base, aperta in avanti ----------
def orecchio(uv_f, uv_d, nu=13, nv=10):
    O = np.array([46., -35., 55.]); L = 146.; u = np.linspace(0, 1, nu + 1); v = np.linspace(-1, 1, nv + 1); dirz = n_([.93, .25, .22])
    C = O + np.outer(u * L, dirz) + np.outer(7 * np.sin(np.pi * u * .85), [0, 0, 1]) + np.outer(u ** 2.2, [-4, -13, -20.]); Td = n_(np.gradient(C, axis=0))
    w = tabella(u, [0, .10, .26, .44, .62, .80, .92, .975, 1], [15, 20.5, 28, 31, 28.5, 20, 10.5, 5.5, 1.6]); al = tabella(u, [0, .1, .25, .5, .8, 1], [2.25, 1.95, 1.45, 1.0, .72, .5]); rho = w / al
    ap = np.array([[.30, -.93, .02]] * (nu + 1)); tw = tabella(u, [0, .3, 1], [.35, .05, -.22])
    ap = n_(ap - (ap * Td).sum(1, keepdims=True) * Td); Wd = n_(np.cross(Td, ap)); Wd = np.where(Wd[:, 2:] < 0, -Wd, Wd)
    c, s = np.cos(tw)[:, None], np.sin(tw)[:, None]; ap, Wd = ap * c + Wd * s, Wd * c - ap * s
    V, F, UV = [], [], []; onda = lambda i, j: .7 * math.sin(i * 1.7 + j * .9) * (abs(v[j]) ** 3)
    def punto(i, j, lato):
        a = v[j] * al[i]; p = C[i] + Wd[i] * rho[i] * math.sin(a) + ap[i] * rho[i] * (1 - math.cos(a)); nl = -Wd[i] * math.sin(a) + ap[i] * math.cos(a); th = (1 - .15 * abs(v[j]) ** 2) * (3.4 - 1.9 * u[i]); piega = 1.1 * math.exp(-((v[j] - .15) / .16) ** 2) * math.sin(math.pi * min(1, u[i] * 1.25)) if lato > 0 else 0
        return p + nl * (lato * th * .5 + piega) + Wd[i] * onda(i, j)
    ie, ii = {}, {}
    for i in range(nu + 1):
        for j in range(nv + 1):
            ie[i, j] = len(V); V.append(punto(i, j, -1 if 0 < j < nv and i < nu else 0))
    for i in range(nu + 1):
        for j in range(nv + 1):
            if 0 < j < nv and i < nu: ii[i, j] = len(V); V.append(punto(i, j, 1))
            else: ii[i, j] = ie[i, j]
    lw = w / 31.
    def q(i, j, rett): x0, y0, x1, y1 = rett; return (x0 + (x1 - x0) * (.5 + .5 * v[j] * lw[i]), y0 + (y1 - y0) * u[i])
    for i in range(nu):
        for j in range(nv):
            f = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]; F.append(tuple(ie[k] for k in f)); UV.append(tuple(q(*k, uv_f) for k in f)); F.append(tuple(ii[k] for k in f[::-1])); UV.append(tuple(q(*k, uv_d) for k in f[::-1]))
    P = Pezzo(TT(np.array(V)), F, UV); uu = np.zeros(len(V)); vv = np.zeros(len(V)); dentro = np.zeros(len(V))
    for (i, j), k in ii.items(): uu[k], vv[k], dentro[k] = u[i], v[j], 1 if 0 < j < nv and i < nu else .5
    for (i, j), k in ie.items(): uu[k], vv[k] = u[i], v[j]
    # orientamento: fuori = lontano dalla coppa
    N = P.normali(); ref = np.array([(TT(C[i] - ap[i] * 40) - TT(C[i])) for i in range(nu + 1)]); k = ie[5, nv // 2]
    if N[k] @ ref[5] < 0: P.F = [f[::-1] for f in P.F]; P.UV = [x[::-1] for x in P.UV]
    P.dato('orecchio_u', uu); P.dato('orecchio_v', vv); P.dato('orecchio_dentro', dentro); P.dato('orecchio', 1.); P.dir = Td @ PF.RT.T; P.linea = TT(C); return P

# ---------- corno: arco all'indietro, chiglia davanti, anelli di crescita ----------
def linea_corno(n=400, lun=335.):
    s = np.linspace(0, 1, n); th = np.radians(68 - 114 * s ** .95); fi = np.radians(9 + 17 * s + 8 * np.sin(np.pi * s)); d = np.stack([np.sin(fi), np.cos(fi) * np.cos(th), np.cos(fi) * np.sin(th)], 1); h = lun / (n - 1)
    C = np.array([24.5, -72., 98.]) + np.r_[np.zeros((1, 3)), np.cumsum((d[1:] + d[:-1]) / 2 * h, 0)]; return s, C, d
FASE = lambda s: 31 * (1 - (1 - np.clip(s / .86, 0, 1)) ** 1.35)               # numero d'ordine dell'anello lungo il corno
def corno(rett, nf=12):
    s, C, d = linea_corno(); fs = FASE(s); liv = [0.]; tot = fs.max(); k = .5
    while k < tot - .2: liv.append(float(np.interp(k, fs, s))); k += .5
    liv = [x for x in liv if x < .80]; liv += list(np.linspace(liv[-1] + .025, .995, 9)); V, F, UV = [], [], []; x0, y0, x1, y1 = rett; giri = []
    for i, z in enumerate(liv):
        c = np.array([np.interp(z, s, C[:, a]) for a in range(3)]); t = n_([np.interp(z, s, d[:, a]) for a in range(3)]); av = n_(np.array([0, -t[2], t[1]])); av = n_(av - t * (av @ t)); la = n_(np.cross(t, av)); la = la if la[0] > 0 else -la      # av: spigolo davanti/sopra; la: fuori
        tw = .55 * z; av, la = av * math.cos(tw) + la * math.sin(tw), la * math.cos(tw) - av * math.sin(tw); sc = max(1 - .90 * z ** 1.22, .05); a0, b0 = 24.5 * sc, 17.5 * sc; g = []
        fa = float(np.interp(z, s, fs)); amp = 1.55 * np.clip(1 - z / .84, 0, 1) ** .6 * (0 if i == 0 else 1); cr = (.5 + .5 * math.cos(2 * math.pi * fa)) ** 1.5; irr = 1 + .45 * math.sin(fa * 2.39) * math.cos(fa * .9)
        for j in range(nf):
            f = 2 * math.pi * j / nf; co, si = math.cos(f), math.sin(f); r = 1 / math.sqrt((co / a0) ** 2 + (si / b0) ** 2) * (1 + .10 * math.exp(-(min(f, 2 * math.pi - f) / .42) ** 2)); dav = .45 + .55 * (.5 + .5 * co) ** .7
            g.append(len(V)); V.append(c + (av * co + la * si) * (r + amp * irr * (cr - .35) * dav))
        giri.append(g)
    vv = np.array(liv) / liv[-1]; punta = len(V); V.append(np.array([np.interp(1, s, C[:, a]) for a in range(3)]) + d[-1] * 1.5)
    for i in range(len(giri) - 1):
        for j in range(nf): k = (j + 1) % nf; F.append((giri[i][j], giri[i][k], giri[i + 1][k], giri[i + 1][j])); U = lambda jj: x0 + (x1 - x0) * jj / nf; Y = lambda ii: y0 + (y1 - y0) * vv[ii]; UV.append(((U(j), Y(i)), (U(j + 1), Y(i)), (U(j + 1), Y(i + 1)), (U(j), Y(i + 1))))
    for j in range(nf): k = (j + 1) % nf; F.append((giri[-1][j], giri[-1][k], punta)); UV.append(((x0 + (x1 - x0) * j / nf, y1), (x0 + (x1 - x0) * (j + 1) / nf, y1), (x0 + (x1 - x0) * (j + .5) / nf, y1)))
    P = Pezzo(TT(np.array(V)), F, UV); N = P.normali(); k = giri[4][0]
    if N[k] @ (P.V[k] - P.V[giri[4]].mean(0)) < 0: P.F = [f[::-1] for f in P.F]; P.UV = [x[::-1] for x in P.UV]
    P.dato('testa', 1.); return P

# ---------- zoccolo: due unghioni con parete inclinata e suola ----------
def zoccolo(cx, cy, rett, osso, nf=12, sc=1.):
    T_ = Pezzo()
    for lato in (-1, 1):
        V, F, UV, giri = [], [], [], []; x0, y0, x1, y1 = rett; liv = [(0., .040, .92, .80), (.18, .034, 1.02, .92), (.55, .019, 1.06, 1.05), (.92, .003, 1.10, 1.17), (1., .0, 1.05, 1.13)]
        for z, h, w, l in liv:
            g = []
            for j in range(nf):
                f = 2 * math.pi * j / nf; co, si = math.cos(f), math.sin(f); e = 2 / 2.35; X = .0118 * w * np.sign(si) * abs(si) ** e; Y = -.0265 * l * np.sign(co) * abs(co) ** e            # co=1 punta (avanti)
                if si * lato < 0: X *= .80                    # faccia interna piatta
                Y += -.0125 * z - .004; pun = max(0, co); X *= 1 - .30 * pun ** 3; X += -lato * .0022 * pun * (z + .3); hh = h * (1 - .20 * max(0, -co)) if 0 < h < .036 else h * (1 - .28 * max(0, -co)); g.append(len(V)); V.append((cx + lato * .0128 + X * sc, cy + Y * sc, hh))
            giri.append(g)
        c = len(V); V.append(np.mean([V[k] for k in giri[-1]], 0) + [0, 0, .0015])
        for i in range(len(giri) - 1):
            for j in range(nf): k = (j + 1) % nf; F.append((giri[i][j], giri[i][k], giri[i + 1][k], giri[i + 1][j])); U = lambda jj: x0 + (x1 - x0) * jj / nf; Y = lambda ii: y0 + (y1 - y0) * (1 - liv[ii][0]); UV.append(((U(j), Y(i)), (U(j + 1), Y(i)), (U(j + 1), Y(i + 1)), (U(j), Y(i + 1))))
        for j in range(nf): k = (j + 1) % nf; F.append((giri[-1][j], giri[-1][k], c)); UV.append(((x0 + (x1 - x0) * j / nf, y0 + .004), (x0 + (x1 - x0) * (j + 1) / nf, y0 + .004), (x0 + (x1 - x0) * (j + .5) / nf, y0)))
        P = Pezzo(np.array(V), F, UV); N = P.normali(); k = giri[2][nf // 4]
        if N[k] @ (P.V[k] - P.V[giri[2]].mean(0)) < 0: P.F = [f[::-1] for f in P.F]; P.UV = [x[::-1] for x in P.UV]
        T_.unisci(P)
    T_.dato(osso, 1.); return T_

# ---------- bulbo con cornea sporgente; la pupilla resta orizzontale rispetto al terreno ----------
def bulbo(nf=22):
    g = PF.SGUARDO; su = np.array([0, 0, 1.]) @ PF.RT; o = n_(np.cross(su, g)); o = o if o[1] < 0 else -o; v = n_(np.cross(g, o)); v = v if v @ su > 0 else -v; R = PF.R_OCCHIO - .25
    V, F, UV, giri = [], [], [], []; lim = math.radians(54); cz = 4.4; rc = math.hypot(R * math.sin(lim), R * math.cos(lim) - cz)
    for th in np.radians([6, 14, 23, 32, 41, 49, 54, 62, 78, 104]):
        r = R if th >= lim else (lambda c: c)(cz * math.cos(th) + math.sqrt(max(rc * rc - (cz * math.sin(th)) ** 2, 0))); gg = []
        for j in range(nf): f = 2 * math.pi * j / nf; p = PF.OCCHIO + r * (g * math.cos(th) + (o * math.cos(f) + v * math.sin(f)) * math.sin(th)); gg.append(len(V)); V.append(p); UV.append((.5 + .5 * math.cos(f) * th / math.radians(104), .5 + .5 * math.sin(f) * th / math.radians(104)))
        giri.append(gg)
    c = len(V); V.append(PF.OCCHIO + g * (cz + rc)); UV.append((.5, .5)); uvv = UV; FF, UU = [], []
    for j in range(nf): k = (j + 1) % nf; FF.append((c, giri[0][j], giri[0][k]))
    for i in range(len(giri) - 1):
        for j in range(nf): k = (j + 1) % nf; FF.append((giri[i][j], giri[i + 1][j], giri[i + 1][k], giri[i][k]))
    P = Pezzo(TT(np.array(V)), FF, [tuple(uvv[i] for i in f) for f in FF]); N = P.normali()
    if N[c] @ (PF.RT @ g) < 0: P.F = [f[::-1] for f in P.F]; P.UV = [x[::-1] for x in P.UV]
    P.dato('occhio', 1.); return P

# ---------- lingua e denti (coordinate della mandibola) ----------
def lingua_denti():
    m2t = lambda p: TT(PF.ruota_mand(np.array(p, float), PF.APRE)); V, F, giri = [], [], []; ys = np.linspace(-108, -199, 11)
    for i, y in enumerate(ys):
        z = i / 10; w = tabella(z, [0, .5, .8, .93, 1], [12, 11.5, 10.5, 7.5, 2.5]); h = tabella(z, [0, .5, .85, 1], [8, 6, 4, 1.5]); zc = tabella(z, [0, .4, .8, 1], [-3, -1.5, 1.0, 2.6]); g = []
        for j in range(8): f = 2 * math.pi * j / 8; co, si = math.cos(f), math.sin(f); g.append(len(V)); V.append((w * co, y, zc + h * .5 * si - (1.2 * math.exp(-(co / .3) ** 2) if si > .5 else 0)))
        giri.append(g)
    for i in range(10):
        for j in range(8): k = (j + 1) % 8; F.append((giri[i][j], giri[i][k], giri[i + 1][k], giri[i + 1][j]))
    F.append(tuple(giri[-1])); L = Pezzo(m2t(V), F, [((0, 0),) * len(f) for f in F]); N = L.normali(); a = giri[5][2]
    if N[a] @ (L.V[a] - L.V[giri[5]].mean(0)) < 0: L.F = [f[::-1] for f in L.F]
    z = np.array([-(np.array(v)[1] + 108) / 91 for v in V]); L.dato('w_lingua1', np.clip(1 - np.abs(z - .35) / .4, 0, 1) + (z < .35) * .0); L.dato('w_lingua2', np.clip((z - .4) / .35, 0, 1)); L.dato('w_mandibola', np.clip(1 - L.d['w_lingua1'] - L.d['w_lingua2'], 0, 1))
    tot = L.d['w_lingua1'] + L.d['w_lingua2'] + L.d['w_mandibola']
    for k in ('w_lingua1', 'w_lingua2', 'w_mandibola'): L.d[k] /= tot
    L.dato('colore', np.tile([.50, .23, .21], (len(V), 1)))
    for k in range(4):                                         # quattro incisivi per lato: arcata bassa, sopra la capra ha solo il cuscinetto
        for sg in (1, -1):
            a = (k + .5) * .235 * sg; c = np.array([math.sin(a) * 13.5, -189 - math.cos(a) * 11.5, 0]); o = np.array([math.cos(a), math.sin(a), 0]); f_ = np.array([math.sin(a), -math.cos(a), 0]); h = 8.6 - k * .7; D = [];
            for zz, ww, tt in ((-3., 1.5, 1.6), (h * .55, 2.1, 1.25), (h, 1.95, .45)): D += [c + o * sx * ww + f_ * (sy * tt + zz * .16) + np.array([0, 0, zz]) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            FD = [(i * 4 + j, i * 4 + (j + 1) % 4, i * 4 + 4 + (j + 1) % 4, i * 4 + 4 + j) for i in range(2) for j in range(4)] + [(8, 9, 10, 11)]; Q = Pezzo(m2t(D), FD, [((0, 0),) * 4 for _ in FD]); N = Q.normali()
            if N[6] @ (Q.V[6] - Q.V[4:8].mean(0)) < 0: Q.F = [f[::-1] for f in Q.F]
            Q.dato('w_mandibola', 1.); Q.dato('colore', np.tile([.74, .66, .48], (12, 1))); L.unisci(Q)
    return L
