"""Genera lib/lettere.js: i contorni delle lettere usate come oggetti 3D nello studio.

Uso: python3 strumenti/lettere.py      (servono: pip install fonttools brotli)
"""
import json
from pathlib import Path

from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont

LIB = Path(__file__).resolve().parent.parent / 'lib'
font = TTFont(LIB / 'limelight-400.woff2')
glifi, mappa, unita = font.getGlyphSet(), font.getBestCmap(), font['head'].unitsPerEm
SIGLA = {'moveTo': 'M', 'lineTo': 'L', 'qCurveTo': 'Q', 'curveTo': 'C', 'closePath': 'Z', 'endPath': 'Z'}

out = {}
for ch in '0123456789MONTYHAL':
    nome = mappa[ord(ch)]
    penna = DecomposingRecordingPen(glifi)
    glifi[nome].draw(penna)
    passi = []
    for op, punti in penna.value:
        punti = [p for p in punti if p is not None]
        if op == 'qCurveTo':  # TrueType: piu' punti di controllo, con i punti intermedi sottintesi
            for i, c in enumerate(punti[:-1]):
                fine = punti[-1] if i == len(punti) - 2 else ((c[0] + punti[i + 1][0]) / 2, (c[1] + punti[i + 1][1]) / 2)
                passi.append(['Q', *[round(v / unita, 4) for v in (*c, *fine)]])
        else:
            passi.append([SIGLA[op], *[round(v / unita, 4) for p in punti for v in p]])
    out[ch] = {'w': round(glifi[nome].width / unita, 4), 'c': passi}

(LIB / 'lettere.js').write_text('/* Generato da strumenti/lettere.py: contorni del carattere Limelight. */\nconst LETTERE = ' + json.dumps(out, separators=(',', ':')) + ';\n', encoding='utf-8')
print('scritto lib/lettere.js:', len(out), 'segni')
