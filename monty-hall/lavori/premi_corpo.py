# Capra, montaggio della meta' destra: maglia + palpebre + orecchio, lunghezza e verso del pelo (numpy; usato da pittura e da Blender)
import numpy as np, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import premi_forma as PF, premi_pezzi as PZ
TT, MT, n_ = PF.testa_mondo, PF.mondo_testa, PZ.n_
LARGA = .62                                                    # la texture e' 0,62 : 1 (1270 x 2048)
ss = lambda x, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((np.asarray(x, float) - a) / (b - a), 0, 1))
ORE = ((.415, .555, .505, .765), (.512, .555, .602, .765))      # riquadri uv dell'orecchio: fuori, dentro

def gauss(p, c, r): q = (p - np.array(c)) / np.array(r); return np.exp(-(q * q).sum(1))

def pelo_verso(P):
    V = P.V; N = P.normali(); T = MT(V); M = PF.ruota_mand(T, -PF.APRE); x, y, z = V.T; tx, ty, tz = T.T; nz = N[:, 2]; ore = P.d['orecchio'] > .5
    su_testa = ss(-ty, -6, 26) * ss(tz, -95, -60); collo = ss((V - PF.NUCA) @ np.array([0, -.55, .83]), -.36, -.24) * (1 - su_testa)
    tronco = 1 - ss(z, .44, .38) * ss(np.abs(x), .045, .062)
    L = np.full(len(V), .0175); alto = ss(nz, .45, .9)
    L += .013 * np.exp(-(x / .026) ** 2) * alto * (1 - su_testa)                                                                  # cresta dorsale
    L += .017 * ss(z, .47, .37) * ss(-nz, .1, .8) * tronco + .012 * ss(-y, .25, .33) * ss(z, .66, .56)                              # ventre, petto
    L += .006 * collo + .010 * collo * ss(-N[:, 1], .3, .9) + .015 * ss(y, .285, .36) * ss(z, .40, .47) * ss(z, .67, .60)            # collo, gola, culotte
    gamba = ss(z, .43, .28) * (1 - tronco * ss(z, .33, .37)); L = L * (1 - gamba) + gamba * (.0046 + .0055 * ss(z, .24, .36))
    L += .006 * gauss(V, (.082, -.212, .098), (.03, .016, .02)) + .006 * gauss(V, (.0825, .372, .100), (.03, .016, .02)); L *= 1 - ss(z, .040, .030)
    Lt = np.full(len(V), .0082); Lt += .012 * ss(tz, 92, 112) * ss(-ty, 118, 96) * ss(-ty, 20, 45) + .004 * ss(-tz, 20, 50) + .003 * ss(np.abs(tx), 38, 48) * ss(-ty, 90, 50)   # ciuffo, sotto la mandibola, guance
    Lt -= .0034 * ss(-ty, 128, 172); Lt -= .0016 * ss(-ty, 180, 200)
    nudo = np.maximum(naso(T), P.d['palpebra']); lab = labbra(T, M); Lt *= (1 - ss(nudo, .15, .7)) * (1 - ss(lab, .3, .8)); L = L * (1 - su_testa) + Lt * su_testa
    coda = ss(y, .392, .408) * ss(z, .665, .685); L = L * (1 - coda) + .030 * coda
    L *= 1 - P.d['bocca']; L[ore] = (.0055 * (1 - P.d['orecchio_dentro']) + .0012 * P.d['orecchio_dentro'])[ore]
    # verso
    D = np.stack([.35 * x / .12 * alto, .62 + .35 * alto, -.80 * (1 - .75 * alto)], 1)
    asse_c = n_(np.array([0, -.235, .585]) - PF.NUCA); D = D * (1 - collo)[:, None] + collo[:, None] * (asse_c + np.array([0, .10, -.35])); petto = ss(-y, .27, .33) * ss(z, .66, .58); D = D * (1 - petto)[:, None] + petto[:, None] * np.array([0, .15, -1.])
    cos_ = ss(y, .16, .26) * ss(z, .68, .56); D = D * (1 - cos_)[:, None] + cos_[:, None] * np.array([.05, .38, -.92]); D = D * (1 - gamba)[:, None] + gamba[:, None] * np.array([0, .10, -1.])
    W = np.array([0, -112., 98.]); r = T - W; dt = n_(r) + .42 * np.stack([np.sin(ty * .11 + tz * .07 + k) + .6 * np.sin(tx * .19 - tz * .13 + 2 * k) for k in (0., 2.1, 4.2)], 1) * np.array([.7, 1, 1.]); ind = np.array([.25, .82, -.45]); g = ss(np.abs(tx) * 1.0 - (tz - 40) * .35, 24, 48) * ss(-ty, 190, 150); dt = dt * (1 - g)[:, None] + ind * g[:, None]; sotto = ss(-tz, -2, 14); dt = dt * (1 - sotto)[:, None] + np.array([0, .8, -.6]) * sotto[:, None]
    D = D * (1 - su_testa)[:, None] + su_testa[:, None] * (dt @ PF.RT.T); D = D * (1 - coda)[:, None] + coda[:, None] * np.array([0, .25, .97])
    if ore.any(): D[ore] = P.dir_ore[ore]
    vic = [[] for _ in V]
    for f in P.F:
        for a, b in zip(f, f[1:] + f[:1]): vic[a].append(b); vic[b].append(a)
    mez = np.abs(x) < 1e-6; Lm = L.copy()
    for _ in range(6):
        D = n_(D - (D * N).sum(1, keepdims=True) * N); m = np.array([D[v].mean(0) if v else D[i] for i, v in enumerate(vic)]); D[~ore] = (.4 * D + .6 * m)[~ore]; D[mez, 0] = 0
    for _ in range(2): m = np.array([Lm[v].mean() if v else Lm[i] for i, v in enumerate(vic)]); Lm = np.where((Lm > .0004) & ~ore, .5 * Lm + .5 * m, Lm)
    D = n_(D - (D * N).sum(1, keepdims=True) * N); P.dato('pelo', np.clip(Lm, 0, .06)); P.dato('verso', D); P.dato('su_testa', su_testa); return P

