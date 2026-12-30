"""Ornati in rilievo disegnati a calcolo: volute, foglie d'acanto, rosette, perline, damasco.

python3 lavori/ornati.py CARTELLA   -> parapetto, fregio, cornicione, damasco: _c (colore), _n (normale), _r (occlusione, ruvidita', metallo)
"""
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

OUT = sys.argv[1]
pi = np.pi
rng = np.random.default_rng(7)


class Tavola:
    """campo di altezze in metri; giro = si ripete in orizzontale"""

    def __init__(s, w, h, pxm, giro=True):
        s.w, s.h, s.k = w, h, pxm
        s.W, s.H = int(round(w * pxm)), int(round(h * pxm))
        s.z = np.zeros((s.H, s.W))
        s.m = np.zeros((s.H, s.W))          # maschera dell'oro
        s.giro = giro
        s.X, s.Y = np.meshgrid((np.arange(s.W) + .5) / pxm, (np.arange(s.H) + .5) / pxm)

    def lungo(s, P, largo, f, oro=1., base=0., unione='max'):
        """elemento attorno a una linea: per ogni pixel t (0-1 lungo la linea) e v (-1..1 nella larghezza)"""
        P = np.asarray(P, float)
        d = np.linalg.norm(np.diff(P, axis=0), axis=1)
        L = np.concatenate([[0], np.cumsum(d)])
        t = L / L[-1]
        w = np.broadcast_to(largo(t) if callable(largo) else largo, len(P))
        r = w.max() * 1.25 + 2 / s.k
        for sp in ((-s.w, 0, s.w) if s.giro else (0,)):
            Q = P + [sp, 0]
            x0, x1 = int((Q[:, 0].min() - r) * s.k), int((Q[:, 0].max() + r) * s.k) + 1
            y0, y1 = int((Q[:, 1].min() - r) * s.k), int((Q[:, 1].max() + r) * s.k) + 1
            x0, x1, y0, y1 = max(x0, 0), min(x1, s.W), max(y0, 0), min(y1, s.H)
            if x1 <= x0 or y1 <= y0:
                continue
            X, Y = s.X[y0:y1, x0:x1], s.Y[y0:y1, x0:x1]
            best = np.full(X.shape, 1e9)
            T = np.zeros(X.shape)
            V = np.zeros(X.shape)
            for i in range(len(Q) - 1):
                a, b = Q[i], Q[i + 1]
                ab = b - a
                q = np.clip(((X - a[0]) * ab[0] + (Y - a[1]) * ab[1]) / max(ab @ ab, 1e-12), 0, 1)
                dx, dy = X - a[0] - q * ab[0], Y - a[1] - q * ab[1]
                dd = np.hypot(dx, dy)
                g = dd < best
                best = np.where(g, dd, best)
                T = np.where(g, t[i] + q * (t[i + 1] - t[i]), T)
                V = np.where(g, np.sign(ab[0] * dy - ab[1] * dx) * dd, V)
            ww = np.interp(T, t, w)
            v = V / np.maximum(ww, 1e-6)
            z = f(T, v)
            z = np.where(np.abs(v) < 1.3, z, 0)
            z = np.where(z > 1e-5, z + base, 0)
            A = s.z[y0:y1, x0:x1]
            su = z > A
            s.z[y0:y1, x0:x1] = np.where(su, z, A)
            s.m[y0:y1, x0:x1] = np.where(su & (z > .0012), oro, s.m[y0:y1, x0:x1])

    def stelo(s, P, r0, r1, alt=1., **k):
        s.lungo(P, lambda t: r0 + (r1 - r0) * t, lambda T, v: (r0 + (r1 - r0) * T) * alt * np.sqrt(np.clip(1 - v * v, 0, 1)) * (1 - .22 * np.exp(-(v / .28) ** 2)), **k)

    def foglia(s, P, larga, alt=.02, lobi=5, **k):
        """foglia d'acanto: lobi, nervatura, punta che si solleva"""
        def w(t):
            return larga * (np.sin(np.clip(t * .93 + .07, 0, 1) * pi) ** .6) * (1 + .0 * t)

        def f(T, v):
            av = np.abs(v)
            fase = T * lobi + av * .55
            lob = .72 + .28 * np.abs(np.sin(fase * pi)) ** .55
            u = np.clip(1 - (av / lob) ** 2.2, 0, 1)
            z = alt * u ** .55 * (.55 + .45 * np.sin(np.clip(T, 0, 1) * pi * .85 + .25))
            z *= 1 - .30 * np.exp(-(av / .10) ** 2)                      # nervatura centrale incavata
            z *= .80 + .20 * np.cos((fase - .5) * 2 * pi) * np.clip(av * 2, 0, 1)   # nervature laterali
            return np.where((av < lob) & (T > .001) & (T < .999), z, 0)
        s.lungo(P, w, f, **k)

    def disco(s, c, f, r, oro=1., base=0.):
        for sp in ((-s.w, 0, s.w) if s.giro else (0,)):
            d = np.hypot(s.X - c[0] - sp, s.Y - c[1])
            a = np.arctan2(s.Y - c[1], s.X - c[0] - sp)
            z = np.where(d < r, f(d / r, a), 0)
            z = np.where(z > 1e-5, z + base, 0)
            su = z > s.z
            s.z = np.where(su, z, s.z)
            s.m = np.where(su & (z > .001), oro, s.m)

    def rosetta(s, c, r, petali=8, alt=.022):
        def f(d, a):
            p = np.abs(np.cos(a * petali / 2)) ** .5
            z = np.where(d < .35 + .65 * p, alt * (.45 + .55 * np.sin(np.clip(d * 1.15, 0, 1) * pi)) * (.6 + .4 * p), 0)
            z2 = np.where(d < .55 * (.6 + .4 * np.abs(np.sin(a * petali / 2)) ** .5), alt * (1.05 - .5 * d), 0)
            return np.maximum(np.maximum(z, z2), np.where(d < .22, alt * 1.45 * np.sqrt(np.clip(1 - (d / .22) ** 2, 0, 1)), 0))
        s.disco(c, f, r)

    def perline(s, y, r, passo, alt=1.):
        n = max(1, int(round(s.w / passo)))
        dx = (s.X * n / s.w) % 1 - .5
        d = np.hypot(dx * s.w / n, s.Y - y) / r
        z = r * alt * np.sqrt(np.clip(1 - d * d, 0, 1))
        s.z = np.maximum(s.z, z)
        s.m = np.where(z > .001, 1, s.m)

    def listello(s, y0, y1, alt, tondo=False, oro=1.):
        v = (s.Y - (y0 + y1) / 2) / ((y1 - y0) / 2)
        z = np.where(np.abs(v) < 1, alt * (np.sqrt(np.clip(1 - v * v, 0, 1)) if tondo else np.clip((1 - np.abs(v)) * 6, 0, 1)), 0)
        s.m = np.where(z > s.z + 1e-6, oro, s.m)
        s.z = np.maximum(s.z, z)

    def finisci(s, nome, fondo, oro, forza=1., rfondo=.62, roro=.34, mfondo=0., alto=None):
        z = ndimage.gaussian_filter(s.z, .8, mode=('nearest', 'wrap' if s.giro else 'nearest'))
        z += .00022 * ndimage.gaussian_filter(rng.standard_normal(z.shape), 1.6, mode='wrap') * 3
        gx = (np.roll(z, -1, 1) - np.roll(z, 1, 1)) * s.k / 2 * forza
        gy = np.gradient(z, axis=0) * s.k * forza
        n = np.stack([-gx, gy, np.ones_like(z)], 2)              # y verso l'alto nell'immagine
        n /= np.linalg.norm(n, axis=2, keepdims=True)
        ao = np.ones_like(z)
        for r, p in ((.004, .9), (.010, .8), (.025, .6)):
            b = ndimage.gaussian_filter(z, r * s.k, mode=('nearest', 'wrap'))
            ao *= 1 - p * np.clip((b - z) / (r * 1.1), 0, .75)
        m = ndimage.gaussian_filter(s.m, .7)
        g = ndimage.gaussian_filter(rng.standard_normal(z.shape), 14, mode='wrap')
        g = g / g.std()
        gf = ndimage.gaussian_filter(rng.standard_normal(z.shape), 2.5, mode='wrap')
        gf = gf / gf.std()
        cresta = np.clip((z - ndimage.gaussian_filter(z, .006 * s.k, mode='wrap')) * 400, 0, 1)
        usura = np.clip((gf + g * .8 + cresta * 1.0 - 2.9) * .8, 0, 1) * m       # dove l'oro e' consumato si vede il bolo rosso
        sporco = np.clip(1 - ao, 0, 1)
        cf = np.asarray(fondo) * (1 + .05 * g[..., None]) * (1 - .55 * sporco[..., None] * [.8, 1, 1.25])
        co = np.asarray(oro) * (1 + .07 * g[..., None] + .05 * gf[..., None]) * (1 - .45 * sporco[..., None] * [.7, 1, 1.3])
        co = co * (1 - usura[..., None]) + np.asarray([.30, .10, .05]) * usura[..., None]
        c = cf * (1 - m[..., None]) + co * m[..., None]
        ru = (rfondo + .05 * g) * (1 - m) + (roro + .06 * g + .05 * gf + .3 * usura + .15 * sporco) * m
        me = mfondo * (1 - m) + (1 - .8 * usura) * m
        srgb = lambda v: np.where(v < .0031308, v * 12.92, 1.055 * np.clip(v, 0, 1) ** (1 / 2.4) - .055)
        im = lambda v: Image.fromarray((np.clip(v, 0, 1) * 255).round().astype(np.uint8))
        im(srgb(c)).save(f'{OUT}/{nome}_c.png')
        im(n * .5 + .5).save(f'{OUT}/{nome}_n.png')
        im(np.stack([ao, ru, me], 2)).save(f'{OUT}/{nome}_r.png')


