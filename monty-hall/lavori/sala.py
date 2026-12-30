"""La sala: teatro all'italiana con 5 ordini da 20 palchi (cento in tutto), platea, boccascena, soffitto.

python3 lavori/sala.py CARTELLA    -> CARTELLA/sala.npz (per la cottura della luce), sala_misure.json, poltrona.glb, lampadario.glb
"""
import sys

from kit import *

OUT = sys.argv[1]
NP, NO = 20, 5                                  # palchi per ordine, ordini
C = Curva([(-9.25, 0, 5.3), (-9.6, 0, 8.4), (-9.75, 0, 12.2), (-9.15, 0, 16.2), (-7.35, 0, 19.8), (-4.1, 0, 22.3), (0, 0, 23.1), (4.1, 0, 22.3), (7.35, 0, 19.8), (9.15, 0, 16.2), (9.75, 0, 12.2), (9.6, 0, 8.4), (9.25, 0, 5.3)])
PASSO = C.L / NP
H = 2.7
ORD = [1.75 + H * i for i in range(NO)]
CIMA = ORD[-1] + H
Z0 = 3.0                                         # piano del boccascena
pav = lambda z: -1.3 + (np.asarray(z, float) - 6) * .025   # pavimento della platea, in leggera salita
S = np.linspace(0, C.L, NP * 8 + 1)
BP, BN = C.p(S), C.n(S)
su = A([0, 1, 0.])

m = Maglia()
luci = []
mis = dict(palchi=[], candelabri=[], ribalta=[], poltrone=[], corridoio=[-.85, .85], lampadario=[0, 11.6, 13.4], ordini=ORD, passo=PASSO)


def y(v):
    return A([0, v, 0.])


def normali(Q, verso):
    """normali della griglia, girate dalla parte voluta"""
    n = Maglia._normali(A(Q), False)
    v = np.broadcast_to(verso[:, None], n.shape)
    return np.where((n * v).sum(2, keepdims=True).mean() < 0, -n, n)


def lungo(prof, y0, mat, a=0., b=C.L, passi=8, **k):
    n = max(2, int(round((b - a) / PASSO * passi)) + 1)
    s = np.linspace(a, b, n)
    m.cornice(prof, C.p(s) + y(y0), C.n(s), mat, u0=a, **k)


