"""Oggetti ripetuti nella sala: poltrona, candelabro a due bracci, lampadario di cristallo, conchiglia della ribalta.

python3 lavori/arredi.py CARTELLA    (dopo sala.py)   -> CARTELLA/arredi_grezzo.glb
"""
import sys

from kit import *

OUT = sys.argv[1]


def candela(m, p, k=1., mat='luce_calda', q=8):
    """portacandela d'ottone, candela d'avorio e lampadina a fiamma"""
    p = A(p, float)
    m.tornio([(.012 * k, -.02 * k), (.030 * k, 0), (.036 * k, .012 * k), (.016 * k, .02 * k), (.017 * k, .035 * k), (.0135 * k, .037 * k)][:: 1 if q > 6 else 2], 'oro', p, q, spigolo=80)
    m.tornio([(.0125 * k, .03 * k), (.0125 * k, .10 * k), (.004 * k, .102 * k)], 'quadrante', p, q - 1)
    m.tornio([(.004 * k, .10 * k), (.0135 * k, .117 * k), (.0145 * k, .13 * k), (.010 * k, .152 * k), (.002 * k, .175 * k)], mat, p, q - 1, spigolo=90)


# ---------- candelabro: guarda verso +z, origine sul parapetto ----------
c = Maglia()
c.tornio([(.0, .022), (.045, .018), (.055, .008), (.055, 0)][::-1], 'oro', (0, 0, 0), 12, rot((1, 0, 0), pi / 2), spigolo=50)
for sg in (-1, 0, 1):
    t = np.linspace(0, 1, 7)
    if sg == 0:
        L = np.column_stack([0 * t, -.05 * np.sin(t * pi) + .13 * t ** 2, .015 + .15 * t])
    else:
        L = np.column_stack([sg * .115 * np.sin(t * pi / 2) ** 1.2, -.075 * np.sin(t * pi) + .06 * t ** 2, .015 + .125 * t ** .9])
    c.tubo(L, np.linspace(.011, .007, 7), 'oro', 4, 1)
    candela(c, L[-1] + [0, .02, 0], q=5)
# goccia di cristallo
c.tornio([(.001, -.10), (.010, -.082), (.007, -.062), (.002, -.05)], 'cristallo', (0, .0, .15), 6, spigolo=5)

# ---------- lampadario ----------
l = Maglia()
rng = np.random.default_rng(3)
l.tubo(A([(0, 6.2, 0), (0, 3.2, 0), (0, 1.9, 0)]), .035, 'oro', 8)
l.tornio([(.03, 1.95), (.16, 1.9), (.20, 1.8), (.10, 1.66), (.07, 1.4), (.13, 1.2), (.21, 1.05), (.12, .9), (.07, .7), (.10, .5), (.26, .32), (.34, .2), (.22, .05), (.10, -.12), (.14, -.24), (.05, -.36), (.0, -.42)][::-1], 'oro', (0, 0, 0), 20, spigolo=80)
bulbi = []
for R, y0, n in ((1.75, .30, 24), (1.20, 1.02, 16), (.62, 1.62, 8)):
    a = np.linspace(0, 2 * pi, n * 3 + 1)
    l.tornio([(R - .035, y0 - .05), (R + .035, y0 - .05), (R + .045, y0), (R + .025, y0 + .035), (R - .025, y0 + .035), (R - .035, y0 - .05)], 'oro', (0, 0, 0), n * 3, spigolo=30)
    for i in range(n):
        b = 2 * pi * i / n
        d = A([math.cos(b), 0, math.sin(b)])
        t = np.linspace(0, 1, 8)
        if i % 2 == 0:                               # braccio a esse dal fusto all'anello
            L = d * (.10 + (R - .1) * t)[:, None] + A([0, 1, 0]) * (y0 + .22 * (1 - t) - .22 * np.sin(t * pi * 1.0))[:, None]
            l.tubo(L, .017, 'oro', 5)
        p = d * (R + .02) + [0, y0 + .035, 0]
        candela(l, p, 1.7)
        bulbi.append((p + [0, .24, 0]).round(3).tolist())
        # fili di cristallo: catenelle fra una luce e l'altra e gocce sotto l'anello
        for j in range(5):
            u = (j + .5) / 5
            bb = b + 2 * pi / n * u
            dd = A([math.cos(bb), 0, math.sin(bb)])
            giu = .10 + .14 * math.sin(u * pi)
            q = dd * (R + .035) + [0, y0 - giu, 0]
            r = .017
            l.tornio([(.001, -r * 1.5), (r, 0), (.001, r * 1.2)], 'cristallo', q, 5, spigolo=5)
        l.tornio([(.001, -.17), (.022, -.125), (.016, -.09), (.002, -.06)], 'cristallo', d * R + [0, y0 - .06, 0], 6, spigolo=5)
