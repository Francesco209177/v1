"""Mappa di luce: riempie i vuoti fra le pezze, toglie la grana, scrive un WebP a 8 bit con la sua scala.

python3 lavori/luce.py USCITA.webp SCALA.json CHIAVE FILE.npy [qualita']
nel sito: luce = valore^2.2 * scala
"""
import json
import os
import subprocess
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

BL = os.environ.get('BLENDER', '/tmp/claude-0/s/348297197493/scratchpad/blender/blender/blender')
QUI = os.path.dirname(os.path.abspath(__file__))
out, js, chiave, f = sys.argv[1:5]
q = int(sys.argv[5]) if len(sys.argv) > 5 else 88
x = np.load(f)
vuoto = x.sum(2) <= 0
# un pixel nero isolato dentro una pezza e' ombra vera: vuoto solo se lo sono anche i vicini
vuoto = ndimage.binary_opening(vuoto, iterations=1)
i = ndimage.distance_transform_edt(vuoto, return_distances=False, return_indices=True)
x = x[i[0], i[1]]
np.save(f + '.pieno.npy', x)
r = subprocess.run([BL, '-b', '-t', '2', '-P', QUI + '/cuoci.py', '--', f + '.pieno.npy', 'pulisci', f + '.pulito.npy'], capture_output=True, text=True)
assert 'FATTO' in r.stdout, r.stdout[-800:] + r.stderr[-800:]
x = np.maximum(np.load(f + '.pulito.npy'), 0)
x = x[i[0], i[1]]
s = float(np.percentile(x[~vuoto].max(1), 99.6))
im = (np.clip(x / s, 0, 1) ** (1 / 2.2) * 255).round().astype(np.uint8)
Image.fromarray(im[::-1]).save(out, quality=q, method=6)
d = json.load(open(js)) if os.path.exists(js) else {}
d[chiave] = round(s, 4)
json.dump(d, open(js, 'w'), indent=1)
print(out, os.path.getsize(out) // 1024, 'KB  scala', round(s, 3), ' coperto', round(float((~vuoto).mean()), 2))
