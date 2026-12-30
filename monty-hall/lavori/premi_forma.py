# Forma della capra: campi di distanza fusi (numpy). Si usa da premi_capra.py dentro Blender.
# Assi di Blender: x a destra, -y avanti (muso), z in alto. Metri. Piedi a z=0, perno fra le zampe.
# La testa ha un suo riferimento in millimetri: origine sul condilo occipitale, palato orizzontale,
# misure prese da una scansione di cranio vero di capra (vedi FONTI-premi.txt).
import numpy as np
from concurrent.futures import ThreadPoolExecutor
F = np.float32

# ---------- posa di riferimento ----------
NUCA = np.array([0, -.450, .880])          # condilo occipitale nel mondo
SCALA = .00109                             # mm del cranio -> metri: testa un po' piu' grande del vero, si legge meglio da lontano
GIU = np.radians(17)                       # il muso guarda in basso di 17 gradi
APRE = np.radians(13)                      # la bocca si modella aperta e si richiude con l'osso
ATM = np.array([0, -44., 34.])             # articolazione della mandibola (mm, testa)
OCCHIO = np.array([40.6, -97.4, 64.])       # centro del bulbo (mm, testa)
R_OCCHIO = 14.6
SGUARDO = np.array([.905, -.41, .09]); SGUARDO /= np.linalg.norm(SGUARDO)

_c, _s = np.cos(GIU), np.sin(GIU)
# colonne = assi della testa espressi nel mondo (y' indietro, z' in alto)
RT = np.array([[1, 0, 0], [0, _c, -_s], [0, _s, _c]])   # mondo = RT @ testa
def testa_mondo(p): return np.asarray(p, float) @ RT.T * SCALA + NUCA
def mondo_testa(P): return (np.asarray(P) - NUCA) @ RT / SCALA
def ruota_mand(p, a):
    """ruota i punti (mm, testa) attorno all'articolazione: a>0 apre la bocca"""
    c, s = np.cos(a), np.sin(a); q = np.array(p, float, copy=True); y, z = q[..., 1] - ATM[1], q[..., 2] - ATM[2]
    q[..., 1] = ATM[1] + c * y - s * z; q[..., 2] = ATM[2] + s * y + c * z
    return q

# ---------- mattoni ----------
def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k * .25
def smax(a, b, k): return -smin(-a, -b, k)

def ellisse(c, r, R=None):
    c = np.array(c, F); r = np.array(r, F); R = None if R is None else np.array(R, F)
    def f(p):
        q = p - c
        if R is not None: q = q @ R
        a = q / r; k0 = np.sqrt((a * a).sum(1)); b = a / r; k1 = np.sqrt((b * b).sum(1)) + 1e-9
        return k0 * (k0 - 1) / k1
    m = r.max() if R is not None else r
    return f, c - m, c + m

def catena(pt, rr, k=None, asse=None, rap=1.):
    """tubo a raggio variabile lungo una curva morbida (niente gradini: minimo parabolico fra i campioni);
    asse/rap = sezione schiacciata lungo una direzione"""
    pt = np.array(pt, float); rr = np.array(rr, float); asse = None if asse is None else np.array(asse, float) / np.linalg.norm(asse)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pt, axis=0), axis=1) ** .75)]
    n = int(np.clip(np.ceil(np.linalg.norm(np.diff(pt, axis=0), axis=1).sum() / (.42 * rr.min())), 2 * len(pt), 60)) + 1
    if len(pt) > 2: pt = np.stack([liscia(s, pt[:, a], n)[1] for a in range(3)], 1); rr = liscia(s, rr, n)[1]
    else: t = np.linspace(0, 1, n)[:, None]; pt = pt[0] * (1 - t) + pt[1] * t; rr = rr[0] * (1 - t[:, 0]) + rr[1] * t[:, 0]
    m = rr.max() / min(1., rap); lo, hi = pt.min(0) - m, pt.max(0) + m
    M = np.eye(3) if asse is None else np.eye(3) + np.outer(asse, asse) * (1 / rap - 1)
    C, R, M = (pt @ M).astype(F), rr.astype(F), M.astype(F); sc = F(min(1., rap)) if asse is not None else F(1)
    def f(p):
        q = p @ M; D = np.empty((len(C), len(q)), F)
        for i in range(len(C)): e = q - C[i]; D[i] = np.sqrt(np.einsum('ij,ij->i', e, e)) - R[i]
        i = D.argmin(0); j = np.arange(len(q)); c = np.clip(i, 1, len(C) - 2); a, b, d = D[c - 1, j], D[c, j], D[c + 1, j]; h = a - 2 * b + d
        t = np.clip(np.where(h > 1e-9, .5 * (a - d) / np.maximum(h, 1e-9), i - c), -1, 1)
        return np.minimum(b - .25 * (a - d) * t, D[i, j]) * sc
    return f, lo, hi

