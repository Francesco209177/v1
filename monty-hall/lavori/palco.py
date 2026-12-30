"""Il palco: portale art deco con tre porte scorrevoli, nicchie, quinte, mantovana.

python3 lavori/palco.py CARTELLA    -> CARTELLA/palco.npz (cottura) e palco_grezzo.glb con i pezzi mobili separati
Nodi: portale, nicchia1..3, anta1s, anta1d, ... anta3d (scorrono su x), numero1..3, filo1..3, quinte
"""
import sys

from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont
from shapely import affinity
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from kit import *

OUT = sys.argv[1]
QUI = __file__.rsplit('/', 2)[0]
CX = (-4.1, 0., 4.1)
LP, HP = 2.3, 3.5                                # luce della porta
ZF = -3.0                                        # facciata
su, fuori, dx = A([0, 1, 0.]), A([0, 0, 1.]), A([1, 0, 0.])

font = TTFont(QUI + '/lib/limelight-400.woff2')
GL, CM, EM = font.getGlyphSet(), font.getBestCmap(), font['head'].unitsPerEm


def cifra(ch, alta):
    """contorno di un segno del carattere Limelight come poligono centrato, alto 'alta' metri"""
    pen = DecomposingRecordingPen(GL)
    GL[CM[ord(ch)]].draw(pen)
    anelli, cor = [], []
    for op, p in pen.value:
        if op == 'moveTo':
            cor = [p[0]]
        elif op == 'lineTo':
            cor.append(p[0])
        elif op == 'qCurveTo':
            q0 = cor[-1]
            pts = [x for x in p if x]
            for i, c in enumerate(pts[:-1]):
                f = pts[-1] if i == len(pts) - 2 else ((c[0] + pts[i + 1][0]) / 2, (c[1] + pts[i + 1][1]) / 2)
                for t in np.linspace(0, 1, 9)[1:]:
                    cor.append(tuple((1 - t) ** 2 * A(q0) + 2 * t * (1 - t) * A(c) + t * t * A(f)))
                q0 = f
        elif op == 'curveTo':
            a, b, c, d = cor[-1], *p
            for t in np.linspace(0, 1, 12)[1:]:
                cor.append(tuple((1 - t) ** 3 * A(a) + 3 * t * (1 - t) ** 2 * A(b) + 3 * t * t * (1 - t) * A(c) + t ** 3 * A(d)))
        else:
            anelli.append(Polygon(cor).buffer(0))
    g = anelli[0]
    for a in anelli[1:]:
        g = g.symmetric_difference(a)
    x0, y0, x1, y1 = g.bounds
    k = alta / (y1 - y0)
    return affinity.scale(affinity.translate(g, -(x0 + x1) / 2, -(y0 + y1) / 2), k, k, origin=(0, 0))


def estrudi(m, g, z0, z1, mat, dens=1.0, o=(0, 0), lati=None):
    """poligono (anche con buchi, anche multiplo) alzato da z0 a z1 verso il pubblico"""
    import mapbox_earcut as ec
    for p in (g.geoms if hasattr(g, 'geoms') else [g]):
        if p.is_empty or p.geom_type != 'Polygon' or p.area < 1e-6:
            continue
        p = p.simplify(.0004)
        anelli = [A(p.exterior.coords)[:-1]] + [A(r.coords)[:-1] for r in p.interiors]
        P2 = np.vstack(anelli)
        F = ec.triangulate_float64(P2, np.cumsum([len(a) for a in anelli]).astype(np.uint32)).reshape(-1, 3).astype(int)
        P = np.column_stack([P2 + o, np.full(len(P2), z1)])
        s = np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]])[:, 2]
        F[s < 0] = F[s < 0][:, ::-1]
        m.pezzo(P, F, np.tile(fuori, (len(P), 1)), P2 + o, P2, mat, dens)
        for k, a in enumerate(anelli):
            if (Polygon(a).exterior.is_ccw) != (k == 0):
                a = a[::-1]
            a = np.vstack([a, a[:1]])
            e = np.diff(a, axis=0)
            n = nor(np.column_stack([e[:, 1], -e[:, 0]]))
            L = np.concatenate([[0], np.cumsum(np.linalg.norm(e, axis=1))])
            V, NN, U, FF = [], [], [], []
            for i in range(len(e)):                  # normali morbide dove la curva e' dolce
                n0 = n[i] + (n[i - 1] if n[i] @ n[i - 1] > .8 else 0)
                n1 = n[i] + (n[(i + 1) % len(e)] if n[i] @ n[(i + 1) % len(e)] > .8 else 0)
                b = len(V)
                for q, nn, l in ((a[i], n0, L[i]), (a[i + 1], n1, L[i + 1])):
                    for z in (z0, z1):
                        V.append([q[0] + o[0], q[1] + o[1], z]); NN.append([*nn, 0]); U.append([l, z - z0])
                FF += [[b, b + 2, b + 3], [b, b + 3, b + 1]]
            m.pezzo(V, FF, NN, U, U, lati or mat, dens * .6)


