#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
xmas_tree.py - Albero di Natale ASCII animato, truecolor ANSI, con musica sintetizzata.

PER LA PRESENTAZIONE (consigliato, funziona anche SENZA internet):
    1) a casa, con internet, scarica canzone + parole una volta sola:
         python3 xmas_tree.py --prepara "https://youtu.be/E8gmARGvPlI"      (salva in ~/natale)
    2) a scuola:
         python3 xmas_tree.py --schermo-intero ~/natale/canzone.webm   (il nome esatto lo stampa il punto 1)

    Sigla con l'atomo e il nome della scuola, conto alla rovescia 3-2-1, poi parte la musica.
    Alla fine: gran finale, stella cometa, fuochi e titoli di coda.
    --scuola="ITSOS Marie Curie"   --crediti="Classe 4A|Mario Rossi, Anna Bianchi"  (| = a capo)
    --titolo-musica="Last Christmas - Wham!"   --senza-intro

Uso:
    python3 xmas_tree.py                 # musica natalizia sintetizzata in Python
    python3 xmas_tree.py canzone.mp3     # usa un tuo file audio (mp3/ogg/wav/...)
    python3 xmas_tree.py "https://youtu.be/ID"   # streaming online (richiede mpv + yt-dlp)
    python3 xmas_tree.py "URL" --from=1:05 --to=1:40   # in loop solo quel tratto (mpv/ffplay)
        Con un URL le parole escono A TEMPO con la canzone: lo script scarica con yt-dlp i
        sottotitoli del video (se ne ha) e segue la posizione reale di mpv.  --no-subs = no.
    python3 xmas_tree.py --lyrics=parole.lrc   # tue parole: .lrc sincronizzato o testo semplice
                         [--lyrics-offset=-2] [--duration=4:00]
    python3 xmas_tree.py --no-sound      # solo animazione
    python3 xmas_tree.py --ascii         # solo caratteri ASCII (font/terminali spartani)
    python3 xmas_tree.py --256           # palette a 256 colori (console Linux, vecchi terminali)

Tasti:   q / Esc / Ctrl+C = esci   r = ricomincia da capo (sigla e musica)
         p = pausa animazione      m = pausa/riprendi musica
         dal vivo:  f = fuochi d'artificio   s = passa Babbo Natale   n = bufera di neve

Solo libreria standard. Consigliato: terminale truecolor (kitty, alacritty, foot, wezterm,
gnome-terminal, konsole...) almeno 80x34, font monospace con box-drawing.

Musica: "Jingle Bells", "We Wish You a Merry Christmas" e "Silent Night" (brani di pubblico
dominio), sintetizzati in stereo con wave/struct/math in un processo separato e riprodotti
in loop dal player di sistema (paplay / pw-play / aplay / ffplay / mpv / afplay / winsound).
"""
import atexit
import html
import json
import math
import os
import random
import re
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import wave
from array import array

# --------------------------------------------------------------------------- #
#  Colori / utilità
# --------------------------------------------------------------------------- #
BLACK = (0, 0, 0)
WHITE = (255, 255, 255)
GOLD = (255, 205, 50)
RED = (225, 28, 45)
BLANK = (" ", BLACK, BLACK)
RESET = "\x1b[0m"
FPS = 30


def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else hi if v > hi else v


def scale(c, k):
    return (min(255, max(0, int(c[0] * k))),
            min(255, max(0, int(c[1] * k))),
            min(255, max(0, int(c[2] * k))))


def mix(a, b, t):
    return (int(a[0] + (b[0] - a[0]) * t),
            int(a[1] + (b[1] - a[1]) * t),
            int(a[2] + (b[2] - a[2]) * t))


def bounce(u):
    if u < 1 / 2.75:
        return 7.5625 * u * u
    if u < 2 / 2.75:
        u -= 1.5 / 2.75
        return 7.5625 * u * u + 0.75
    if u < 2.5 / 2.75:
        u -= 2.25 / 2.75
        return 7.5625 * u * u + 0.9375
    u -= 2.625 / 2.75
    return 7.5625 * u * u + 0.984375


def n_on(p, n):
    """quanti elementi sono comparsi a progresso p (0..1)"""
    return 0 if p <= 0 else min(n, int(p * n) + 1)


# --- modalità colore -------------------------------------------------------- #
def _to256(c):
    r, g, b = c
    if abs(r - g) < 10 and abs(g - b) < 10:
        gr = (r + g + b) // 3
        if gr < 8:
            return 16
        if gr > 248:
            return 231
        return 232 + (gr - 8) * 24 // 241
    return 16 + 36 * round(r / 255 * 5) + 6 * round(g / 255 * 5) + round(b / 255 * 5)


class Palette:
    def __init__(self, truecolor=True):
        self.true = truecolor
        self._f, self._b = {}, {}

    def fg(self, c):
        s = self._f.get(c)
        if s is None:
            if len(self._f) > 30000:
                self._f.clear()
            s = ("\x1b[38;2;%d;%d;%dm" % c) if self.true else ("\x1b[38;5;%dm" % _to256(c))
            self._f[c] = s
        return s

    def bg(self, c):
        s = self._b.get(c)
        if s is None:
            if len(self._b) > 30000:
                self._b.clear()
            s = ("\x1b[48;2;%d;%d;%dm" % c) if self.true else ("\x1b[48;5;%dm" % _to256(c))
            self._b[c] = s
        return s


PAL = Palette(True)


class Charset:
    def __init__(self, uni):
        self.uni = uni
        if uni:
            self.tl, self.tr, self.bl, self.br, self.h, self.v = "┌", "┐", "└", "┘", "─", "│"
            self.full, self.empty = "█", "░"
            self.note, self.dot = "♪", "·"
            self.snow = ("·", "•", "*")
            self.stars = "·+*·˙"
        else:
            self.tl = self.tr = self.bl = self.br = "+"
            self.h, self.v = "-", "|"
            self.full, self.empty = "#", "-"
            self.note, self.dot = "~", "."
            self.snow = (".", ".", "*")
            self.stars = ".+*.."


CH = Charset(True)

# --------------------------------------------------------------------------- #
#  Sintesi audio (wave + struct + math) - gira in un processo separato
# --------------------------------------------------------------------------- #
SR = 22050
_NOTE_IDX = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def note_freq(n):
    i, acc = 1, 0
    if n[i] == "#":
        acc, i = 1, i + 1
    elif n[i] == "b":
        acc, i = -1, i + 1
    midi = 12 * (int(n[i:]) + 1) + _NOTE_IDX[n[0]] + acc
    return 440.0 * 2 ** ((midi - 69) / 12.0)


def synth_note(kind, name, dur):
    f = note_freq(name)
    n = int(dur * SR)
    rel = int((0.09 if kind == "lead" else 0.05) * SR)
    total = n + rel
    out = [0.0] * total
    w = 2 * math.pi * f / SR
    atk = max(1, int(0.006 * SR))
    sin, exp = math.sin, math.exp
    env_end = 1.0
    for i in range(total):
        t = i / SR
        if i < n:
            if kind == "lead":
                env = 0.60 + 0.40 * exp(-t * 2.4)
            elif kind == "bass":
                env = 0.55 + 0.45 * exp(-t * 3.0)
            else:
                env = exp(-t * 6.0)
            if i < atk:
                env *= i / atk
            env_end = env
        else:
            env = env_end * (1.0 - (i - n) / rel)
        p = w * i
        if kind == "lead":       # carillon caldo: due oscillatori leggermente scordati + scintilla
            s = (sin(p) + 0.40 * sin(2 * p) + 0.18 * sin(3 * p)
                 + 0.55 * sin(1.0035 * p) + 0.22 * sin(2.007 * p)
                 + 0.30 * sin(4 * p) * exp(-t * 11) + 0.12 * sin(6.01 * p) * exp(-t * 18))
            amp = 0.22
        elif kind == "bass":
            s = sin(p) + 0.35 * sin(2 * p)
            amp = 0.40
        else:
            s = sin(p) + 0.30 * sin(2 * p) + 0.15 * sin(3 * p)
            amp = 0.15
        out[i] = s * env * amp
    return out


CHORDS = {
    "C": ("C3", "G2", ["E3", "G3", "C4"]),
    "F": ("F3", "C3", ["F3", "A3", "C4"]),
    "G": ("G2", "D3", ["G3", "B3", "D4"]),
}

JINGLE_BELLS = (
    "E5:1 E5:1 E5:2  E5:1 E5:1 E5:2  E5:1 G5:1 C5:1.5 D5:.5  E5:4  "
    "F5:1 F5:1 F5:1.5 F5:.5  F5:1 E5:1 E5:1 E5:.5 E5:.5  E5:1 D5:1 D5:1 E5:1  D5:2 G5:2  "
    "E5:1 E5:1 E5:2  E5:1 E5:1 E5:2  E5:1 G5:1 C5:1.5 D5:.5  E5:4  "
    "F5:1 F5:1 F5:1 F5:1  F5:1 E5:1 E5:1 E5:1  G5:1 G5:1 F5:1 D5:1  C5:3 R:1"
)
JINGLE_CHORDS = "C C C C F F C G C C C C F C G C"

WISH = (
    "G4:1  C5:1 C5:.5 D5:.5 C5:.5 B4:.5  A4:1 A4:1 A4:1  D5:1 D5:.5 E5:.5 D5:.5 C5:.5  "
    "B4:1 G4:1 G4:1  E5:1 E5:.5 F5:.5 E5:.5 D5:.5  C5:1 A4:1 G4:.5 G4:.5  A4:1 D5:1 B4:1  C5:3"
)
WISH_CHORDS = "C F G G C F G C"

SILENT = (
    "G4:1.5 A4:.5 G4:1  E4:3  G4:1.5 A4:.5 G4:1  E4:3  D5:2 D5:1  B4:3  C5:2 C5:1  G4:3  "
    "A4:2 A4:1  C5:1.5 B4:.5 A4:1  G4:1.5 A4:.5 G4:1  E4:3  "
    "A4:2 A4:1  C5:1.5 B4:.5 A4:1  G4:1.5 A4:.5 G4:1  E4:3  "
    "D5:2 D5:1  F5:1.5 D5:.5 B4:1  C5:3  E5:3  C5:1 G4:1 E4:1  G4:1.5 F4:.5 D4:1  C4:3"
)
SILENT_CHORDS = "C C C C G G C C F C C C F C C C G G C C C G C"


def _add(buf, start_s, samples, amp=1.0):
    s = int(start_s * SR)
    e = min(len(buf), s + len(samples))
    if e <= s:
        return
    seg = samples[: e - s]
    buf[s:e] = array("f", [a + b * amp for a, b in zip(buf[s:e], seg)])


def _piece(buf, cache, t0, mel, chords, bpb, spb, pickup=0.0, stab=1.0, bass=1.0):
    def note(kind, name, dur):
        key = (kind, name, round(dur, 3))
        if key not in cache:
            cache[key] = synth_note(kind, name, dur)
        return cache[key]

    t = t0
    for tok in mel.split():
        name, b = tok.split(":")
        beats = float(b)
        if name != "R":
            _add(buf, t, note("lead", name, beats * spb * 0.95))
        t += beats * spb
    end = t
    ct = t0 + pickup * spb
    for ch in chords.split():
        root, fifth, tones = CHORDS[ch]
        for beat in range(bpb):
            tt = ct + beat * spb
            if beat == 0:
                _add(buf, tt, note("bass", root, spb * (1.8 if bpb == 4 else 1.4)), bass)
            elif bpb == 4 and beat == 2:
                _add(buf, tt, note("bass", fifth, spb * 0.9), bass)
            else:
                for tn in tones:
                    _add(buf, tt, note("stab", tn, spb * 0.55), stab)
        ct += bpb * spb
    return end


def write_wav(path):
    """Sintetizza i brani e scrive un .wav stereo 16 bit a 22.05 kHz."""
    buf = array("f", [0.0]) * int(130 * SR)
    cache = {}
    t = 0.3
    t = _piece(buf, cache, t, JINGLE_BELLS, JINGLE_CHORDS, 4, 0.36) + 0.5
    t = _piece(buf, cache, t, WISH, WISH_CHORDS, 3, 0.44, pickup=1.0) + 0.6
    t = _piece(buf, cache, t, SILENT, SILENT_CHORDS, 3, 0.68, stab=0.55, bass=0.85)
    n = int((t + 1.2) * SR)
    buf = buf[:n]
    peak = max(max(buf), -min(buf), 1e-6)
    k = 0.85 / (peak * 1.2)
    dl = [int(x * SR) for x in (0.17, 0.31, 0.23, 0.37)]

    def sl(a, b):
        if b <= 0:
            return [0.0] * (b - a)
        if a < 0:
            return [0.0] * (-a) + list(buf[0:b])
        return buf[a:b]

    tanh = math.tanh
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        step = 40000
        for s in range(0, n, step):
            e = min(n, s + step)
            base = buf[s:e]
            l1, l2 = sl(s - dl[0], e - dl[0]), sl(s - dl[1], e - dl[1])
            r1, r2 = sl(s - dl[2], e - dl[2]), sl(s - dl[3], e - dl[3])
            out = []
            for a, x1, x2, y1, y2 in zip(base, l1, l2, r1, r2):
                out.append(int(32767 * tanh((a + 0.26 * x1 + 0.14 * x2) * k * 1.2)))
                out.append(int(32767 * tanh((a + 0.26 * y1 + 0.14 * y2) * k * 1.2)))
            wf.writeframes(struct.pack("<%dh" % len(out), *out))


def is_url(s):
    return bool(s) and s.lower().startswith(("http://", "https://"))


def parse_time(v):
    """'1:05' -> 65.0, '65' -> 65.0"""
    secs = 0.0
    for part in v.strip().split(":"):
        secs = secs * 60 + float(part)
    return secs


def player_candidates(path, start=None, end=None):
    if start is not None or end is not None:      # solo un tratto: servono mpv o ffplay
        c = []
        m = ["mpv", "--no-video", "--msg-level=all=error"]
        if is_url(path):
            m.append("--ytdl-format=bestaudio")
        if start is not None:
            m.append("--start=%g" % start)
        if end is not None:
            m.append("--end=%g" % end)
        c.append(m + [path])
        if not is_url(path):
            f = ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet"]
            if start is not None:
                f += ["-ss", "%g" % start]
            if end is not None:
                f += ["-t", "%g" % (end - (start or 0))]
            c.append(f + [path])
        return [x for x in c if shutil.which(x[0])]
    if is_url(path):   # streaming: mpv + yt-dlp (nessun download manuale)
        return [x for x in [["mpv", "--no-video", "--msg-level=all=error", "--ytdl-format=bestaudio", path]]
                if shutil.which(x[0])]
    wav = path.lower().endswith((".wav", ".wave"))
    c = []
    if sys.platform == "darwin":
        c.append(["afplay", path])
    if wav:
        c += [["paplay", path], ["pw-play", path], ["aplay", "-q", path]]
    mpv = ["mpv", "--no-video", "--really-quiet", path]
    if not wav:
        c.append(mpv)
    c += [["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet", path]]
    if wav:
        c.append(mpv)
    c += [
          ["mpg123", "-q", path],
          ["cvlc", "--play-and-exit", "-q", path],
          ["play", "-q", path]]
    return [x for x in c if shutil.which(x[0])]


def audio_test(custom=None):
    """--audio-test: prova i player uno per uno e stampa gli errori veri."""
    path, tmp = custom, None
    if not path:
        fd, tmp = tempfile.mkstemp(prefix="xmas_", suffix=".wav")
        os.close(fd)
        print("1) Sintetizzo il wav di prova...")
        t0 = time.time()
        write_wav(tmp)
        print("   ok: %d byte in %.1fs" % (os.path.getsize(tmp), time.time() - t0))
        path = tmp
    cands = player_candidates(path)
    if not cands:
        print("2) NESSUN player trovato. Installane uno, ad esempio:\n"
              "   sudo apt install pulseaudio-utils   (paplay)\n"
              "   sudo apt install alsa-utils         (aplay)\n"
              "   sudo apt install mpv")
    else:
        print("2) Player trovati: " + ", ".join(c[0] for c in cands))
        for cmd in cands[:3]:
            print("3) Provo (max 5 s): " + " ".join(cmd))
            try:
                r = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                   stderr=subprocess.PIPE, timeout=5)
                err = r.stderr.decode("utf-8", "ignore").strip()[-400:]
                print("   terminato con codice %d %s" % (r.returncode, ("- " + err) if err else ""))
            except subprocess.TimeoutExpired:
                print("   sta suonando (fermato dopo 5 s): se hai sentito la musica, questo player funziona")
    if tmp and os.path.exists(tmp):
        os.remove(tmp)
    return 0 if cands else 1


def parse_vtt(path):
    """Legge i sottotitoli .vtt scaricati da yt-dlp e li trasforma in (inizio, fine, testo)."""
    with open(path, encoding="utf-8", errors="replace") as f:
        data = f.read().replace("\r", "")
    def secs(x):
        p = x.replace(",", ".").split(":")
        v = 0.0
        for q in p:
            v = v * 60 + float(q)
        return v
    cues = []
    for blk in re.split(r"\n\s*\n", data):
        lines = blk.strip().split("\n")
        for i, ln in enumerate(lines):
            m = re.match(r"\s*([\d:.,]+)\s*-->\s*([\d:.,]+)", ln)
            if m:
                txt = [html.unescape(re.sub(r"<[^>]*>", "", x)).strip() for x in lines[i + 1:]]
                txt = [x for x in txt if x]
                if txt:
                    cues.append((secs(m.group(1)), secs(m.group(2)), txt[-1]))
                break
    items, last = [], None
    for a, b, txt in cues:
        txt = re.sub(r"\s+", " ", txt.replace("\u266a", "").replace("#", "")).strip(" -")
        if not txt or re.fullmatch(r"[\[(].*[\])]", txt) or txt == last:
            continue
        if b - a < 0.05 and items:          # righe "fantasma" degli auto-sottotitoli
            continue
        last = txt
        items.append([a, b, txt])
    for i in range(len(items)):
        nxt = items[i + 1][0] if i + 1 < len(items) else items[i][0] + 5.0
        items[i][1] = max(items[i][0] + 1.2, min(nxt, items[i][0] + 8.0))
    return [tuple(x) for x in items]


class Music:
    def __init__(self, custom=None, enabled=True, start=None, end=None):
        self.custom, self.enabled = custom, enabled
        self.t_start, self.t_end = start, end
        self.status = "audio off" if not enabled else "synthesizing..."
        self.stop_ev = threading.Event()
        self.proc = self.syn = None
        self.tmp = None
        self.win = False
        self.paused = False
        self.last_err = ""
        self.th = None
        self.sub_items, self.subs_note = None, ""
        self.subs_on = True
        self.ipc = None
        self.pos, self.pos_at, self.play_t0 = None, 0.0, None
        self.subdir = None
        self.title = None
        if custom and not is_url(custom):                  # titolo salvato da --prepara
            tf = os.path.splitext(custom)[0] + ".titolo.txt"
            if os.path.isfile(tf):
                try:
                    with open(tf, encoding="utf-8", errors="replace") as f:
                        self.title = f.read().strip().splitlines()[0][:80] or None
                except (OSError, IndexError):
                    pass
        self.name = ("stream online (mpv)" if is_url(custom) else os.path.basename(custom)) if custom \
            else "Jingle Bells / We Wish You / Silent Night"

    def clone(self):
        """Nuova istanza per ricominciare da capo (tasto r), tenendo i testi gia' scaricati."""
        m = Music(self.custom, self.enabled, self.t_start, self.t_end)
        m.sub_items, m.subs_note, m.title = self.sub_items, self.subs_note, self.title
        m.subs_on = self.subs_on and not self.sub_items
        if not self.enabled:
            m.status = self.status
        return m

    def start(self):
        if self.enabled:
            self.th = threading.Thread(target=self._run, daemon=True)
            self.th.start()
            self.prefetch()

    def prefetch(self):
        """Scarica i sottotitoli subito, mentre scorre la sigla iniziale."""
        if is_url(self.custom) and self.subs_on and not getattr(self, "_subs_started", False):
            self._subs_started = True
            threading.Thread(target=self._fetch_subs, daemon=True).start()

    # ---- testi sincronizzati: sottotitoli del video + posizione reale da mpv ----
    def _fetch_subs(self):
        exe = shutil.which("yt-dlp") or shutil.which("youtube-dl")
        if not exe:
            self.subs_note = "testi: serve yt-dlp"
            return
        self.subs_note = "testi: scarico i sottotitoli..."
        try:
            self.subdir = tempfile.mkdtemp(prefix="xmas_subs_")
            p = subprocess.Popen(
                [exe, "--skip-download", "--write-subs", "--write-auto-subs",
                 "--sub-langs", "en.*,en,it.*,it", "--sub-format", "vtt",
                 "--no-playlist", "-q", "--no-warnings",
                 "-o", os.path.join(self.subdir, "subs.%(ext)s"), self.custom],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                start_new_session=(os.name != "nt"))
            t0 = time.time()
            while p.poll() is None:
                if self.stop_ev.is_set() or time.time() - t0 > 90:
                    p.kill()
                    p.wait()
                    return
                time.sleep(0.1)
            files = [f for f in os.listdir(self.subdir) if f.endswith(".vtt")]
            def rank(f):
                lang = f[len("subs."):-len(".vtt")]
                order = ["en", "en-US", "en-GB", "en-orig", "it"]
                return (order.index(lang) if lang in order
                        else (5 if lang.startswith("en") else 6 if lang.startswith("it") else 7))
            for f in sorted(files, key=rank):
                items = parse_vtt(os.path.join(self.subdir, f))
                if len(items) >= 3:
                    self.sub_items = items
                    self.subs_note = "testi: %s (%d righe)" % (f[5:-4], len(items))
                    return
            self.subs_note = "testi: il video non ha sottotitoli (usa --lyrics=FILE.lrc)"
        except Exception as e:
            self.subs_note = "testi: errore (%s)" % type(e).__name__

    def _ipc_poll(self, path, proc):
        sk, buf = None, b""
        while not self.stop_ev.is_set() and proc.poll() is None:
            try:
                if sk is None:
                    sk = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
                    sk.settimeout(0.5)
                    sk.connect(path)
                sk.sendall(b'{"command":["get_property","time-pos"],"request_id":7}\n')
                if self.title is None:
                    sk.sendall(b'{"command":["get_property","media-title"],"request_id":8}\n')
                deadline = time.time() + 0.5
                while time.time() < deadline:
                    buf += sk.recv(4096)
                    got = False
                    while b"\n" in buf:
                        ln, buf = buf.split(b"\n", 1)
                        try:
                            msg = json.loads(ln.decode("utf-8", "ignore"))
                        except ValueError:
                            continue
                        if msg.get("request_id") == 8 and isinstance(msg.get("data"), str):
                            tt = msg["data"].strip()
                            if tt and not is_url(tt) and "watch?" not in tt:
                                self.title = tt[:80]
                        if msg.get("request_id") == 7:
                            got = True
                            if isinstance(msg.get("data"), (int, float)):
                                self.pos, self.pos_at = float(msg["data"]), time.time()
                                if self.status.startswith(("connessione", "mpv (loop)")):
                                    self.status = "mpv (a tempo)"
                    if got:
                        break
            except (OSError, ValueError):
                if sk is not None:
                    try:
                        sk.close()
                    except OSError:
                        pass
                sk, buf = None, b""
            self.stop_ev.wait(0.2)
        if sk is not None:
            try:
                sk.close()
            except OSError:
                pass

    def song_pos(self):
        """Secondo della canzone che si sta sentendo adesso (None se non sta suonando)."""
        if not self.enabled or self.play_t0 is None:
            return None
        if self.pos is not None and time.time() - self.pos_at < 3.0:
            return self.pos + (0.0 if self.paused else time.time() - self.pos_at)
        if self.ipc:          # mpv con IPC ma ancora senza risposta: sta caricando
            return None
        now = self.pause_at if (self.paused and getattr(self, "pause_at", None)) else time.time()
        return (now - self.play_t0) + (self.t_start or 0.0)

    def toggle_pause(self):
        p = self.proc
        if p is None or p.poll() is not None:
            return
        try:
            if os.name == "nt":                               # Windows: sospendi/riprendi il player
                import ctypes
                h = ctypes.windll.kernel32.OpenProcess(0x0800, False, p.pid)
                if not h:
                    return
                (ctypes.windll.ntdll.NtResumeProcess if self.paused else ctypes.windll.ntdll.NtSuspendProcess)(h)
                ctypes.windll.kernel32.CloseHandle(h)
            else:
                os.kill(p.pid, signal.SIGCONT if self.paused else signal.SIGSTOP)
            self.paused = not self.paused
            if self.paused:
                self.pause_at = time.time()
            elif self.play_t0 is not None and getattr(self, "pause_at", None):
                self.play_t0 += time.time() - self.pause_at       # il tempo in pausa non conta
        except (OSError, AttributeError, ValueError):
            pass

    def _loop(self, cmd):
        first, fails = True, 0
        url = is_url(cmd[-1])
        if os.path.basename(cmd[0]) == "mpv" and hasattr(socket, "AF_UNIX") and os.name != "nt":
            self.ipc = os.path.join(tempfile.gettempdir(), "xmas_mpv_%d.sock" % os.getpid())
            cmd = cmd[:1] + ["--input-ipc-server=" + self.ipc] + cmd[1:]
        else:
            self.ipc = None
        while not self.stop_ev.is_set():
            t0 = time.time()
            self.pos = None
            try:
                self.play_t0 = time.time()
                self.proc = subprocess.Popen(
                    cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                    stderr=subprocess.PIPE if url else subprocess.DEVNULL,
                    start_new_session=(os.name != "nt"))
            except OSError:
                return False
            self.status = ("connessione a %s..." if url else "%s (loop)") % cmd[0]
            if self.ipc:
                threading.Thread(target=self._ipc_poll, args=(self.ipc, self.proc),
                                 daemon=True).start()
            while self.proc.poll() is None and not self.stop_ev.is_set():
                if url and self.status.startswith("connessione") and time.time() - t0 > 6:
                    self.status = "%s (loop)" % cmd[0]
                time.sleep(0.1)
            if self.stop_ev.is_set():
                return True
            if url and self.proc.returncode != 0:      # mostra l'errore vero di mpv/yt-dlp
                try:
                    lines = self.proc.stderr.read().decode("utf-8", "ignore").strip().splitlines()
                except Exception:
                    lines = []
                self.last_err = (lines[-1].strip() if lines else "uscito con codice %s" % self.proc.returncode)
                fails += 1
                if fails >= 2:
                    return False
                time.sleep(1.0)
                continue
            fails = 0
            if time.time() - t0 < 1.0:
                if first:
                    return False
                time.sleep(0.5)
            first = False
        return True

    def _synthesize(self):
        fd, self.tmp = tempfile.mkstemp(prefix="xmas_", suffix=".wav")
        os.close(fd)
        try:  # in un processo a parte: niente GIL, l'animazione non rallenta
            self.syn = subprocess.Popen(
                [sys.executable, os.path.abspath(__file__), "--synth=" + self.tmp],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                start_new_session=(os.name != "nt"))
            while self.syn.poll() is None:
                if self.stop_ev.is_set():
                    return None
                time.sleep(0.05)
            if self.syn.returncode == 0:
                return self.tmp
        except OSError:
            pass
        if not self.stop_ev.is_set():
            write_wav(self.tmp)
            return self.tmp
        return None

    def _run(self):
        try:
            path = self.custom or self._synthesize()
            if path is None or self.stop_ev.is_set():
                return
            if os.name == "nt" and path.lower().endswith(".wav"):
                import winsound
                winsound.PlaySound(path, winsound.SND_FILENAME | winsound.SND_ASYNC
                                   | winsound.SND_LOOP)
                self.win = True
                self.status = "winsound (loop)"
                self.stop_ev.wait()
                return
            cands = player_candidates(path, self.t_start, self.t_end)
            if not cands:
                self.status = ("per gli URL servono mpv + yt-dlp" if is_url(path)
                               else "nessun player (paplay/aplay/ffplay/mpv)")
                return
            for cmd in cands:
                if self._loop(cmd) and self.stop_ev.is_set():
                    return
            if not self.stop_ev.is_set():
                self.status = (("errore: " + self.last_err) if (is_url(path) and self.last_err)
                           else "riproduzione fallita")
        except Exception as e:
            self.status = "errore audio (%s)" % type(e).__name__
        finally:
            if self.stop_ev.is_set():
                self._cleanup()

    def _cleanup(self):
        for f in (self.tmp, self.ipc):
            if f and os.path.exists(f):
                try:
                    os.remove(f)
                except OSError:
                    pass
        if self.subdir and os.path.isdir(self.subdir):
            shutil.rmtree(self.subdir, ignore_errors=True)

    def stop(self):
        self.stop_ev.set()
        if self.paused and os.name == "nt":
            self.toggle_pause()
        if self.win:
            try:
                import winsound
                winsound.PlaySound(None, winsound.SND_PURGE)
            except Exception:
                pass
        for p in (self.proc, self.syn):
            if p is not None and p.poll() is None:
                try:
                    if os.name != "nt":
                        os.kill(p.pid, signal.SIGCONT)
                    p.terminate()
                    p.wait(1.0)
                except Exception:
                    try:
                        p.kill()
                    except Exception:
                        pass
        if self.th is not None and self.th is not threading.current_thread():
            self.th.join(1.5)
        self._cleanup()