# ---------- gli ordini ----------
for o, y0 in enumerate(ORD):
    m.gruppo = 'ordini'
    lungo([(.0, -.37), (-.09, -.34), (-.09, -.28), (-.13, -.245), (-.18, -.23), (-.18, -.16), (-.13, -.125)], y0, 'oro', dens=1.1)
    # la pancia del parapetto: un pannello a rilievo per palco (u da 0 a 1 per palco)
    lungo([(-.13, -.125), (-.155, -.05), (-.21, .08), (-.24, .22), (-.23, .36), (-.185, .50), (-.13, .60)], y0, 'parapetto', dens=1.25, uvf=lambda G: np.stack([G[..., 0] / PASSO, (G[..., 1] - G[..., 1].min()) / np.ptp(G[..., 1])], -1))
    lungo([(-.13, .60), (-.13, .635), (-.165, .66), (-.185, .70), (-.185, .735), (-.13, .755)], y0, 'oro', dens=1.1)
    lungo([(-.16, .755), (-.18, .79), (-.15, .835), (-.09, .86), (.0, .865), (.06, .85), (.09, .81), (.09, .755)], y0, 'velluto_rosso', spigolo=80)
    lungo([(.09, .0), (.09, .78)], y0, 'damasco', dens=.3, gira=True)
    lungo([(.0, -.37), (2.0, -.37)], y0, 'stucco', dens=.8 if o == 0 else .35, gira=True)         # soffitto sotto l'ordine
    lungo([(.08, .0), (2.0, .0)], y0, 'moquette', dens=.25)
    lungo([(2.0, .0), (2.0, H - .37)], y0, 'damasco', dens=.45)
    lungo([(-.02, H - .37 - .30), (-.02, H - .37 - .16), (-.07, H - .37 - .12), (-.07, H - .37 - .05), (-.11, H - .37)], y0, 'oro', dens=.9)
    lungo([(.05, H - .37), (.05, H - .37 - .30), (-.02, H - .37 - .30)], y0, 'stucco', dens=.3)
    for i in range(NP + 1):
        s0 = i * PASSO
        p, n, t = C.p(s0)[0] + y(y0), C.n(s0)[0], C.t(s0)[0]
        m.gruppo = 'tramezzi'
        for sg in (-1, 1):
            if (i == 0 and sg < 0) or (i == NP and sg > 0):
                continue
            q = p + t * .04 * sg + n * .08
            m.piano(q, n * 1.92, y(H - .37), 'damasco', .3) if sg < 0 else m.piano(q + n * 1.92, -n * 1.92, y(H - .37), 'damasco', .3)
        m.piano(p - t * .04 + n * .08 + y(.85), t * .08, y(H - 1.5), 'oro', .5)
        # colonnina dorata fra un palco e l'altro
        m.gruppo = 'colonne'
        R = np.stack([t, su, n], 1)
        h = H - .37 - .30 - .865
        m.tornio([(.085, 0), (.085, .045), (.062, .06), (.07, .09), (.052, .115), (.047, .13), (.044, h * .5), (.040, h - .19), (.052, h - .175), (.045, h - .16), (.06, h - .10), (.088, h - .03), (.088, h)], 'oro', p + y(.865) - n * .045, 10, R, dens=.55, spigolo=50)
        mis['candelabri'].append([*(p - n * .30 + y(.30)).round(3).tolist(), *n.round(4).tolist()])
        luci.append(dict(t='punto', p=(p - n * .47 + y(.52)).tolist(), e=8., c=[1, .60, .28], r=.05, set='casa'))
    for i in range(NP):
        sc = (i + .5) * PASSO
        p, n, t = C.p(sc)[0] + y(y0), C.n(sc)[0], C.t(sc)[0]
        mis['palchi'].append(dict(p=p.round(3).tolist(), n=n.round(4).tolist(), o=o))
        # mantovana di velluto a tre festoni con frangia
        m.gruppo = 'mantovane'
        s = np.linspace(i * PASSO + .07, (i + 1) * PASSO - .07, 37)
        w = np.linspace(0, 3, 37)
        bordo = np.abs(np.sin(w * pi))
        giu = .20 + .17 * bordo ** .8
        pieghe = .022 * np.sin(w * pi * 9)
        P, N = C.p(s) + y(y0 + H - .37 - .26), C.n(s)
        v = np.linspace(0, 1, 5)
        Q = P[:, None] + N[:, None] * (-.03 + pieghe[:, None, None] * v[None, :, None]) - su * (giu[:, None, None] * v[None, :, None])
        m.griglia(Q, 'velluto_rosso', .7, N=None)
        E = P + N * (-.035 + pieghe[:, None]) - su * giu[:, None]
        m.griglia(np.stack([E, E - su * .06], 1), 'oro', .5)
        # porticina in fondo al palco e lume
        m.gruppo = 'fondi'
        R = np.stack([t, su, n], 1)
        m.scatola(p + n * 1.965 + y(1.0), (.86, 2.0, .06), 'noce', .012, R, 'xXYz', .4)
        for dy in (.52, 1.42):
            m.scatola(p + n * 1.93 + y(dy), (.62, .74, .025), 'noce', .012, R, 'xXYyz', .4)
        luci.append(dict(t='punto', p=(p + n * 1.55 + y(1.75) + t * .72).tolist(), e=2.2, c=[1, .55, .24], r=.04, set='casa'))

