"""Materiali fotografici (Poly Haven e ambientCG, CC0; affresco: The Met, pubblico dominio) -> dati/mat/*.webp

python3 lavori/materiali.py CARTELLA_GREZZI CARTELLA_ORNATI
per ognuno: _c colore, _n normale (OpenGL), _r = occlusione, ruvidita', metallo
"""
import io
import json
import os
import sys
import urllib.request
import zipfile

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
GR, OR = sys.argv[1:3]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'dati', 'mat')
os.makedirs(OUT, exist_ok=True)
os.makedirs(GR, exist_ok=True)


def prendi(url, f):
    f = os.path.join(GR, f)
    if not os.path.exists(f):
        b = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'asset-fetch'}), timeout=120).read()
        open(f, 'wb').write(b)
    return f


def ph(n, k='1k'):
    d = json.load(open(prendi(f'https://api.polyhaven.com/files/{n}', f'ph_{n}.json')))
    o = {}
    for a, chiavi in (('c', ('Diffuse', 'col_01', 'diff')), ('n', ('nor_gl',)), ('r', ('Rough',)), ('a', ('AO',))):
        for c in chiavi:
            if c in d:
                q = d[c][k]
                q = q.get('jpg') or q.get('png')
                o[a] = Image.open(prendi(q['url'], q['url'].split('/')[-1]))
                break
    return o


def acg(n, k='1K'):
    z = zipfile.ZipFile(prendi(f'https://ambientcg.com/get?file={n}_{k}-JPG.zip', f'{n}_{k}.zip'))
    o = {}
    for f in z.namelist():
        for a, c in (('c', '_Color.'), ('n', '_NormalGL.'), ('r', '_Roughness.'), ('a', '_AmbientOcclusion.'), ('m', '_Metalness.')):
            if c in f:
                o[a] = Image.open(io.BytesIO(z.read(f)))
    return o


def lin(x):
    return np.where(x < .04045, x / 12.92, ((x + .055) / 1.055) ** 2.4)


def srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x < .0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - .055)


def arr(i, lato, modo='RGB'):
    i = i.convert('I;16').point(lambda v: v / 256) if i.mode in ('I;16', 'I') else i
    return np.asarray(i.convert(modo).resize((lato, lato), Image.LANCZOS), np.float64) / 255


def scrivi(x, nome, q):
    Image.fromarray((np.clip(x, 0, 1) * 255).round().astype(np.uint8)).save(f'{OUT}/{nome}.webp', quality=q, method=6)


def fai(nome, o, lato, media=None, satura=1., contrasto=1., ruv=(0, 1), forza=1., metallo=0., qc=80, qn=82):
    """media: colore medio lineare voluto; il disegno della foto resta"""
    if 'c' in o:
        c = lin(arr(o['c'], lato))
        g = c.mean(2, keepdims=True)
        c = g + (c - g) * satura
        if media is not None:
            r = np.clip(c / np.maximum(c.mean((0, 1)), 1e-4), .02, 6) ** contrasto
            c = r / r.mean((0, 1)) * np.asarray(media)
        scrivi(srgb(c), nome + '_c', qc)
    n = arr(o['n'], lato) * 2 - 1
    n[..., :2] *= forza
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    scrivi(n * .5 + .5, nome + '_n', qn)
    r = arr(o['r'], lato, 'L')
    r = ruv[0] + (ruv[1] - ruv[0]) * r
    a = arr(o['a'], lato, 'L') if 'a' in o else np.ones_like(r)
    m = arr(o['m'], lato, 'L') if 'm' in o and metallo is None else np.full_like(r, metallo or 0)
    scrivi(np.stack([a, r, m], 2), nome + '_r', 78)


fai('velluto', ph('velour_velvet'), 512, (.150, .006, .012), 1.1, 1.1, (.35, .95), 1.2)
fai('noce', ph('rosewood_veneer1'), 1024, (.105, .030, .012), 1., 1.15, (.08, .55), .7)
fai('ottone', acg('Metal048C'), 1024, (.72, .47, .19), .9, 1.1, (.10, .95), 1., 1.)
fai('oro', acg('Metal042B'), 512, (.80, .52, .19), .9, 1.2, (.15, .95), 1., 1.)
fai('marmo_nero', acg('Marble016'), 1024, (.030, .028, .030), .6, 1.1, (.05, .9), .5)
fai('marmo_chiaro', acg('Marble014'), 1024, (.50, .41, .30), 1., 1.2, (.08, .9), .5)
fai('legno_palco', acg('WoodFloor043'), 1024, (.052, .028, .015), .8, .95, (.12, .8), 1.1)
fai('moquette', acg('Carpet016'), 512, (.110, .006, .010), .5, 1.3, (.7, 1.), 1.4)
fai('stucco', ph('plastered_wall_04'), 512, (.52, .43, .31), .6, 1., (.45, .85), 1.)
for n, q in (('parapetto', 84), ('fregio', 82), ('cornicione', 82), ('damasco', 82)):
    for k in 'cnr':
        Image.open(f'{OR}/{n}_{k}.png').save(f'{OUT}/{n}_{k}.webp', quality=q if k != 'r' else 76, method=6)
# affresco: Giambattista Tiepolo, Allegoria dei pianeti e dei continenti (1752), ritagliato sull'ovale della cupola
i = Image.open(prendi('https://images2.metmuseum.org/CRDImages/ep/original/DP-14286-007.jpg', 'tiepolo.jpg')).convert('RGB')
W, H = i.size
i = i.crop((int(W * .055), int(H * .055), int(W * .955), int(H * .965))).resize((1280, 1536), Image.LANCZOS)
x = lin(np.asarray(i, np.float64) / 255)
Image.fromarray((srgb(x * 1.12) * 255).astype(np.uint8)).save(f'{OUT}/affresco_c.webp', quality=82, method=6)
print(sum(os.path.getsize(f'{OUT}/{f}') for f in os.listdir(OUT)) // 1024, 'KB', len(os.listdir(OUT)), 'file')
