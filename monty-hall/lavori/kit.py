"""Attrezzi per costruire il teatro: forme, cornici lungo una curva, mappa di luce, scrittura GLB.

Assi come nel sito (glTF): x a destra vista dal pubblico, y in alto, z verso il pubblico. Unita': metri.
Ogni pezzo porta: posizioni, normali, UV0 in metri (per le texture ripetute) e una pezza rettangolare per la mappa di luce.
"""
import json
import math
import struct

import numpy as np

A = np.array
pi = math.pi


def nor(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def rot(asse, a):
    x, y, z = nor(asse)
    c, s, k = math.cos(a), math.sin(a), 1 - math.cos(a)
    return A([[c + x * x * k, x * y * k - z * s, x * z * k + y * s], [y * x * k + z * s, c + y * y * k, y * z * k - x * s], [z * x * k - y * s, z * y * k + x * s, c + z * z * k]])


class Curva:
    """curva morbida (Catmull-Rom) percorsa a velocita' costante; n e' la normale orizzontale verso l'esterno"""

    def __init__(s, punti, verso=1, passi=60):
        P = A(punti, float)
        Q = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
        out = []
        for i in range(1, len(Q) - 2):
            a, b, c, d = Q[i - 1:i + 3]
            t = np.linspace(0, 1, passi, endpoint=False)[:, None]
            out.append(.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (-a + 3 * b - 3 * c + d) * t ** 3))
        s.P = np.vstack(out + [P[-1:]])
        s.S = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(s.P, axis=0), axis=1))])
        s.L = s.S[-1]
        s.verso = verso

    def p(s, v):
        v = np.atleast_1d(v)
        return np.stack([np.interp(v, s.S, s.P[:, k]) for k in range(3)], 1)

    def t(s, v):
        e = .02
        v = np.atleast_1d(v)
        return nor(s.p(np.minimum(v + e, s.L)) - s.p(np.maximum(v - e, 0)))

    def n(s, v):
        t = s.t(v)
        return nor(np.stack([-t[:, 2], 0 * t[:, 0], t[:, 0]], 1)) * s.verso


