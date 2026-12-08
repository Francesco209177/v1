# Disegna l'icona di Desk (il cubo della piattaforma) in SVG e nei PNG che servono ad Android e al .deb.
# Si lancia una volta sola: i file fatti sono già nel progetto. python3 pacchetti/icona.py
from pathlib import Path
from PIL import Image, ImageDraw

QUI = Path(__file__).parent
FONDO, BORDO = "#0e1320", "#26304a"
SOPRA, SINISTRA, DESTRA = "#2fc4b4", "#3d8eff", "#a979f2"
# il cubo in una scatola di 256: vertice in alto, spigoli a sinistra e a destra, centro, fondo
T, L, R, C, BL, BR, B = (128, 50), (58, 90), (198, 90), (128, 130), (58, 170), (198, 170), (128, 210)
FACCE = [([T, R, C, L], SOPRA), ([L, C, B, BL], SINISTRA), ([C, R, BR, B], DESTRA)]

def svg() -> str:
    facce = "\n".join(f'  <polygon points="{" ".join(f"{x},{y}" for x, y in p)}" fill="{c}" stroke="{FONDO}" stroke-width="4" stroke-linejoin="round"/>' for p, c in FACCE)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <rect x="8" y="8" width="240" height="240" rx="56" fill="{FONDO}" stroke="{BORDO}" stroke-width="4"/>
{facce}
</svg>
'''

def png(lato: int) -> Image.Image:
    k = 4  # disegno grande e rimpicciolisco: bordi lisci
    im = Image.new("RGBA", (256 * k, 256 * k), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([8 * k, 8 * k, 248 * k, 248 * k], radius=56 * k, fill=FONDO, outline=BORDO, width=4 * k)
    for punti, colore in FACCE:
        d.polygon([(x * k, y * k) for x, y in punti], fill=colore, outline=FONDO, width=4 * k)
    return im.resize((lato, lato), Image.LANCZOS)

(QUI / "deb").mkdir(exist_ok=True)
(QUI / "deb" / "desk-piattaforma.svg").write_text(svg())
png(256).save(QUI / "deb" / "desk-piattaforma.png")
for cartella, lato in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
    d = QUI / "android" / "res" / f"mipmap-{cartella}"
    d.mkdir(parents=True, exist_ok=True)
    png(lato).save(d / "icona.png")
print("icone fatte")