def settore(cx, cy, r0, r1, a0, a1, n=24):
    a = np.linspace(a0, a1, n)
    return Polygon(np.vstack([np.column_stack([cx + np.cos(a) * r1, cy + np.sin(a) * r1]), np.column_stack([cx + np.cos(a[::-1]) * r0, cy + np.sin(a[::-1]) * r0])]))


def raggio(cx, cy, r0, r1, a, l0, l1):
    d, t = A([math.cos(a), math.sin(a)]), A([-math.sin(a), math.cos(a)])
    c = A([cx, cy])
    return Polygon([c + d * r0 + t * l0, c + d * r0 - t * l0, c + d * r1 - t * l1, c + d * r1 + t * l1])


m = Maglia()                                     # tutto cio' che sta fermo
luci = []
X0, X1, HT = -6.55, 6.55, 5.45

# ---------- facciata in noce con i tre vani ----------
m.gruppo = 'portale'
buchi = [box(c - LP / 2 - .16, -.01, c + LP / 2 + .16, HP + .16) for c in CX]
estrudi(m, box(X0, 0, X1, HT).difference(unary_union(buchi)), ZF - .2, ZF, 'noce')
m.piano((X1, 0, ZF - .2), (X0 - X1, 0, 0), (0, HT, 0), 'buio', .1)
for c in CX:
    # cornice a gradoni: lacca nera, filetto d'ottone, lacca nera piu' in dentro
    for a, b, z0, z1, mt in ((.34, .18, ZF, ZF + .10, 'lacca_nera'), (.18, .155, ZF, ZF + .125, 'ottone'), (.155, .035, ZF - .20, ZF + .055, 'lacca_nera'), (.035, .0, ZF - .20, ZF + .03, 'ottone')):
        g = box(c - LP / 2 - a, 0, c + LP / 2 + a, HP + a).difference(box(c - LP / 2 - b, -1, c + LP / 2 + b, HP + b))
        estrudi(m, g, z0, z1, mt)
    # sopraporta: lunetta con raggiera d'ottone e disco del numero
    cy, R = HP + .34 + .02, 1.36
    lun = settore(c, cy, 0, R, 0, pi, 60)
    estrudi(m, lun, ZF, ZF + .05, 'lacca_nera')
    estrudi(m, settore(c, cy, R, R + .055, 0, pi, 60), ZF, ZF + .12, 'ottone')
    estrudi(m, settore(c, cy, R + .055, R + .13, 0, pi, 60), ZF, ZF + .07, 'lacca_nera')
    estrudi(m, settore(c, cy, R + .13, R + .15, 0, pi, 60), ZF, ZF + .10, 'ottone')
    for i in range(15):
        a = pi * (i + .5) / 15
        estrudi(m, raggio(c, cy, .60, R - .03, a, .010, .060 if i % 2 == 0 else .030), ZF + .05, ZF + .085, 'ottone')
    m.tornio([(.545, 0), (.545, .10), (.50, .13), (.47, .12), (.455, .08)], 'ottone', (c, cy + .36, ZF + .04), 48, rot((1, 0, 0), pi / 2), spigolo=40)
    m.tornio([(.46, .08), (.0, .08)], 'lacca_nera', (c, cy + .36, ZF + .04), 48, rot((1, 0, 0), pi / 2))