class Maglia:
    def __init__(s):
        s.pezzi = []
        s.gruppo = ''

    # ---- pezzo grezzo: vertici, triangoli, normali, UV in metri, pezza di luce in metri ----
    def pezzo(s, P, F, N, U, L, mat, dens=1.0, col=None):
        P, F, N, U, L = A(P, float), np.asarray(F, np.int64), A(N, float), A(U, float), A(L, float)
        L = L - L.min(0)
        s.pezzi.append(dict(P=P, F=F, N=nor(N), U=U, L=L, w=float(L[:, 0].max()), h=float(L[:, 1].max()), mat=mat, dens=dens, col=np.ones(len(P)) if col is None else A(col, float), g=s.gruppo))

    def griglia(s, Q, mat, dens=1.0, gira=False, u0=0., v0=0., uv=None, piatta=False, L=None, N=None, spezza=0):
        """superficie da una griglia di punti (a, b, 3); spezza = lunghezza massima (m) di una pezza lungo a"""
        Q = A(Q, float)
        a, b = Q.shape[:2]
        if spezza:
            lung = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(Q.mean(1), axis=0), axis=1))])
            n = max(1, int(math.ceil(lung[-1] / spezza)))
            if n > 1:
                tagli = np.unique(np.searchsorted(lung, np.linspace(0, lung[-1], n + 1)).clip(0, a - 1))
                if N is None:
                    N = s._normali(Q, gira)
                for i, j in zip(tagli[:-1], tagli[1:]):
                    s.griglia(Q[i:j + 1], mat, dens, gira, u0 + lung[i], v0, None if uv is None else uv[i:j + 1], piatta, None, N[i:j + 1])
                return
        if N is None:
            N = s._normali(Q, gira)
        du = np.concatenate([np.zeros((1, b)), np.cumsum(np.linalg.norm(np.diff(Q, axis=0), axis=2), 0)]).mean(1)
        dv = np.concatenate([np.zeros((a, 1)), np.cumsum(np.linalg.norm(np.diff(Q, axis=1), axis=2), 1)], 1).mean(0)
        G = np.stack(np.meshgrid(du, dv, indexing='ij'), 2)
        U = (G + [u0, v0]) if uv is None else uv
        i = np.arange(a * b).reshape(a, b)
        q = np.stack([i[:-1, :-1], i[1:, :-1], i[1:, 1:], i[:-1, 1:]], 2).reshape(-1, 4)
        F = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
        # il verso delle facce segue le normali
        P = Q.reshape(-1, 3)
        fn = np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]])
        NN = N.reshape(-1, 3)
        if (fn * NN[F[:, 0]]).sum() < 0:
            F = F[:, ::-1]
        ar = np.linalg.norm(fn, axis=1)
        F = F[ar > 1e-10]
        s.pezzo(P, F, NN, U.reshape(-1, 2), (G if L is None else A(L, float)).reshape(-1, 2), mat, dens)

    @staticmethod
    def _normali(Q, gira):
        def d(M, ax):
            if M.shape[ax] < 2:
                return np.zeros_like(M)
            return np.gradient(M, axis=ax)
        n = np.cross(d(Q, 0), d(Q, 1))
        l = np.linalg.norm(n, axis=2, keepdims=True)
        n = np.where(l > 1e-9, n / np.maximum(l, 1e-9), 0)
        # punti degeneri (poli): media dei vicini
        if (l < 1e-9).any():
            m = n.sum(1, keepdims=True)
            n = np.where(l > 1e-9, n, nor(m + 1e-12))
        return -n if gira else n

    def piano(s, o, u, v, mat, dens=1.0, nu=1, nv=1, uv0=(0, 0)):
        """rettangolo da un angolo o con lati u e v; la faccia guarda verso u x v"""
        o, u, v = A(o, float), A(u, float), A(v, float)
        a, b = np.meshgrid(np.linspace(0, 1, nu + 1), np.linspace(0, 1, nv + 1), indexing='ij')
        Q = o + a[..., None] * u + b[..., None] * v
        N = np.broadcast_to(nor(np.cross(u, v)), Q.shape)
        s.griglia(Q, mat, dens, u0=uv0[0], v0=uv0[1], N=N)

    def scatola(s, c, d, mat, smusso=.008, R=None, facce='xXyYzZ', dens=1.0):
        """parallelepipedo con spigoli smussati e normali morbide; c centro, d lati"""
        c, h = A(c, float), A(d, float) / 2
        b = min(smusso, h.min() * .8)
        R = np.eye(3) if R is None else R
        assi = {'x': (0, -1), 'X': (0, 1), 'y': (1, -1), 'Y': (1, 1), 'z': (2, -1), 'Z': (2, 1)}
        for k in facce:
            ax, sg = assi[k]
            i, j = (ax + 1) % 3, (ax + 2) % 3
            # 4x4: orlo smussato attorno alla faccia
            gi = A([-h[i], -h[i] + b, h[i] - b, h[i]]) if b > 1e-5 else A([-h[i], h[i]])
            gj = A([-h[j], -h[j] + b, h[j] - b, h[j]]) if b > 1e-5 else A([-h[j], h[j]])
            n = len(gi)
            Q = np.zeros((n, n, 3))
            Q[..., i], Q[..., j] = np.meshgrid(gi, gj, indexing='ij')
            Q[..., ax] = sg * h[ax]
            N = np.zeros_like(Q)
            N[..., ax] = sg
            if n == 4:
                for e, (gg, dim) in enumerate(((gi, i), (gj, j))):
                    for bordo, segno in ((0, -1), (3, 1)):
                        idx = [slice(None), slice(None)]
                        idx[e] = bordo
                        Q[tuple(idx) + (ax,)] = sg * (h[ax] - b / 2)
                        Q[tuple(idx) + (dim,)] += -segno * b / 2 * 0
                        N[tuple(idx) + (dim,)] += segno
            s.griglia(c + Q @ R.T, mat, dens, N=nor(N) @ R.T, uv=np.stack([Q[..., i], Q[..., j]], 2) + [c[i], c[j]])

    def tornio(s, prof, mat, centro=(0, 0, 0), seg=24, R=None, dens=1.0, spigolo=35, arco=2 * pi, da=0.):
        """solido di rotazione attorno a y: prof = [(raggio, altezza), ...] dal basso verso l'alto"""
        R = np.eye(3) if R is None else R
        a = np.linspace(da, da + arco, seg + 1)
        for run, v0 in s._tratti(A(prof, float), spigolo):
            Q = np.stack([np.cos(a)[:, None] * run[None, :, 0], np.broadcast_to(run[None, :, 1], (seg + 1, len(run))), np.sin(a)[:, None] * run[None, :, 0]], 2)
            r = max(run[:, 0].max(), 1e-3)
            lv = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(run, axis=0), axis=1))])
            G = np.stack(np.meshgrid(a * r, lv + v0, indexing='ij'), 2)
            t = np.gradient(run, axis=0) if len(run) > 1 else run * 0
            n2 = nor(np.stack([t[:, 1], -t[:, 0]], 1))
            N = np.stack([np.cos(a)[:, None] * n2[None, :, 0], np.broadcast_to(n2[None, :, 1], (seg + 1, len(run))), np.sin(a)[:, None] * n2[None, :, 0]], 2)
            s.griglia(A(centro, float) + Q @ R.T, mat, dens, N=N @ R.T, uv=G, L=G)

    @staticmethod
    def _tratti(prof, spigolo):
        """divide un profilo dove fa angolo vivo, cosi' lo spigolo resta netto"""
        d = nor(np.diff(prof, axis=0))
        tagli = [0] + [i + 1 for i in range(len(d) - 1) if (d[i] * d[i + 1]).sum() < math.cos(math.radians(spigolo))] + [len(prof) - 1]
        lung = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(prof, axis=0), axis=1))])
        return [(prof[a:b + 1], lung[a]) for a, b in zip(tagli[:-1], tagli[1:]) if b > a]

    def cornice(s, prof, base, N, mat, B=None, spezza=9., dens=1.0, spigolo=35, u0=0., gira=False, mats=None, uvf=None):
        """modanatura: profilo [(n, y), ...] portato lungo la linea base (k,3); N = direzione di n, B = direzione di y"""
        base, N = A(base, float), A(N, float)
        N = np.broadcast_to(N, base.shape)
        B = np.broadcast_to(A([0, 1, 0]) if B is None else A(B, float), base.shape)
        lung = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(base, axis=0), axis=1))]) + u0
        T = nor(np.gradient(base, axis=0))
        n = max(1, int(math.ceil((lung[-1] - lung[0]) / spezza)))
        tagli = np.unique(np.searchsorted(lung, np.linspace(lung[0], lung[-1], n + 1)).clip(0, len(base) - 1))
        tratti = s._tratti(A(prof, float), spigolo)
        for i, j in zip(tagli[:-1], tagli[1:]):
            if j <= i:
                continue
            for r, (run, v0) in enumerate(tratti):
                Q = base[i:j + 1, None] + N[i:j + 1, None] * run[None, :, :1] + B[i:j + 1, None] * run[None, :, 1:]
                t = np.gradient(run, axis=0)
                n2 = nor(np.stack([-t[:, 1], t[:, 0]], 1)) * (-1 if gira else 1)
                NN = N[i:j + 1, None] * n2[None, :, :1] + B[i:j + 1, None] * n2[None, :, 1:]
                lv = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(run, axis=0), axis=1))]) + v0
                G = np.stack(np.meshgrid(lung[i:j + 1], lv, indexing='ij'), 2)
                s.griglia(Q, mats[r] if mats else mat, dens, N=NN, uv=G if uvf is None else uvf(G), L=G)

    def tubo(s, linea, r, mat, seg=8, dens=.5, chiudi=False):
        linea = A(linea, float)
        T = nor(np.gradient(linea, axis=0))
        su = A([0, 1, 0.]) if abs(T[0][1]) < .9 else A([1, 0, 0.])
        N = [nor(np.cross(T[0], su))]
        for t in T[1:]:
            v = N[-1] - t * (N[-1] @ t)
            N.append(nor(v))
        N = A(N)
        B = np.cross(T, N)
        a = np.linspace(0, 2 * pi, seg + 1)
        r = np.broadcast_to(r, len(linea))
        D = np.cos(a)[None, :, None] * N[:, None] + np.sin(a)[None, :, None] * B[:, None]
        s.griglia(linea[:, None] + D * r[:, None, None], mat, dens, N=D)

    def poligono(s, contorno, buchi, o, u, v, mat, dens=1.0):
        """parete piatta con buchi: contorni in metri nel piano (u, v) con origine o"""
        import mapbox_earcut as ec
        tutti = [A(contorno, float)] + [A(b, float) for b in buchi]
        P2 = np.vstack(tutti)
        F = ec.triangulate_float64(P2, np.cumsum([len(t) for t in tutti]).astype(np.uint32)).reshape(-1, 3)
        o, u, v = A(o, float), nor(u), nor(v)
        P = o + P2[:, :1] * u + P2[:, 1:] * v
        n = np.cross(u, v)
        f = np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]]) @ n
        F[f < 0] = F[f < 0][:, ::-1]
        s.pezzo(P, F, np.broadcast_to(n, P.shape), P2, P2, mat, dens)

    def aggiungi(s, altra, R=None, t=(0, 0, 0), k=1.0, dens=None):
        """copia un'altra maglia girata, spostata, scalata"""
        R = np.eye(3) if R is None else R
        for p in altra.pezzi:
            q = dict(p)
            q['P'] = p['P'] * k @ R.T + A(t, float)
            q['N'] = p['N'] @ R.T
            q['g'] = s.gruppo or p['g']
            if dens:
                q['dens'] = p['dens'] * dens
            s.pezzi.append(q)

    # ---- mappa di luce: ogni pezzo e' un rettangolo, impaccati a scaffali ----
    def impacca(s, lato, orlo=2):
        w = A([p['w'] * p['dens'] for p in s.pezzi])
        h = A([p['h'] * p['dens'] for p in s.pezzi])
        gir = h > w
        W, H = np.where(gir, h, w), np.where(gir, w, h)
        ordine = np.argsort(-H)

        def prova(k):
            x = y = alto = 0
            pos = np.zeros((len(W), 2))
            # riempie i buchi rimasti a fine scaffale con i pezzi piccoli
            liberi = []
            for i in ordine:
                a, b = math.ceil(W[i] * k) + 1 + 2 * orlo, math.ceil(H[i] * k) + 1 + 2 * orlo
                if a > lato:
                    return None
                messo = False
                for q, (fx, fy, fw, fh) in enumerate(liberi):
                    if a <= fw and b <= fh:
                        pos[i] = fx, fy
                        liberi[q] = (fx + a, fy, fw - a, b if fh - b >= 6 else fh)
                        if fh - b >= 6:
                            liberi.append((fx, fy + b, fw, fh - b))
                        messo = True
                        break
                if messo:
                    continue
                if x + a > lato:
                    if lato - x > 8:
                        liberi.append((x, y, lato - x, alto))
                    x, y, alto = 0, y + alto, 0
                if y + b > lato:
                    return None
                pos[i] = x, y
                if alto == 0:
                    alto = b
                elif alto - b >= 6:
                    liberi.append((x, y + b, a, alto - b))
                x += a
                if len(liberi) > 400:
                    liberi = sorted(liberi, key=lambda r: -r[2] * r[3])[:300]
            return pos

        lo, hi = 1., 400.
        area = (W * H).sum()
        hi = min(hi, 1.3 * lato / math.sqrt(max(area, 1e-6)))
        best = None
        for _ in range(16):
            m = (lo + hi) / 2
            r = prova(m)
            if r is None:
                hi = m
            else:
                lo, best = m, (m, r)
        k, pos = best
        for i, p in enumerate(s.pezzi):
            L = p['L'] * p['dens'] * k
            if gir[i]:
                L = L[:, ::-1]
            p['UL'] = (pos[i] + orlo + .5 + L) / lato
        return k

    def insieme(s):
        """tutto in un unico blocco di vettori, triangoli divisi per materiale"""
        P, N, U, UL, C, F, M = [], [], [], [], [], [], []
        mats = sorted({p['mat'] for p in s.pezzi})
        o = 0
        for p in s.pezzi:
            P.append(p['P']); N.append(p['N']); U.append(p['U']); UL.append(p.get('UL', p['L'] * 0)); C.append(p['col'])
            F.append(p['F'] + o); M.append(np.full(len(p['F']), mats.index(p['mat'])))
            o += len(p['P'])
        return dict(P=np.vstack(P), N=np.vstack(N), U=np.vstack(U), UL=np.vstack(UL), C=np.concatenate(C), F=np.vstack(F), M=np.concatenate(M), mats=mats)

    def salva(s, file, luci=(), **extra):
        d = s.insieme()
        gr = sorted({p['g'] for p in s.pezzi})
        np.savez_compressed(file, G=np.concatenate([np.full(len(p['F']), gr.index(p['g']), np.int32) for p in s.pezzi]), gruppi=np.array(gr), P=d['P'].astype(np.float32), N=d['N'].astype(np.float32), U=d['U'].astype(np.float32), UL=d['UL'].astype(np.float32), C=d['C'].astype(np.float32), F=d['F'].astype(np.int32), M=d['M'].astype(np.int32), mats=np.array(d['mats']), luci=json.dumps(list(luci)), extra=json.dumps(extra))
        print(file, 'triangoli', len(d['F']), 'vertici', len(d['P']), 'materiali', len(d['mats']))