def liscia(x, y, n=400):
    """interpolazione cubica monotona di una tabella, ricampionata fitta"""
    x = np.asarray(x, float); y = np.asarray(y, float)
    if x[0] > x[-1]: x, y = x[::-1], y[::-1]
    h = np.diff(x); d = np.diff(y) / h; m = np.zeros(len(x)); m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(x) - 1):
        if d[i - 1] * d[i] > 0:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
    X = np.linspace(x[0], x[-1], n); i = np.clip(np.searchsorted(x, X) - 1, 0, len(x) - 2); t = (X - x[i]) / h[i]
    Y = (2*t**3-3*t*t+1)*y[i] + (t**3-2*t*t+t)*h[i]*m[i] + (-2*t**3+3*t*t)*y[i+1] + (t**3-t*t)*h[i]*m[i+1]
    return X, Y

def fuso(o, d, su, tab):
    """corpo lungo un asse: righe (s, alto, basso, larghezza, pera, esp_su, esp_giu); alto/basso = quote lungo 'su'"""
    o = np.array(o, F); d = np.array(d, float); d /= np.linalg.norm(d); su = np.array(su, float); su -= d * (su @ d); su /= np.linalg.norm(su)
    lato = np.cross(d, su); lato = np.abs(lato).round(6); tab = np.array(tab, float); tab = tab[np.argsort(tab[:, 0])]
    C = [liscia(tab[:, 0], tab[:, j]) for j in range(1, 7)]; X = C[0][0].astype(F); C = [c[1].astype(F) for c in C]
    d, su = d.astype(F), su.astype(F); s0, s1 = tab[0, 0], tab[-1, 0]
    def f(p):
        q = p - o; s = q @ d; v = q @ su; u = np.abs(p[:, 0] - o[0]); sc = np.clip(s, s0, s1)
        al, ba, w, pe, nu, nd = (np.interp(sc, X, c).astype(F) for c in C)
        zc = (al + ba) * .5; h = np.maximum((al - ba) * .5, 1e-4); vv = (v - zc) / h
        ww = w * np.clip(1 - pe * np.clip(vv, -1.2, 1.2), .25, 2.); n = np.where(vv > 0, nu, nd)
        a = np.maximum(u / ww, 1e-4); b = np.maximum(np.abs(vv), 1e-4); r = (a ** n + b ** n) ** (1 / n)
        g = r ** (1 - n) * np.sqrt((a ** (n - 1) / ww) ** 2 + (b ** (n - 1) / h) ** 2)
        e = (r - 1) / np.maximum(g, .6 / np.maximum(ww, h)); fuori = np.abs(s - sc)
        return np.where(fuori > 0, np.sqrt(np.maximum(e, 0) ** 2 + fuori ** 2) + np.minimum(e, 0), e)
    P = np.array([np.array(o) + s * d + v * su for s in np.linspace(s0, s1, 30) for v in (tab[:, 1].max(), tab[:, 2].min())]); W = tab[:, 3].max() * 1.35
    lo, hi = P.min(0), P.max(0); lo[0] = -W; hi[0] = W
    return f, lo, hi