def spirale(c, r0, r1, giri, a0, verso=1, n=90):
    t = np.linspace(0, 1, n)
    a = a0 + verso * t * giri * 2 * pi
    r = r0 * (r1 / r0) ** t
    return np.stack([c[0] + np.cos(a) * r, c[1] + np.sin(a) * r], 1)


def ramo(T, c, R, a0, verso, foglie=True, sx=1, giri=1.35):
    """una voluta con foglie che escono dal lato esterno e una rosetta nel cuore"""
    P = spirale(c, R, R * .30, giri, a0, verso)
    T.stelo(P, .013, .008, 1.25)
    if foglie:
        n = 9
        for j in range(n):
            i = int(4 + j * (len(P) - 20) / n)
            p = P[i]
            tg = P[i + 1] - P[i - 1]
            tg /= np.linalg.norm(tg)
            es = np.array([p[0] - c[0], p[1] - c[1]])
            es /= np.linalg.norm(es)
            L = R * (.62 - .035 * j)
            q = np.linspace(0, 1, 14)[:, None]
            for lato, k in ((es, 1.), (-es, .55 if j < 6 else 0)):
                if k == 0:
                    continue
                S = p + tg * L * k * q * .95 + lato * L * k * (.10 + .85 * q ** 1.6) * (.8 if lato is es else .5)
                T.foglia(S, R * .17 * k ** .7, .019 * k ** .5, 5)
    T.rosetta(c, R * .30, 8, .024)