# --------------------------------------------------------------------------- #
#  Timeline
# --------------------------------------------------------------------------- #
PHASES = [
    ("star", 0.0, 1.8, "// star: a golden star on top of the tree"),
    ("cone", 1.8, 5.2, "// inner cone so nothing shows through the branches"),
    ("trunk", 7.0, 1.4, "// trunk: dark bark texture, snow drifting at the base"),
    ("garland", 8.4, 3.6, "// tinsel garland: a gold spiral drooping in swags between hanging points"),
    ("baubles", 12.0, 3.2, "// baubles: mostly red, some gold and silver"),
    ("lights", 15.2, 3.2, "// fairy lights on the branch tips"),
    ("presents", 18.4, 3.0, "// presents: boxes with a crossed ribbon, dropped around the base"),
    ("text", 21.4, 3.2, "// greeting: * MERRY CHRISTMAS 2026 *"),
]
PH = {n: (s, d) for n, s, d, _ in PHASES}
END = 24.6
GREETING = "* MERRY CHRISTMAS 2026 *"


def prog(t, name):
    s, d = PH[name]
    return clamp((t - s) / d)


def pop(t, ti, col, dur=0.5):
    """dissolvenza dal bianco al colore finale dopo l'istante ti"""
    f = clamp((t - ti) / dur)
    return col if f >= 1 else mix(WHITE, col, f)


# --------------------------------------------------------------------------- #
#  Mondo
# --------------------------------------------------------------------------- #
# --------------------------------------------------------------------------- #
#  Spettacolo da 4 minuti: scene, didascalie e scritte a forma di Natale
# --------------------------------------------------------------------------- #
CONFIG = {"duration": 240.0, "lyrics": None, "offset": 0.0, "school": "ITSOS Marie Curie",
          "credits": "MEDIKIT", "music_credit": None}
INTRO = 10.0         # secondi di sigla iniziale (atomo, nome della scuola, 3-2-1)
GALA = 30.0          # durata del gran finale prima dei titoli di coda

SCENES = [  # (nome, durata base in secondi, commento per il log)
    ("tree", 14, "// tree: the finished tree twinkles, a light sweep runs across it"),
    ("snowman", 14, "// snowman: three snowballs roll in and build a snowman"),
    ("fireworks", 14, "// fireworks: rockets burst over the snowy valley"),
    ("warp", 13, "// warp: light-speed trip through stars, baubles and gifts"),
    ("sleigh", 14, "// sleigh: a sleigh full of gifts crosses the moon"),
    ("skate", 14, "// skate: skaters glide on the frozen lake"),
    ("fireplace", 14, "// fireplace: crackling fire, stockings and candles"),
    ("gifts", 14, "// gifts: it's raining presents, they bounce and pile up"),
    ("wreath", 14, "// wreath: holly wreath with golden sparks"),
    ("snowflake", 13, "// snowflake: a giant snowflake spins and changes colour"),
    ("aurora", 14, "// aurora: northern lights over the village"),
    ("globe", 14, "// globe: shake the snow globe!"),
]
SCENE_COMMENT = {n: c for n, _, c in SCENES}
TREE_SCENES = ("build", "tree", "finale")
BPM = 107.0          # tempo approssimativo di "Last Christmas": luci e stelle vanno a ritmo
SCENE_COMMENT["build"] = "// building the tree"
SCENE_COMMENT["finale"] = "// finale: the tree under a sky full of fireworks"
SCENE_COMMENT["gala"] = "// gran finale: the stars become a comet, fireworks and credits"
SCENE_COMMENT["intro"] = "// intro: the atom spins, the school name, countdown 3-2-1"

CAP_COLS = [(255, 215, 70), (255, 255, 255), (255, 95, 95), (140, 255, 165)]
FW_COLS = [(255, 80, 80), (255, 210, 60), (90, 200, 255), (255, 120, 230),
           (120, 255, 140), (255, 160, 50), (255, 255, 255)]

# Auguri originali (nessun testo di canzoni nel programma). Per le parole di un brano
# usa --lyrics=FILE con un file di testo/LRC tuo.
GREETINGS = [
    "Buon Natale a tutti!", "Merry Christmas!", "Pace e serenita nel cuore",
    "Joyeux Noel!", "Che le tue feste siano luminose", "Frohe Weihnachten!",
    "Tanti auguri di cuore", "Peace, love and joy", "Neve, luci e sorrisi",
    "Feliz Navidad!", "Un anno nuovo pieno di cose belle", "Buone feste!",
    "Happy holidays!", "Calore, famiglia e magia", "Ho ho ho!",
    "Stelle sul tuo cammino", "Auguri 2026!", "Che ogni giorno sia un regalo",
    "God Jul!", "Buon Natale e felice anno nuovo", "Wesolych Swiat!",
    "Magia di Natale", "Gioia e speranza", "Merry & Bright",
]