# zoccolo di marmo
for a, b in ((X0 - .15, CX[0] - LP / 2 - .34), (CX[0] + LP / 2 + .34, CX[1] - LP / 2 - .34), (CX[1] + LP / 2 + .34, CX[2] - LP / 2 - .34), (CX[2] + LP / 2 + .34, X1 + .15)):
    m.scatola(((a + b) / 2, .19, ZF + .02), (b - a, .38, .36), 'marmo_nero', .015, None, 'xXYZ')
    m.scatola(((a + b) / 2, .395, ZF + .02), (b - a + .01, .03, .37), 'ottone', .008, None, 'xXYyZ')
# lesene a fasci fra le porte e ai lati, con applique a ventaglio
for j, c in enumerate((-6.13, -2.05, 2.05, 6.13)):
    w = .62 if j in (0, 3) else .84
    top = HT + (.38 if j in (0, 3) else .62)
    m.scatola((c, (top + .41) / 2, ZF + .07), (w, top - .41, .14), 'lacca_nera', .012, None, 'xXYZ')
    m.scatola((c, (top + .20 + .41) / 2, ZF + .13), (w * .62, top - .21, .16), 'noce', .012, None, 'xXYZ')
    for i in range(5):
        x = c + (i - 2) * w * .145
        h = top + .20 - abs(i - 2) * .13
        m.scatola((x, (h + .41) / 2, ZF + .235), (.022, h - .41, .06), 'ottone', .005, None, 'xXYZ', .7)
    # applique: ventaglio di vetro acceso fra lamelle d'ottone
    y = 2.35
    for i in range(7):
        a = pi / 2 + (i - 3) * .26
        estrudi(m, raggio(c, y, .10, .56 - abs(i - 3) * .035, a, .012, .062), ZF + .27, ZF + .30, 'luce_calda', .5)
        if i < 6:
            estrudi(m, raggio(c, y, .08, .60 - abs(i - 2.5) * .035, a + .13, .004, .006), ZF + .26, ZF + .335, 'ottone', .5)
    m.tornio([(.0, 0), (.11, 0), (.13, .03), (.10, .07), (.05, .085), (0, .09)][::-1][::-1], 'ottone', (c, y, ZF + .26), 24, rot((1, 0, 0), pi / 2))
    luci.append(dict(t='punto', p=[c, y + .36, ZF + .48], e=16., c=[1, .58, .26], r=.12, set='scena'))
# trabeazione a gradoni, piu' alta al centro
for x0, x1, y0, y1, z, mt in ((X0 - .1, X1 + .1, HT, HT + .09, .16, 'lacca_nera'), (X0 - .12, X1 + .12, HT + .09, HT + .115, .18, 'ottone'), (X0, X1, HT + .115, HT + .40, .08, 'noce'), (X0 - .05, X1 + .05, HT + .40, HT + .47, .16, 'lacca_nera'), (X0 - .07, X1 + .07, HT + .47, HT + .49, .18, 'ottone'),
                              (-3.6, 3.6, HT + .49, HT + .80, .10, 'lacca_nera'), (-3.62, 3.62, HT + .80, HT + .82, .13, 'ottone'), (-2.5, 2.5, HT + .82, HT + 1.10, .08, 'noce'), (-2.52, 2.52, HT + 1.10, HT + 1.12, .11, 'ottone'), (-1.35, 1.35, HT + 1.12, HT + 1.36, .06, 'lacca_nera'), (-1.37, 1.37, HT + 1.36, HT + 1.38, .09, 'ottone')):
    m.scatola(((x0 + x1) / 2, (y0 + y1) / 2, ZF - .1 + z / 2), (x1 - x0, y1 - y0, .2 + z), mt, .006, None, 'xXYyZ')