# ---------- scrittura GLB ----------
def scrivi_glb(file, nodi, extra=None):
    """nodi: lista di dict(nome, maglia|dati, pos=(x,y,z), luce=True/False, figli=[...], colore=True/False)"""
    acc, viste, blob, mesh, nodes, materiali = [], [], bytearray(), [], [], []

    def aggiungi(a, tipo, comp, target=None, mm=False):
        while len(blob) % 4:
            blob.append(0)
        v = dict(buffer=0, byteOffset=len(blob), byteLength=a.nbytes)
        if target:
            v['target'] = target
        viste.append(v)
        blob.extend(a.tobytes())
        q = dict(bufferView=len(viste) - 1, componentType=comp, count=len(a) if a.ndim > 1 else a.size, type=tipo)
        if mm:
            q['min'], q['max'] = a.min(0).tolist(), a.max(0).tolist()
        acc.append(q)
        return len(acc) - 1

    def mat(n):
        for i, m in enumerate(materiali):
            if m['name'] == n:
                return i
        materiali.append(dict(name=n, pbrMetallicRoughness=dict(baseColorFactor=[1, 1, 1, 1], roughnessFactor=1, metallicFactor=0)))
        return len(materiali) - 1

    def nodo(n):
        d = dict(name=n['nome'])
        if n.get('pos') is not None:
            d['translation'] = [float(v) for v in n['pos']]
        if n.get('rot') is not None:
            d['rotation'] = [float(v) for v in n['rot']]
        if n.get('extra'):
            d['extras'] = n['extra']
        if n.get('maglia') is not None and n['maglia'].pezzi:
            q = n['maglia'].insieme()
            prim = []
            for i, nome in enumerate(q['mats']):
                F = q['F'][q['M'] == i]
                if not len(F):
                    continue
                us, inv = np.unique(F, return_inverse=True)
                at = dict(POSITION=aggiungi(q['P'][us].astype(np.float32), 'VEC3', 5126, 34962, True), NORMAL=aggiungi(q['N'][us].astype(np.float32), 'VEC3', 5126, 34962), TEXCOORD_0=aggiungi(q['U'][us].astype(np.float32), 'VEC2', 5126, 34962))
                if n.get('luce'):
                    at['TEXCOORD_1'] = aggiungi(q['UL'][us].astype(np.float32), 'VEC2', 5126, 34962)
                if n.get('colore'):
                    c = np.clip(q['C'][us], 0, 1)
                    at['COLOR_0'] = aggiungi((np.stack([c, c, c, c * 0 + 1], 1) * 255).round().astype(np.uint8), 'VEC4', 5121, 34962)
                    acc[-1]['normalized'] = True
                prim.append(dict(attributes=at, indices=aggiungi(inv.reshape(-1).astype(np.uint32), 'SCALAR', 5125, 34963), material=mat(nome)))
            mesh.append(dict(name=n['nome'], primitives=prim))
            d['mesh'] = len(mesh) - 1
        i = len(nodes)
        nodes.append(d)
        if n.get('figli'):
            d['children'] = [nodo(f) for f in n['figli']]
        return i

    radici = [nodo(n) for n in nodi]
    g = dict(asset=dict(version='2.0', generator='teatro'), scene=0, scenes=[dict(nodes=radici, extras=extra or {})], nodes=nodes, meshes=mesh, materials=materiali, accessors=acc, bufferViews=viste, buffers=[dict(byteLength=len(blob))])
    j = json.dumps(g, separators=(',', ':')).encode()
    j += b' ' * (-len(j) % 4)
    while len(blob) % 4:
        blob.append(0)
    with open(file, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(j) + 8 + len(blob)) + struct.pack('<II', len(j), 0x4E4F534A) + j + struct.pack('<II', len(blob), 0x004E4942) + bytes(blob))