class Forma:
    """elenco ordinato di operazioni; valuta su punti qualunque, simmetrica in x"""
    BANDA = .03
    def __init__(s): s.op = []
    def _agg(s, modo, spazio, prim, k): f, lo, hi = prim; s.op.append((modo, spazio, f, np.array(lo, float), np.array(hi, float), k))
    def piu(s, prim, k, sp='c'): s._agg('+', sp, prim, k)
    def meno(s, prim, k, sp='c'): s._agg('-', sp, prim, k)
    def val(s, P, parte=None):
        P = np.array(P, F); P[:, 0] = np.abs(P[:, 0]); N = len(P); f = np.full(N, .2, F); cache = {'c': (P, 1.)}
        for modo, sp, g, lo, hi, k in s.op:
            if parte and sp not in parte: continue
            if sp not in cache:
                T = mondo_testa(P).astype(F)
                if sp == 'm': T = ruota_mand(T, -APRE).astype(F)
                cache[sp] = (T, SCALA)
            X, u = cache[sp]; m = (k + s.BANDA / u) if modo == '+' else k + 2e-3 / u
            i = np.nonzero(((X > lo - m) & (X < hi + m)).all(1))[0]
            if not len(i): continue
            d = g(X[i]) * F(u)
            f[i] = smin(f[i], d, F(k * u)) if modo == '+' else smax(f[i], -d, F(k * u))
        return f
    def grad(s, P, e=.0007):
        P = np.asarray(P, F); g = np.stack([s.val(P + np.eye(3, dtype=F)[a] * F(e)) - s.val(P - np.eye(3, dtype=F)[a] * F(e)) for a in range(3)], 1)
        return g / (np.linalg.norm(g, axis=1, keepdims=True) + 1e-12)
    def posa(s, P, giri=4, limite=.02):
        """porta i punti sulla superficie (passi di Newton)"""
        P = np.array(P, float); P0 = P.copy()
        for _ in range(giri):
            d = s.val(P); n = s.grad(P); P -= n * np.clip(d, -.006, .006)[:, None]
        q = np.linalg.norm(P - P0, axis=1) > limite; P[q] = P0[q]
        return P