# ---------- parapetto: un pannello per palco, simmetrico ----------
W, H = 2.38, .80
T = Tavola(W, H, 644)
T.listello(0, .030, .014, True)
T.listello(H - .030, H, .014, True)
T.perline(.050, .0085, .0245)
T.perline(H - .050, .0085, .0245)
T.listello(.066, .074, .006)
T.listello(H - .074, H - .066, .006)
cy = H / 2
for s in (-1, 1):
    X = lambda d: W / 2 + s * d
    ramo(T, (X(.52), cy + .015), .205, pi / 2 * (1 if s > 0 else 1) + s * 1.2, -s, giri=1.3)
    ramo(T, (X(.93), cy - .02), .150, -pi / 2 - s * .9, s, giri=1.25)
    # tralcio che lega le volute
    t = np.linspace(0, 1, 40)
    P = np.stack([X(.27 + .86 * t), cy + .17 * np.sin(t * pi * 2.05 + .5) * (1 - .25 * t)], 1)
    T.stelo(P, .012, .007, 1.2)
    for j in range(8):
        i = 3 + j * 4
        p, tg = P[i], P[i + 2] - P[i - 2]
        tg = tg / np.linalg.norm(tg)
        no = np.array([-tg[1], tg[0]]) * (1 if j % 2 else -1)
        q = np.linspace(0, 1, 12)[:, None]
        T.foglia(p + tg * .10 * q + no * (.012 + .085 * q ** 1.4), .026, .015, 4)
    # palmetta al confine fra due palchi
    b = np.array([X(W / 2), cy + .19])
    for k in range(4):
        an = -pi / 2 - s * (.12 + k * .36)
        q = np.linspace(0, 1, 14)[:, None]
        d = np.array([np.cos(an), np.sin(an)])
        T.foglia(b + d * (.30 - .045 * k) * q + np.array([-s * -.05, .06]) * q ** 2 * (k + .3), .034, .019, 4)