# ---------- zoccolo della platea sotto il primo ordine, con l'ingresso al centro ----------
m.gruppo = 'platea'
INGR = 1.25
meta = C.L / 2
alto = ORD[0] - .37
for a, b in ((0, meta - INGR), (meta + INGR, C.L)):
    s = np.linspace(a, b, 61)
    P, N = C.p(s) + C.n(s) * .10, C.n(s)
    base = pav(P[:, 2])
    for (n0, h0), (n1, h1), mt, de in (((-.05, 0), (-.05, .16), 'marmo_nero', 1), ((-.05, .16), (0, .19), 'marmo_nero', 1), ((0, .19), (0, .78), 'noce', 1), ((0, .78), (-.045, .80), 'oro', 1), ((-.045, .80), (-.045, .86), 'oro', 1), ((-.045, .86), (0, .88), 'oro', 1)):
        Q = np.stack([P + N * n0 + su * (base + h0)[:, None], P + N * n1 + su * (base + h1)[:, None]], 1)
        m.griglia(Q, mt, de, spezza=9, N=normali(Q, -N))
    Q = np.stack([P + su * (base + .88)[:, None], P + su * np.full(len(s), alto)[:, None]], 1)
    m.griglia(Q, 'damasco', 1, spezza=9, N=normali(Q, -N))
    n = max(1, round((b - a) / PASSO * 1))
    for i in range(n):                               # specchiature di noce e appliques
        sc = a + (b - a) * (i + .5) / n
        p, nn, t = C.p(sc)[0], C.n(sc)[0], C.t(sc)[0]
        R = np.stack([t, su, nn], 1)
        m.scatola(p + nn * .085 + y(float(pav(p[2])) + .485), ((b - a) / n * .82, .44, .03), 'noce', .014, R, 'xXyYz', 1)
        q = p + nn * .02 + y(float(pav(p[2])) + 1.75)
        mis['candelabri'].append([*q.round(3).tolist(), *nn.round(4).tolist()])
        luci.append(dict(t='punto', p=(q - nn * .17 + y(.22)).tolist(), e=9., c=[1, .62, .30], r=.05, set='casa'))
# passaggio d'ingresso
pi0 = C.p(meta)[0]
for sg in (-1, 1):
    x = sg * INGR
    m.piano((x, pav(23.2), pi0[2] - .05) if sg < 0 else (x, pav(23.2), pi0[2] + 4.2), (0, 0, 4.25 * -sg), (0, 3.2, 0), 'damasco', .8)
    m.scatola((x - sg * .10 * -1, pav(23.1) + 1.15, pi0[2] - .02), (.2, 2.5, .24), 'oro', .03, None, 'xXYyz', 1)
m.scatola((0, alto - .06, pi0[2] - .03), (2.9, .22, .26), 'oro', .03, None, 'xXyz', 1)
m.piano((-INGR, pav(23.1), pi0[2] - .3), (0, 0, 4.6), (2 * INGR, 0, 0), 'moquette', 1)
m.piano((-INGR, alto - .02, pi0[2]), (2 * INGR, 0, 0), (0, 0, 4.2), 'stucco', .6)

# tenda che chiude l'ingresso
u = np.linspace(0, 1, 97)
xx = -INGR + 2 * INGR * u
zz = pi0[2] + .28 + .055 * np.sin(u * 15 * 2 * pi) + .02 * np.sin(u * 41)
Q = np.stack([np.column_stack([xx, np.full(97, v), zz + (alto - v) * .02 * np.sin(u * 23)]) for v in np.linspace(alto, float(pav(23.1)) + .01, 6)], 1)
m.griglia(Q, 'velluto_rosso', 1, N=normali(Q, np.tile([0, 0, -1.], (97, 1))))

