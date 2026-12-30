"""Da .npz a GLB compresso per il sito.   python3 lavori/chiudi.py FILE.npz USCITA.glb [luce|colore|luce,colore] [gruppo da tenere separato]"""
import json
import os
import subprocess
import sys

from kit import *

GT = os.environ.get('GLTF_TRANSFORM', '/tmp/claude-0/s/348297197493/scratchpad/attrezzi/node_modules/.bin/gltf-transform')


def comprimi(grezzo, out):
    r = subprocess.run([GT, 'meshopt', grezzo, out, '--level', 'high', '--quantize-position', '16', '--quantize-normal', '10', '--quantize-texcoord', '14'], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout[-600:] + r.stderr[-600:]
    print(out, os.path.getsize(out) // 1024, 'KB')


class Dati:
    """finta maglia che restituisce i vettori gia' pronti di un .npz"""
    pezzi = True

    def __init__(s, f, tieni=None, togli=None):
        s.d = dict(np.load(f))
        if tieni or togli:
            i = [str(g) for g in s.d['gruppi']].index(tieni or togli)
            k = (s.d['G'] == i) if tieni else (s.d['G'] != i)
            s.d['F'], s.d['M'] = s.d['F'][k], s.d['M'][k]

    def insieme(s):
        d = s.d
        return dict(P=d['P'], N=d['N'], U=d['U'], UL=np.column_stack([d['UL'][:, 0], 1 - d['UL'][:, 1]]), C=d['C'], F=d['F'], M=d['M'], mats=[str(m) for m in d['mats']])


if __name__ == '__main__':
    f, out = sys.argv[1:3]
    k = sys.argv[3] if len(sys.argv) > 3 else 'luce'
    g = f.replace('.npz', '_grezzo.glb')
    a = sys.argv[4] if len(sys.argv) > 4 else None
    nodi = [dict(nome=os.path.basename(f)[:-4], maglia=Dati(f, togli=a), luce='luce' in k, colore='colore' in k)]
    if a:
        nodi.append(dict(nome=a, maglia=Dati(f, tieni=a), luce='luce' in k, colore='colore' in k))
    scrivi_glb(g, nodi)
    comprimi(g, out)