for i in range(44):                                  # greca a spina nel fregio
    x = X0 + .15 + i * (X1 - X0 - .3) / 43
    s = 1 if i % 2 else -1
    estrudi(m, Polygon([(x - .11, HT + .15), (x - .075, HT + .15), (x + .11, HT + .365), (x + .075, HT + .365)] if s > 0 else [(x + .11, HT + .15), (x + .075, HT + .15), (x - .11, HT + .365), (x - .075, HT + .365)]), ZF + .08, ZF + .095, 'ottone', .5)

# ---------- nicchie dietro le porte ----------
nic = []
for k, c in enumerate(CX):
    n = Maglia()
    n.gruppo = 'nicchia%d' % (k + 1)
    a, zf, zb, h = LP / 2 + .10, ZF - .52, -9.0, HP + .25
    n.piano((c - a, 0, zf), (0, 0, zb - zf), (0, h, 0), 'damasco', .7)
    n.pezzi[-1]['N'] = np.tile(dx, (4, 1)); n.pezzi[-1]['F'] = n.pezzi[-1]['F'][:, ::-1] if np.cross(n.pezzi[-1]['P'][n.pezzi[-1]['F'][0, 1]] - n.pezzi[-1]['P'][n.pezzi[-1]['F'][0, 0]], n.pezzi[-1]['P'][n.pezzi[-1]['F'][0, 2]] - n.pezzi[-1]['P'][n.pezzi[-1]['F'][0, 0]])[0] < 0 else n.pezzi[-1]['F']
    n.piano((c + a, 0, zb), (0, 0, zf - zb), (0, h, 0), 'damasco', .7)
    n.pezzi[-1]['N'] = np.tile(-dx, (4, 1)); q = n.pezzi[-1]; f = q['F'][0]
    if np.cross(q['P'][f[1]] - q['P'][f[0]], q['P'][f[2]] - q['P'][f[0]])[0] > 0:
        q['F'] = q['F'][:, ::-1]
    n.piano((c - a, 0, zb), (2 * a, 0, 0), (0, h, 0), 'damasco', .7)
    n.piano((c - a, h, zb), (2 * a, 0, 0), (0, 0, zf - zb), 'lacca_nera', .3)
    n.piano((c - a, 0, zf + .5), (2 * a, 0, 0), (0, 0, zb - zf - .5), 'marmo_nero', .8)
    for sg in (-1, 1):                               # zoccolino e lesena d'ottone all'ingresso
        n.scatola((c + sg * (a - .01), .08, (zf + zb) / 2), (.03, .16, zf - zb), 'ottone', .006, None, 'xXYZ', .5)
        n.scatola((c + sg * (a + .04), h / 2, zf + .02), (.10, h, .06), 'ottone', .01, None, 'xXZ', .6)
    luci.append(dict(t='area', p=[c, HP + .15, ZF - .95], v=[0, -1, -.25], u=[1, 0, 0], d=[1.7, .5], e=95., c=[1, 1, 1], set='nicchie'))
    luci.append(dict(t='area', p=[c, 2.0, -8.7], v=[0, 0, 1], u=[1, 0, 0], d=[1.6, 2.6], e=70., c=[1, 1, 1], set='nicchie'))
    nic.append(n)

# ---------- quinte, fondale e cieli di velluto nero; mantovana rossa con frangia ----------
q = Maglia()
q.gruppo = 'quinte'
def telo(x0, x1, y0, y1, z, mat, onde, amp, ang=0., seg=10, dens=.35, festoni=0):
    n = int(onde * seg) + 1
    u = np.linspace(0, 1, n)
    v = np.linspace(0, 1, 6)
    x = x0 + (x1 - x0) * u
    f = np.sin(u * onde * 2 * pi + .7 * np.sin(u * onde * 1.3)) * amp + .3 * amp * np.sin(u * onde * 5.1)
    X = np.broadcast_to(x[:, None], (n, 6))
    Z = z + f[:, None] * (.35 + .65 * v[None]) + (x - (x0 + x1) / 2)[:, None] * math.tan(ang)
    giu = y0 * np.ones(n)
    Y = y1 + (giu - y1)[:, None] * v[None]
    q.griglia(np.stack([X, Y, Z], 2), mat, dens, N=None, spezza=5)
    for p in q.pezzi[-max(1, 1):]:
        pass