# cartella ovale al centro
el = lambda k: np.stack([W / 2 + .215 * k * np.cos(np.linspace(0, 2 * pi, 80)), cy + .205 * k * np.sin(np.linspace(0, 2 * pi, 80))], 1)
T.stelo(el(1.), .022, .022, 1.15)
T.stelo(el(.80), .008, .008, 1.2)
d = np.hypot((T.X - W / 2) / .16, (T.Y - cy) / .15)
z = np.where(d < 1, .012 * np.clip(1 - d ** 2, 0, 1) ** .5 + .004, 0)
T.m = np.where((d < 1), 0, T.m)
T.z = np.where(d < 1, np.maximum(z, 0), T.z)
for j in range(6):                                  # stella alpina di foglie dentro l'ovale
    a = j * pi / 3 + pi / 6
    q = np.linspace(0, 1, 10)[:, None]
    T.foglia(np.array([W / 2, cy]) + np.array([np.cos(a), np.sin(a)]) * .115 * q, .026, .013, 3, base=.012)
T.rosetta((W / 2, cy), .045, 6, .030)
for s in (-1, 1):                                   # riccioli attorno alla cartella
    for v in (-1, 1):
        P = spirale((W / 2 + s * .255, cy + v * .175), .070, .016, 1.4, pi / 2 * (1 - s) + v * s * .6, s * v, 50)
        T.stelo(P, .014, .008, 1.2)
        q = np.linspace(0, 1, 12)[:, None]
        T.foglia(np.array([W / 2 + s * .02, cy + v * .235]) + np.array([s * .20, v * .055]) * q + np.array([0, v * .03]) * np.sin(q * pi), .030, .018, 5)
T.finisci('parapetto', (.62, .50, .335), (.83, .55, .20), 1.0)

# ---------- fregio della trabeazione: girali continui ----------
W, H = 2.4, .72
T = Tavola(W, H, 426)
T.listello(0, .022, .01, True); T.listello(H - .022, H, .01, True)
for i in range(4):
    c = (W / 4 * (i + .5), H / 2 + (.02 if i % 2 else -.02))
    v = 1 if i % 2 else -1
    ramo(T, c, .215, -v * pi / 2 + (pi if v < 0 else 0), v, giri=1.35)
    t = np.linspace(0, 1, 26)
    P = np.stack([c[0] - .30 + .62 * t, H / 2 + v * .235 * np.cos(t * pi)], 1)
    T.stelo(P, .013, .012, 1.2)
    for j in range(5):
        p, tg = P[3 + j * 4], P[5 + j * 4 if 5 + j * 4 < 26 else 25] - P[1 + j * 4]
        tg = tg / np.linalg.norm(tg)
        no = np.array([-tg[1], tg[0]]) * (1 if j % 2 else -1)
        q = np.linspace(0, 1, 12)[:, None]
        T.foglia(p + tg * .11 * q + no * (.012 + .08 * q ** 1.4), .028, .016, 4)
