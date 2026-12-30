"""Panorama per i riflessi -> WebP.  python3 lavori/giro.py FILE.npy USCITA.webp SCALA.json CHIAVE     nel sito: luce = valore^3 * scala"""
import json
import os
import sys

import numpy as np
from PIL import Image

f, out, js, k = sys.argv[1:5]
x = np.maximum(np.load(f), 0)
s = min(float(x.max()), 120.)
Image.fromarray((np.clip(x / s, 0, 1) ** (1 / 3) * 255).round().astype(np.uint8)).save(out, quality=90, method=6)
d = json.load(open(js)) if os.path.exists(js) else {}
d[k] = round(s, 3)
json.dump(d, open(js, 'w'), indent=1)
print(out, os.path.getsize(out) // 1024, 'KB scala', round(s, 2), 'media', round(float(x.mean()), 3))