# ---------- pavimento della platea ----------
m.gruppo = 'pavimento'
zz = np.linspace(3.2, 23.5, 42)
bordo = np.interp(zz, C.P[:len(C.P) // 2, 2], -C.P[:len(C.P) // 2, 0])
bordo = np.where(zz < 4.7, 8.6, bordo) + .16
for a0, a1, mt, dy in ((-1, -.85, 'legno_palco', 0), (.85, 1, 'legno_palco', 0), (-.85, .85, 'moquette', .012)):
    xa = np.where(np.abs(a0) == 1, a0 * np.maximum(bordo, .9), a0 * np.ones_like(zz))
    xb = np.where(np.abs(a1) == 1, a1 * np.maximum(bordo, .9), a1 * np.ones_like(zz))
    f = np.linspace(0, 1, 9)
    Q = np.stack([xa[:, None] + (xb - xa)[:, None] * f, np.broadcast_to(pav(zz)[:, None] + dy, (len(zz), 9)), np.broadcast_to(zz[:, None], (len(zz), 9))], 2)
    m.griglia(Q, mt, .7, N=np.broadcast_to(su, Q.shape))

# ---------- boccascena ----------
m.gruppo = 'boccascena'
LB, AB, RB = 7.0, 8.3, 1.5
arco = lambda d: ([(-(LB + d), -1.35)] + [(-(LB + d) + (RB + d) * (1 - math.cos(a)), AB - RB + (RB + d) * math.sin(a)) for a in np.linspace(0, pi / 2, 13)] + [((LB + d) - (RB + d) * (1 - math.sin(a)), AB - RB + (RB + d) * math.cos(a)) for a in np.linspace(0, pi / 2, 13)] + [(LB + d, -1.35)])
est = [(-10.4, -1.35), (10.4, -1.35), (10.4, 17.2), (-10.4, 17.2)]
sopra = [(-10.4, AB + .9), (10.4, AB + .9), (10.4, 17.2), (-10.4, 17.2)]
m.poligono(est[:1] + arco(.0)[0:] + est[1:], [], (0, 0, Z0), (1, 0, 0), (0, 1, 0), 'stucco', .9)
v = A(arco(0.0))
v = np.vstack([np.linspace(v[0], v[1], 9)[:-1], v[1:14], np.linspace(v[13], v[14], 13)[1:-1], v[14:-1], np.linspace(v[-2], v[-1], 9)[1:]])
base = np.column_stack([v, np.full(len(v), Z0)])
T = nor(np.gradient(base, axis=0))
NN = np.stack([-T[:, 1], T[:, 0], T[:, 2] * 0], 1)      # nel piano, verso l'esterno del vano
fuori = A([0, 0, 1.])
m.cornice([(0, -.35), (0, .16), (.05, .20), (.12, .20), (.15, .15)], base, NN, 'oro', B=np.broadcast_to(fuori, base.shape), spezza=6)
m.cornice([(.15, .15), (.20, .215), (.33, .265), (.47, .255), (.56, .19), (.59, .13)], base, NN, 'cornicione', B=np.broadcast_to(fuori, base.shape), spezza=6, spigolo=70, uvf=lambda G: np.stack([G[..., 0] / 1.2, (G[..., 1] - G[..., 1].min()) / np.ptp(G[..., 1])], -1))
m.cornice([(.59, .13), (.63, .20), (.70, .20), (.72, .14), (.78, .10), (.80, .0)], base, NN, 'oro', B=np.broadcast_to(fuori, base.shape), spezza=6)
# colonne giganti e lesene ai lati
for sg in (-1, 1):
    x, z = sg * 8.50, 3.75
    m.scatola((x, -.55, z), (1.15, 1.6, 1.15), 'marmo_nero', .02, None, 'xXYyzZ')
    m.scatola((x, .30, z), (1.25, .12, 1.25), 'oro', .03, None, 'xXYyzZ')
    R0, y0, y1 = .43, .36, 12.4
    m.tornio([(.56, y0), (.56, y0 + .08), (.50, y0 + .11), (.55, y0 + .19), (.55, y0 + .23), (.47, y0 + .28), (.50, y0 + .36), (.45, y0 + .42)], 'oro', (x, 0, z), 32)
    # fusto scanalato
    n = 24
    a = np.linspace(0, 2 * pi, n * 8 + 1)
    r = 1 - .055 * np.clip(np.abs(np.sin(a * n / 2)) * 1.25 - .12, 0, 1) ** .7
    hh = np.linspace(y0 + .42, y1, 10)
    en = R0 * (1 - .16 * ((hh - y0) / (y1 - y0)) ** 1.6)
    Q = np.stack([x + np.cos(a)[:, None] * r[:, None] * en, np.broadcast_to(hh, (len(a), 10)), z + np.sin(a)[:, None] * r[:, None] * en], 2)
    m.griglia(Q, 'marmo_chiaro', .8, gira=True)
    # capitello: campana con due corone di foglie
    k = .36
    m.tornio([(k, y1), (k + .06, y1 + .03), (k + .06, y1 + .07), (k, y1 + .10), (k + .01, y1 + .5), (k + .10, y1 + .85), (k + .16, y1 + .95)], 'oro', (x, 0, z), 32)
    for giro, (yy, hf, nf, sp) in enumerate(((y1 + .10, .42, 8, .0), (y1 + .34, .44, 8, pi / 8))):
        for j in range(nf):
            b = j * 2 * pi / nf + sp
            u = np.linspace(0, 1, 9)
            w = np.linspace(-1, 1, 7)
            larg = .155 * np.sin(np.clip(u * 1.05 + .12, 0, 1) * pi) ** .55 * (1 + .12 * np.sin(u * 22))
            fuo = k + .03 + .02 * giro + .15 * u ** 3 + .10 * np.clip(u - .82, 0, 1) * 3
            alt = yy + hf * (u - .55 * np.clip(u - .8, 0, 1) ** 1.0 * 1.6)
            Q = np.zeros((9, 7, 3))
            for q in range(7):
                rr = fuo - .035 * w[q] ** 2
                aa = b + w[q] * larg / k
                Q[:, q] = np.stack([x + np.cos(aa) * rr, alt, z + np.sin(aa) * rr], 1)
            m.griglia(Q, 'oro', .8)
    for q in range(4):                               # volute
        b = pi / 4 + q * pi / 2
        th = np.linspace(0, 3.2 * pi, 40)
        rr = .13 * np.exp(-th * .16)
        d = A([math.cos(b), 0, math.sin(b)])
        L = A([x, y1 + .86, z]) + d * (k + .14) + (np.cos(th) * rr)[:, None] * d + (np.sin(th) * rr)[:, None] * su
        m.tubo(L, np.linspace(.035, .015, 40), 'oro', 6, .8)
    m.scatola((x, y1 + 1.02, z), (1.12, .13, 1.12), 'oro', .03, None, 'xXYyzZ')
    m.scatola((x, (y1 + 1.08 + 17.2) / 2, z), (1.05, 17.2 - y1 - 1.08, 1.05), 'stucco', .02, None, 'xXzZ')
    # chiusure dietro la colonna, fra ultimo ordine, soffitto e boccascena
    m.piano((sg * 10.2, 12.0, 3.0) if sg < 0 else (sg * 10.2, 12.0, 6.2), (0, 0, -3.2 * sg), (0, 5.4, 0), 'stucco', .4)
    m.piano((-10.4, 17.05, 3.0) if sg < 0 else (5.6, 17.05, 3.0), (4.8, 0, 0), (0, 0, 3.4), 'stucco', .4)
# trabeazione sopra l'arco: fregio, dentelli, cornice
xx = np.linspace(-8.0, 8.0, 40)
b = np.column_stack([xx, np.full(40, 13.55), np.full(40, Z0)])
m.cornice([(0, 0), (.10, .03), (.10, .12), (.16, .16), (.16, .24)], b, fuori, 'oro', spezza=7, gira=True)
m.cornice([(.16, .24), (.16, .95)], b, fuori, 'fregio', spezza=7, gira=True, uvf=lambda G: np.stack([G[..., 0] / 2.4, (G[..., 1] - G[..., 1].min()) / np.ptp(G[..., 1])], -1))
m.cornice([(.16, .95), (.22, 1.0), (.22, 1.06), (.34, 1.14), (.52, 1.20), (.52, 1.32), (.60, 1.40), (.60, 1.46), (0, 1.5)], b, fuori, 'oro', spezza=7, gira=True)
for i in range(53):
    m.scatola((-7.8 + i * .3, 13.55 + 1.10, Z0 + .28), (.14, .10, .14), 'oro', .012, None, 'xXyZ', .6)
# specchiature nello spazio fra arco e trabeazione
for x0, x1 in ((-7.6, -2.1), (2.1, 7.6)):
    r = A([(x0, 9.95), (x1, 9.95), (x1, 12.75), (x0, 12.75), (x0, 9.95)])
    r = np.vstack([np.linspace(r[i], r[i + 1], 6)[:-1] for i in range(4)] + [r[-1:]])
    for i in range(4):
        q = r[i * 5:i * 5 + 6]
        d = nor(q[-1] - q[0])
        m.cornice([(0, 0), (.02, .06), (.07, .075), (.10, .03), (.14, .03), (.15, 0)], np.column_stack([q, np.full(6, Z0)]), (-d[1], d[0], 0), 'oro', B=(0, 0, 1.))
# cartella centrale con l'orologio
cy = 11.35
m.tornio([(1.32, 0), (1.30, .06), (1.22, .10), (1.20, .20), (1.10, .28), (.98, .26), (.92, .20), (.92, .16)], 'oro', (0, cy, Z0), 56, rot((1, 0, 0), pi / 2))
m.tornio([(.92, .16), (.0, .16)], 'quadrante', (0, cy, Z0), 56, rot((1, 0, 0), pi / 2))
for i in range(24):                                  # raggi dorati dietro l'orologio
    a = i * pi / 12
    l = 1.95 if i % 2 == 0 else 1.62
    d, t = A([math.cos(a), math.sin(a), 0]), A([-math.sin(a), math.cos(a), 0])
    P = A([d * 1.25 + t * .085, d * 1.25 - t * .085, d * l, d * 1.25 + fuori * .07, d * l * .995 + fuori * .015]) + [0, cy, Z0 + .02]
    for tr in ((0, 3, 2), (3, 1, 2)):
        q = P[list(tr)]
        nn = np.cross(q[1] - q[0], q[2] - q[0])
        q = q if nn[2] > 0 else q[::-1]
        nn = nor(np.cross(q[1] - q[0], q[2] - q[0]))
        uv = np.column_stack([q @ d, q @ t])
        m.pezzo(q, [[0, 1, 2]], np.tile(nn, (3, 1)), uv, uv, 'oro', .8)
# proscenio: ciglio curvo, fronte in noce, conchiglie delle luci di ribalta
xx = np.linspace(-7.6, 7.6, 49)
zr = 3.05 + 1.15 * np.cos(xx / 7.6 * pi / 2) ** .9
P = np.column_stack([xx, np.zeros(49), zr])
T = nor(np.gradient(P, axis=0))
NR = np.stack([-T[:, 2], 0 * T[:, 0], T[:, 0]], 1)
m.cornice([(-.02, .0), (.06, -.01), (.08, -.05), (.05, -.10), (0, -.12)], P, NR, 'ottone', gira=True)
m.cornice([(0, -.12), (0, -1.36)], P, NR, 'noce', gira=True)
for i in range(12):
    j = 2 + i * 4
    if j >= 48:
        break
    p, nn = P[j], NR[j]
    R = np.stack([T[j], su, nn], 1)
    m.scatola(p + y(-.72) + nn * .02, (1.02, .82, .05), 'noce', .02, R, 'xXyYZ')
Q = np.stack([np.column_stack([xx, 0 * xx, np.full(49, 2.9)]), P], 1)
m.griglia(Q, 'legno_palco', 1, N=np.broadcast_to(su, Q.shape))
for i in range(23):
    x = -6.6 + i * .6
    j = int(np.argmin(np.abs(xx - x)))
    mis['ribalta'].append([round(x, 3), .0, round(float(np.interp(x, xx, zr)) - .16, 3)])
    luci.append(dict(t='punto', p=[x, .16, float(np.interp(x, xx, zr)) - .30], e=1.6, c=[1, .66, .34], r=.04, set='scena'))

# ---------- cornicione, guscia e soffitto ----------
m.gruppo = 'soffitto'
lungo([(.05, 0), (-.06, .02), (-.06, .10), (-.12, .15), (-.12, .22), (-.22, .30), (-.36, .36), (-.36, .46), (-.44, .52), (-.44, .60), (-.38, .64)], CIMA - .37, 'oro', dens=.9)
g = np.linspace(0, pi / 2, 9)
lungo([(-.38 - 1.9 * (1 - math.cos(a)), .64 + 1.55 * math.sin(a)) for a in g], CIMA - .37, 'stucco', dens=.8, spigolo=90)
YS = CIMA - .37 + .64 + 1.55
s = np.linspace(0, C.L, 121)
bordo2 = C.p(s) - C.n(s) * 2.28
con = [(p[0], p[2]) for p in bordo2]
con = [(con[0][0], Z0)] + con + [(con[-1][0], Z0)]
EC, ER = (0, 13.0), (6.0, 7.2)
el = [(EC[0] + ER[0] * math.cos(a), EC[1] + ER[1] * math.sin(a)) for a in np.linspace(0, 2 * pi, 73)[:-1]]
m.poligono(con, [el], (0, YS, 0), (1, 0, 0), (0, 0, 1), 'stucco', .8)
a = np.linspace(0, 2 * pi, 97)
E = np.column_stack([EC[0] + ER[0] * np.cos(a), np.full(97, YS), EC[1] + ER[1] * np.sin(a)])
EN = nor(np.column_stack([np.cos(a) / ER[0], 0 * a, np.sin(a) / ER[1]]))
m.cornice([(.55, 0), (.50, -.07), (.36, -.09), (.30, -.05), (.24, -.12), (.10, -.17), (-.02, -.14), (-.06, -.06), (-.06, .10)], E, EN, 'oro', spezza=8)
r = np.linspace(1, 0, 13)
Q = np.stack([EC[0] + ER[0] * np.cos(a)[:, None] * r, YS + .1 + 2.1 * (1 - r[None] ** 2.2) * np.ones((97, 1)), EC[1] + ER[1] * np.sin(a)[:, None] * r], 2)
uv = np.stack([.5 + .5 * np.cos(a)[:, None] * r, .5 + .5 * np.sin(a)[:, None] * r], 2)
L = np.stack([Q[..., 0], Q[..., 2]], 2)
m.griglia(Q, 'affresco', .8, gira=False, uv=uv, L=L)
# il verso della cupola guarda in basso
p = m.pezzi[-1]
if p['N'][:, 1].mean() > 0:
    p['N'] = -p['N']; p['F'] = p['F'][:, ::-1]
m.tornio([(.02, 0), (.30, -.02), (.42, -.10), (.46, -.02), (.62, .03), (.66, .1)], 'oro', (0, YS + 2.12, EC[1]), 40)

# ---------- luci principali ----------
luci.append(dict(t='sfera', p=[0, 11.4, 13.4], e=2600., c=[1, .70, .42], r=1.1, set='casa'))
luci.append(dict(t='area', p=[0, 4.1, 2.75], v=[0, 0, 1], u=[1, 0, 0], d=[13.4, 7.8], e=620., c=[1, .80, .62], set='scena'))

k = m.impacca(2048)
print('texel per metro', round(k, 1), 'pezzi', len(m.pezzi))

# ---------- poltrone (una sola, ripetuta nel sito) ----------
p = Maglia()
w = .56
u = np.linspace(-1, 1, 9)
vv = np.linspace(0, 1, 6)
# schienale imbottito, curvo in alto e avvolgente
def pannello(z0, segno, gonfio, x=w / 2 - .035, y0=.36, y1=.98):
    Q = np.zeros((9, 6, 3))
    for i, a in enumerate(u):
        cima = y1 + .045 * math.cos(a * pi / 2) - .02 * abs(a) ** 6
        for j, b in enumerate(vv):
            bx = math.sin(min(1, (1 - abs(a)) * 5) * pi / 2) * math.sin(min(1, min(b, 1 - b) * 6 + .05) * pi / 2)
            yy = y0 + (cima - y0) * b
            Q[i, j] = (a * x, yy, z0 + (yy - .4) * .16 + .035 * a * a * -1 + segno * gonfio * bx)
    return Q
p.griglia(pannello(.20, -1, .055), 'velluto_rosso', gira=False)
q = p.pezzi[-1]
if q['N'][:, 2].mean() > 0:
    q['N'] = -q['N']; q['F'] = q['F'][:, ::-1]
p.griglia(pannello(.255, 1, .012, w / 2, .30, 1.0), 'noce')
q = p.pezzi[-1]
if q['N'][:, 2].mean() < 0:
    q['N'] = -q['N']; q['F'] = q['F'][:, ::-1]
# bordo intagliato dello schienale
L = [(-w / 2, .32, .235)] + [(a * w / 2, 1.005 + .045 * math.cos(a * pi / 2) - .02 * abs(a) ** 6, .235 + .1 - .035 * a * a) for a in np.linspace(-1, 1, 9)] + [(w / 2, .32, .235)]
p.tubo(A(L), .02, 'oro', 5, 1)
# sedile
for b0, (cz, cy2, sz, sy, ry) in enumerate(((-.03, .40, .50, .12, 0),)):
    a, b = np.meshgrid(np.linspace(-1, 1, 8), np.linspace(-1, 1, 6), indexing='ij')
    bomb = (1 - np.abs(a) ** 5) * (1 - np.abs(b) ** 5)
    p.griglia(np.stack([a * (w / 2 - .05), cy2 + .035 + .05 * bomb ** .6, cz + b * sz / 2], 2), 'velluto_rosso', gira=True)
    q = p.pezzi[-1]
    if q['N'][:, 1].mean() < 0:
        q['N'] = -q['N']; q['F'] = q['F'][:, ::-1]
    p.scatola((0, cy2 - .02, cz), (w - .09, .11, sz), 'velluto_rosso', 0, None, 'xXyzZ')
for sg in (-1, 1):                                   # braccioli e fianchi
    p.scatola((sg * w / 2, .33, .0), (.035, .56, .42), 'noce', 0, None, 'xXyYzZ')
    p.scatola((sg * w / 2, .635, -.02), (.065, .055, .40), 'velluto_rosso', .02, None, 'xXYz')
    p.tornio([(.0, 0), (.026, 0), (.026, .05), (.018, .06), (.026, .075), (.0, .085)], 'oro', (sg * w / 2, .635, -.225), 6, rot((1, 0, 0), -pi / 2), spigolo=50)
    p.scatola((sg * w / 2, .03, .02), (.05, .06, .46), 'ferro', 0, None, 'xXYzZ')
p.impacca(256)
scrivi_glb(OUT + '/poltrona_grezza.glb', [dict(nome='poltrona', maglia=p, colore=True)])
p.salva(OUT + '/poltrona.npz')

# file di poltrone, curve attorno al palco, corridoio al centro
fila = 0
zf = 6.4
while zf < 21.6:
    R = 26 + (zf - 6) * .6                          # raggio della curva della fila
    xmax = float(np.interp(zf, C.P[:len(C.P) // 2, 2], -C.P[:len(C.P) // 2, 0])) - 1.15
    for sg in (-1, 1):
        x = 1.18
        while x < xmax:
            a = x / R
            z = zf - R * (1 - math.cos(a)) * 1.0
            lim = float(np.interp(z, C.P[:len(C.P) // 2, 2], -C.P[:len(C.P) // 2, 0])) - 1.05
            if x < lim and z > 5.6:
                mis['poltrone'].append([round(sg * R * math.sin(a), 3), round(float(pav(z)), 3), round(z, 3), round(-sg * a, 4)])
            x += .60
    zf += .98
    fila += 1
print('poltrone', len(mis['poltrone']), 'file', fila)
mis['ingresso'] = dict(z=float(pi0[2]), y=float(pav(23.1)), w=INGR, h=float(alto - pav(23.1)))
mis['soffitto'] = YS
json.dump(mis, open(OUT + '/sala_misure.json', 'w'), separators=(',', ':'))
m.salva(OUT + '/sala.npz', luci)