def mmss(t):
    t = int(max(0, t))
    return "%02d:%02d" % (t // 60, t % 60)


# --- font a blocchi 5 righe -------------------------------------------------- #
FONT = {
    "A": [" ### ", "#   #", "#####", "#   #", "#   #"], "B": ["#### ", "#   #", "#### ", "#   #", "#### "],
    "C": [" ####", "#    ", "#    ", "#    ", " ####"], "D": ["#### ", "#   #", "#   #", "#   #", "#### "],
    "E": ["#####", "#    ", "#### ", "#    ", "#####"], "F": ["#####", "#    ", "#### ", "#    ", "#    "],
    "G": [" ####", "#    ", "#  ##", "#   #", " ####"], "H": ["#   #", "#   #", "#####", "#   #", "#   #"],
    "I": ["#####", "  #  ", "  #  ", "  #  ", "#####"], "J": ["  ###", "   # ", "   # ", "#  # ", " ##  "],
    "K": ["#   #", "#  # ", "###  ", "#  # ", "#   #"], "L": ["#    ", "#    ", "#    ", "#    ", "#####"],
    "M": ["#   #", "## ##", "# # #", "#   #", "#   #"], "N": ["#   #", "##  #", "# # #", "#  ##", "#   #"],
    "O": [" ### ", "#   #", "#   #", "#   #", " ### "], "P": ["#### ", "#   #", "#### ", "#    ", "#    "],
    "Q": [" ### ", "#   #", "# # #", "#  # ", " ## #"], "R": ["#### ", "#   #", "#### ", "#  # ", "#   #"],
    "S": [" ####", "#    ", " ### ", "    #", "#### "], "T": ["#####", "  #  ", "  #  ", "  #  ", "  #  "],
    "U": ["#   #", "#   #", "#   #", "#   #", " ### "], "V": ["#   #", "#   #", "#   #", " # # ", "  #  "],
    "W": ["#   #", "#   #", "# # #", "## ##", "#   #"], "X": ["#   #", " # # ", "  #  ", " # # ", "#   #"],
    "Y": ["#   #", " # # ", "  #  ", "  #  ", "  #  "], "Z": ["#####", "   # ", "  #  ", " #   ", "#####"],
    "0": [" ### ", "#  ##", "# # #", "##  #", " ### "], "1": ["  #  ", " ##  ", "  #  ", "  #  ", " ### "],
    "2": [" ### ", "#   #", "  ## ", " #   ", "#####"], "3": ["#### ", "    #", " ### ", "    #", "#### "],
    "4": ["#  # ", "#  # ", "#####", "   # ", "   # "], "5": ["#####", "#    ", "#### ", "    #", "#### "],
    "6": [" ### ", "#    ", "#### ", "#   #", " ### "], "7": ["#####", "   # ", "  #  ", " #   ", " #   "],
    "8": [" ### ", "#   #", " ### ", "#   #", " ### "], "9": [" ### ", "#   #", " ####", "    #", " ### "],
    "!": ["#", "#", "#", " ", "#"], ".": [" ", " ", " ", " ", "#"], ",": [" ", " ", " ", "#", "#"],
    "'": ["#", "#", " ", " ", " "], "?": [" ### ", "#   #", "  ## ", "     ", "  #  "],
    "-": ["     ", "     ", "#####", "     ", "     "], ":": [" ", "#", " ", "#", " "],
    "&": [" ##  ", "#  # ", " ## #", "#  # ", " ## #"], " ": ["   ", "   ", "   ", "   ", "   "],
}


def strip_accents(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")


def big_width(t):
    ws = [len(FONT[c][0]) + 1 for c in t if c in FONT]
    return max(0, sum(ws) - 1)


def wrap_text(text, width):
    lines, cur = [], ""
    for w in text.split():
        if cur and len(cur) + 1 + len(w) > width:
            lines.append(cur)
            cur = w
        else:
            cur = (cur + " " + w) if cur else w
    if cur:
        lines.append(cur)
    return lines or [""]


def setc(cv, y, x, ch, fg, bg=None):
    if 0 <= y < len(cv) and 0 <= x < len(cv[0]):
        cv[y][x] = (ch, fg, bg if bg is not None else cv[y][x][2])


# --- parole animate (kinetic typography) ------------------------------------------ #
LY_PAL = [(235, 45, 60), (255, 200, 60), (70, 215, 105), (240, 245, 255), (120, 200, 255),
          (255, 125, 205)]


def grad(u):
    u %= 1.0
    n = len(LY_PAL)
    p = u * n
    i = int(p)
    return mix(LY_PAL[i % n], LY_PAL[(i + 1) % n], p - i)


def ease_back(u):
    c = 1.70158
    u -= 1.0
    return 1.0 + (c + 1.0) * u * u * u + c * u * u


def h01(a, b=0, c=0):
    v = math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453
    return v - math.floor(v)


_LY_CACHE = {}


def _wrap_w(words, maxw, wfn):
    lines, cur = [], ""
    for w in words:
        if wfn(w) > maxw:
            return None
        cand = (cur + " " + w) if cur else w
        if cur and wfn(cand) > maxw:
            lines.append(cur)
            cur = w
        else:
            cur = cand
    if cur:
        lines.append(cur)
    return lines


def _glyph(ch, tier):
    rows = FONT.get(ch)
    if rows is None:
        return [], 3
    w = len(rows[0])
    if tier == "big":
        full = CH.full
        return [(x, y, full) for y, r in enumerate(rows) for x, c in enumerate(r) if c == "#"], w
    cells = []
    for yy in range(3):
        for x in range(w):
            a = rows[2 * yy][x] == "#"
            b = 2 * yy + 1 < 5 and rows[2 * yy + 1][x] == "#"
            if a or b:
                cells.append((x, yy, "█" if (a and b) else ("▀" if a else "▄")))
    return cells, w


def lyric_layout(text, maxw, maxh):
    """Sceglie il carattere piu' grande che entra: blocchi 5 righe, mezzi blocchi 3 righe,
    oppure testo spaziato. Restituisce le lettere con la loro posizione finale."""
    key = (text, maxw, maxh, CH.uni)
    if key in _LY_CACHE:
        return _LY_CACHE[key]
    paras = text.split("\n")
    tiers = [("big", 5, 4)] + ([("half", 3, 6)] if CH.uni else []) + [("small", 1, 8)]
    res = None
    for tier, gh, maxl in tiers:
        lines = []
        for para in paras:
            if tier == "small":
                words = [w[:max(1, (maxw + 1) // 2)] for w in para.split()]
                part = _wrap_w(words, maxw, lambda s: 2 * len(s) - 1)
            else:
                words = "".join(c if c in FONT else " " for c in strip_accents(para).upper()).split()
                part = _wrap_w(words, maxw, big_width) if words else []
            if part is None:
                lines = None
                break
            lines += part
        if not lines or len(lines) > maxl:
            continue
        gap = 0 if tier == "small" else 1
        H = len(lines) * gh + (len(lines) - 1) * gap
        if H > maxh and tier != "small":
            continue
        letters, wstart, wi, W = [], [], -1, 0
        for li, line in enumerate(lines):
            lw = (2 * len(line) - 1) if tier == "small" else big_width(line)
            W = max(W, lw)
            x = -(lw // 2)
            y = li * (gh + gap)
            prev_space = True
            for ch in line:
                if ch == " ":
                    prev_space = True
                    x += 2 if tier == "small" else 4
                    continue
                if prev_space:
                    wi += 1
                    wstart.append(len(letters))
                    prev_space = False
                if tier == "small":
                    letters.append((x, y, [(0, 0, ch)], wi))
                    x += 2
                else:
                    cells, w = _glyph(ch, tier)
                    letters.append((x, y, cells, wi))
                    x += w + 1
        res = (tier, letters, W, H, wstart)
        break
    _LY_CACHE[key] = res
    return res


def draw_lyric(cv, text, idx, cx, y0, y1, maxw, tl, dur, t):
    """Una frase: le lettere entrano (volo / caduta con rimbalzo / zoom / spirale), si
    accendono parola per parola come un karaoke e alla fine esplodono in scintille."""
    L = lyric_layout(text, maxw, max(1, y1 - y0))
    if not L or not L[1]:
        return
    tier, letters, W, H, wstart = L
    n = len(letters)
    rows_n, cols_n = len(cv), len(cv[0])
    top = y0 + max(0, (y1 - y0 - H) // 2)
    cyb = top + H / 2.0
    ent, ext = idx % 4, (idx + idx // 4) % 3
    stagger = min(0.05, 0.9 / n)
    X = min(0.9, dur * 0.3)
    e_all = tl - (dur - X)
    sing_len = max(0.5, dur - X - 0.6)
    p_sing = clamp((tl - 0.3) / sing_len)
    cur = min(n - 1, int(p_sing * n))
    cur_word = letters[cur][3] if p_sing < 1 else -1
    sx = 2.0  # le celle sono alte il doppio che larghe

    # pannello scuro "vetro" dietro la frase
    vis = clamp(tl / 0.35) * clamp((dur - tl) / 0.5)
    if vis > 0:
        for y in range(top - 1, top + H + 1):
            if not 0 <= y < rows_n:
                continue
            row = cv[y]
            edge_y = y in (top - 1, top + H)
            for x in range(cx - W // 2 - 4, cx + W // 2 + 5):
                if 0 <= x < cols_n:
                    c = row[x]
                    if c is BLANK:
                        continue
                    edge = edge_y or x < cx - W // 2 - 2 or x > cx + W // 2 + 2
                    k = 1.0 - (0.4 if edge else 0.72) * vis
                    row[x] = (c[0], scale(c[1], k), scale(c[2], k))

    def pos(i, u):
        tx, ty = cx + letters[i][0], top + letters[i][1]
        if u >= 1.0:
            return tx, ty
        r1, r2 = h01(idx, i, 1), h01(idx, i, 2)
        if ent == 0:                                   # volano da ogni direzione
            a = r1 * 2 * math.pi
            R = 14 + 18 * r2
            k = 1.0 - ease_back(u)
            return tx + math.cos(a) * R * sx * k, ty + math.sin(a) * R * k
        if ent == 1:                                   # cadono dall'alto e rimbalzano
            return tx, ty - (1.0 - bounce(u)) * (ty + 4 + 6 * r1)
        if ent == 2:                                   # esplodono fuori dal centro
            k = ease_back(u)
            return cx + (tx - cx) * k, cyb + (ty - cyb) * k
        ang = (1.0 - u) * 6.0 + r1 * 6.28                 # spirale
        R = (1.0 - u) ** 1.4 * (10 + 8 * r2)
        return tx + math.cos(ang) * R * sx, ty + math.sin(ang) * R

    shadow, front, sparks = [], [], []
    for i, (lx, ly, cells, wi) in enumerate(letters):
        u = (tl - i * stagger) / 0.6
        if u <= 0:
            continue
        u = min(1.0, u)
        x, y = pos(i, u)
        base = grad(i * 0.035 + t * 0.12 + idx * 0.21)
        if i < cur or p_sing >= 1:
            col = mix(base, WHITE, 0.2 + 0.4 * max(0.0, math.sin(t * 6 - i * 0.45)))
        elif wi == cur_word:
            col = mix(base, WHITE, 0.6)
        else:
            col = mix(base, (60, 65, 105), 0.55)
        if u < 1.0:
            col = mix(col, WHITE, (1.0 - u) * 0.7)
            for k in (1, 2, 3):                           # scia di scintille
                px, py = pos(i, max(0.0, u - 0.07 * k))
                sparks.append((int(round(py + 1)), int(round(px + 2)), "*" if k == 1 else CH.dot,
                               scale(mix(GOLD, WHITE, 0.4), 1.0 - k * 0.25)))
        if wi == cur_word and u >= 1.0:
            y -= 1 if int(tl * 5) % 2 == 0 else 0           # la parola cantata salta a tempo
        ex = e_all - h01(idx, i, 3) * 0.2
        if ex > 0:                                         # uscita: polvere di stelle
            f = 1.0 - ex / X
            if f <= 0:
                continue
            for (dx, dy, _) in cells:
                r = h01(idx, i * 37 + dx, dy)
                px, py = x + dx, y + dy
                if ext == 0:
                    vx, vy = px - cx, py - cyb
                    nn = math.hypot(vx / sx, vy) or 1.0
                    v = 9 + 14 * r
                    px += vx / nn * v * ex * sx * 0.9
                    py += vy / nn * v * ex + 6 * ex * ex
                elif ext == 1:
                    px += math.sin(ex * 7 + r * 6.28) * 1.5
                    py += (3 + 9 * r) * ex + 14 * ex * ex
                else:
                    px += (14 + 30 * r) * (ex ** 1.3) * sx
                    py += -(2 + 5 * r) * ex + math.sin(ex * 9 + r * 5)
                ch = "*" if f > 0.6 else ("+" if f > 0.3 else CH.dot)
                sparks.append((int(round(py)), int(round(px)), ch, scale(mix(col, WHITE, 0.3 * r), f)))
            continue
        ix, iy = int(round(x)), int(round(y))
        for (dx, dy, ch) in cells:
            if tier != "small":
                shadow.append((iy + dy + 1, ix + dx + 1))
            front.append((iy + dy, ix + dx, ch, col))

    # scintille quando parte ogni parola
    if e_all < 0 and p_sing < 1:
        for w, i0 in enumerate(wstart):
            tw = 0.3 + (i0 / float(n)) * sing_len
            e = tl - tw
            if 0 <= e < 0.6:
                i1 = wstart[w + 1] - 1 if w + 1 < len(wstart) else n - 1
                gx = cx + (letters[i0][0] + letters[i1][0]) / 2.0 + 2
                gy = top + letters[i0][1] + (2 if tier == "big" else 1)
                for j in range(12):
                    a = j * 0.5236 + h01(idx, w, j)
                    d = e * (16 + 8 * h01(w, j, idx))
                    sparks.append((int(round(gy + math.sin(a) * d * 0.5)),
                                   int(round(gx + math.cos(a) * d)),
                                   "*" if e < 0.3 else "+", scale(mix(GOLD, WHITE, 0.5), 1 - e / 0.6)))

    for y, x in shadow:
        if 0 <= y < rows_n and 0 <= x < cols_n:
            c = cv[y][x]
            cv[y][x] = (" ", WHITE, scale(c[2], 0.25)) if c is not BLANK else (" ", WHITE, (8, 8, 16))
    for y, x, ch, fg, in sparks:
        if 0 <= y < rows_n and 0 <= x < cols_n:
            cv[y][x] = (ch, fg, cv[y][x][2])
    for y, x, ch, fg in front:
        if 0 <= y < rows_n and 0 <= x < cols_n:
            bg = cv[y][x][2]
            cv[y][x] = (ch, fg, bg if tier != "big" else scale(fg, 0.35))


def load_lyrics(path, offset, D):
    """Legge un file .lrc ([mm:ss.xx]testo) oppure un testo semplice (una riga per frase).
    I testi li fornisce l'utente: il programma non contiene testi di canzoni."""
    if path.lower().endswith(".vtt"):                 # sottotitoli scaricati (--prepara)
        return [(a + offset, b + offset, x) for a, b, x in parse_vtt(path)], True
    with open(path, encoding="utf-8", errors="replace") as f:
        lines = f.read().splitlines()
    timed, plain = [], []
    for ln in lines:
        stamps = re.findall(r"\[(\d+):(\d+(?:[.,]\d+)?)\]", ln)
        text = re.sub(r"\[[^\]]*\]", "", ln).strip()
        if stamps:
            for m, s in stamps:
                timed.append((int(m) * 60 + float(s.replace(",", ".")) + offset, text))
        elif text:
            plain.append(text)
    items, synced = [], bool(timed)
    if timed:
        timed.sort()
        for i, (a, txt) in enumerate(timed):
            b = timed[i + 1][0] if i + 1 < len(timed) else a + 6.0
            if txt:
                items.append((a, min(b, a + 9.0), txt))
    elif plain:
        slot = max(2.0, (D - 6.0) / len(plain))
        for i, txt in enumerate(plain):
            a = 3.0 + i * slot
            items.append((a, a + slot * 0.94, txt))
    return items, synced


class Captions:
    def __init__(self, D):
        self.items, self.synced, self.source = [], False, "greetings"
        ly = CONFIG["lyrics"]
        if ly:
            try:
                self.items, self.synced = load_lyrics(ly, CONFIG["offset"], D)
                self.source = "file"
            except OSError:
                self.items = []
        if not self.items:
            self.synced, self.source = False, "greetings"
            t, i = END + 0.5, 0
            while t + 3 < D:
                self.items.append((t, t + 6.0, GREETINGS[i % len(GREETINGS)]))
                t += 6.0
                i += 1

    def set_items(self, items, synced, source):
        off = CONFIG["offset"]
        self.items = [(a + off, b + off, x) for a, b, x in items]
        self.synced, self.source = synced, source

    def at(self, t):
        for i, (a, b, txt) in enumerate(self.items):
            if a <= t < b:
                return i, a, b, txt
        return None


class Timeline:
    def __init__(self, D):
        self.D = D
        total = float(sum(d for _, d, _ in SCENES))
        room = max(0.0, D - END - 25.0 - GALA)
        k = clamp(room / total, 0.0, 2.0)
        t = END
        self.segs = [("build", 0.0, END)]
        for n, d, _ in SCENES:
            dd = d * k
            if dd >= 4.0:
                self.segs.append((n, t, t + dd))
                t += dd
        gala = max(t + 8.0, D - GALA)
        self.segs.append(("finale", t, gala))
        self.segs.append(("gala", gala, 1e9))

    def index(self, t):
        for i, (n, a, b) in enumerate(self.segs):
            if t < b:
                return i
        return len(self.segs) - 1

    def at(self, t):
        last = len(self.segs) - 1
        for i, (n, a, b) in enumerate(self.segs):
            if t < b or i == last:
                ts = t - a
                dur = (b - a) if i < last else max(1.0, GALA)
                f = 1.0
                if i > 0:
                    f = min(f, clamp(ts / 0.7))
                if i < last:
                    f = min(f, clamp((b - t) / 0.7))
                return n, ts, dur, f, i
        return "finale", 0.0, 1.0, 1.0, last


def _star_pts(n=40):
    v = []
    for i in range(10):
        a = math.radians(-90 + 36 * i)
        r = 1.0 if i % 2 == 0 else 0.45
        v.append((r * math.cos(a), r * math.sin(a)))
    pts = []
    for i in range(10):
        (x0, y0), (x1, y1) = v[i], v[(i + 1) % 10]
        for k in range(n // 10):
            u = k / float(n // 10)
            pts.append((x0 + (x1 - x0) * u, y0 + (y1 - y0) * u))
    return pts


def _heart_pts(n=44):
    pts = []
    for i in range(n):
        t = 2 * math.pi * i / n
        pts.append((16 * math.sin(t) ** 3 / 16.0,
                    -(13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)) / 16.0))
    return pts


STAR_PTS, HEART_PTS = _star_pts(), _heart_pts()


# --- l'omino pixel di Claude Code, con il cappello di Babbo Natale ------------------- #
M_PAL = {"O": (217, 119, 87), "E": (22, 18, 20), "R": (215, 38, 50), "F": (250, 250, 255),
         "K": (25, 25, 30), "W": (245, 245, 250), "P": (150, 110, 70)}
M_HAT = ["........FF....", ".......RR.....", ".....RRRR.....", "....RRRRRR....", "..FFFFFFFFFF.."]
M_HEAD = ["..OOOOOOOOOO..", "..OOEOOOOEOO..", "..OOEOOOOEOO..", "OOOOOOOOOOOOOO",
          "..OOOOOOOOOO..", "..OOOOOOOOOO.."]
M_ARMS_UP = [("OO" + "." * 10 + "OO", 0), ("..OOEOOOOEOO..", 2)]
M_LEGS = [["..O.O....O.O..", "..O.O....O.O.."],
          ["...O.O..O.O...", "..O.O....O.O.."],
          ["..O.O....O.O..", "...O.O..O.O..."]]
M_MSGS = ["Buon Natale!", "Ho ho ho!", "Auguri a tutti!", "Che bella serata!", "Felice anno nuovo!",
          "Pace e gioia!", "Last Christmas...", "Si balla!"]
M_FIRST, M_EVERY, M_LEN = 30.0, 27.0, 13.0


def mascot_rows(mode, beat):
    head = [list(r) for r in M_HEAD]
    if mode == "dance":                                 # braccia su e giu' a tempo
        head[3] = list("..OOOOOOOOOO..")
        up, down = ((0, 12) if beat == 0 else (12, 0))
        head[1][up:up + 2] = ["O", "O"]
        head[3][down:down + 2] = ["O", "O"]
    legs = M_LEGS[0] if mode == "stand" else (M_LEGS[1 + beat] if mode == "walk" else M_LEGS[0])
    return M_HAT + ["".join(r) for r in head] + legs


def draw_mascot(cv, cols, avail, t, k_over=None):
    k = int((t - M_FIRST) // M_EVERY)
    if t < M_FIRST or k < 0:
        return
    ts = t - (M_FIRST + M_EVERY * k)
    if ts >= M_LEN:
        return
    W = 28
    xt = int(cols * (0.12 + 0.62 * ((k * 0.37) % 1.0)))
    left_in = k % 2 == 0
    xa, xb = (-W - 2, cols + 2) if left_in else (cols + 2, -W - 2)
    beat = int(t * 4) % 2
    if ts < 3.5:
        x, mode = xa + (xt - xa) * (ts / 3.5), "walk"
    elif ts < 10.0:
        x, mode = xt + 3 * math.sin((ts - 3.5) * 2.2), "dance"
    else:
        x, mode = xt + (xb - xt) * ((ts - 10.0) / 3.0), "walk"
    x = int(round(x))
    rows = mascot_rows(mode, beat)
    hop = 0
    if mode == "dance":
        hop = int(round(abs(math.sin((ts - 3.5) * math.pi * 2)) * 2))
    elif mode == "walk":
        hop = beat
    top = avail - len(rows) - hop
    for r, line in enumerate(rows):
        for c, ch in enumerate(line):
            col = M_PAL.get(ch)
            if col is None:
                continue
            if ch == "O" and c >= 10:
                col = scale(col, 0.88)
            for dx in (0, 1):
                xx, yy = x + 2 * c + dx, top + r
                if 0 <= yy < avail and 0 <= xx < cols:
                    cv[yy][xx] = (" ", WHITE, col)
    if mode == "dance":                                  # bandiera a scacchi che sventola
        fx, fy = x + 27 + (1 if beat else 0), top + 3
        for r in range(6):
            setc(cv, fy - r, fx, "|", (200, 170, 120), BLACK)
        wave = math.sin(ts * 8)
        for r in range(3):
            for c in range(5):
                yy = fy - 5 + r + (1 if (c >= 3 and wave > 0) else 0)
                col = M_PAL["W"] if (r + c) % 2 == 0 else M_PAL["K"]
                for dx in (0, 1):
                    setc(cv, yy, fx + 1 + 2 * c + dx, " ", WHITE, col)
        if 4.0 <= ts <= 9.6:
            msg = " %s " % M_MSGS[k % len(M_MSGS)]
            bx = int(clamp(x + 14 - len(msg) // 2, 1, cols - len(msg) - 2))
            by = top - 4
            fr, bgc = (200, 220, 255), (18, 22, 40)
            for i in range(len(msg) + 2):
                ch_t = CH.tl if i == 0 else (CH.tr if i == len(msg) + 1 else CH.h)
                ch_b = CH.bl if i == 0 else (CH.br if i == len(msg) + 1 else CH.h)
                setc(cv, by, bx + i, ch_t, fr, bgc)
                setc(cv, by + 2, bx + i, ch_b, fr, bgc)
            setc(cv, by + 1, bx, CH.v, fr, bgc)
            setc(cv, by + 1, bx + len(msg) + 1, CH.v, fr, bgc)
            for i, ch in enumerate(msg):
                setc(cv, by + 1, bx + 1 + i, ch, (255, 235, 150), bgc)
            setc(cv, by + 3, int(clamp(x + 14, 1, cols - 2)), "v", fr)


def school_lines():
    """'ITSOS Marie Curie' -> sigla sulla prima riga, nome sulla seconda."""
    w = CONFIG["school"].split()
    if len(w) > 1 and w[0].isupper():
        return w[0] + "\n" + " ".join(w[1:])
    return CONFIG["school"]


def music_credit(m):
    if m is None or not m.enabled:
        return "brani natalizi di pubblico dominio"
    if m.title:
        return m.title
    if not m.custom:
        return "Jingle Bells, We Wish You a Merry Christmas, Silent Night"
    if is_url(m.custom):
        return "dal video scelto dagli studenti"
    return os.path.splitext(os.path.basename(m.custom))[0]


def make_present(x0, ybot, w, h, body, ribbon):
    cells = []
    wf = w - 2
    rc = (wf // 2 - 1, wf // 2)
    r_h = max(1, h // 2)
    lid_c = scale(body, 1.4)
    side_c = scale(body, 0.5)
    for r in range(h):
        y = ybot - h + 1 + r
        for c in range(w):
            side = c >= wf
            lid = r == 0
            vert = (c in rc) and not side
            horiz = r == r_h
            if vert or horiz or (lid and c in rc):
                base = scale(ribbon, 0.55 if side else (1.1 if lid else 1.0))
                ch = "+" if (vert and horiz) else ("#" if vert else "=")
                cells.append((y, x0 + c, ch, scale(base, 1.15), scale(base, 0.45)))
            elif lid:
                col = scale(body, 0.8) if side else lid_c
                cells.append((y, x0 + c, "=", col, scale(col, 0.5)))
            elif side:
                cells.append((y, x0 + c, "%", side_c, scale(side_c, 0.4)))
            else:
                ch = "#" if (r + c) % 2 == 0 else "%"
                cells.append((y, x0 + c, ch, body, scale(body, 0.5)))
    by = ybot - h
    bx = x0 + rc[0] - 1
    for k, ch in enumerate("(@@)"):
        cells.append((by, bx + k, ch, scale(ribbon, 1.2), BLACK))
    return cells


class World:
    def __init__(self, cols, rows):
        self.cols, self.rows = cols, rows
        self.panel_h = 5
        rng = random.Random(2026)
        avail = rows - self.panel_h
        self.avail = avail
        T = max(8, min(36, avail - 11))
        maxw = max(5, min(int(T * 0.85) + 2, (cols - 4) // 2))
        self.T, self.maxw = T, maxw
        self.top = max(0, (avail - (T + 11)) // 2)
        cx = cols // 2
        self.cx = cx
        self.star_y = self.top
        self.tree_y = self.top + 3
        self.trunk_y = self.tree_y + T
        self.base_y = self.trunk_y + 4
        self.text_y = self.base_y + 3

        # --- larghezze: chioma a piani ------------------------------------------------
        ntier = 4 if T >= 30 else (3 if T >= 16 else 2)
        tier = [min(ntier - 1, i * ntier // T) for i in range(T)]
        starts = {}
        for i in range(T):
            starts.setdefault(tier[i], i)
        lens = {j: sum(1 for k in tier if k == j) for j in range(ntier)}
        self.tier = tier
        ends = [maxw * (0.38 + 0.62 * j / (ntier - 1)) for j in range(ntier)]
        hw = []
        for i in range(T):
            j = tier[i]
            f = (i - starts[j]) / max(1, lens[j] - 1)
            a = 0.0 if j == 0 else ends[j - 1] * 0.62
            hw.append(0 if i == 0 else max(1, int(round(a + (ends[j] - a) * f))))
        self.hw = hw

        # --- fogliame con nucleo interno pieno ------------------------------------------
        self.leaves, self.leafset, self.edge = [], set(), []
        for i in range(T):
            y = self.tree_y + i
            row = []
            vert = 1.12 - 0.28 * i / T
            for x in range(cx - hw[i], cx + hw[i] + 1):
                de = hw[i] - abs(x - cx)
                light = (1.0 + 0.18 * (cx - x) / maxw) * vert
                if de == 0:
                    ch = rng.choice("*+*:+.*")
                    rgb = (rng.randint(50, 110), rng.randint(190, 235), rng.randint(60, 100))
                    self.edge.append((y, x, rng.random() * 6.28, rng.uniform(1.2, 2.6)))
                elif de == 1:
                    ch = rng.choice("+*=:%+")
                    rgb = (rng.randint(20, 60), rng.randint(140, 185), rng.randint(35, 70))
                else:
                    ch = rng.choice("#@%=#%@+=")
                    rgb = (rng.randint(0, 25), rng.randint(70, 125), rng.randint(15, 40))
                row.append((y, x, ch, scale(rgb, light), de, abs(x - cx)))
                self.leafset.add((y, x))
            self.leaves.append(row)

        # --- tronco -----------------------------------------------------------------
        self.trunk = []
        browns = [(139, 90, 43), (101, 67, 33), (80, 50, 25), (160, 110, 60)]
        for r in range(3):
            half = 2 if r < 2 else 3
            for x in range(cx - half, cx + half + 1):
                ch = ("/" if x < cx else "\\") if (r == 2 and abs(x - cx) == 3) else rng.choice("|#%|:|=")
                col = rng.choice(browns)
                if x < cx:
                    col = scale(col, 1.15)
                self.trunk.append((r, self.trunk_y + r, x, ch, col))

        # --- neve alla base ------------------------------------------------------------
        self.ground = []
        gw = []
        for r, (y, wd) in enumerate(((self.base_y + 1, maxw + 10), (self.base_y + 2, maxw + 18))):
            wd = min(wd, cx - 1)
            gw.append(wd)
            for x in range(cx - wd, cx + wd + 1):
                e = wd - abs(x - cx)
                if e < 4 and rng.random() < (4 - e) * 0.22:
                    continue
                fall = 1 - 0.55 * (abs(x - cx) / max(1, wd)) ** 2
                v = rng.randint(205, 245)
                col = scale((v, v + 8, 255), fall * (1.0 if r == 0 else 0.82))
                bg = scale((60, 80, 130), fall * 0.5)
                self.ground.append((y, x, rng.choice(".:*'-~,"), col, bg, abs(x - cx)))
        self.ground_w = max(gw) if gw else 1

        # --- ghirlanda a spirale con festoni --------------------------------------------------
        segs = max(5, int((T - 4) / 2.4))
        y0, y1 = self.tree_y + 2.0, self.tree_y + T - 2.0
        step = (y1 - y0) / segs

        def bounds(yy):
            i = int(clamp(round(yy) - self.tree_y, 0, T - 1))
            return cx - hw[i] + 1, cx + hw[i] - 1

        def hang(yy, side):
            lo, hi = bounds(yy)
            return hi if side > 0 else lo

        pts, hangs = [], set()
        for k in range(segs):
            side = -1 if k % 2 == 0 else 1
            ya, yb = y0 + k * step, y0 + (k + 1) * step
            xa, xb = hang(ya, side), hang(yb, -side)
            sag = min(1.8, step * 0.9) + 0.4
            m = max(8, int(abs(xb - xa) * 1.7))
            for s in range(m + 1):
                u = s / m
                yy = ya + (yb - ya) * u + sag * 4 * u * (1 - u)
                xx = xa + (xb - xa) * u
                lo, hi = bounds(yy)
                cell = (int(round(yy)), int(clamp(round(xx), lo, hi)))
                if not pts or pts[-1] != cell:
                    pts.append(cell)
                if s == 0:
                    hangs.add(cell)
        self.garland = []
        for idx, (y, x) in enumerate(pts):
            if idx + 1 < len(pts):
                y2, x2 = pts[idx + 1]
                dy, dx = y2 - y, x2 - x
            else:
                dy = dx = 0
            if (y, x) in hangs or idx % 7 == 6:
                ch = "*"
            elif dy == 0:
                ch = "=" if idx % 3 else "~"
            elif dx == 0:
                ch = "|"
            else:
                ch = "\\" if (dx > 0) == (dy > 0) else "/"
            self.garland.append((y, x, ch, (y, x) in hangs))
        self.deco = set(pts)

        # --- palline ---------------------------------------------------------------------
        cand = [c for row in self.leaves[2:] for c in row if c[4] >= 2 and (c[0], c[1]) not in self.deco]
        rng.shuffle(cand)
        chosen = []
        for c in cand:
            if len(chosen) >= int(T * 1.7):
                break
            if all(not (abs(c[0] - d[0]) <= 1 and abs(c[1] - d[1]) < 4) for d in chosen):
                chosen.append(c)
        chosen.sort(key=lambda c: (c[0], c[1]))
        self.baubles = []
        for c in chosen:
            r = rng.random()
            col = (225, 25, 45) if r < 0.66 else ((255, 200, 50) if r < 0.83 else (205, 215, 230))
            self.baubles.append((c[0], c[1], col, rng.random() * 6.28))
            self.deco.add((c[0], c[1]))

        # --- lucine sulle punte dei rami ---------------------------------------------------
        lcols = [(255, 70, 70), (255, 225, 70), (80, 205, 255), (255, 120, 225),
                 (130, 255, 130), (255, 165, 50)]
        tips = set()
        for i in range(1, T):
            y = self.tree_y + i
            x0, x1 = cx - hw[i], cx + hw[i]
            bottom = i == T - 1 or tier[i + 1] != tier[i]
            if i % 2 == 0 or bottom:
                tips.add((y, x0))
                tips.add((y, x1))
            if bottom:
                for k in range(-hw[i] + 3, hw[i] - 2, 4):
                    tips.add((y, cx + k))
        tips = sorted(t for t in tips if t not in self.deco)
        self.lights = [(y, x, lcols[n % len(lcols)], rng.random() * 6.28, "*o"[n % 2])
                       for n, (y, x) in enumerate(tips)]
        for y, x, *_ in self.lights:
            self.deco.add((y, x))

        # --- stella + alone ---------------------------------------------------------------
        star = [" \\|/ ", "-=*=-", " /|\\ "]
        cells = []
        for r, line in enumerate(star):
            for c, ch in enumerate(line):
                if ch != " ":
                    cells.append((math.hypot((c - 2) / 2.0, r - 1), self.star_y + r, cx - 2 + c, ch))
        cells.sort()
        self.star = [(y, x, ch) for _, y, x, ch in cells]
        self.halo = [(self.star_y + dy, cx + dx) for dy, dx in
                     ((0, -4), (0, 4), (1, -5), (1, 5), (2, -4), (2, 4), (-1, -2), (-1, 2), (3, -1), (3, 1))
                     if 0 <= self.star_y + dy < self.avail]

        # --- regali ------------------------------------------------------------------------
        self.present_l = make_present(cx - 15, self.base_y, 12, 4, (200, 25, 40), (255, 205, 50))
        self.present_r = make_present(cx + 4, self.base_y, 10, 3, (45, 115, 235), (255, 95, 95))

        # --- scritta ------------------------------------------------------------------------
        tx = cx - len(GREETING) // 2
        self.text = []
        k = 0
        for n, ch in enumerate(GREETING):
            if ch == " ":
                continue
            if ch in "*0123456789":
                col = GOLD
            else:
                col = RED if k % 2 == 0 else GOLD
                k += 1
            self.text.append((self.text_y, tx + n, ch, col))
        self.n_letters = len(self.text)

        # --- neve, stelle, stella cadente ---------------------------------------------------
        sh = max(1, avail)
        self.snow = []
        for _ in range(max(30, cols * sh // 30)):
            layer = rng.choice((0, 0, 1, 1, 2))
            self.snow.append([rng.random() * cols, rng.random() * sh,
                              (1.6, 3.2, 5.5)[layer] * rng.uniform(0.8, 1.3), layer, rng.random() * 6.28])
        self.stars = [(rng.randrange(cols), rng.randrange(max(1, int(sh * 0.75))),
                       rng.choice(CH.stars), rng.random() * 6.28, rng.uniform(0.8, 2.2))
                      for _ in range(max(10, cols * sh // 110))]
        self.shoot = None

        # --- paesaggio: colline, pini, casette ------------------------------------------------
        lrng = random.Random(11)
        lh = max(4, min(8, avail // 5))
        self.lh = lh
        gy = avail - 1
        land, hill = {}, []
        for x in range(cols):
            h = lh * 0.55 + 1.3 * math.sin(x * 0.045 + 1.0) + 0.9 * math.sin(x * 0.12 + 2.0)
            hill.append(max(1, int(round(h))))
        for x in range(cols):
            top = gy - hill[x] + 1
            for y in range(top, gy + 1):
                d = y - top
                if d == 0:
                    land[(y, x)] = (lrng.choice("~~.-"), (235, 240, 255), (62, 78, 112), None)
                else:
                    land[(y, x)] = (lrng.choice(". :,"), scale((175, 195, 230), 1 - 0.05 * d), (22, 30, 54), None)
        x = lrng.randint(1, 6)
        while x < cols - 2:
            ph = lrng.randint(3, 3 + lh // 2)
            base = gy - hill[x] + 1
            for r in range(ph):
                for c in range(-r, r + 1):
                    if lrng.random() < 0.18:
                        cell = (".", (230, 240, 255), (6, 30, 18), None)
                    else:
                        cell = (lrng.choice("#%*@"), (lrng.randint(8, 25), lrng.randint(60, 105), lrng.randint(25, 48)),
                                (4, 22, 12), None)
                    land[(base - ph + r, x + c)] = cell
            land[(base, x)] = ("|", (110, 70, 35), (30, 18, 8), None)
            x += lrng.randint(6, 13)
        self.chimneys, self.houses = [], []
        self.surface = [(gy - hill[x] + 1, x) for x in range(cols)]
        self.bt, self.beatn, self.pulse = 0.0, 0, 0.0
        if cols >= 60:
            for hx in (int(cols * 0.12), int(cols * 0.80)):
                w = 9
                base = gy - min(hill[min(cols - 1, hx + k)] for k in range(w)) + 1
                for y in range(base - 3, base):
                    for xx in range(hx, hx + w):
                        land[(y, xx)] = ("#", (150, 80, 55), (70, 32, 22), None)
                for xx in range(hx + 1, hx + w - 1):
                    land[(base - 5, xx)] = ("=", (240, 245, 255), (90, 105, 150), None)
                for xx in range(hx - 1, hx + w + 1):
                    land[(base - 4, xx)] = ("=", (240, 245, 255), (90, 105, 150), None)
                land[(base - 6, hx + w - 3)] = ("#", (150, 80, 55), (70, 32, 22), None)
                self.chimneys.append((hx + w - 3, base - 7))
                self.houses.append((hx, w, base))
                for wx in (hx + 2, hx + w - 3):
                    land[(base - 2, wx)] = ("#", (255, 225, 120), (160, 115, 30), "win")
                land[(base - 1, hx + 4)] = ("|", (120, 75, 40), (45, 25, 12), None)
        self.land = [(y, x, ch, fg, bg, tag) for (y, x), (ch, fg, bg, tag) in land.items()
                     if 0 <= x < cols and 0 <= y < avail]

        # --- fuochi d'artificio: calendario fisso ------------------------------------------------
        frng = random.Random(77)
        self.fw = []
        tt = 1.0
        while tt < 400:
            self.fw.append(self.make_fw(frng, tt))
            tt += frng.uniform(0.45, 1.3)
        self.fx, self.fx_cache = [], {}
        self.show_t = 0.0

        self.tl = Timeline(CONFIG["duration"])
        self.caps = Captions(CONFIG["duration"])
        self.zone = (2, max(4, avail - 6))

    # ---------------------------------------------------------------------- #
    def step(self, dt, t):
        h = max(1, self.avail)
        for p in self.snow:
            p[1] += p[2] * dt
            if p[1] >= h:
                p[1] -= h
                p[0] = random.random() * self.cols
        s = self.shoot
        if s is None:
            if t > 9 and random.random() < 0.13 * dt:
                self.shoot = [random.uniform(self.cols * 0.45, self.cols - 4), random.uniform(0, 4),
                              -random.uniform(28, 42), random.uniform(5, 9), []]
        else:
            s[0] += s[2] * dt
            s[1] += s[3] * dt
            s[4].append((int(s[0]), int(s[1])))
            del s[4][:-9]
            if s[0] < 0 or s[1] >= h * 0.55:
                self.shoot = None

    def compose_tree(self, t, info, cap=None, fw=None):
        cols, rows, T, cx = self.cols, self.rows, self.T, self.cx
        cv = [[BLANK] * cols for _ in range(rows)]
        sin = math.sin

        # cielo: stelle, neve, stella cadente
        for x, y, ch, ph, sp in self.stars:
            b = 0.5 + 0.5 * sin(t * sp + ph) + 0.45 * self.pulse * ((x + y) % 3 == 0)
            if b > 0.35:
                v = int(min(255, 80 + 175 * b))
                cv[y][x] = (ch, (v, v, min(255, v + 15)), BLACK)
        snow_cols = ((95, 100, 115), (165, 170, 185), (245, 248, 255))
        h = self.avail
        for x, y, sp, layer, ph in self.snow:
            xx = int(x + sin(t * 0.7 + ph) * (0.6 + layer * 0.9)) % cols
            yy = int(y)
            if 0 <= yy < h:
                cv[yy][xx] = (CH.snow[layer], snow_cols[layer], BLACK)
        if self.shoot:
            trail = self.shoot[4]
            for k, (x, y) in enumerate(trail):
                if 0 <= x < cols and 0 <= y < h:
                    a = (k + 1) / (len(trail) + 1)
                    cv[y][x] = ("*" if k == len(trail) - 1 else CH.dot,
                                scale((190, 220, 255), a), BLACK)

        if fw is not None:
            self.draw_fireworks(cv, fw)

        # chioma
        pc = prog(t, "cone")
        if pc > 0:
            rowf = pc * T
            full = int(rowf)
            for i in range(min(T, full + 1)):
                frac = 1.0 if (i < full or pc >= 1) else rowf - full
                lim = frac * self.hw[i] + 0.001
                for y, x, ch, rgb, de, dxa in self.leaves[i]:
                    if frac < 1.0 and dxa > lim:
                        continue
                    col = scale(rgb, 0.9 + 0.1 * sin(t * 1.6 + x * 0.3 + y * 0.45))
                    if pc < 1 and rowf - i < 1.6:
                        col = mix(col, (210, 255, 210), 0.55 * (1 - (rowf - i) / 1.6))
                    cv[y][x] = (ch, col, scale(rgb, 0.22))

        # tronco + neve alla base
        pt = prog(t, "trunk")
        if pt > 0:
            lim = pt * 3
            for r, y, x, ch, col in self.trunk:
                if r < lim:
                    cv[y][x] = (ch, col, scale(col, 0.3))
            glim = pt * (self.ground_w + 1)
            for y, x, ch, col, bg, dxa in self.ground:
                if dxa <= glim and 0 <= x < cols and y < self.avail:
                    k = 0.9 + 0.1 * sin(t * 2 + x * 1.7)
                    cv[y][x] = (ch, scale(col, k), bg)

        # ghirlanda
        pg = prog(t, "garland")
        gs, gd = PH["garland"]
        N = len(self.garland)
        for idx in range(n_on(pg, N)):
            y, x, ch, hang = self.garland[idx]
            wv = 0.5 + 0.5 * sin(t * 6 - idx * 0.45)
            col = WHITE if hang else mix((255, 200, 50), (255, 252, 215), wv * 0.8)
            col = pop(t, gs + gd * idx / N, col, 0.35)
            cv[y][x] = (ch, col, (36, 25, 3))

        # palline
        pb = prog(t, "baubles")
        bs, bd = PH["baubles"]
        N = len(self.baubles)
        for idx in range(n_on(pb, N)):
            y, x, col, ph = self.baubles[idx]
            c = pop(t, bs + bd * idx / N, scale(col, 0.85 + 0.15 * sin(t * 2 + ph)), 0.5)
            if t >= END and (idx + self.beatn) % 5 == 0:
                c = mix(c, WHITE, 0.6 * self.pulse)
            cv[y][x] = ("O", c, scale(col, 0.32))

        # lucine + alone sul fogliame vicino
        pl = prog(t, "lights")
        ls, ld = PH["lights"]
        N = len(self.lights)
        deco, leafset = self.deco, self.leafset
        for idx in range(n_on(pl, N)):
            y, x, col, ph, ch = self.lights[idx]
            ti = ls + ld * idx / N
            inten = 0.40 + 0.60 * (0.5 + 0.5 * sin(t * 3.2 + ph))
            if t >= END:                                    # spettacolo di luci a tempo
                mode = (self.beatn // 8) % 4
                if mode == 0:
                    inten = 0.25 + 0.75 * self.pulse
                elif mode == 1:
                    inten = 0.2 + 0.8 * max(0.0, sin(y * 0.6 - self.bt * 7.0))
                elif mode == 2:
                    col = grad(idx * 0.07 + self.bt * 0.35)
                    inten = 1.0
                else:
                    inten = 1.0 if (idx + self.beatn) % 3 == 0 else 0.25
            c = pop(t, ti, scale(col, inten), 0.45)
            cv[y][x] = (ch, c, scale(col, 0.22))
            a = clamp((t - ti) / 0.6) * inten
            for dy in (-1, 0, 1):
                for dx in (-2, -1, 0, 1, 2):
                    if (dy or dx) and (y + dy, x + dx) in leafset and (y + dy, x + dx) not in deco:
                        w = a * (0.40 if abs(dx) + abs(dy) <= 1 else 0.17)
                        cch, cfg, cbg = cv[y + dy][x + dx]
                        cv[y + dy][x + dx] = (cch, mix(cfg, col, w), mix(cbg, col, w * 0.45))

        # scintille sui bordi dei rami
        if pc >= 1:
            for y, x, ph, sp in self.edge:
                v = sin(t * sp + ph)
                if v > 0.992 and (y, x) not in deco:
                    cv[y][x] = ("+" if v > 0.996 else "*", mix((190, 255, 190), WHITE, (v - 0.992) * 125),
                                (20, 60, 25))

        # regali (cadono con rimbalzo)
        pp = prog(t, "presents")
        for cells, u in ((self.present_l, clamp(pp / 0.6)),
                         (self.present_r, clamp((pp - 0.35) / 0.65))):
            if u <= 0:
                continue
            off = -int(round((1 - bounce(u)) * 12))
            if t >= END and u >= 1 and self.pulse > 0.55 and \
                    (self.beatn % 2 == (0 if cells is self.present_l else 1)):
                off = -1                                    # i regali saltellano a tempo
            for y, x, ch, fg, bg in cells:
                yy = y + off
                if 0 <= yy < rows and 0 <= x < cols:
                    cv[yy][x] = (ch, fg, bg)

        # scritta
        px = prog(t, "text")
        n_t = n_on(px, len(self.text))
        if True:
            for idx in range(n_t):
                y, x, ch, col = self.text[idx]
                if px >= 1:
                    col = mix(col, WHITE, 0.35 * max(0.0, sin(t * 4 - idx * 0.5)))
                cv[y][x] = (ch, col, BLACK)
            if 0 < px < 1 and n_t < len(self.text):
                y, x, _, _ = self.text[n_t]
                cv[y][x] = ("_", WHITE, BLACK)

        # stella con alone pulsante
        ps = prog(t, "star")
        pulse = 0.5 + 0.5 * sin(t * 4)
        if ps >= 1:
            for k, (y, x) in enumerate(self.halo):
                a = 0.25 + 0.35 * (0.5 + 0.5 * sin(t * 3 + k * 1.3))
                cv[y][x] = (CH.dot if k % 2 else "'", scale(GOLD, a), BLACK)
        for idx in range(n_on(ps, len(self.star))):
            y, x, ch = self.star[idx]
            col = mix(GOLD, WHITE, 0.25 + 0.6 * pulse) if ch == "*" else mix((255, 190, 30), GOLD, pulse)
            cv[y][x] = (ch, col, BLACK)

        counts = (n_on(pl, len(self.lights)), len(self.lights), n_on(pb, len(self.baubles)),
                  len(self.baubles), n_t, self.n_letters)
        return cv, counts

    # ---------------------------------------------------------------------- #
    #  Scene dello spettacolo
    # ---------------------------------------------------------------------- #
    def render_seg(self, i, t, info):
        segs = self.tl.segs
        name, a, b = segs[i]
        dur = (b - a) if i < len(segs) - 1 else GALA
        ts = max(0.0, t - a)
        if name in TREE_SCENES:
            te = t if name == "build" else END + 6.0 + ts
            cv, counts = self.compose_tree(te, info, None, fw=(ts if name == "finale" else None))
            if t >= END:
                self.shine(cv, t)
                self.draw_train(cv, ts + 2.0, min(self.avail - 1, self.base_y + 2))
            zone = (1, max(7, int(self.avail * 0.58)))
        else:
            cv = [[BLANK] * self.cols for _ in range(self.rows)]
            counts = (len(self.lights), len(self.lights), len(self.baubles), len(self.baubles),
                      self.n_letters, self.n_letters)
            self.draw_sky(cv, t)
            getattr(self, "scene_" + name)(cv, ts, dur)
            if name in ("fireplace", "wreath"):
                self.draw_train(cv, ts + 1.0, self.avail - 1)
            if name not in ("fireplace", "warp", "globe", "skate"):
                self.draw_gust(cv, t)
            if name not in ("sleigh", "fireplace", "warp", "globe", "skate"):
                self.draw_far_sleigh(cv, t)
            if name != "warp":
                self.draw_top_garland(cv, t)
            zone = self.zone
        return cv, counts, zone

    def shine(self, cv, t):
        """Lampo di luce che attraversa l'albero in diagonale, di continuo."""
        cols, avail = self.cols, self.avail
        s = -12 + ((t % 6.0) / 6.0) * (cols + 2 * avail + 24)
        for y in range(avail):
            row = cv[y]
            c0 = int(s - 2 * y - 5)
            for x in range(max(0, c0), min(cols, c0 + 11)):
                c = row[x]
                if c is BLANK or (c[0] == " " and c[2] == BLACK):
                    continue
                k = max(0.0, 1.0 - abs(x + 2 * y - s) / 5.0)
                row[x] = (c[0], mix(c[1], WHITE, 0.65 * k), mix(c[2], (255, 235, 190), 0.3 * k))

    def transition(self, A, B, p, kind, t):
        """Passaggio animato fra due scene (mai fermo, mai nero)."""
        cols, avail = self.cols, self.avail
        e = p * p * (3 - 2 * p)
        spark = mix(GOLD, WHITE, 0.5 + 0.5 * math.sin(t * 20))
        if kind == 0:                                      # spinta laterale
            off = int(round(e * cols))
            for y in range(avail):
                A[y] = A[y][off:] + B[y][:off]
                x = cols - off
                if 0 <= x < cols:
                    A[y][x] = ("*" if (y + int(t * 20)) % 3 == 0 else "|", spark, BLACK)
            return A
        cx, cy = cols / 2.0, avail / 2.0
        if kind == 1:                                      # iride con anello di stelle
            R = e * (math.hypot(cx / 2.0, cy) + 2)
            for y in range(avail):
                ra, rb = A[y], B[y]
                for x in range(cols):
                    d = math.hypot((x - cx) / 2.0, y - cy)
                    if d < R - 0.7:
                        ra[x] = rb[x]
                    elif d < R + 0.7:
                        ra[x] = ("*" if h01(x, y, int(t * 15)) > 0.4 else "+", spark, BLACK)
            return A
        if kind == 2:                                      # bufera di neve in diagonale
            S = -6 + e * (cols + 2 * avail + 12)
            for y in range(avail):
                ra, rb = A[y], B[y]
                for x in range(cols):
                    v = x + 2 * (avail - y)
                    if v < S - 6:
                        ra[x] = rb[x]
                    elif v < S + 3:
                        r = h01(x, y, int(t * 18))
                        if v < S - 2 and r < 0.5:
                            ra[x] = rb[x]
                        else:
                            ra[x] = (CH.snow[int(r * 3) % 3], (235, 240, 255), (30, 35, 55))
            return A
        for y in range(avail):                              # rombi che si aprono
            ra, rb = A[y], B[y]
            ly = abs((y % 6) - 3) / 3.0
            for x in range(cols):
                d = (abs((x % 12) - 6) / 6.0 + ly) / 2.0
                thr = e * 1.7 - (x / float(cols)) * 0.6
                if d < thr - 0.06:
                    ra[x] = rb[x]
                elif d < thr + 0.06:
                    ra[x] = ("+", spark, BLACK)
        return A

    def compose(self, t, info):
        if t < INTRO:
            return self.compose_intro(t, info)
        T = t
        t -= INTRO
        self.show_t = t
        segs = self.tl.segs
        si = self.tl.index(t)
        m = info.get("music")
        if (m is not None and m.sub_items and self.caps.source == "greetings"):
            self.caps.set_items(m.sub_items, True, "subs")   # testi del video, a tempo
        ct = t
        if self.caps.synced:   # le parole seguono la canzone che si sente, non l'orologio
            if m is not None and m.enabled and m.custom:
                sp = m.song_pos()
                ct = sp if sp is not None else -1.0
        cap = self.caps.at(ct)
        cols, avail = self.cols, self.avail
        bt = ct if (self.caps.synced and ct >= 0) else t      # battito: segue la canzone
        bb = bt * BPM / 60.0
        self.bt, self.beatn = bt, int(bb)
        self.pulse = (1.0 - (bb % 1.0)) ** 3
        TW = 0.9
        tr = None
        if si + 1 < len(segs) and segs[si][2] - t < TW:
            tr = (si, si + 1, (t - (segs[si][2] - TW)) / (2 * TW))
        elif si > 0 and t - segs[si][1] < TW:
            tr = (si - 1, si, (t - (segs[si][1] - TW)) / (2 * TW))
        if tr and segs[tr[0]][0] in TREE_SCENES and segs[tr[1]][0] in TREE_SCENES:
            tr = None
        if tr:
            A, ca, za = self.render_seg(tr[0], t, info)
            B, cb, zb = self.render_seg(tr[1], t, info)
            p = clamp(tr[2])
            cv = self.transition(A, B, p, tr[1] % 4, t)
            counts, zone = (cb, zb) if p >= 0.5 else (ca, za)
            shown = tr[1] if p >= 0.5 else tr[0]
        else:
            cv, counts, zone = self.render_seg(si, t, info)
            shown = si
        name = segs[shown][0]
        info = dict(info)
        info["scene"] = (name, shown + 1, len(segs) + 1)
        info["cap"] = (cap[0] + 1, len(self.caps.items)) if cap else (0, len(self.caps.items))
        self.draw_fx(cv, T)
        if name == "gala":
            self.zone = zone
            self.draw_gala_text(cv, t - segs[shown][1], t, m)
            cap = None
        if cap:
            zy0, zy1 = zone
            maxw = cols - 6
            if name == "wreath":
                wcx, wcy, rx, ry = getattr(self, "wreath", (cols // 2, avail // 2, 20, 8))
                zy0, zy1, maxw = int(wcy - ry + 2), int(wcy + ry - 1), int(rx * 1.85)
            draw_lyric(cv, cap[3], cap[0], cols // 2, zy0, zy1, maxw, ct - cap[1], cap[2] - cap[1], t)
        if t >= END:
            draw_mascot(cv, cols, avail, t)
        self.draw_panel(cv, t, info, counts)
        return cv

    def draw_sky(self, cv, t):
        cols, sin = self.cols, math.sin
        for x, y, ch, ph, sp in self.stars:
            b = 0.5 + 0.5 * sin(t * sp + ph) + 0.45 * self.pulse * ((x + y) % 3 == 0)
            if b > 0.35:
                v = int(min(255, 80 + 175 * b))
                cv[y][x] = (ch, (v, v, min(255, v + 15)), BLACK)
        snow_cols = ((95, 100, 115), (165, 170, 185), (245, 248, 255))
        for x, y, sp, layer, ph in self.snow:
            xx = int(x + sin(t * 0.7 + ph) * (0.6 + layer * 0.9)) % cols
            yy = int(y)
            if 0 <= yy < self.avail:
                cv[yy][xx] = (CH.snow[layer], snow_cols[layer], BLACK)
        if self.shoot:
            trail = self.shoot[4]
            for k, (x, y) in enumerate(trail):
                if 0 <= x < cols and 0 <= y < self.avail:
                    a = (k + 1) / (len(trail) + 1)
                    cv[y][x] = ("*" if k == len(trail) - 1 else CH.dot, scale((190, 220, 255), a), BLACK)

    def draw_landscape(self, cv, t):
        cols = self.cols
        for y, x, ch, fg, bg, tag in self.land:
            if tag == "win":
                k = 0.8 + 0.2 * math.sin(t * 3 + x)
                fg, bg = scale(fg, k), scale(bg, k)
            cv[y][x] = (ch, fg, bg)
        for (hx, hy) in self.chimneys:
            for k in range(5):
                ph = (t * 0.7 + k * 0.2) % 1.0
                setc(cv, int(hy - ph * 6), int(hx + 1.6 * math.sin(ph * 5 + k)),
                     "o" if ph < 0.5 else ".", scale((205, 210, 225), 1 - ph))
        self.draw_village_life(cv, t)
        self.draw_train(cv, t, self.avail - 1)

    def make_fw(self, frng, tt):
        cols, avail = self.cols, self.avail
        kind = frng.choice(["ring", "peony", "willow", "star", "heart", "ring"])
        col, col2 = frng.choice(FW_COLS), frng.choice(FW_COLS)
        pts = []
        if kind in ("ring", "peony", "willow"):
            for i in range(40 if kind != "ring" else 36):
                a = 2 * math.pi * i / (40 if kind != "ring" else 36)
                k = frng.uniform(0.85, 1.0)
                c = (255, 200, 80) if kind == "willow" else col
                pts.append((math.cos(a) * k, math.sin(a) * k, c))
            if kind == "peony":
                for i in range(24):
                    a = 2 * math.pi * i / 24
                    pts.append((math.cos(a) * 0.55, math.sin(a) * 0.55, col2))
        elif kind == "star":
            pts = [(x, y, col) for x, y in STAR_PTS]
        else:
            pts = [(x, y, (255, 90, 120)) for x, y in HEART_PTS]
        x = frng.uniform(cols * 0.12, cols * 0.88)
        return {"t0": tt, "x": x, "y": frng.uniform(2, max(4.0, avail * 0.42)),
                "lx": x + frng.uniform(-6, 6), "kind": kind, "sz": frng.uniform(0.85, 1.2), "pts": pts}

    def draw_fireworks(self, cv, ts):
        for b in self.fw:
            a = ts - b["t0"]
            if a < -0.95 or a > 3.0:
                continue
            self._fw_one(cv, b, a)

    def _fw_one(self, cv, b, a):
        S = min(1.2, max(0.5, self.avail / 28.0))
        gy = self.avail - 1 - self.lh
        if True:
            if a < -0.95 or a > 3.0:
                return
            bx, by = b["x"], b["y"]
            if a < 0:                                   # razzo in salita
                u = (a + 0.95) / 0.95
                yy = gy + (by - gy) * (u ** 0.8)
                xx = b["lx"] + (bx - b["lx"]) * u
                for k in range(4):
                    setc(cv, int(round(yy + k)), int(round(xx)), "|" if k == 0 else ".",
                         scale((255, 230, 160), 1 - k * 0.22))
                return
            willow = b["kind"] == "willow"
            life = 2.8 if willow else 2.2
            if a > life:
                return
            f = 1 - a / life
            R = 26 * S * b["sz"]
            grav = 7.0 if willow else 3.4
            for vx, vy, col in b["pts"]:
                for tr in (0, 1, 2):
                    aa = a - 0.07 * tr
                    if aa < 0:
                        break
                    dd = (1 - math.exp(-2.2 * aa)) / 2.2
                    px = bx + vx * R * dd * 2.0
                    py = by + vy * R * dd + grav * 0.5 * aa * aa
                    if tr == 0:
                        ch = "*" if f > 0.65 else ("+" if f > 0.35 else ".")
                        c = mix(col, WHITE, 0.8) if a < 0.12 else col
                        ff = f
                    else:
                        ch, c, ff = ".", col, f * (1.0 - 0.4 * tr)
                    setc(cv, int(round(py)), int(round(px)), ch, scale(c, max(0.05, ff)))

    def scene_fireworks(self, cv, ts, dur):
        self.zone = (2, self.avail - self.lh - 1)
        self.draw_fireworks(cv, ts)
        self.draw_landscape(cv, ts)

    def scene_aurora(self, cv, ts, dur):
        cols, zone = self.cols, max(6, self.avail - self.lh - 2)
        sin = math.sin
        for x in range(cols):
            for y in range(zone):
                ph = x * 0.06 + ts * 0.35 + 1.8 * sin(y * 0.15 + ts * 0.25 + x * 0.02)
                band = 0.5 + 0.5 * sin(ph * 2.0)
                vert = max(0.0, 1 - y / float(zone)) ** 0.7 * (0.55 + 0.45 * sin(x * 0.11 - ts * 0.4))
                inten = band * vert
                if inten > 0.12:
                    col = mix((20, 170, 120), (130, 70, 210), clamp(y / float(zone) * 0.9
                                                                  + 0.2 * sin(x * 0.05 + ts * 0.3)))
                    cv[y][x] = (":" if inten > 0.35 else " ", scale(col, min(1.0, inten * 1.4)),
                                scale(col, inten * 0.55))
        self.draw_landscape(cv, ts)
        self.zone = (3, self.avail - self.lh - 2)

    def _blit(self, cv, lines, x, y, colfn):
        for r, line in enumerate(lines):
            for c, ch in enumerate(line):
                if ch == " ":
                    continue
                yy, xx = y + r, x + c
                if 0 <= yy < len(cv) and 0 <= xx < self.cols:
                    bg = cv[yy][xx][2]
                    fg = colfn(ch)
                    if bg[0] + bg[1] + bg[2] > 450:      # davanti alla luna: silhouette scura
                        fg = (35, 20, 12)
                    cv[yy][xx] = (ch, fg, bg)

    def scene_sleigh(self, cv, ts, dur):
        cols, avail = self.cols, self.avail
        mr = max(3.0, min(5.0, avail / 6.0))
        mx, my = int(cols * 0.72), int(mr) + 3
        for yy in range(-int(mr) - 3, int(mr) + 4):
            for xx in range(-int(mr * 2) - 6, int(mr * 2) + 7):
                d = math.hypot(xx / 2.0, yy)
                if d <= mr:
                    k = 0.84 + 0.16 * math.sin(xx * 0.7 + yy * 1.3)
                    cr = scale((245, 240, 215), k)
                    if ((xx * 7 + yy * 13) % 11) == 0 and d < mr - 1:
                        cr = scale(cr, 0.82)
                    setc(cv, my + yy, mx + xx, " ", WHITE, cr)
                elif d <= mr + 2.4:
                    setc(cv, my + yy, mx + xx, " ", WHITE, scale((62, 64, 90), (1 - (d - mr) / 2.4) * 0.8))
        self.draw_landscape(cv, ts)
        cross = max(8.0, dur * 0.9)
        span = cols + 70
        x0 = cols + 6 - (ts / cross) * span
        y0 = int(my + 1 + 2 * math.sin(ts * 1.1))
        self.draw_sleigh_at(cv, x0, y0, ts)
        self.zone = (my + int(mr) + 3, self.avail - self.lh - 1)

    def draw_sleigh_at(self, cv, x0, y0, ts):
        gait = int(ts * 6) % 2
        rein = [[" \\|/       ", "<(o)======~", "  /\\  /\\   "],
                [" \\|/       ", "<(o)======~", "  ||  ||   "]][gait]
        sleigh = ["     .-[###]-.    ", "  ,-'_______`-.,  ", " (_____________)>~",
                  "  `-o---------o-' "]

        def rcol(ch):
            return (255, 245, 220) if ch == "o" else (205, 135, 75)

        def scol(ch):
            if ch in "#[]":
                return (255, 205, 70)
            if ch in "o-`'":
                return (255, 205, 70)
            return (215, 45, 55)
        for i in range(3):
            self._blit(cv, rein, int(x0 + 13 * i), y0, rcol)
            for k in range(2):
                setc(cv, y0 + 1, int(x0 + 13 * i + 11 + k), "-", (255, 205, 70))
        sx = int(x0 + 39)
        self._blit(cv, sleigh, sx, y0 - 1, scol)
        for k in range(28):
            px = sx + 18 + k * 1.4
            py = y0 + 2 + math.sin(k * 0.6 + ts * 4) * 1.3
            col = mix(GOLD, WHITE, (k % 2) * 0.6)
            setc(cv, int(round(py)), int(round(px)), "*" if k % 3 == 0 else ".", scale(col, 1 - k / 30.0))

    def scene_fireplace(self, cv, ts, dur):
        cols, avail, sin = self.cols, self.avail, math.sin
        FW = min(46, cols - 8)
        FW -= FW % 2
        FH = max(9, min(13, avail - 10))
        x0 = cols // 2 - FW // 2
        ybot = avail - 1
        ytop = ybot - FH + 1
        flick = 0.85 + 0.15 * sin(ts * 9) * sin(ts * 5.3)
        # mattoni
        for y in range(ytop + 2, ybot + 1):
            for x in range(x0, x0 + FW):
                inner = x0 + 6 <= x < x0 + FW - 6 and y >= ytop + 4
                if inner:
                    cv[y][x] = (" ", WHITE, scale((18, 6, 4), flick))
                    continue
                mortar = (x + (y % 2) * 3) % 6 == 0
                col = (95, 40, 30) if mortar else (150 + (x * 7 + y * 3) % 30, 62, 44)
                cv[y][x] = ("|" if mortar else "#", scale(col, 0.75 * flick), scale(col, 0.32 * flick))
        # mensola
        for x in range(x0 - 3, x0 + FW + 3):
            setc(cv, ytop, x, "=", scale((190, 130, 70), flick), scale((90, 55, 25), flick))
            setc(cv, ytop + 1, x, "#", scale((120, 75, 38), flick), scale((60, 34, 16), flick))
        # fiamme
        ox0, ox1 = x0 + 6, x0 + FW - 6
        oy_top, oy_bot = ytop + 4, ybot - 2
        Ho, Wo = oy_bot - oy_top, ox1 - ox0
        ramp = [(40, 0, 0), (200, 30, 0), (255, 120, 10), (255, 210, 60), (255, 250, 200)]
        for x in range(ox0, ox1):
            u = (x - (ox0 + ox1) / 2.0) / (Wo / 2.0)
            taper = 1 - 0.5 * u * u
            hgt = Ho * (0.75 + 0.5 * (0.5 + 0.5 * sin(ts * 7 + x * 1.7) * sin(ts * 4.3 + x * 0.9))) * taper
            for r in range(min(Ho, int(hgt) + 1)):
                k = r / max(1.0, hgt)
                heat = (1 - k) ** 0.9 * (0.78 + 0.22 * sin(ts * 13 + r + x))
                pos = clamp(heat) * (len(ramp) - 1)
                i = min(len(ramp) - 2, int(pos))
                col = mix(ramp[i], ramp[i + 1], pos - i)
                ch = "@" if heat > 0.8 else ("#" if heat > 0.6 else ("*" if heat > 0.4 else ("^" if heat > 0.22 else ":")))
                setc(cv, oy_bot - r, x, ch, col, scale(col, 0.45))
        for x in range(ox0 + 1, ox1 - 1):                       # ceppi
            for r in (0, 1):
                g = 0.6 + 0.4 * sin(ts * 5 + x)
                setc(cv, ybot - 1 + r, x, "=", scale((120, 70, 30), g), scale((90, 30, 6), g))
        # calze appese
        sock = [["====", " ###", " ###", "####", "####"]]
        for k, sx in enumerate((x0 + 1, x0 + FW - 5)):
            body = ((205, 35, 50), (40, 150, 70))[k]

            def sc(ch, body=body):
                return (245, 245, 250) if ch == "=" else body
            sw = int(round(math.sin(ts * 2.6 + k * 1.7) * 1.0))
            self._blit(cv, sock[0], sx + sw, ytop + 3, sc)
        # candele + ghirlanda sulla mensola
        for cxp in (x0 - 1, x0 + FW):
            for r in range(1, 4):
                setc(cv, ytop - r, cxp, "|", (245, 235, 205), scale((60, 50, 40), 1.0))
            fl = ")(^"[int(ts * 8) % 3]
            setc(cv, ytop - 4, cxp, fl, mix((255, 200, 50), (255, 120, 20), 0.5 + 0.5 * sin(ts * 12)))
        for x in range(x0 + 2, x0 + FW - 1):
            if (x - x0) % 3 == 0:
                setc(cv, ytop - 1, x, "o", (230, 40, 55))
            else:
                setc(cv, ytop - 1, x, "*", scale((50, 160 + (x * 11) % 60, 60), 1.0))
            if (x - x0) % 5 == 2:
                setc(cv, ytop - 1, x, "*", mix(GOLD, WHITE, 0.5 + 0.5 * sin(ts * 6 + x)))
        # braci che salgono
        for k in range(18):
            ph = (ts * 0.45 + k * 0.137) % 1.0
            ex = (ox0 + ox1) / 2.0 + sin(k * 12.9898) * Wo * 0.4 + sin(ph * 6 + k) * 2
            ey = oy_bot - ph * (Ho + 8)
            setc(cv, int(ey), int(ex), "." if k % 2 else "'", scale((255, 160, 50), 1 - ph))
        self.zone = (2, ytop - 5)

    def scene_wreath(self, cv, ts, dur):
        cols, avail, sin, cos = self.cols, self.avail, math.sin, math.cos
        cx, cy = cols // 2, avail // 2 - 1
        ry = min(cols * 0.30 / 2.1, avail / 2.0 - 3.0)
        rx = ry * 2.1
        self.wreath = (cx, cy, rx, ry)
        N = int(rx * 16)
        rot = ts * 0.35                                      # la ghirlanda gira piano
        for k in range(N):
            a = k * 2 * math.pi / N + rot
            for th in (-1.2, -0.6, 0.0, 0.6, 1.2):
                x = cx + (rx + th * 2.0) * cos(a)
                y = cy + (ry + th) * sin(a)
                h = (k * 31 + int(th * 10) * 17) % 23
                col = (25 + h, 120 + (h * 7) % 80, 40 + (h * 3) % 30)
                setc(cv, int(round(y)), int(round(x)), "@%*#&"[(k + int(th * 5)) % 5], col)
            if k % 11 == 0:
                x, y = cx + (rx + 0.8) * cos(a), cy + (ry + 0.4) * sin(a)
                setc(cv, int(round(y)), int(round(x)), "o", (240, 45, 60))
            if k % 17 == 3:
                x, y = cx + (rx - 0.8) * cos(a), cy + (ry - 0.4) * sin(a)
                setc(cv, int(round(y)), int(round(x)), "*", mix(GOLD, WHITE, 0.5 + 0.5 * sin(ts * 6 + k)))
        for j in range(12):
            a = 2 * math.pi * j / 12 + 0.26 + rot
            col = ((225, 25, 45), (255, 200, 50), (205, 215, 230))[j % 3]
            tw = 0.85 + 0.15 * sin(ts * 2 + j)
            setc(cv, int(round(cy + (ry + 0.1) * sin(a))), int(round(cx + (rx + 0.2) * cos(a))), "O",
                 scale(col, tw), scale(col, 0.32))
        by = int(cy + ry + 1)
        for dx, ch in ((-2, "("), (-1, "@"), (0, "@"), (1, "@"), (2, ")")):
            setc(cv, by, cx + dx, ch, (235, 40, 55), (90, 10, 18))
        for dx, ch, c in ((-2, "/", (235, 40, 55)), (-3, "/", (255, 205, 70)), (2, "\\", (235, 40, 55)),
                          (3, "\\", (255, 205, 70))):
            setc(cv, by + 1, cx + dx, ch, c)
        for s in range(3):                                      # scintille che orbitano
            a0 = ts * 1.1 + s * 2.094
            for k in range(8):
                a = a0 - k * 0.07
                x, y = cx + (rx + 2.4) * cos(a), cy + (ry + 1.2) * sin(a)
                setc(cv, int(round(y)), int(round(x)), "*" if k == 0 else ".",
                     scale(mix(GOLD, WHITE, 0.6), 1 - k / 9.0))

    # ---------------------------------------------------------------------- #
    #  Vita sullo sfondo: trenino, luci a tempo, raffiche di neve, slitta lontana
    # ---------------------------------------------------------------------- #
    TRAIN_LEN = 13 + 4 * 11 + 9

    def draw_train(self, cv, t, ybot, speed=12.0):
        cols = self.cols
        L = self.TRAIN_LEN
        period = (cols + L + 16) / speed + 3.0
        k = int(t // period)
        xf = -6 + (t % period) * speed                   # punta della locomotiva
        if xf - L > cols + 2:
            return
        beatn, pulse = self.beatn, self.pulse

        def put(y, x, ch, fg, bg=None):
            x = int(x)
            if 0 <= y < self.avail and 0 <= x < cols:
                c = cv[y][x]
                cv[y][x] = (ch, fg, c[2] if bg is None else bg)

        def wheels(x0, lxs):
            sp = "|/-\\"[int(xf * 0.9) % 4]
            for lx in lxs:
                put(ybot, x0 + lx, "(", (200, 160, 60), BLACK)
                put(ybot, x0 + lx + 1, sp, (255, 230, 140), BLACK)
                put(ybot, x0 + lx + 2, ")", (200, 160, 60), BLACK)

        # fumo che sale dal camino e resta indietro
        ex = xf - 13
        for j in range(12):
            a = (t * 1.2 + j / 12.0) % 1.0
            px = ex + 9.5 - a * 16 + math.sin(a * 7 + j) * 1.2
            py = ybot - 4 - a * 7
            ch = "@" if a < 0.15 else ("O" if a < 0.4 else ("o" if a < 0.7 else CH.dot))
            put(int(round(py)), px, ch, scale((215, 220, 235), 1.0 - a * 0.85))
        # faro: cono di luce davanti
        for d in range(1, 14):
            for yy, wgt in ((ybot - 2, 1.0), (ybot - 1, 0.8), (ybot - 3, 0.45), (ybot, 0.35)):
                x = int(xf + d)
                if 0 <= yy < self.avail and 0 <= x < cols:
                    c = cv[yy][x]
                    w = 0.45 * wgt * (1 - d / 14.0)
                    cv[yy][x] = (c[0], mix(c[1], (255, 245, 200), w), mix(c[2], (120, 105, 60), w))
        # locomotiva
        red, green, gold, dark = (205, 35, 45), (25, 110, 60), (255, 200, 60), (30, 30, 38)
        for lx in range(0, 5):
            put(ybot - 3, ex + lx, "=", gold, scale(red, 0.7))
            put(ybot - 2, ex + lx, " ", WHITE, red)
        for lx in (2, 3):
            put(ybot - 2, ex + lx, " ", WHITE, mix((255, 215, 110), WHITE, 0.3 * pulse))
        for lx in (9, 10):
            put(ybot - 3, ex + lx, " ", WHITE, dark)
            put(ybot - 4, ex + lx, "_", gold, BLACK)
        for lx in range(5, 12):
            put(ybot - 2, ex + lx, "o" if lx % 2 else " ", gold, green)
        put(ybot - 3, ex + 7, "n", gold, BLACK)
        put(ybot - 2, ex + 12, "@", (255, 255, 220), BLACK)
        for lx in range(0, 12):
            put(ybot - 1, ex + lx, "=", gold, dark)
        put(ybot - 1, ex + 12, ">", gold, BLACK)
        wheels(ex, (0, 4, 8))
        if (t % period) * speed > cols * 0.45 and (t % period) * speed < cols * 0.45 + 14:
            for i, ch in enumerate("tuu tuu!"):
                put(ybot - 6, ex + 6 + i, ch, (255, 240, 180))
        # vagoni
        wcol = [(40, 95, 210), (200, 40, 60), (35, 140, 80), (160, 60, 190)]
        bulbs = [(255, 60, 60), (255, 210, 60), (80, 220, 110), (100, 180, 255)]
        x0 = ex
        for w in range(4):
            x0 -= 11
            C = wcol[(w + k) % 4]
            put(ybot - 1, x0 + 10, "=", (150, 150, 160))
            for lx in range(0, 10):
                on = (lx + beatn + w) % 4
                put(ybot - 2, x0 + lx, "o" if lx % 2 == 0 else " ",
                    scale(bulbs[on], 0.6 + 0.4 * pulse), C)
                put(ybot - 1, x0 + lx, " ", WHITE, scale(C, 0.6))
            kind = (w + k) % 4
            if kind == 0:                                   # pacchi regalo
                for bx, bc in ((1, (220, 40, 50)), (4, (255, 200, 60)), (7, (60, 170, 240))):
                    for d in (0, 1):
                        put(ybot - 3, x0 + bx + d, "+" if d == 0 else " ", WHITE, bc)
            elif kind == 1:                                 # alberello
                put(ybot - 5, x0 + 4, "*", mix(GOLD, WHITE, pulse))
                put(ybot - 4, x0 + 3, "/", (60, 190, 90))
                put(ybot - 4, x0 + 4, "\\", (60, 190, 90))
                for lx in range(2, 6):
                    put(ybot - 3, x0 + lx, "^", (60, 190, 90), (10, 50, 20))
            elif kind == 2:                                 # pupazzo di neve
                put(ybot - 5, x0 + 4, "_", (40, 40, 50))
                put(ybot - 4, x0 + 4, "o", (245, 248, 255))
                for lx in (3, 4, 5):
                    put(ybot - 3, x0 + lx, "O" if lx == 4 else " ", (245, 248, 255), (225, 230, 240))
            else:                                           # bastoncini di zucchero
                for lx in (2, 5, 8):
                    put(ybot - 4, x0 + lx, "?", (245, 245, 250))
                    put(ybot - 3, x0 + lx, "|", (230, 40, 50))
            wheels(x0, (1, 6))
        # carrozza di coda
        x0 -= 9
        put(ybot - 1, x0 + 8, "=", (150, 150, 160))
        for lx in range(0, 8):
            put(ybot - 3, x0 + lx, "_", (255, 200, 60), BLACK)
            put(ybot - 2, x0 + lx, " ", WHITE, (170, 30, 40))
            put(ybot - 1, x0 + lx, " ", WHITE, (110, 20, 28))
        put(ybot - 2, x0 + 3, " ", WHITE, (255, 215, 110))
        put(ybot - 2, x0 + 0, "*", (255, 60, 60) if beatn % 2 else (120, 20, 20), (170, 30, 40))
        wheels(x0, (0, 5))

    def draw_gust(self, cv, t):
        """Raffica di vento: una scia di neve che attraversa lo schermo."""
        P = 8.0
        g, k0 = (t % P) / P, int(t // P)
        if g > 0.45:
            return
        u = g / 0.45
        y0 = 2 + h01(k0, 5) * max(2, self.avail * 0.55)
        dirr = 1 if k0 % 2 == 0 else -1
        for k in range(60):
            r1, r2 = h01(k0, k, 1), h01(k0, k, 2)
            x = -35 + u * (self.cols + 70) + (r1 - 0.5) * 50
            if dirr < 0:
                x = self.cols - x
            y = y0 + (r2 - 0.5) * 9 + math.sin(x * 0.12 + k) * 1.8
            ch = "~" if r1 > 0.65 else ("-" if r1 > 0.35 else "*")
            setc(cv, int(y), int(x), ch, scale((235, 242, 255), 0.45 + 0.55 * r2))

    def draw_far_sleigh(self, cv, t):
        """Ogni tanto Babbo Natale passa lontano nel cielo."""
        P = 34.0
        g, k0 = (t % P), int(t // P)
        if g > 9.0:
            return
        u = g / 9.0
        cols = self.cols
        x = int(cols + 6 - u * (cols + 30))
        y = int(2 + h01(k0, 9) * 4 + 1.5 * math.sin(u * 9))
        s = "~>~>~>=[_]"
        for i, ch in enumerate(s):
            col = (255, 205, 70) if ch in "[]_=" else (190, 140, 90)
            setc(cv, y + (1 if i % 2 and ch == ">" else 0), x + i, ch, col)
        for j in range(16):
            a = j / 16.0
            setc(cv, y + 1 + int(math.sin(t * 5 + j) * 0.8), x + len(s) + j,
                 "*" if j % 3 == 0 else CH.dot, scale(mix(GOLD, WHITE, 0.5), 1 - a))

    def draw_top_garland(self, cv, t):
        """Festoni di lucine appesi in alto, che si accendono a tempo e ondeggiano."""
        cols = self.cols
        bulbs = [(255, 60, 60), (255, 210, 60), (80, 220, 110), (100, 180, 255), (255, 120, 220)]
        span = 22
        sway = math.sin(t * 1.3) * 0.35
        for x in range(cols):
            f = (x % span) / float(span)
            y = int(round(2.6 * math.sin(math.pi * f) * (1 + sway * math.sin(x * 0.2))))
            if x % 3 == 1:
                on = (x // 3 + self.beatn) % 5
                c = bulbs[on]
                setc(cv, y + 1, x, "o", scale(c, 0.55 + 0.45 * self.pulse))
                if self.pulse > 0.5:
                    setc(cv, y + 2, x, CH.dot, scale(c, 0.4 * self.pulse))
            else:
                setc(cv, y, x, "~" if x % span else "Y", (40, 110, 60))

    def draw_village_life(self, cv, t):
        """Lucine a tempo sulle casette e neve che luccica sulle colline."""
        bulbs = [(255, 60, 60), (255, 210, 60), (80, 220, 110), (100, 180, 255)]
        for hx, w, base in self.houses:
            for xx in range(hx - 1, hx + w + 1):
                c = bulbs[(xx + self.beatn) % 4]
                setc(cv, base - 3, xx, "o" if xx % 2 == 0 else CH.dot, scale(c, 0.55 + 0.45 * self.pulse))
        g = clamp(self.show_t / max(1.0, CONFIG["duration"]))      # la neve si accumula
        if g > 0.02:
            snow_c = (228, 234, 246)
            for y, x in self.surface:
                d = g * (1.5 + 0.7 * math.sin(x * 0.09) + 0.4 * math.sin(x * 0.23 + 1.0))
                full = int(d)
                for kk in range(full):
                    setc(cv, y - 1 - kk, x, " ", WHITE, scale(snow_c, 0.92 - 0.05 * kk))
                if d - full > 0.45:
                    setc(cv, y - 1 - full, x, "\u2584" if CH.uni else "_", snow_c)
        tick = int(t * 5)
        for y, x in self.surface:
            r = h01(x, tick)
            if r > 0.93:
                setc(cv, y, x, "*" if r > 0.97 else "+", mix((200, 220, 255), WHITE, (r - 0.93) * 14))

    # ---------------------------------------------------------------------- #
    #  Sigla iniziale, gran finale, effetti dal vivo
    # ---------------------------------------------------------------------- #
    def draw_atom(self, cv, cx, cy, R, t, u=1.0):
        """Atomo che gira: omaggio a Marie Curie."""
        if u < 1.0:
            R *= max(0.0, ease_back(clamp(u)))
        if R < 0.8:
            return
        sx, b = 2.0, R * 0.36
        for oi, th in enumerate((0.0, 1.0472, 2.0944)):
            ct, st = math.cos(th), math.sin(th)
            N = int(R * 10) + 12
            for k in range(N):
                a = 2 * math.pi * k / N
                ex, ey = R * math.cos(a), b * math.sin(a)
                setc(cv, int(round(cy + ex * st + ey * ct)), int(round(cx + (ex * ct - ey * st) * sx)),
                     CH.dot if k % 2 else "*", (95, 160, 240) if k % 2 else (150, 205, 255))
            for j in range(8):                              # elettrone con scia
                a = t * 2.4 + oi * 2.1 - j * 0.09
                ex, ey = R * math.cos(a), b * math.sin(a)
                col = mix((150, 230, 255), WHITE, 0.6) if j == 0 else scale((90, 180, 255), 1 - j / 9.0)
                setc(cv, int(round(cy + ex * st + ey * ct)), int(round(cx + (ex * ct - ey * st) * sx)),
                     "@" if j == 0 else ("o" if j < 3 else CH.dot), col)
        pul = 0.5 + 0.5 * math.sin(t * 5)
        for dy in (-1, 0, 1):
            for dx in range(-2, 3):
                if abs(dx) == 2 and dy != 0:
                    continue
                col = mix((230, 60, 40), (255, 200, 60), ((dx + dy) % 2) * 0.8)
                setc(cv, cy + dy, cx + dx, "@", mix(col, WHITE, 0.35 * pul), scale(col, 0.4))

    def draw_huge(self, cv, ch, u, t):
        """Cifra enorme del conto alla rovescia: arriva, pulsa, si rimpicciolisce."""
        rows = FONT.get(ch)
        if rows is None:
            return
        cols, avail = self.cols, self.avail
        w = len(rows[0])
        kmax = max(1.0, min((avail - 4) / 5.0, (cols - 4) / (2.0 * w)))
        k = kmax * (1.0 + 0.7 * (1.0 - clamp(u / 0.22)) ** 2)
        fade = 1.0
        if u > 0.72:
            g = (u - 0.72) / 0.28
            k *= 1.0 - 0.6 * g
            fade = 1.0 - g
        cx, cy = cols / 2.0, avail / 2.0
        left, top = cx - w * k, cy - 2.5 * k
        for r, line in enumerate(rows):
            for c, px in enumerate(line):
                if px != "#":
                    continue
                for y in range(int(top + r * k), int(top + (r + 1) * k)):
                    for x in range(int(left + c * 2 * k), int(left + (c + 1) * 2 * k)):
                        base = mix((235, 45, 60), (255, 205, 60), (y - top) / (5.0 * k))
                        base = mix(base, WHITE, 0.6 * (1 - clamp(u / 0.2)))
                        setc(cv, y, x, " ", WHITE, scale(base, fade))
        R = 6 + u * max(cols, avail * 2) * 0.45                  # anello di scintille
        for j in range(48):
            a = j * 2 * math.pi / 48 + t
            setc(cv, int(cy + math.sin(a) * R * 0.5), int(cx + math.cos(a) * R),
                 "*" if j % 2 else "+", scale(mix(GOLD, WHITE, 0.5), 1 - u))

    def compose_intro(self, t, info):
        cols, avail = self.cols, self.avail
        cv = [[BLANK] * cols for _ in range(self.rows)]
        bb = t * BPM / 60.0
        self.bt, self.beatn, self.pulse = t, int(bb), (1.0 - bb % 1.0) ** 3
        self.draw_sky(cv, t)
        R = max(3.0, min(avail * 0.2, cols * 0.11))
        acy = int(R * 0.95) + 2
        if t < 6.8:
            self.draw_atom(cv, cols // 2, acy, R, t, u=t / 1.3)
            y1 = int(avail * 0.84)
            draw_lyric(cv, school_lines(), 2, cols // 2, int(acy + R) + 1, y1, cols - 6, t - 1.0, 5.8, t)
            sub = "presenta  *  Progetto di Natale 2026"
            n = int(clamp((t - 3.0) / 1.4) * len(sub))
            fade = clamp((6.6 - t) / 0.5)
            for i, ch in enumerate(sub[:n]):
                col = mix(grad(i * 0.03 + t * 0.2), WHITE, 0.4)
                setc(cv, y1 + 1, cols // 2 - len(sub) // 2 + i, ch, scale(col, fade))
            if (cols < 100 or self.rows < 36) and t > 1.0:
                tip = "consiglio: terminale a schermo intero (--schermo-intero) per vederlo al meglio"
                tip = tip[:cols - 2]
                for i, ch in enumerate(tip):
                    setc(cv, avail - 1, cols // 2 - len(tip) // 2 + i, ch, (120, 130, 150))
        else:
            n = int(t - 6.8)
            if n < 3:
                self.draw_huge(cv, "321"[n], (t - 6.8) - n, t)
        if t > 9.75:                                           # lampo: parte la musica
            g = clamp((t - 9.75) / 0.25)
            for y in range(avail):
                row = cv[y]
                for x in range(cols):
                    c = row[x]
                    row[x] = (c[0], mix(c[1], WHITE, g), mix(c[2], (255, 250, 235), g * 0.85))
        self.draw_fx(cv, t)
        info = dict(info)
        info["scene"] = ("intro", 0, len(self.tl.segs) + 1)
        info["cap"] = (0, len(self.caps.items))
        info["comment"] = SCENE_COMMENT["intro"]
        self.draw_panel(cv, 0.0, info, (0, len(self.lights), 0, len(self.baubles), 0, self.n_letters))
        return cv

    def scene_gala(self, cv, ts, dur):
        """Gran finale: le stelle si uniscono in una cometa, fuochi a raffica."""
        cols, avail, sin = self.cols, self.avail, math.sin
        self.draw_fireworks(cv, 3.0 + (ts * 1.3) % 300)
        self.draw_fireworks(cv, 150.0 + (ts * 1.1) % 200)
        self.draw_landscape(cv, ts)
        R = max(3.0, min(avail * 0.21, cols * 0.11))
        scx, scy = cols // 2, max(4, int(R) + 3)
        u = clamp(ts / 4.5)
        e = u * u * (3 - 2 * u)
        g = clamp((ts - 4.5) / 1.5)
        if g > 0:
            for k in range(90):                               # coda della cometa
                r1, r2 = h01(k, 1), h01(k, 2)
                a = (ts * 0.45 + r1) % 1.0
                d = a * cols * 0.5
                x = scx - R * 2.2 - d
                y = scy + R * 0.25 + d * 0.22 + (r2 - 0.5) * (1 + a * 7)
                setc(cv, int(round(y)), int(round(x)), "*" if a < 0.2 else ("+" if a < 0.5 else CH.dot),
                     scale(mix(WHITE, GOLD, a), g * (1 - a)))
            for j in range(8):                                # raggi che girano
                a = ts * 0.6 + j * math.pi / 4
                for d in range(int(R * 1.2), int(R * 2.3)):
                    f = 1 - (d - R * 1.2) / (R * 1.1)
                    setc(cv, int(round(scy + sin(a) * d)), int(round(scx + math.cos(a) * d * 2)),
                         CH.dot if d % 2 else "+", scale(GOLD, g * f * (0.6 + 0.4 * self.pulse)))
            for scl, ch in ((0.7, "+"), (0.42, "*"), (0.18, "@")):
                for (px, py) in STAR_PTS[::2]:
                    setc(cv, int(round(scy + py * R * scl)), int(round(scx + px * R * 2 * scl)), ch,
                         scale(mix(GOLD, WHITE, 0.55), g))
        for i, (px, py) in enumerate(STAR_PTS):               # le stelle del cielo si radunano
            ox, oy = (self.stars[i][0], self.stars[i][1]) if i < len(self.stars) else (px, py)
            tx, ty = scx + px * R * 2, scy + py * R
            col = mix((200, 210, 255), GOLD, e)
            if u >= 1:
                col = mix(GOLD, WHITE, 0.5 + 0.5 * sin(ts * 6 + i * 0.4))
            setc(cv, int(round(oy + (ty - oy) * e)), int(round(ox + (tx - ox) * e)), "*", col)
        self.zone = (scy + int(R) + 2, avail - self.lh - 1)

    def credit_lines(self, music):
        name = CONFIG["school"]
        mc = CONFIG["music_credit"] or music_credit(music)
        L = [("h", "*  %s  *" % name.upper()), ("n", "Progetto di Natale 2026"), ("", "")]
        L.append(("s", "Ideato e realizzato da"))
        for part in CONFIG["credits"].split("|"):
            for ln in wrap_text(part.strip(), max(10, self.cols - 10)):
                L.append(("n", ln))
        L += [("", ""), ("s", "Musica"), ("n", mc), ("", ""),
              ("s", "Animazione"), ("n", "Python nel terminale: solo caratteri e colori"), ("", ""),
              ("s", "Un augurio speciale"), ("n", "a tutti gli studenti, ai docenti"),
              ("n", "e a tutto il personale della scuola"), ("", ""),
              ("h", "BUON NATALE E FELICE 2027!")]
        return L

    def draw_gala_text(self, cv, ts, T, music):
        cols, avail = self.cols, self.avail
        z0, z1 = self.zone
        cx = cols // 2
        if 6.0 <= ts < 12.5:
            draw_lyric(cv, "BUON NATALE!", 1, cx, z0, z1, cols - 6, ts - 6.0, 6.5, T)
            return
        if 12.5 <= ts < 19.5:
            draw_lyric(cv, school_lines(), 2, cx, z0, z1, cols - 6, ts - 12.5, 7.0, T)
            return
        if ts < 19.5:
            return
        lines = self.credit_lines(music)
        tc, speed = ts - 19.5, 2.2
        total = (avail + len(lines) * 2) / speed
        if tc < total:                                         # titoli di coda che scorrono
            yf = avail - tc * speed
            for i, (kind, txt) in enumerate(lines):
                y = int(yf + i * 2)
                if not 0 <= y < avail or not txt:
                    continue
                f = clamp(y / 4.0) * clamp((avail - 1 - y) / 2.0 + 0.5)
                txt = txt[:cols - 2]
                x0 = cx - len(txt) // 2
                for k in range(-2, len(txt) + 2):
                    setc(cv, y, x0 + k, " ", WHITE, (6, 8, 18))
                for k, ch in enumerate(txt):
                    if kind == "h":
                        col = mix(grad(k * 0.04 + T * 0.3), WHITE, 0.25)
                    elif kind == "s":
                        col = (140, 200, 255)
                    else:
                        col = mix((255, 235, 170), WHITE, 0.3 * max(0.0, math.sin(T * 4 - k * 0.3)))
                    setc(cv, y, x0 + k, ch, scale(col, f))
            return
        loop = ["BUON NATALE 2026!", "BUONE FESTE!", school_lines()]
        k = int((tc - total) // 6.5)
        draw_lyric(cv, loop[k % 3], 3 + k, cx, z0, z1, cols - 6, (tc - total) % 6.5, 6.5, T)

    def trigger(self, kind, T):
        self.fx = [f for f in self.fx if T - f[1] < 10.0][-12:]
        self.fx.append((kind, T, random.random()))

    def draw_fx(self, cv, T):
        for kind, t0, seed in self.fx:
            a = T - t0
            if kind == "fw" and a < 4.5:
                for j in range(3):
                    key = (t0, j)
                    if key not in self.fx_cache:
                        self.fx_cache[key] = self.make_fw(random.Random(seed * 1e6 + j), 0.0)
                    self._fw_one(cv, self.fx_cache[key], a - 0.95 - j * 0.4)
            elif kind == "santa" and a < 9.0:
                self.draw_santa(cv, a)
            elif kind == "snow" and a < 9.0:
                self.draw_blizzard(cv, a, seed)
        if len(self.fx_cache) > 60:
            self.fx_cache.clear()

    def draw_santa(self, cv, a):
        cols, avail = self.cols, self.avail
        sp = (cols + 80) / 9.0

        def pos(tt):
            return cols + 6 - tt * sp, int(avail * 0.18 + 2 * math.sin(tt * 1.2))
        for j in range(int(a / 0.7) + 1):                       # regali che cadono
            tj = j * 0.7
            age = a - tj
            if age < 0 or age > 3.5:
                continue
            x0, y0 = pos(tj)
            px = int(x0 + 46 - age * 3)
            py = int(y0 + 2 + age * age * 4)
            col = FW_COLS[j % len(FW_COLS)]
            setc(cv, py, px, "+", GOLD, col)
            setc(cv, py, px + 1, " ", WHITE, scale(col, 0.7))
        x0, y0 = pos(a)
        self.draw_sleigh_at(cv, x0, y0, a)
        if 1.5 < a < 6.0:
            for i, ch in enumerate("Ho ho ho! Buon Natale!"):
                setc(cv, y0 - 3, int(x0 + 40 + i), ch, (255, 240, 180))

    def draw_blizzard(self, cv, a, seed):
        env = math.sin(math.pi * clamp(a / 9.0))
        n = int(self.cols * self.avail * 0.10 * env)
        for k in range(n):
            r1, r2, r3 = h01(k, seed * 97, 1), h01(k, 2, seed * 31), h01(3, k, seed * 17)
            x = (r1 * self.cols + a * (18 + 28 * r3)) % self.cols
            y = (r2 * self.avail + a * (6 + 9 * r3)) % self.avail
            setc(cv, int(y), int(x), CH.snow[int(r3 * 3) % 3], scale((240, 245, 255), 0.45 + 0.55 * r3))

    # ---------------------------------------------------------------------- #
    #  Scene nuove
    # ---------------------------------------------------------------------- #
    def _line(self, cv, x0, y0, x1, y1, ch, col):
        n = int(max(abs(x1 - x0), abs(y1 - y0) * 2)) + 1
        for i in range(n + 1):
            u = i / float(n)
            setc(cv, int(round(y0 + (y1 - y0) * u)), int(round(x0 + (x1 - x0) * u)), ch, col)

    def _ball(self, cv, cx, cy, r, base):
        for dy in range(-int(r) - 1, int(r) + 2):
            for dx in range(-int(2 * r) - 2, int(2 * r) + 3):
                d = math.hypot(dx / 2.0, dy)
                if d <= r:
                    sh = clamp(0.62 + 0.4 * (-dx / 2.0 - dy) / (r * 1.3))
                    setc(cv, int(round(cy + dy)), int(round(cx + dx)), " ", WHITE,
                         mix(scale(base, 0.62), base, sh))

    def scene_snowman(self, cv, ts, dur):
        """Il pupazzo di neve si costruisce da solo e poi saluta."""
        cols, avail = self.cols, self.avail
        self.draw_landscape(cv, ts)
        gy = avail - 2
        r1 = max(2.5, avail * 0.11)
        r2, r3 = r1 * 0.74, r1 * 0.52
        cx = cols * 0.5
        snow = (236, 242, 252)
        y1 = gy - r1
        y2t = y1 - r1 - r2 + 0.8
        y3t = y2t - r2 - r3 + 0.6
        u1 = clamp(ts / 2.0)
        x1 = -r1 * 2 + (cx + r1 * 2) * (1 - (1 - u1) ** 2)
        self._ball(cv, x1, y1, r1, snow)
        if u1 < 1:
            for k in range(3):
                a = x1 / r1 + k * 2.09
                setc(cv, int(round(y1 + math.sin(a) * r1 * 0.6)), int(round(x1 + math.cos(a) * r1 * 1.2)),
                     "o", (175, 185, 205))
        u2 = clamp((ts - 1.4) / 2.0)
        if u2 > 0:
            side = cx + r1 * 2 + r2 * 2 + 2
            if u2 < 0.6:
                v = u2 / 0.6
                x2 = cols + r2 * 2 - (cols + r2 * 2 - side) * (1 - (1 - v) ** 2)
                y2 = gy - r2
            else:
                v = (u2 - 0.6) / 0.4
                x2 = side + (cx - side) * v
                y2 = (gy - r2) + (y2t - (gy - r2)) * v - math.sin(v * math.pi) * r1 * 1.5
            self._ball(cv, x2, y2, r2, snow)
        u3 = clamp((ts - 3.4) / 1.0)
        if u3 > 0:
            y3 = -r3 * 2 + (y3t + r3 * 2) * bounce(u3)
            self._ball(cv, cx, y3, r3, snow)
        icx, iy3, iy2 = int(round(cx)), int(round(y3t)), int(round(y2t))
        dark = (28, 28, 38)
        if ts > 4.5:                                          # occhi (che sbattono), bocca
            blink = (ts % 3.0) < 0.15
            for ex in (-int(round(r3 * 0.8)), int(round(r3 * 0.8))):
                setc(cv, iy3 - 1, icx + ex, "-" if blink else " ", dark, snow if blink else dark)
            for dx, dy in ((-2, 0), (-1, 1), (0, 1), (1, 1), (2, 0)):
                setc(cv, iy3 + 1 + dy, icx + dx, ".", dark)
        if ts > 4.8:                                          # naso di carota che cresce
            for k in range(1 + int(clamp((ts - 4.8) / 0.6) * 3)):
                setc(cv, iy3, icx + 1 + k, ">" if k == int(clamp((ts - 4.8) / 0.6) * 3) else "=",
                     (255, 140, 30))
        if ts > 5.0:                                          # bottoni
            for k in (-1, 1, 3):
                setc(cv, iy2 + k - 1, icx, "o", dark)
        if ts > 5.2:                                          # cilindro che cade
            u = clamp((ts - 5.2) / 0.7)
            top = int(round(y3t - r3 - 0.3)) - 3
            hy = int(-4 + (top + 4) * bounce(u))
            bw = int(r3 * 2) + 1
            for r in range(3):
                w = bw if r == 2 else int(bw * 0.6)
                for x in range(icx - w, icx + w + 1):
                    setc(cv, hy + r, x, " ", WHITE, (205, 30, 45) if r == 1 else dark)
        if ts > 5.8:                                          # braccia: una saluta
            L = clamp((ts - 5.8) / 0.6) * r2 * 1.4
            ay = y2t - r2 * 0.3
            br = (120, 80, 40)
            self._line(cv, cx - r2 * 2, ay, cx - r2 * 2 - L * 2, ay - L * 0.5, "=", br)
            wave = math.sin(ts * 6) * 0.5 if ts > 6.4 else 0.0
            ex, ey = cx + r2 * 2 + L * 2 * math.cos(-0.5 + wave), ay - L * 1.2 * (0.6 + wave)
            self._line(cv, cx + r2 * 2, ay, ex, ey, "=", br)
            if L > r2:
                setc(cv, int(round(ey)) - 1, int(round(ex)), "Y", br)
        if ts > 6.3:                                          # sciarpa che svolazza
            sy = int(round(y3t + r3 - 0.2))
            w = int(r3 * 2)
            for x in range(icx - w, icx + w + 1):
                setc(cv, sy, x, " ", WHITE, (210, 35, 50) if (x // 2) % 2 else (40, 160, 80))
            for k in range(3):
                setc(cv, sy + 1 + k, icx + w - 1 + int(round(math.sin(ts * 5 + k) * 0.8)), " ", WHITE,
                     (210, 35, 50) if k % 2 == 0 else (40, 160, 80))
        self.zone = (2, max(5, int(y3t - r3) - 5))

    def scene_warp(self, cv, ts, dur):
        """Viaggio a velocita' luce tra stelle, palline e regali."""
        cols, avail = self.cols, self.avail
        for y in range(avail):
            cv[y] = [BLANK] * cols
        cx, cy = cols / 2.0, avail / 2.0
        spd = 0.22 + 0.045 * min(ts, 9.0)
        sc = min(cols / 2.0, avail) * 0.30
        items = []
        for k in range(180):
            r1, r2, r3 = h01(k, 1, 7), h01(k, 2, 7), h01(k, 3, 7)
            ang = r2 * 2 * math.pi
            rad = 0.12 + r3
            z = 1.0 - (ts * spd + r1) % 1.0
            items.append((z, k, ang, rad))
        items.sort(reverse=True)                               # i lontani prima
        for z, k, ang, rad in items:
            def proj(zz):
                d = rad / max(0.035, zz) * sc
                return cx + math.cos(ang) * d * 2, cy + math.sin(ang) * d
            x, y = proj(z)
            if not (-6 <= x < cols + 6 and -3 <= y < avail + 3):
                continue
            near = 1.0 - z
            kind = k % 9
            if kind in (0, 5) and z < 0.55:                    # pallina di Natale
                col = FW_COLS[k % len(FW_COLS)]
                rr = (0.55 - z) * 5
                if rr < 0.9:
                    setc(cv, int(y), int(x), "o", col)
                else:
                    self._ball(cv, x, y, min(rr, 4.0), col)
                    setc(cv, int(round(y - min(rr, 4.0))) - 1, int(round(x)), "+", GOLD)
            elif kind == 3 and z < 0.5:                        # regalo
                w, h = int(2 + near * 7), int(1 + near * 3)
                col = FW_COLS[(k // 9) % len(FW_COLS)]
                for yy in range(h):
                    for xx in range(-w, w + 1):
                        rib = xx in (0, 1) or yy == h // 2
                        setc(cv, int(y) + yy - h // 2, int(x) + xx, " ", WHITE, GOLD if rib else col)
            else:                                              # stella che sfreccia
                x0, y0 = proj(min(1.0, z + 0.05 + 0.08 * spd))
                col = scale(mix((140, 175, 255), WHITE, near), 0.25 + 0.75 * near)
                self._line(cv, x0, y0, x, y, CH.dot, scale(col, 0.85))
                setc(cv, int(round(y)), int(round(x)), "*" if near > 0.5 else "+", col)
        pul = 0.6 + 0.4 * self.pulse
        for j in range(8):
            a = j * math.pi / 4 + ts
            for d in (1, 2, 3):
                setc(cv, int(round(cy + math.sin(a) * d * 0.5)), int(round(cx + math.cos(a) * d)),
                     "*" if d == 1 else CH.dot, scale(mix(GOLD, WHITE, 0.6), pul * (1 - d / 4.0)))
        setc(cv, int(cy), int(cx), "@", mix(GOLD, WHITE, pul))
        self.zone = (2, avail - 3)

    def _skater(self, cv, x, y, coat, ph):
        x, y = int(round(x)), int(round(y))
        skin, hat = (255, 215, 185), mix(coat, WHITE, 0.3)
        setc(cv, y - 3, x, "^", hat)
        setc(cv, y - 2, x, "o", skin)
        swing = int(ph * 2) % 2
        setc(cv, y - 1, x - 1, "\\" if swing else "/", coat)
        setc(cv, y - 1, x, "#", coat, scale(coat, 0.5))
        setc(cv, y - 1, x + 1, "/" if swing else "\\", coat)
        setc(cv, y, x - 1, "/" if swing else "|", (60, 60, 90))
        setc(cv, y, x + 1, "\\" if not swing else "|", (60, 60, 90))
        setc(cv, y + 1, x - 1, "_", (230, 235, 245))
        setc(cv, y + 1, x + 1, "_", (230, 235, 245))

    def scene_skate(self, cv, ts, dur):
        """Pattinatori sul lago ghiacciato, sotto la luna."""
        cols, avail, sin = self.cols, self.avail, math.sin
        mr = max(2.0, avail / 12.0)
        mx, my = int(cols * 0.14), int(mr) + 2
        for yy in range(-int(mr) - 1, int(mr) + 2):
            for xx in range(-int(mr * 2) - 2, int(mr * 2) + 3):
                if math.hypot(xx / 2.0, yy) <= mr:
                    setc(cv, my + yy, mx + xx, " ", WHITE, (245, 238, 210))
        yl = int(avail * 0.5)
        for y in range(yl - 3, avail):                         # rive innevate
            for x in range(cols):
                setc(cv, y, x, "." if (x * 7 + y * 3) % 11 == 0 else " ", (200, 215, 240), (34, 44, 72))
        for x in range(cols):
            setc(cv, yl - 3, x, "~", (235, 242, 255), (70, 88, 125))
        for k, px in enumerate(range(3, cols - 2, 7)):          # pini dietro il lago
            h = 3 + int(h01(k, 31) * 3)
            for r in range(h):
                for c in range(-r, r + 1):
                    setc(cv, yl - 3 - h + r, px + c, "*" if r == 0 else ("^" if (c + r) % 3 else "."),
                         (235, 245, 255) if (r == 0 or (c + r) % 4 == 0) else (40, 130, 70), (8, 40, 22))
        lcx, lcy = cols / 2.0, (yl + avail - 1) / 2.0
        Ry = max(2.5, (avail - 1 - yl) / 2.0)
        Rx = min(cols * 0.46, Ry * 5.5)
        for y in range(yl - 1, avail):
            for x in range(int(lcx - Rx) - 1, int(lcx + Rx) + 2):
                d = (x - lcx) ** 2 / (Rx * Rx) + (y - lcy) ** 2 / (Ry * Ry)
                if d <= 1.0:
                    col = mix((150, 195, 235), (70, 110, 170), clamp((y - (lcy - Ry)) / (2 * Ry)))
                    shine = ((x * 0.12 + y * 0.5 - ts * 2.0) % 11.0) < 0.45
                    setc(cv, y, x, "/" if shine else " ", (235, 245, 255), mix(col, WHITE, 0.25) if shine else col)
                elif d <= 1.25:
                    setc(cv, y, x, "~", (230, 240, 255), (90, 110, 150))
        mxr = int(lcx - Rx * 0.55)                              # riflesso della luna
        for k in range(4):
            setc(cv, int(lcy - Ry * 0.4) + k, mxr + int(sin(ts * 3 + k) * 1.2), "~", (255, 250, 220))
        sk = []
        coats = [(220, 40, 55), (60, 140, 230), (40, 170, 90), (240, 190, 50)]
        for i in range(3):
            w = 0.55 + 0.15 * i

            def path(tt, i=i, w=w):
                return (lcx + Rx * 0.72 * sin(tt * w + i * 2.1),
                        lcy + Ry * 0.55 * sin(tt * w * 2 + i * 1.3))
            for j in range(1, 12):                             # solchi sul ghiaccio
                px, py = path(ts - j * 0.1)
                setc(cv, int(round(py + 1)), int(round(px)), CH.dot, (235, 245, 255))
            x, y = path(ts)
            sk.append((y, x, coats[i], ts * 3 + i))
        c0 = lcx + Rx * 0.2 * math.cos(ts * 0.4)               # coppia che gira
        for s in (-1, 1):
            a = ts * 3.0
            sk.append((lcy + s * math.sin(a) * 1.2, c0 + s * math.cos(a) * 4, coats[3] if s > 0 else (200, 80, 200),
                       ts * 4))
        for y, x, coat, ph in sorted(sk):
            self._skater(cv, x, y, coat, ph)
        self.zone = (2, max(5, yl - 9))

    def scene_gifts(self, cv, ts, dur):
        """Piovono regali che rimbalzano e si impilano."""
        cols, avail = self.cols, self.avail
        self.draw_landscape(cv, ts)
        gy = avail - 2
        W, H = 8, 3
        nb = max(3, (cols - 4) // (W + 2))
        xo = (cols - nb * (W + 2)) // 2
        heights = [0] * nb
        maxh = max(1, (avail // 3) // (H + 1))
        j = 0
        while j < 150:
            tj = 0.3 + j * 0.3
            if tj > ts:
                break
            b = int(h01(j, 11) * nb)
            if heights[b] >= maxh:
                b = heights.index(min(heights))
                if heights[b] >= maxh:
                    break
            lvl = heights[b]
            heights[b] += 1
            a = ts - tj
            target = gy - lvl * (H + 1)
            u = clamp(a / 1.2)
            yb = int(round(-2 + (target + 2) * bounce(u)))
            x0 = xo + b * (W + 2) + 1
            body = FW_COLS[j % len(FW_COLS)]
            rib = (255, 215, 70) if j % 3 else (245, 245, 255)
            for y, x, ch, fg, bg in make_present(x0, yb, W, H, body, rib):
                setc(cv, y, x, ch, fg, bg)
            if u < 1:
                for k in range(3):
                    setc(cv, yb - H - 2 - k, x0 + 3 + int(math.sin(a * 9 + k) * 1.5), "*" if k == 0 else CH.dot,
                         scale(mix(GOLD, WHITE, 0.5), 1 - k * 0.3))
            elif a < 1.6:                                      # sbuffo di neve all'atterraggio
                e = (a - 1.2) / 0.4
                for k in range(6):
                    setc(cv, target - int(e * 2), x0 - 1 - int(e * 3) + k * (W + 2) // 5 if k < 3 else
                         x0 + W + int(e * 3) - (k - 3) * 2, "*", scale((240, 245, 255), 1 - e))
            j += 1
        self.zone = (2, max(6, gy - max(heights) * (H + 1) - 3))

    def scene_snowflake(self, cv, ts, dur):
        """Un fiocco di neve gigante che ruota e cambia colore."""
        cols, avail = self.cols, self.avail
        cx, cy = cols / 2.0, avail / 2.0 - 1
        R = min(avail * 0.44, cols * 0.22) * (0.95 + 0.05 * math.sin(ts * 1.5))
        g = clamp(ts / 2.5)
        R *= ease_back(g) if g < 1 else 1.0
        if R < 1:
            return
        rot = ts * 0.25

        def P(r, a):
            return cx + math.cos(a) * r * 2, cy + math.sin(a) * r
        for k in range(26):                                     # fiocchetti che cadono
            r1, r2 = h01(k, 41), h01(k, 42)
            x = r1 * cols + math.sin(ts + k) * 2
            y = (r2 * avail + ts * (2 + 3 * r1)) % avail
            for dx, ch in ((-1, "-"), (0, "*"), (1, "-")):
                setc(cv, int(y), int(x) + dx, ch, (170, 190, 230))
        wave = (ts * 0.6) % 1.0
        for k in range(6):
            a = rot + k * math.pi / 3
            ck = grad(k / 6.0 + ts * 0.1)
            n = int(R * 2)
            for i in range(n + 1):
                r = R * i / n
                x, y = P(r, a)
                c = mix(WHITE, ck, r / R)
                if abs(r / R - wave) < 0.08:
                    c = mix(c, WHITE, 0.8)
                setc(cv, int(round(y)), int(round(x)), "*" if i % 3 == 0 else "+", c)
            for fr, L in ((0.32, 0.30), (0.55, 0.26), (0.78, 0.17)):
                bx, by = P(R * fr, a)
                for s in (-1, 1):
                    ex, ey = P(R * L, a + s * math.pi / 4)
                    self._line(cv, bx, by, bx + ex - cx, by + ey - cy, "+", mix(ck, WHITE, 0.4))
            tx, ty = P(R * 1.05, a)
            setc(cv, int(round(ty)), int(round(tx)), "@", mix(ck, WHITE, 0.5 + 0.5 * self.pulse))
        for k in range(6):
            x0, y0 = P(R * 0.16, rot + k * math.pi / 3)
            x1, y1 = P(R * 0.16, rot + (k + 1) * math.pi / 3)
            self._line(cv, x0, y0, x1, y1, "#", (200, 230, 255))
        self.zone = (2, avail - 3)

    def scene_globe(self, cv, ts, dur):
        """Palla di vetro con la neve: viene scossa e la neve vortica."""
        cols, avail = self.cols, self.avail
        base_h = 4
        Ry = max(4.0, min(avail * 0.30, cols * 0.2))
        Rx = Ry * 2.0
        shake = math.sin(ts * 28) * 2.5 * (1 - ts / 1.6) if ts < 1.6 else 0.0
        cx = cols / 2.0 + shake
        cy = avail - base_h - Ry - 0.5
        ground = cy + Ry * 0.45
        for y in range(int(cy - Ry) - 1, int(cy + Ry) + 2):
            for x in range(int(cx - Rx) - 2, int(cx + Rx) + 3):
                d = math.hypot((x - cx) / Rx, (y - cy) / Ry)
                if d <= 1.0:
                    if y >= ground:
                        setc(cv, y, x, "." if (x * 5 + y) % 7 == 0 else " ", (180, 195, 220), (215, 225, 240))
                    else:
                        col = mix((18, 28, 66), (50, 75, 135), clamp((y - (cy - Ry)) / (2 * Ry)))
                        setc(cv, y, x, " ", WHITE, col)
                elif d <= 1.1:
                    setc(cv, y, x, CH.dot, (190, 220, 255), (40, 55, 90))
        gyi = int(ground)
        tx = int(cx - Rx * 0.3)                                 # alberello
        th = max(3, int(Ry * 0.6))
        for r in range(th):
            for c in range(-r, r + 1):
                on = (c + r + self.beatn) % 4 == 0
                setc(cv, gyi - th + r, tx + c, "o" if on else "^", FW_COLS[(c + r) % 7] if on else (60, 180, 90),
                     (12, 60, 30))
        setc(cv, gyi - th - 1, tx, "*", mix(GOLD, WHITE, self.pulse))
        setc(cv, gyi, tx, "|", (130, 80, 40))
        hx = int(cx + Rx * 0.22)                                # casetta
        for r in range(3):
            for c in range(8):
                setc(cv, gyi - 3 + r, hx + c, " ", WHITE, (150, 45, 40))
        for c in range(-1, 9):
            setc(cv, gyi - 4, hx + c, "=", WHITE, (225, 235, 250))
        for c in (2, 5):
            setc(cv, gyi - 2, hx + c, " ", WHITE, mix((255, 210, 100), WHITE, 0.3 * self.pulse))
        m = clamp(ts / 5.0)                                     # neve: vortice -> caduta lenta
        for k in range(120):
            r1, r2, r3 = h01(k, 21), h01(k, 22), h01(k, 23)
            ang = r1 * 6.283 + ts * 2.5 * (0.5 + r3) * (1 - m * 0.85)
            rad = 0.15 + 0.75 * r2
            xv, yv = cx + math.cos(ang) * rad * Rx, cy + math.sin(ang) * rad * Ry
            fall = (ts * (0.04 + 0.06 * r3) + r2) % 1.0
            xf = cx + (r1 - 0.5) * 1.7 * Rx + math.sin(ts + k) * 1.0
            yf = cy - Ry + fall * 2 * Ry
            x, y = xv + (xf - xv) * m, yv + (yf - yv) * m
            if math.hypot((x - cx) / Rx, (y - cy) / Ry) < 0.93:
                setc(cv, int(round(y)), int(round(x)), "*" if r3 > 0.6 else CH.dot, (245, 248, 255))
        for k in range(14):                                     # riflesso del vetro
            a = math.radians(200 + k * 4)
            setc(cv, int(round(cy + math.sin(a) * Ry * 0.82)), int(round(cx + math.cos(a) * Rx * 0.82)),
                 "'", (235, 245, 255))
        by0 = int(cy + Ry) + 1
        for r in range(base_h):
            w = int(Rx * 0.75) + r * 2
            for x in range(int(cx) - w, int(cx) + w + 1):
                if r == 0:
                    setc(cv, by0 + r, x, "=", GOLD, (120, 85, 20))
                else:
                    setc(cv, by0 + r, x, " ", WHITE, mix((140, 30, 45), (80, 15, 25), r / float(base_h)))
        for txt, yy, col in ((CONFIG["school"].upper(), by0 + 1, GOLD), ("NATALE 2026", by0 + 2, (245, 240, 230))):
            txt = txt[:2 * int(Rx * 0.75)]
            for i, ch in enumerate(txt):
                setc(cv, yy, int(cx) - len(txt) // 2 + i, ch, col)
        self.zone = (1, max(4, int(cy - Ry) - 1))

    def draw_panel(self, cv, t, info, counts):
        cols = self.cols
        y0 = self.rows - self.panel_h
        n_l, N_l, n_b, N_b, n_t, N_t = counts
        phase_i, comment = 0, PHASES[0][3]
        for i, (n, s, d, cmt) in enumerate(PHASES):
            if t >= s:
                phase_i, comment = i + 1, cmt
        sc = info["scene"]
        if t >= END:
            comment = SCENE_COMMENT[sc[0]]
        comment = info.get("comment", comment)
        tot = clamp(t / CONFIG["duration"])
        frame_c, dim, grn, cyn = (60, 120, 80), (110, 115, 120), (110, 220, 130), (110, 200, 235)

        title, right = " thinkinggods.ascii ", " %s - xmas_tree.js " % CONFIG["school"]
        fill = max(0, cols - 4 - len(title) - len(right))
        puts(cv, y0, 0, CH.tl + CH.h, frame_c)
        puts(cv, y0, 2, title, (140, 200, 150))
        puts(cv, y0, 2 + len(title), CH.h * fill, frame_c)
        puts(cv, y0, 2 + len(title) + fill, right, (235, 200, 90))
        puts(cv, y0, cols - 2, CH.h + CH.tr, frame_c)
        for r in (1, 2, 3):
            puts(cv, y0 + r, 0, CH.v, frame_c)
            puts(cv, y0 + r, cols - 1, CH.v, frame_c)

        bw = max(10, min(32, cols - 66))
        filled = int(tot * bw)
        x = 2
        puts(cv, y0 + 1, x, "> render ", grn)
        x += 9
        for k in range(bw):
            if k < filled:
                puts(cv, y0 + 1, x + k, CH.full, mix((70, 200, 110), (255, 215, 80), k / bw))
            else:
                puts(cv, y0 + 1, x + k, CH.empty, (55, 62, 58))
        x += bw
        puts(cv, y0 + 1, x, (" %3d%%  scene %d/%d %-9s %s/%s  frame %06d"
             % (int(tot * 100), sc[1] + 1, sc[2], sc[0], mmss(t), mmss(CONFIG["duration"]), info["frame"]))
             [:max(0, cols - 3 - x)], (235, 200, 90))
        puts(cv, y0 + 2, 2, comment[:cols - 5], (120, 175, 125))
        puts(cv, y0 + 3, 2, ("lights %03d/%03d  baubles %03d/%03d  letters %02d/%02d  lines %02d/%02d  %2.0f fps"
             % (n_l, N_l, n_b, N_b, n_t, N_t, info["cap"][0], info["cap"][1], info["fps"]))[:max(0, cols - 4)], cyn)

        m = info["music"]
        st = m.status + (" [in pausa]" if m.paused else "")
        if m.subs_note:
            st += " | " + m.subs_note
        left = " %s %s - %s " % (CH.note, m.name, st)
        keys = (" q esci  r riavvia  p pausa  m musica  f fuochi  s babbo  n neve "
                + ("[PAUSA ANIM.] " if info["paused"] else ""))
        left = left[:max(0, cols - 4)]
        if len(left) + len(keys) + 4 > cols:
            keys = " q esci  f fuochi  s babbo  n neve "
        if len(left) + len(keys) + 4 > cols:
            left = left[:max(0, cols - len(keys) - 4)]
        if len(left) + len(keys) + 4 > cols:
            keys = ""
        fill = max(0, cols - 2 - len(left) - len(keys))
        puts(cv, y0 + 4, 0, CH.bl, frame_c)
        puts(cv, y0 + 4, 1, left, dim)
        puts(cv, y0 + 4, 1 + len(left), CH.h * fill, frame_c)
        puts(cv, y0 + 4, 1 + len(left) + fill, keys, (150, 160, 140))
        puts(cv, y0 + 4, cols - 1, CH.br, frame_c)


def puts(cv, y, x, s, fg, bg=BLACK):
    if not 0 <= y < len(cv):
        return
    row = cv[y]
    n = len(row)
    for k, ch in enumerate(s):
        xx = x + k
        if 0 <= xx < n:
            row[xx] = (ch, fg, bg)


# --------------------------------------------------------------------------- #
#  Rendering e input
# --------------------------------------------------------------------------- #
def row_str(row):
    out = []
    app = out.append
    fg_, bg_ = PAL.fg, PAL.bg
    cf = cb = None
    for cell in row:
        if cell is BLANK:
            if cb != BLACK:
                app(bg_(BLACK))
                cb = BLACK
            app(" ")
            continue
        ch, fg, bg = cell
        if bg != cb:
            app(bg_(bg))
            cb = bg
        if ch != " " and fg != cf:
            app(fg_(fg))
            cf = fg
        app(ch)
    return "".join(out)


class Keys:
    """Lettura tasti non bloccante (cbreak: Ctrl+C continua a funzionare)."""

    def __init__(self):
        self.fd = None
        self.old = None
        self.win = None
        if os.name == "nt":                                   # Windows: msvcrt
            try:
                import msvcrt
                self.win = msvcrt
            except ImportError:
                pass
            return
        try:
            import termios
            import tty
            if sys.stdin.isatty():
                self.fd = sys.stdin.fileno()
                self.old = termios.tcgetattr(self.fd)
                tty.setcbreak(self.fd)
        except Exception:
            self.fd = None

    def poll(self):
        if self.win is not None:
            res = []
            while self.win.kbhit():
                ch = self.win.getwch()
                if ch in ("\x00", "\xe0"):                    # frecce/tasti funzione: ignora
                    self.win.getwch()
                    continue
                res.append(ch)
            return res
        if self.fd is None:
            return []
        import select
        res = []
        try:
            while select.select([self.fd], [], [], 0)[0]:
                d = os.read(self.fd, 32)
                if not d:
                    break
                res.append(d.decode("utf-8", "ignore"))
        except OSError:
            pass
        return res

    def close(self):
        if self.fd is not None and self.old is not None:
            try:
                import termios
                termios.tcsetattr(self.fd, termios.TCSADRAIN, self.old)
            except Exception:
                pass


ENTER = "\x1b[?1049h\x1b[?25l\x1b[?7l\x1b[0m"
LEAVE = "\x1b[0m\x1b[?7h\x1b[?25h\x1b[?1049l"


def clear_seq():
    return "\x1b[0m" + PAL.bg(BLACK) + "\x1b[2J"


def run(music, holder=None):
    out = sys.stdout
    started = False
    keys = Keys()
    out.write(ENTER + clear_seq())
    out.flush()
    size, world, prev = None, None, None
    clock, last = 0.0, time.perf_counter()
    frame, fps, paused = 0, float(FPS), False
    try:
        while True:
            now = time.perf_counter()
            dt = min(0.1, now - last)
            last = now
            if dt > 0:
                fps = fps * 0.9 + (1.0 / dt) * 0.1
            for k in keys.poll():
                if k in ("q", "Q", "\x1b"):
                    raise KeyboardInterrupt
                if k in ("r", "R"):                     # ricomincia tutto, musica compresa
                    clock = 0.0
                    if started:
                        music.stop()
                        music = music.clone()
                        if holder is not None:
                            holder[0] = music
                        started = False
                    if world is not None:
                        world.fx = []
                elif k in ("p", "P", " "):
                    paused = not paused
                elif k in ("m", "M"):
                    music.toggle_pause()
                elif world is not None and k in ("f", "F", "s", "S", "n", "N"):
                    world.trigger({"f": "fw", "s": "santa", "n": "snow"}[k.lower()], clock)
            sz = shutil.get_terminal_size((100, 36))
            if sz != size:
                size, prev = sz, None
                out.write(clear_seq())
                world = World(sz.columns, sz.lines) if sz.columns >= 50 and sz.lines >= 24 else None
            if world is None:
                out.write("\x1b[1;1H\x1b[38;2;255;200;80mTerminale troppo piccolo: servono almeno "
                          "50x24 (ora %dx%d).\x1b[0m" % (size.columns, size.lines))
                out.flush()
                time.sleep(0.25)
                continue
            if not paused:
                clock += dt
                world.step(dt, clock)
            if not started and clock >= INTRO - 0.05:      # la musica parte al "via"
                music.start()
                started = True
            cv = world.compose(clock, {"frame": frame, "fps": min(fps, FPS), "music": music,
                                       "paused": paused})
            rows = [row_str(r) for r in cv]
            parts = ["\x1b[?2026h"]
            for y, s in enumerate(rows):
                if prev is None or prev[y] != s:
                    parts.append("\x1b[%d;1H%s" % (y + 1, s))
            parts.append(RESET + "\x1b[?2026l")
            prev = rows
            out.write("".join(parts))
            out.flush()
            frame += 1
            left = (1.0 / FPS) - (time.perf_counter() - now)
            if left > 0:
                time.sleep(left)
    except KeyboardInterrupt:
        pass
    finally:
        keys.close()
        music.stop()
        if holder is not None:
            holder[0] = music
        out.write(LEAVE)
        out.write("Buon Natale! Musica fermata, terminale ripristinato.\n")
        out.flush()


def snapshot(sec, cols, rows):
    w = World(cols, rows)
    music = Music(enabled=False)
    for _ in range(40):
        w.step(0.05, sec)
    cv = w.compose(sec, {"frame": int(sec * FPS), "fps": 30.0, "music": music, "paused": False})
    sys.stdout.write("\n".join(row_str(r) + RESET for r in cv) + "\n")


def prepare(url, folder):
    """Scarica PRIMA (a casa) canzone + sottotitoli: poi lo spettacolo va senza internet."""
    exe = shutil.which("yt-dlp") or shutil.which("youtube-dl")
    if not exe:
        print("Serve yt-dlp:  sudo apt install yt-dlp   (oppure: pipx install yt-dlp)")
        return 1
    folder = os.path.abspath(os.path.expanduser(folder))
    os.makedirs(folder, exist_ok=True)
    out = os.path.join(folder, "canzone.%(ext)s")
    print("1/2  scarico l'audio in %s ..." % folder)
    r = subprocess.call([exe, "-f", "bestaudio", "--no-playlist", "--no-part", "--force-overwrites",
                         "-o", out, url])
    try:                                               # titolo per i titoli di coda
        tt = subprocess.run([exe, "--skip-download", "--no-playlist", "--no-warnings", "--print", "title", url],
                            capture_output=True, text=True, timeout=60).stdout.strip()
        if tt:
            with open(os.path.join(folder, "canzone.titolo.txt"), "w", encoding="utf-8") as f:
                f.write(tt.splitlines()[0] + "\n")
    except (OSError, subprocess.SubprocessError):
        pass
    print("2/2  scarico i sottotitoli (le parole a tempo) ...")
    subprocess.call([exe, "--skip-download", "--write-subs", "--write-auto-subs",
                     "--sub-langs", "en.*,en,it.*,it", "--sub-format", "vtt", "--no-playlist",
                     "-o", out, url])
    files = os.listdir(folder)
    audio = [f for f in files if f.startswith("canzone.") and not f.endswith((".vtt", ".txt", ".part", ".lrc"))]
    vtts = [f for f in files if f.startswith("canzone.") and f.endswith(".vtt") and f != "canzone.vtt"]
    order = ["en", "en-US", "en-GB", "en-orig", "it"]

    def rank(f):
        lang = f[len("canzone."):-len(".vtt")]
        return order.index(lang) if lang in order else (5 if lang.startswith("en") else 6)
    best = None
    for f in sorted(vtts, key=rank):
        if len(parse_vtt(os.path.join(folder, f))) >= 3:
            best = f
            break
    if best:
        shutil.copyfile(os.path.join(folder, best), os.path.join(folder, "canzone.vtt"))
    if r != 0 or not audio:
        print("\nDownload dell'audio non riuscito. Aggiorna yt-dlp e riprova:")
        print("  sudo wget -O /usr/local/bin/yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp")
        print("  sudo chmod a+rx /usr/local/bin/yt-dlp")
        return 1
    song = os.path.join(folder, audio[0])
    print("\nFatto!  audio: %s" % song)
    print("        parole: %s" % (os.path.join(folder, "canzone.vtt") if best else "nessun sottotitolo trovato"))
    print("\nPer lo spettacolo (anche senza internet):")
    py = "python" if os.name == "nt" else "python3"
    print('  %s "%s" --schermo-intero "%s"' % (py, os.path.abspath(__file__), song))
    return 0


def fullscreen(argv):
    """Riapre lo spettacolo in un terminale a schermo intero, caratteri grandi."""
    me = [sys.executable, os.path.abspath(__file__)] + [a for a in argv[1:] if a != "--schermo-intero"]
    opts = [("wt", ["wt", "--fullscreen", "new-tab"] + me),               # Windows Terminal
            ("gnome-terminal", ["gnome-terminal", "--full-screen", "--zoom=1.3", "--"] + me),
            ("konsole", ["konsole", "--fullscreen", "-e"] + me),
            ("xfce4-terminal", ["xfce4-terminal", "--fullscreen", "-x"] + me),
            ("kitty", ["kitty", "--start-as=fullscreen"] + me),
            ("xterm", ["xterm", "-fullscreen", "-fa", "Monospace", "-fs", "15", "-bg", "black", "-e"] + me)]
    for exe, cmd in opts:
        if shutil.which(exe):
            if exe == "wt" and os.name != "nt":
                continue
            subprocess.Popen(cmd, start_new_session=(os.name != "nt"), stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            print("Aperto in %s a schermo intero. (Esci con q; F11 per uscire dal fullscreen; "
                  "Ctrl + / Ctrl - per ingrandire)" % exe)
            return 0
    return None


def main(argv):
    global CH, PAL
    custom, sound, snap, subs_on = None, True, None, True
    t_from = t_to = None
    cols_rows = (100, 40)
    uni = "utf" in (getattr(sys.stdout, "encoding", "") or "").lower()
    truecolor = os.environ.get("TERM") != "linux"
    for a in argv[1:]:
        if a in ("-h", "--help"):
            print(__doc__)
            return 0
        if a.startswith("--synth="):               # uso interno: genera il .wav e termina
            write_wav(a.split("=", 1)[1])
            return 0
        if a == "--prepara":
            rest = [x for x in argv[argv.index(a) + 1:] if not x.startswith("--")]
            if not rest:
                print('Uso: python3 xmas_tree.py --prepara "URL" [cartella]   (default ~/natale)')
                return 2
            return prepare(rest[0], rest[1] if len(rest) > 1 else "~/natale")
        if a == "--schermo-intero" and sys.stdout.isatty() and not os.environ.get("XMAS_FS"):
            os.environ["XMAS_FS"] = "1"
            r = fullscreen(argv)
            if r is not None:
                return r
        if a == "--audio-test":
            return audio_test(next((x for x in argv[1:] if not x.startswith("--")), None))
        if a.startswith("--from="):
            t_from = parse_time(a.split("=", 1)[1])
        elif a.startswith("--to="):
            t_to = parse_time(a.split("=", 1)[1])
        elif a in ("--no-sound", "--mute"):
            sound = False
        elif a == "--schermo-intero":
            pass
        elif a.startswith("--scuola="):
            CONFIG["school"] = a.split("=", 1)[1].strip() or CONFIG["school"]
        elif a.startswith("--crediti="):
            CONFIG["credits"] = a.split("=", 1)[1]
        elif a.startswith("--titolo-musica="):
            CONFIG["music_credit"] = a.split("=", 1)[1]
        elif a == "--senza-intro":
            globals()["INTRO"] = 0.0
        elif a == "--no-subs":
            subs_on = False
        elif a == "--ascii":
            uni = False
        elif a == "--256":
            truecolor = False
        elif a.startswith("--lyrics="):
            CONFIG["lyrics"] = os.path.expanduser(a.split("=", 1)[1])
        elif a.startswith("--lyrics-offset="):
            CONFIG["offset"] = float(a.split("=", 1)[1])
        elif a.startswith("--duration="):
            CONFIG["duration"] = max(30.0, parse_time(a.split("=", 1)[1]))
        elif a.startswith("--snapshot="):          # debug: stampa un solo fotogramma
            snap = float(a.split("=", 1)[1])
        elif a.startswith("--size="):
            cols_rows = tuple(int(v) for v in a.split("=", 1)[1].split("x"))
        else:
            custom = a
    CH = Charset(uni)
    PAL = Palette(truecolor)
    if CONFIG["lyrics"] and not os.path.isfile(CONFIG["lyrics"]):
        print("File dei testi non trovato: %s" % CONFIG["lyrics"], file=sys.stderr)
        return 2
    if custom and not is_url(custom) and not os.path.isfile(custom):
        print("File audio non trovato: %s" % custom, file=sys.stderr)
        return 2
    if custom and not is_url(custom) and not CONFIG["lyrics"]:   # parole accanto alla canzone
        stem = os.path.splitext(custom)[0]
        for cand in (stem + ".lrc", stem + ".vtt"):
            if os.path.isfile(cand):
                CONFIG["lyrics"] = cand
                break
    if snap is not None:
        snapshot(snap, *cols_rows)
        return 0
    if not sys.stdout.isatty():
        print("Serve un terminale interattivo (stdout non e' un TTY).", file=sys.stderr)
        return 1
    if os.name == "nt":
        os.system("")
    music = Music(custom, sound, t_from, t_to)
    music.subs_on = subs_on and not CONFIG["lyrics"]
    holder = [music]
    atexit.register(lambda: holder[0].stop())
    for sig in (getattr(signal, "SIGTERM", None), getattr(signal, "SIGHUP", None)):
        if sig is not None:
            signal.signal(sig, lambda *_: sys.exit(0))
    if music.enabled:
        music.prefetch()
    run(music, holder)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