def griglia(forma, lo, hi, h, fili=2, extra=None):
    """campo su griglia densa, calcolato solo nei blocchi vicini alla superficie"""
    lo, hi = np.array(lo, float), np.array(hi, float); B = 16; nb = np.ceil((hi - lo) / (h * B)).astype(int)
    A = np.full(tuple(nb * B), .02, F); ib = np.stack(np.meshgrid(*[np.arange(n) for n in nb], indexing='ij'), -1).reshape(-1, 3)
    cen = lo + (ib + .5) * B * h; fun = extra or forma.val; d = fun(cen.astype(F)); R = B * h * .5 * 1.7321 * 1.25
    for b in ib[d < -R]: A[tuple(slice(x * B, x * B + B) for x in b)] = -.02
    vic = ib[np.abs(d) <= R]; loc = np.stack(np.meshgrid(*[np.arange(B)] * 3, indexing='ij'), -1).reshape(-1, 3)
    def fai(gr):
        P = (lo + (gr[:, None, :] * B + loc[None]).reshape(-1, 3) * h).astype(F); v = fun(P).reshape(len(gr), B, B, B)
        for b, q in zip(gr, v): A[tuple(slice(x * B, x * B + B) for x in b)] = np.clip(q, -.02, .02)
    gruppi = np.array_split(vic, max(1, len(vic) // 40))
    with ThreadPoolExecutor(fili) as ex: list(ex.map(fai, gruppi))
    return A, lo

def maglia(A, lo, h, adatt=0.):
    """superficie a zero con OpenVDB (vertici, triangoli, quadrati)"""
    import openvdb
    g = openvdb.FloatGrid(.02); g.copyFromArray(A.astype(np.float32)); g.gridClass = openvdb.GridClass.LEVEL_SET
    V, T, Q = g.convertToPolygons(isovalue=0., adaptivity=adatt); return V.astype(float) * h + lo, T, Q

# ---------- la capra ----------
def corpo(F_):
    p, m = F_.piu, F_.meno
    # tronco: asse y; righe (y, dorso, ventre, semilarghezza, pera, esp su, esp giu)
    p(fuso((0, 0, 0), (0, 1, 0), (0, 0, 1), [
        (-.350, .575, .470, .030, .00, 2.0, 2.0), (-.325, .628, .428, .058, .02, 1.9, 2.0), (-.290, .676, .402, .080, .08, 1.8, 2.0),
        (-.245, .718, .385, .094, .24, 1.65, 2.0), (-.200, .737, .376, .106, .31, 1.6, 2.05), (-.150, .736, .370, .120, .32, 1.65, 2.1),
        (-.100, .727, .364, .133, .28, 1.8, 2.15), (-.050, .719, .358, .143, .28, 1.9, 2.2), (.000, .714, .354, .149, .27, 1.95, 2.2),
        (.050, .713, .354, .150, .25, 2.0, 2.2), (.100, .717, .364, .145, .20, 2.05, 2.2), (.150, .723, .388, .133, .12, 2.1, 2.1),
        (.200, .725, .425, .118, .04, 2.1, 2.0), (.250, .719, .462, .106, .00, 2.0, 2.0), (.300, .703, .500, .092, -.02, 2.0, 2.0),
        (.345, .675, .535, .070, -.04, 2.0, 2.0), (.385, .636, .570, .034, .0, 2.0, 2.0)]), .02)
    # spina dorsale appena segnata, garrese
    p(catena([(0, -.235, .722), (0, -.195, .738), (0, -.145, .731), (0, -.08, .717), (0, .0, .705), (0, .1, .708), (0, .19, .717), (0, .27, .703), (0, .33, .676)],
             [.013, .016, .014, .012, .011, .012, .014, .013, .012]), .035)
    # scapola, spalla, braccio, tricipite
    p(catena([(.026, -.185, .698), (.056, -.225, .632), (.084, -.272, .560), (.095, -.303, .512)], [.021, .037, .045, .040], .03, (1, 0, 0), .55), .05)
    p(ellisse((.098, -.300, .505), (.034, .040, .042)), .04)
    p(catena([(.100, -.300, .500), (.103, -.250, .468), (.103, -.212, .436)], [.036, .038, .031], .03), .035)
    p(ellisse((.098, -.205, .505), (.032, .058, .078), rotx(-18)), .045)
    p(ellisse((.036, -.300, .462), (.040, .036, .056)), .055)
                             # petto (pettorali)
    # anteriore: gomito, avambraccio, carpo, stinco, nodello, pastorale
    p(catena([(.103, -.185, .452), (.103, -.196, .428)], [.0165, .020]), .025)        # olecrano
    p(catena([(.102, -.214, .432), (.099, -.226, .392), (.094, -.234, .340), (.089, -.240, .298), (.086, -.243, .272)],
             [.034, .0315, .0245, .0190, .0185], .02, (1, 0, 0), .84), .03)
    p(catena([(.0855, -.246, .272), (.0845, -.247, .250), (.084, -.243, .232)], [.0205, .0205, .0165], .012, (1, 0, 0), 1.02), .014)   # carpo
    p(ellisse((.0845, -.226, .258), (.0125, .0105, .017)), .012)                      # pisiforme dietro il ginocchio
    p(catena([(.084, -.243, .235), (.083, -.240, .205), (.082, -.238, .160), (.082, -.238, .118)], [.0158, .0132, .0122, .0138], .012, (1, 0, 0), .88), .014)
    p(catena([(.0835, -.2255, .225), (.082, -.2235, .170), (.082, -.2235, .115)], [.0075, .0066, .0078], .008), .010)   # tendini flessori
    p(ellisse((.082, -.238, .098), (.0178, .0200, .0185)), .014)
    p(catena([(.082, -.240, .092), (.0815, -.254, .066), (.081, -.264, .046)], [.0165, .0150, .0185], .012), .014)
    p(ellisse((.081, -.266, .040), (.0235, .0255, .0140)), .012)
    # posteriore: anca, coscia, gluteo, grassella, gamba, garretto, stinco, nodello
    p(ellisse((.082, .172, .682), (.026, .034, .026)), .04)                           # punta dell'anca
    p(catena([(.070, .185, .685), (.066, .265, .672), (.047, .352, .632)], [.026, .036, .027], .03), .05)    # gluteo, ischio
    p(ellisse((.080, .272, .545), (.058, .102, .130), rotx(12)), .055)                 # coscia
    p(ellisse((.078, .332, .515), (.040, .044, .110), rotx(10)), .045)                 # bicipite femorale / semitendinoso
    p(catena([(.092, .235, .540), (.108, .188, .470), (.110, .178, .448)], [.052, .042, .034], .03), .04)    # quadricipite, grassella
    p(catena([(.108, .185, .448), (.106, .222, .408), (.099, .270, .362), (.092, .318, .318), (.088, .345, .292)],
             [.036, .0385, .0290, .0205, .0190], .025, (1, 0, 0), .80), .035)
    p(catena([(.092, .315, .425), (.090, .352, .372), (.087, .3835, .334), (.0865, .3895, .318)], [.0140, .0085, .0088, .0125], .02), .022)   # tendine d'Achille, calcagno
    p(catena([(.0960, .300, .400), (.0925, .335, .355), (.0885, .366, .318)], [.030, .024, .016], None, (1, 0, 0), .32), .02)
    p(catena([(.0865, .3890, .322), (.0860, .378, .290), (.0850, .366, .262)], [.0125, .0165, .0165], .015, (1, 0, 0), .92), .018)
    p(ellisse((.0865, .352, .288), (.0185, .0190, .0215)), .016)
    p(catena([(.0850, .364, .262), (.0840, .358, .230), (.0830, .351, .170), (.0825, .347, .120)], [.0172, .0148, .0130, .0145], .012, (1, 0, 0), .88), .016)
    p(catena([(.0845, .379, .245), (.083, .3665, .175), (.0825, .3620, .118)], [.0072, .0066, .0080], .008), .010)
    p(ellisse((.0825, .347, .100), (.0183, .0205, .0190)), .014)
    p(catena([(.0825, .345, .094), (.082, .331, .067), (.0815, .320, .047)], [.0168, .0152, .0188], .012), .014)
    p(ellisse((.0815, .317, .041), (.0238, .0258, .0142)), .012)
    # speroni (unghielli)
    for x, y, z in ((.082, -.216, .087), (.0825, .368, .088)):
        for s in (-1, 1): p(catena([(x + s * .0090, y, z), (x + s * .0100, y + .0055, z - .008)], [.0066, .0052]), .007)
    # piega del fianco, fossa del fianco, solchi
    p(catena([(.112, .165, .455), (.124, .110, .435), (.118, .05, .415)], [.016, .010, .008], .02, (1, 0, 0), .7), .045)
    m(ellisse((.150, .105, .655), (.026, .045, .036)), .05)
    m(catena([(.128, -.275, .60), (.140, -.170, .56), (.140, -.150, .47)], [.010, .010, .008], .02), .05)    # dietro la spalla
    m(ellisse((.000, .408, .560), (.010, .034, .075)), .05)                           # fra le natiche
    # collo: dal torace alla nuca
    b = np.array([0, -.235, .585]); a = NUCA + np.array([0, .004, -.022]); L = np.linalg.norm(a - b)
    p(fuso(b, a - b, (0, .82, .57), [(0, .130, -.135, .070, .06, 1.8, 2.0), (.25 * L, .100, -.106, .059, .06, 1.8, 2.0), (.5 * L, .076, -.082, .050, .04, 1.9, 2.0),
        (.72 * L, .064, -.068, .046, .0, 1.9, 2.0), (.9 * L, .058, -.062, .044, .0, 2.0, 2.0), (1.04 * L, .044, -.052, .040, .0, 2.0, 2.0)]), .045)
    p(catena([(0, -.215, .712), (0, -.285, .742), (0, -.350, .800), (0, -.405, .846), tuple(NUCA + [0, 0, .010]), tuple(NUCA + [0, -.046, .042])], [.018, .018, .018, .017, .016, .015]), .05)   # criniera (profilo alto)
    p(catena([tuple(NUCA + [.028, -.002, -.050]), (.038, -.392, .725), (.062, -.342, .612), (.084, -.316, .540)], [.014, .019, .025, .026]), .045)            # brachiocefalico
    p(catena([tuple(NUCA + [0, -.042, -.088]), (0, -.436, .706), (0, -.382, .605), (0, -.332, .545)], [.016, .017, .018, .018]), .035)
    p(ellisse((0, -.300, .515), (.070, .058, .105)), .08)                            # manubrio dello sterno, riempie il centro del petto                                              # trachea
    # radice della coda (la coda vera e' un pezzo a parte)
    p(catena([(0, .320, .678), (0, .368, .672), (0, .402, .688), (0, .424, .722), (0, .430, .765)], [.027, .0235, .0205, .0175, .0125], None, (1, 0, 0), 1.18), .03)

def rotx(g):
    a = np.radians(g); c, s = np.cos(a), np.sin(a); return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])

