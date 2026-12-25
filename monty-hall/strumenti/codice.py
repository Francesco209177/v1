"""Copia monty.c dentro il sito, con il risultato di una sua esecuzione vera.

Da rilanciare ogni volta che si cambia monty.c:  python3 strumenti/codice.py   (serve gcc)
"""
import json
import subprocess
import tempfile
from pathlib import Path

QUI = Path(__file__).resolve().parent.parent
sorgente = (QUI / 'monty.c').read_text(encoding='utf-8')
with tempfile.TemporaryDirectory() as cartella:
    eseguibile = str(Path(cartella) / 'monty')
    subprocess.run(['gcc', '-O2', '-Wall', '-Wextra', str(QUI / 'monty.c'), '-o', eseguibile], check=True)
    uscita = subprocess.run([eseguibile], input='3\n0\n', capture_output=True, text=True, check=True, timeout=60).stdout

# si tiene solo la parte della tabella, dal menu fino all'ultima riga di numeri
righe = uscita.split('\n')
ultima = max(i for i, r in enumerate(righe) if r.count('|') >= 3)
testo = '\n'.join(righe[:ultima + 1]).strip('\n').replace('Scelta (0-3): ', 'Scelta (0-3): 3')

(QUI / 'lib' / 'codice.js').write_text(
    '/* Generato da strumenti/codice.py a partire da monty.c: non modificare a mano. */\n'
    f'const MONTY_C = {json.dumps(sorgente, ensure_ascii=False)};\nconst USCITA_C = {json.dumps(testo, ensure_ascii=False)};\n', encoding='utf-8')
print(testo)