for sg in (-1, 1):
    for i, (x, z) in enumerate(((7.05, 1.2), (6.95, -.9), (7.0, -2.9))):
        a, b = (sg * x, sg * (x + 2.6)) if sg > 0 else (sg * (x + 2.6), sg * x)
        telo(a, b, 0.01, 9.2, z, 'velluto_nero', 9, .085, sg * -.12)
telo(-10.5, 10.5, 0.01, 9.4, -9.5, 'velluto_nero', 34, .09)
for z in (.6, -1.6):
    telo(-9.5, 9.5, 7.7, 9.8, z, 'velluto_nero', 32, .07)
# mantovana: velluto rosso a grandi festoni, con frangia d'oro
n = 281
u = np.linspace(0, 1, n)
x = -7.4 + 14.8 * u
fest = np.abs(np.sin(u * pi * 5)) ** .75
giu = 8.55 - .62 - .55 * fest
pieg = .075 * np.sin(u * 62 * pi) + .03 * np.sin(u * 23 * pi)
v = np.linspace(0, 1, 8)
Q = np.stack([np.broadcast_to(x[:, None], (n, 8)), 8.75 + (giu - 8.75)[:, None] * v[None], 2.45 + pieg[:, None] * (.3 + .7 * v[None])], 2)
q.griglia(Q, 'velluto_rosso', 1, spezza=5)
E = np.column_stack([x, giu, 2.45 + pieg + .012])
q.griglia(np.stack([E + [0, .10, 0], E, E - [0, .13, 0]], 1), 'oro', .8, spezza=5)
for p in q.pezzi:                                    # i teli guardano il pubblico
    f = p['F'][len(p['F']) // 2]
    if p['N'][:, 2].mean() < 0:
        p['N'] = -p['N']; p['F'] = p['F'][:, ::-1]

# ---------- ante scorrevoli: due meta' di un solo disegno ----------
def anta(k, lato):
    a = Maglia()
    a.gruppo = 'anta'
    w = LP / 2 + .03
    met = box(-w, .012, 0, HP + .03) if lato < 0 else box(0, .012, w, HP + .03)
    den = met.buffer(-.0)
    cm = (0, 2.02)
    disco = settore(*cm, 0, .62, 0, 2 * pi, 96)
    estrudi(a, met, -.03, .03, 'lacca_rossa', 1, lati='ottone_scuro')
    T = lambda g: g.intersection(met)
    bordo = box(-w + .09, .10, w - .09, HP - .06)
    estrudi(a, T(bordo.difference(bordo.buffer(-.022))), .03, .042, 'ottone')
    b2 = bordo.buffer(-.055)
    estrudi(a, T(b2.difference(b2.buffer(-.008))), .03, .038, 'ottone')
    campo = b2.buffer(-.03)
    # raggi che salgono dal piede della porta e raggi che scendono dalla testa
    rg = [raggio(0, .18, .20, 3.2, pi / 2 + (i - 7) * .155, .003, .017) for i in range(15)]
    estrudi(a, T(unary_union(rg).intersection(campo).difference(disco.buffer(.05))), .03, .038, 'ottone')
    for r0, r1 in ((.60, .645), (.52, .535)):
        estrudi(a, T(settore(*cm, r0, r1, 0, 2 * pi, 96).difference(Polygon())), .03, .052, 'ottone')
    estrudi(a, T(settore(*cm, 0, .52, 0, 2 * pi, 96)), .03, .036, 'lacca_nera')
    c = affinity.translate(cifra(str(k + 1), .70), *cm)
    estrudi(a, T(c), .036, .060, 'ottone')
    estrudi(a, T(c.buffer(-.010)), .060, .068, 'ottone')
    # maniglia verticale sul bordo d'incontro
    hx = lato * .115
    a.scatola((hx, .92, .075), (.03, .62, .03), 'ottone', .010, None, 'xXYyzZ')
    for yy in (.68, 1.16):
        a.scatola((hx, yy, .05), (.022, .022, .05), 'ottone', .004, None, 'xXYy')
    a.scatola((lato * .006, HP / 2, 0), (.012, HP, .064), 'ottone_scuro', .002, None, 'xXzZ', .4)
    return a


ante = {}
for k, c in enumerate(CX):
    for s, lato in (('s', -1), ('d', 1)):
        ante[f'anta{k + 1}{s}'] = (anta(k, lato), (c, 0, ZF - (.29 if k != 1 else .40)))

# ---------- numeri luminosi e fili di luce attorno alle porte ----------
num, fili = {}, {}
for k, c in enumerate(CX):
    n = Maglia()
    estrudi(n, cifra(str(k + 1), .62), 0, .05, 'luce_calda', lati='ottone')
    num[f'numero{k + 1}'] = (n, (c, HP + .36 + .36, ZF + .125))
    f = Maglia()
    g = box(-LP / 2 - .115, 0, LP / 2 + .115, HP + .115).difference(box(-LP / 2 - .075, -1, LP / 2 + .075, HP + .075))
    estrudi(f, g, 0, .022, 'luce_calda')
    fili[f'filo{k + 1}'] = (f, (c, 0, ZF + .055))

# ---------- luci di scena ----------
for x, e in ((-5.5, 1500), (0, 1100), (5.5, 1500)):
    p = A([x, 9.6, 7.5]); t = A([x * .55, 2.4, -3.])
    luci.append(dict(t='area', p=p.tolist(), v=(t - p).tolist(), u=[1, 0, 0], d=[1.1, 1.1], e=float(e), c=[1, .74, .48], set='scena'))
for x in (-6.2, 6.2):
    p = A([x, 7.2, -.4]); t = A([x * .2, 1.5, -3.])
    luci.append(dict(t='area', p=p.tolist(), v=(t - p).tolist(), u=[1, 0, 0], d=[.7, .7], e=170., c=[.36, .48, 1], set='scena'))
for i in range(11):
    luci.append(dict(t='punto', p=[-6 + i * 1.2, .16, 3.2], e=3.0, c=[1, .62, .30], r=.05, set='scena'))

# ---------- tutto insieme per la mappa di luce, poi di nuovo diviso ----------
tutto = Maglia()
for x in (m, *nic, q):
    tutto.aggiungi(x)
pav = Maglia()                                       # il pavimento vero sta nel sito: qui serve solo a rimandare luce
pav.piano((-10, 0, 3.4), (20, 0, 0), (0, 0, -13), 'marmo_nero', .15, 4, 4)
tutto.aggiungi(pav)
k = tutto.impacca(2048)
print('texel per metro', round(k, 1), 'pezzi', len(tutto.pezzi))
tutto.salva(OUT + '/palco.npz', luci)


def parte(nome):
    x = Maglia()
    x.pezzi = [dict(p, UL=np.column_stack([p['UL'][:, 0], 1 - p['UL'][:, 1]])) for p in tutto.pezzi if p['g'] == nome]
    return x


nodi = [dict(nome='portale', maglia=parte('portale'), luce=True)] + [dict(nome=f'nicchia{i}', maglia=parte(f'nicchia{i}'), luce=True) for i in (1, 2, 3)] + [dict(nome='quinte', maglia=parte('quinte'), luce=True)]
for d in (ante, num, fili):
    for n, (x, p) in d.items():
        nodi.append(dict(nome=n, maglia=x, pos=p))
scrivi_glb(OUT + '/palco_grezzo.glb', nodi)
print('triangoli', sum(len(p['F']) for p in tutto.pezzi) + sum(len(p['F']) for d in (ante, num, fili) for x, _ in d.values() for p in x.pezzi))