def _occhio_assi():
    g = SGUARDO; t = np.array([0, -1., 0]); t -= g * (t @ g); t /= np.linalg.norm(t)      # t: verso il naso
    v = np.cross(g, t); v = v if v[2] > 0 else -v; a = np.radians(-6); t2 = t * np.cos(a) + v * np.sin(a); v2 = v * np.cos(a) - t * np.sin(a)
    return g, t2, v2
def rima(p):
    """apertura delle palpebre: distanza (mm) nel piano dell'occhio, negativa dentro la mandorla"""
    g, t, v = _occhio_assi(); q = p - OCCHIO; a = q @ t; b = q @ v; d = q @ g
    x = np.clip((a + .3) / 14.2, -1, 1); alto = 8.9 * np.maximum(1 - np.abs(x + .10) ** 2.1, 0) ** .72 + .2; basso = 6.3 * np.maximum(1 - np.abs(x - .06) ** 2.0, 0) ** .85 + .2
    mid = -.6 * x; e = np.where(b > mid, b - mid - alto, mid - b - basso); e = np.maximum(e, np.abs(a + .3) - 14.2)
    return np.where(d > 0, e, 30.)

def orlo(x, alto):
    """punto (a,b) in mm sul bordo della palpebra, x da -1 (angolo dietro) a 1 (verso il naso)"""
    x = np.asarray(x, float); u = np.clip(x, -1, 1); m = -.6 * u
    b = m + 8.9 * np.maximum(1 - np.abs(u + .10) ** 2.1, 0) ** .72 if alto else m - 6.3 * np.maximum(1 - np.abs(u - .06) ** 2.0, 0) ** .85
    return 14.2 * u - .3, np.where(np.abs(u) > .985, m, b)