T.finisci('fregio', (.50, .39, .26), (.83, .55, .20), 1.0)

# ---------- cornicione del boccascena: foglie in fila e ovoli ----------
W, H = 1.2, .50
T = Tavola(W, H, 426)
for i in range(6):
    x = W / 6 * (i + .5)
    q = np.linspace(0, 1, 18)[:, None]
    T.foglia(np.array([x, .40]) + np.array([0, -.30]) * q, .092, .040, 6)
    x = W / 6 * i
    T.foglia(np.array([x, .40]) + np.array([0, -.22]) * q, .050, .022, 4)
    T.disco((x, .125), lambda d, a: .022 * np.sqrt(np.clip(1 - d * d, 0, 1)), .024)
for i in range(12):
    T.disco((W / 12 * (i + .5), .455), lambda d, a: .028 * np.sqrt(np.clip(1 - d * d, 0, 1)), .032)
T.listello(.405, .420, .016, True); T.listello(.0, .03, .014, True); T.perline(.055, .010, .03)
T.finisci('cornicione', (.42, .26, .10), (.83, .55, .20), 1.0, .5, .36, .7)

# ---------- damasco rosso: disegno lucido su fondo opaco ----------
W, H = .60, .90
T = Tavola(W, H, 853)
def motivo(cx, cy):
    q = np.linspace(0, 1, 18)[:, None]
    for s in (-1, 1):
        for k, (a, L, l) in enumerate(((.25, .22, .036), (.75, .20, .034), (1.25, .17, .030), (1.8, .13, .026))):
            d = np.array([s * np.sin(a), -np.cos(a)])
            T.foglia(np.array([cx, cy + .02 * k]) + d * L * q + np.array([s * .05, .03]) * np.sin(q * pi) * .7, l, .004, 5)
        P = spirale((cx + s * .125, cy + .16), .085, .02, 1.2, -pi / 2, s, 50)
        T.stelo(P, .007, .004, .5)
        T.foglia(np.array([cx, cy + .30]) + np.array([s * .16, -.10]) * q + np.array([0, -.05]) * np.sin(q * pi), .028, .004, 4)
    T.foglia(np.array([cx, cy + .05]) + np.array([0, -.30]) * q, .045, .005, 6)
    T.rosetta((cx, cy + .06), .045, 8, .005)
for dy in (-H, 0, H):
    motivo(.30, .34 + dy)
    motivo(0., .79 + dy)
fili = .00010 * (np.sin(T.X * 853 * pi / 2.0) + np.sin(T.Y * 853 * pi / 1.5))
m = ndimage.gaussian_filter((T.z > .0008).astype(float), 1.2, mode='wrap')
g = ndimage.gaussian_filter(rng.standard_normal(m.shape), 20, mode='wrap'); g /= g.std()
z = m * .0010 + fili
gx = (np.roll(z, -1, 1) - np.roll(z, 1, 1)) * 853 / 2; gy = (np.roll(z, -1, 0) - np.roll(z, 1, 0)) * 853 / 2
n = np.stack([-gx, gy, np.ones_like(z)], 2); n /= np.linalg.norm(n, axis=2, keepdims=True)
c = np.asarray([.115, .008, .011]) * (1 + .06 * g[..., None]) * (1 - m[..., None]) + np.asarray([.235, .020, .022]) * (1 + .06 * g[..., None]) * m[..., None]
srgb = lambda v: np.where(v < .0031308, v * 12.92, 1.055 * np.clip(v, 0, 1) ** (1 / 2.4) - .055)
im = lambda v: Image.fromarray((np.clip(v, 0, 1) * 255).round().astype(np.uint8))
im(srgb(c)).save(f'{OUT}/damasco_c.png'); im(n * .5 + .5).save(f'{OUT}/damasco_n.png')
im(np.stack([np.ones_like(m), .78 - .34 * m + .03 * g, np.zeros_like(m)], 2)).save(f'{OUT}/damasco_r.png')