def naso(T):
    """cuoio nudo fra le narici: 1 dentro, sfuma in 3 mm (coordinate della testa, mm)"""
    x, y, z = np.abs(T[:, 0]), T[:, 1], T[:, 2]; w = np.interp(z, [6, 13, 21, 28, 35, 43, 48, 53], [3, 3.5, 6, 13.5, 18.5, 19.5, 14, 0]); return ss(w - x, -2.2, 1.4) * ss(-y, 196, 203) * ss(z, 5, 9)
def labbra(T, M):
    x = np.abs(T[:, 0]); s = ss(T[:, 2], 9.5, 5.0) * ss(T[:, 2], -6, -1) * ss(-T[:, 1], 142, 156); i = ss(M[:, 2], -3.2, 1.0) * ss(M[:, 2], 9, 5) * ss(-M[:, 1], 142, 156); return np.maximum(s, i)

def meta(LAV):
    """meta' destra completa (bocca aperta): corpo con palpebre + orecchio"""
    d = np.load(LAV + 'mezza.npz'); F, L, uv = d['F'], d['L'], d['uv']; P = PZ.Pezzo(d['V'], [tuple(int(i) for i in f if i >= 0) for f in F], [[uv[i] for i in l if i >= 0] for l in L]); reg = d['regione']
    b = np.zeros(len(P.V)); c = np.zeros(len(P.V))
    for f, r in zip(P.F, reg):
        for i in f: b[i] += r == 3; c[i] += 1
    P.dato('bocca', b / np.maximum(c, 1)); PZ.palpebre(P, PF.capra(False)); PZ.compatta(P); P.dato('orecchio', 0.); n = len(P.V)
    O = PZ.orecchio(*ORE); P.unisci(O); P.nc = n; P.dir_ore = np.zeros_like(P.V); k = P.d['orecchio_u'][n:]; P.dir_ore[n:] = np.stack([np.interp(k, np.linspace(0, 1, len(O.dir)), O.dir[:, a]) for a in range(3)], 1); P.linea_ore = O.linea
    pelo_verso(P); P.UV = [tuple((u / LARGA, v) for u, v in f) for f in P.UV]; return P

def chiudi(V, w): return TT(PF.ruota_mand(MT(V), 0) * 0 + _ruota_pesata(MT(V), -PF.APRE * .965 * w))
def _ruota_pesata(p, a):
    c, s = np.cos(a), np.sin(a); q = p.copy(); y, z = p[:, 1] - PF.ATM[1], p[:, 2] - PF.ATM[2]; q[:, 1] = PF.ATM[1] + c * y - s * z; q[:, 2] = PF.ATM[2] + s * y + c * z; return q
def peso_mandibola(V):
    """1 sulla mandibola, 0 sul cranio, sfumato nella guancia (posa a bocca aperta)"""
    T = MT(V); y, z = PF.ATM[1] - T[:, 1], PF.ATM[2] - T[:, 2]; r = np.hypot(y, z); fi = np.degrees(np.arctan2(z, np.maximum(y, 1e-3))); fi = np.where(y < 0, 90 + np.degrees(np.arctan2(-y, np.maximum(z, 1e-3))), fi); A = np.degrees(PF.APRE)
    linea = np.interp(r, [0, 60, 100, 140, 175], [34, 24, 15.5, 12.0, 10.6]); aperto = ss(r, 92, 112); lo = linea - (1 - aperto) * 16 + aperto * A * .30; hi = linea + A * (.70 + .3 * (1 - aperto)) + (1 - aperto) * 14
    w = ss(fi, lo, hi); return w * ss(r, 14, 44) * (1 - ss(fi, 74, 108)) * (1 - ss(r, 205, 235))