def testa(F_, occhi_aperti=True):
    p = lambda pr, k: F_.piu(pr, k, 't'); m = lambda pr, k: F_.meno(pr, k, 't'); j = lambda pr, k: F_.piu(pr, k, 'm'); jm = lambda pr, k: F_.meno(pr, k, 'm')
    av, su = (0, 1, 0), (0, 0, 1)
    # scatola cranica e fronte
    p(fuso((0, 0, 0), av, su, [(-124, 84, 18, 40, .12, 2.1, 2.2), (-110, 100, 12, 45, .12, 2.3, 2.2), (-96, 113, 6, 47, .10, 2.5, 2.2), (-80, 117, 0, 47, .06, 2.6, 2.2),
        (-60, 108, -8, 47, .02, 2.5, 2.2), (-40, 91, -16, 46, .0, 2.3, 2.2), (-20, 73, -22, 44, .0, 2.0, 2.1), (0, 56, -28, 40, .0, 2.0, 2.0), (14, 40, -20, 32, .0, 2.0, 2.0)]), 14)
    p(ellisse((0, -82, 106), (30, 24, 17)), 18)                       # bozza fra le corna
    p(ellisse((24, -66, 101), (18, 26, 17)), 18)                      # base delle corna
    # orbite: anello osseo sporgente
    p(ellisse((42, -97, 66), (20, 27, 24)), 18)
    p(ellisse((40, -64, 66), (14, 26, 24)), 20)                       # tempia
    p(catena([(47, -122, 66), (52, -113, 78), (56.5, -98, 83.5), (56, -83, 78), (54, -77, 66)], [5.0, 5.5, 5.8, 5.6, 5.0]), 13)
    p(catena([(46, -122, 57), (51.5, -107, 45), (54.5, -88, 43), (50, -62, 41), (43, -42, 41)], [5.5, 6.5, 7.0, 7.0, 7.0]), 16)     # zigomo
    # muso
    p(fuso((0, 0, 0), av, su, [(-224, 27, 13, 5, .0, 2.0, 2.0), (-219, 38, 9, 14.5, .10, 2.0, 2.2), (-211, 46, 6.5, 20.5, .16, 2.0, 2.4), (-200, 52, 5, 23.5, .20, 2.0, 2.5),
        (-186, 57.5, 4, 25.5, .24, 2.0, 2.5), (-170, 63, 3, 28.5, .26, 2.0, 2.5), (-154, 69, 2, 33, .26, 2.0, 2.4), (-138, 77, 2, 38.5, .24, 2.0, 2.4), (-122, 89, 2, 43, .20, 2.0, 2.3), (-104, 98, 2, 46, .16, 2.0, 2.2)]), 12)
    p(catena([(46, -126, 40), (38, -146, 31), (31, -164, 26)], [8, 7, 5], 8), 16)                                                  # cresta facciale
    p(ellisse((33, -128, 22), (13, 26, 20)), 18)                                                                                    # guancia
    # massetere e gola
    p(ellisse((36, -66, 6), (17.5, 42, 46), rotx(-10)), 20)
    p(ellisse((24, -26, -12), (26, 26, 30)), 20)
    # labbro superiore
    p(catena([(0, -221, 15), (9.5, -217.5, 13), (18, -207.5, 11), (22.5, -193, 10), (25, -176, 9.5), (27.5, -159, 10.5)], [7.4, 7.6, 7.4, 6.8, 6.0, 5.0]), 9)
    # mandibola (spazio 'm': costruita a bocca chiusa, ruotata aperta)
    j(fuso((0, 0, 0), av, su, [(-210, 1.5, -7, 5, .0, 2.0, 2.0), (-204, 3, -14, 12.5, .0, 2.0, 2.0), (-192, 3, -19, 17, -.02, 2.3, 2.0), (-176, 3, -23, 19.5, -.04, 2.4, 2.0), (-158, 3, -27, 22.5, -.05, 2.4, 2.0),
        (-138, 6, -32, 27, -.05, 2.3, 2.0), (-116, 10, -38, 32, -.04, 2.2, 2.0), (-92, 14, -44, 36, .0, 2.1, 2.0), (-68, 18, -49, 38, .04, 2.1, 2.0), (-48, 22, -50, 36, .08, 2.0, 2.0), (-28, 26, -42, 28, .1, 2.0, 2.0)]), 16)
    j(catena([(0, -207, 0), (8, -204, -.4), (15, -194, -1.2), (19.5, -178, -1.4), (23, -160, -.2)], [5.4, 5.4, 5.3, 5.1, 4.8]), 8)     # labbro inferiore
    j(ellisse((0, -192, -12), (13.5, 14, 9.5)), 10)                                                                                                 # mento
    # cavita' della bocca: palato e lingua si vedono quando bela
    m(ellisse((0, -160, 5), (15.5, 40, 9)), 3)
    jm(ellisse((0, -156, 1), (13.5, 36, 9)), 3)
    # taglio delle labbra: cuneo fra labbro alto e basso, fino all'angolo della bocca
    # naso: ali, narici a virgola, filtro
    p(ellisse((0, -209, 38), (16, 12.5, 13)), 11)
    p(catena([(6.5, -217.5, 41), (13.0, -212.0, 45), (18.0, -203, 44.5), (20.5, -193, 39.5)], [4.4, 4.7, 4.6, 4.0]), 8)
    p(catena([(6.0, -220.0, 25), (13.0, -215.5, 27), (18.5, -206.5, 32), (21, -196, 37)], [4.4, 4.6, 4.5, 4.0]), 8)
    m(catena([(4.4, -225.5, 31.5), (9.5, -221.5, 34.2), (15.2, -213.5, 38.6), (18.6, -204.5, 40.6)], [2.1, 2.7, 2.7, 1.5], 2), 2.2)
    m(catena([(9.5, -221.5, 34.2), (9.8, -210, 37), (9.0, -196, 38)], [2.6, 3.4, 3.0], 2), 2)
    m(catena([(0, -229.5, 31), (0, -228.6, 20), (0, -226, 8)], [2.0, 2.0, 2.6]), 3)
    # palpebre: guscio sferico attorno al bulbo, poi mandorla aperta
    E = OCCHIO
    p(ellisse(E + SGUARDO * .3, (17.3, 17.3, 17.3)), 8)
    if occhi_aperti: m(ellisse(E, (R_OCCHIO + .35,) * 3), .8)
    if occhi_aperti: m((lambda q: np.maximum(rima(q), np.sqrt(((q - E) ** 2).sum(1)) - 27), E - 27, E + 27), 1.6)
    # solco sopra la palpebra e fossetta lacrimale davanti all'occhio
    g, t, v = _occhio_assi()
    arco = lambda r, lati, su_: [E + (g * np.cos(np.hypot(a, b)) + (t * a + v * b) / max(np.hypot(a, b), 1e-6) * np.sin(np.hypot(a, b))) * r for a, b in zip(lati, su_)]
    m(catena(arco(20.2, (.80, .45, 0, -.45, -.85), (.42, .74, .82, .70, .32)), [1.0, 1.5, 1.6, 1.5, .9]), 4)
    m(catena(arco(20.2, (.70, .25, -.25, -.70), (-.52, -.70, -.68, -.46)), [.6, 1.0, 1.0, .6]), 4)
    m(catena([E + g * 11.5 + t * 14.5 - v * 1.5, E + g * 8.5 + t * 21 - v * 6.5], [1.6, 1.0]), 4)
    # base dell'orecchio
    p(catena([(43, -36, 50), (52, -30, 57)], [13, 11.5]), 12)

def capra(occhi_aperti=True):
    f = Forma(); corpo(f); testa(f, occhi_aperti); return f