# pioggia di cristalli dal cappello agli anelli e sotto il corpo
for R0, h0, R1, h1, n, k in ((.20, 1.80, .60, 1.66, 16, 5), (.62, 1.58, 1.18, 1.08, 26, 7), (1.2, .96, 1.73, .36, 34, 8), (1.55, .24, .36, -.42, 34, 15), (.36, -.42, .02, -.75, 14, 5)):
    for i in range(n):
        b = 2 * pi * (i + .5) / n
        for j in range(k):
            t = (j + .5) / k
            y = h0 + (h1 - h0) * t - .10 * math.sin(t * pi)
            R = R0 + (R1 - R0) * t
            r = .013 + .006 * (j % 2)
            l.tornio([(.001, -r * 1.3), (r, 0), (.001, r * 1.3)], 'cristallo', (math.cos(b) * R, y, math.sin(b) * R), 4, spigolo=5, da=rng.random() * 3)
l.tornio([(.001, -1.02), (.05, -.93), (.065, -.86), (.03, -.77), (.001, -.74)], 'cristallo', (0, 0, 0), 9, spigolo=5)

# ---------- conchiglia della ribalta: aperta verso il palco (-z) ----------
r = Maglia()
a = np.linspace(-1.25, 1.25, 15)
v = np.linspace(0, 1, 5)
Q = np.stack([np.sin(a)[:, None] * (.05 + .13 * v), .02 + .20 * np.sin(v * 1.35)[None] * (.75 + .25 * np.cos(a * 1.1))[:, None], np.cos(a)[:, None] * (.05 + .07 * v) + .02 + .008 * np.cos(a * 12)[:, None] * v], 2)
r.griglia(Q, 'ottone')
r.griglia(Q + [0, 0, -.004], 'ottone_scuro', gira=True)
r.scatola((0, .012, 0), (.26, .024, .12), 'ottone_scuro', .005, None, 'xXYzZ')
r.tornio([(.012, .02), (.026, .05), (.030, .075), (.018, .10), (.001, .112)], 'luce_calda', (0, 0, -.005), 9, spigolo=90)


class P:                                             # la poltrona gia' fatta da sala.py
    pezzi = True

    def insieme(s):
        d = np.load(OUT + '/poltrona.npz')
        return dict(P=d['P'], N=d['N'], U=d['U'], UL=d['UL'], C=d['C'], F=d['F'], M=d['M'], mats=[str(m) for m in d['mats']])


scrivi_glb(OUT + '/arredi_grezzo.glb', [dict(nome='poltrona', maglia=P()), dict(nome='candelabro', maglia=c), dict(nome='lampadario', maglia=l, extra=dict(bulbi=bulbi)), dict(nome='conchiglia', maglia=r)])
for n, x in (('candelabro', c), ('lampadario', l), ('conchiglia', r)):
    print(n, sum(len(p['F']) for p in x.pezzi), 'triangoli')
print('lampadine', len(bulbi))
