#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
xmas_tree.py - Albero di Natale ASCII animato (truecolor ANSI) con musica sintetizzata.

Uso:
    python3 xmas_tree.py                  # musica natalizia sintetizzata in Python
    python3 xmas_tree.py canzone.mp3      # usa un tuo file audio (mp3/wav/...)
    python3 xmas_tree.py --no-sound       # senza audio
    Ctrl+C                                # esce (ferma musica, ripristina il terminale)

Solo libreria standard. Terminale consigliato: almeno 80x34, con supporto truecolor.
Musica: "Jingle Bells" + "We Wish You a Merry Christmas" (brani di pubblico dominio),
sintetizzati in memoria con wave/struct/math e riprodotti in loop col player di sistema
(afplay / paplay / aplay / pw-play / ffplay / mpv / winsound).
"""
import atexit
import math
import os
import random
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import threading
import time
import wave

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

ENTER = "\x1b[?1049h\x1b[?25l\x1b[?7l\x1b[0m\x1b[48;2;0;0;0m\x1b[2J"
LEAVE = "\x1b[0m\x1b[?7h\x1b[?25h\x1b[?1049l"
CLEAR = "\x1b[0m\x1b[48;2;0;0;0m\x1b[2J"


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
    """easeOutBounce 0..1"""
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


# --------------------------------------------------------------------------- #
#  Sintesi audio (wave + struct + math)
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
    rel = int((0.07 if kind == "lead" else 0.04) * SR)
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
                env = 0.62 + 0.38 * exp(-t * 2.6)
            elif kind == "bass":
                env = 0.55 + 0.45 * exp(-t * 3.0)
            else:  # stab
                env = exp(-t * 6.0)
            if i < atk:
                env *= i / atk
            env_end = env
        else:
            env = env_end * (1.0 - (i - n) / rel)
        p = w * i
        if kind == "lead":      # timbro caldo + scintilla "glockenspiel"
            s = (sin(p) + 0.42 * sin(2 * p) + 0.20 * sin(3 * p) + 0.08 * sin(5 * p)
                 + 0.30 * sin(4 * p) * exp(-t * 11))
            amp = 0.30
        elif kind == "bass":
            s = sin(p) + 0.35 * sin(2 * p)
            amp = 0.42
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


def _add(buf, start_s, samples, amp=1.0):
    s = int(start_s * SR)
    e = min(len(buf), s + len(samples))
    if e <= s:
        return
    seg = samples[: e - s]
    buf[s:e] = [a + b * amp for a, b in zip(buf[s:e], seg)]


def _piece(buf, cache, t0, mel, chords, bpb, spb, pickup=0.0):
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
            _add(buf, t, note("lead", name, beats * spb * 0.94))
        t += beats * spb
    end = t
    ct = t0 + pickup * spb
    for ch in chords.split():
        root, fifth, tones = CHORDS[ch]
        for beat in range(bpb):
            tt = ct + beat * spb
            if beat == 0:
                _add(buf, tt, note("bass", root, spb * (1.8 if bpb == 4 else 1.4)))
            elif bpb == 4 and beat == 2:
                _add(buf, tt, note("bass", fifth, spb * 0.9))
            else:
                for tn in tones:
                    _add(buf, tt, note("stab", tn, spb * 0.55))
        ct += bpb * spb
    return end


def write_wav(path):
    """Sintetizza i brani e scrive un .wav mono 16 bit a 22.05 kHz."""
    buf = [0.0] * int(62 * SR)
    cache = {}
    t = 0.2
    t = _piece(buf, cache, t, JINGLE_BELLS, JINGLE_CHORDS, 4, 0.36)
    t += 0.15
    t = _piece(buf, cache, t, WISH, WISH_CHORDS, 3, 0.44, pickup=1.0)
    t = _piece(buf, cache, t + 0.0, WISH, WISH_CHORDS, 3, 0.44, pickup=1.0)
    total = int((t + 1.4) * SR)
    buf = buf[:total]
    # eco/riverbero leggero
    for delay, g in ((int(0.17 * SR), 0.26), (int(0.31 * SR), 0.14)):
        buf = [a + g * b for a, b in zip(buf, [0.0] * delay + buf)]
    peak = max(max(buf), -min(buf), 1e-6)
    k = 0.85 / peak
    ints = [int(32767 * math.tanh(x * k * 1.15)) for x in buf]
    with wave.open(path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        step = 20000
        for i in range(0, len(ints), step):
            chunk = ints[i:i + step]
            wf.writeframes(struct.pack("<%dh" % len(chunk), *chunk))


def player_candidates(path):
    wav = path.lower().endswith((".wav", ".wave"))
    c = []
    if sys.platform == "darwin":
        c.append(["afplay", path])
    if wav:
        c += [["paplay", path], ["aplay", "-q", path], ["pw-play", path]]
    c += [["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet", path],
          ["mpv", "--no-video", "--really-quiet", path],
          ["mpg123", "-q", path],
          ["cvlc", "--play-and-exit", "-q", path],
          ["play", "-q", path]]
    return [x for x in c if shutil.which(x[0])]


class Music:
    def __init__(self, custom=None, enabled=True):
        self.custom, self.enabled = custom, enabled
        self.status = "audio: off" if not enabled else "audio: synth..."
        self.stop_ev = threading.Event()
        self.proc = None
        self.tmp = None
        self.win = False
        self.th = None
        self.name = "Jingle Bells + We Wish You a Merry Christmas"
        if custom:
            self.name = os.path.basename(custom)

    def start(self):
        if self.enabled:
            self.th = threading.Thread(target=self._run, daemon=True)
            self.th.start()

    def _loop(self, cmd):
        first = True
        while not self.stop_ev.is_set():
            t0 = time.time()
            try:
                self.proc = subprocess.Popen(
                    cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=(os.name != "nt"))
            except OSError:
                return False
            self.status = "audio: %s (loop)" % cmd[0]
            while self.proc.poll() is None and not self.stop_ev.is_set():
                time.sleep(0.1)
            if self.stop_ev.is_set():
                return True
            if time.time() - t0 < 1.0:
                if first:
                    return False
                time.sleep(0.5)
            first = False
        return True

    def _run(self):
        try:
            path = self.custom
            if path is None:
                self.status = "audio: synthesizing carols..."
                fd, self.tmp = tempfile.mkstemp(prefix="xmas_", suffix=".wav")
                os.close(fd)
                write_wav(self.tmp)
                path = self.tmp
            if self.stop_ev.is_set():
                return
            if os.name == "nt" and path.lower().endswith(".wav"):
                import winsound
                winsound.PlaySound(path, winsound.SND_FILENAME | winsound.SND_ASYNC
                                   | winsound.SND_LOOP)
                self.win = True
                self.status = "audio: winsound (loop)"
                self.stop_ev.wait()
                return
            cands = player_candidates(path)
            if not cands:
                self.status = "audio: nessun player trovato (afplay/paplay/aplay/ffplay)"
                return
            for cmd in cands:
                if self._loop(cmd) and self.stop_ev.is_set():
                    return
            if not self.stop_ev.is_set():
                self.status = "audio: riproduzione fallita"
        except Exception as e:  # mai rompere l'animazione per l'audio
            self.status = "audio: errore (%s)" % type(e).__name__
        finally:
            if self.stop_ev.is_set():
                self._cleanup()

    def _cleanup(self):
        if self.tmp and os.path.exists(self.tmp):
            try:
                os.remove(self.tmp)
            except OSError:
                pass

    def stop(self):
        self.stop_ev.set()
        if self.win:
            try:
                import winsound
                winsound.PlaySound(None, winsound.SND_PURGE)
            except Exception:
                pass
        p = self.proc
        if p is not None and p.poll() is None:
            try:
                p.terminate()
                p.wait(1.0)
            except Exception:
                try:
                    p.kill()
                except Exception:
                    pass
        if self.th is not None and self.th is not threading.current_thread():
            self.th.join(2.5)
        self._cleanup()


# --------------------------------------------------------------------------- #
#  Timeline
# --------------------------------------------------------------------------- #
PHASES = [
    ("star", 0.0, 1.8, "// star: a golden star on top of the tree"),
    ("cone", 1.8, 5.2, "// inner cone so nothing shows through the branches"),
    ("trunk", 7.0, 1.2, "// trunk: dark bark texture"),
    ("garland", 8.2, 3.6, "// tinsel garland: a gold spiral drooping in swags between hanging points"),
    ("baubles", 11.8, 3.2, "// baubles: mostly red, some gold and silver"),
    ("lights", 15.0, 3.2, "// fairy lights on the branch tips"),
    ("presents", 18.2, 3.0, "// presents: boxes with a crossed ribbon, dropped around the base"),
    ("text", 21.2, 3.2, "// greeting: * MERRY CHRISTMAS 2026 *"),
]
PH = {n: (s, d) for n, s, d, _ in PHASES}
END = 24.4
GREETING = "* MERRY CHRISTMAS 2026 *"


def prog(t, name):
    s, d = PH[name]
    return clamp((t - s) / d)


# --------------------------------------------------------------------------- #
#  Mondo: geometria dell'albero + neve/stelle
# --------------------------------------------------------------------------- #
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
                if vert and horiz:
                    ch = "+"
                elif vert:
                    ch = "#"
                else:
                    ch = "="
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
        T = max(8, min(30, avail - 10))
        maxw = max(5, min(int(T * 0.85) + 2, (cols - 4) // 2))
        self.T, self.maxw = T, maxw
        self.top = max(0, (avail - (T + 10)) // 2)
        cx = cols // 2
        self.cx = cx
        self.star_y = self.top
        self.tree_y = self.top + 3
        self.trunk_y = self.tree_y + T
        self.base_y = self.trunk_y + 4
        self.text_y = self.trunk_y + 6

        # --- larghezze per riga: chioma a tre piani ---------------------------------
        ntier = 3 if T >= 16 else 2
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

        # --- fogliame (inclusi nucleo interno pieno) ---------------------------------
        self.leaves = []
        for i in range(T):
            y = self.tree_y + i
            row = []
            for x in range(cx - hw[i], cx + hw[i] + 1):
                de = hw[i] - abs(x - cx)
                light = 1.0 + 0.18 * (cx - x) / maxw
                if de == 0:
                    ch = rng.choice("*+*:+.*")
                    rgb = (rng.randint(50, 110), rng.randint(190, 235), rng.randint(60, 100))
                elif de == 1:
                    ch = rng.choice("+*=:%+")
                    rgb = (rng.randint(20, 60), rng.randint(140, 185), rng.randint(35, 70))
                else:
                    ch = rng.choice("#@%=#%@+=")
                    g = rng.randint(70, 125)
                    rgb = (rng.randint(0, 25), g, rng.randint(15, 40))
                rgb = scale(rgb, light)
                row.append((y, x, ch, rgb, de, abs(x - cx)))
            self.leaves.append(row)

        # --- tronco ---------------------------------------------------------------
        self.trunk = []
        browns = [(139, 90, 43), (101, 67, 33), (80, 50, 25), (160, 110, 60)]
        for r in range(3):
            half = 2 if r < 2 else 3
            for x in range(cx - half, cx + half + 1):
                if r == 2 and abs(x - cx) == 3:
                    ch = "/" if x < cx else "\\"
                else:
                    ch = rng.choice("|#%|:|=")
                col = rng.choice(browns)
                if x < cx:
                    col = scale(col, 1.15)
                self.trunk.append((r, self.trunk_y + r, x, ch, col))

        # --- ghirlanda a spirale con festoni ---------------------------------------------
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
            if (y, x) in hangs:
                ch = "*"
            elif idx % 7 == 6:
                ch = "*"
            elif dy == 0:
                ch = "=" if idx % 3 else "~"
            elif dx == 0:
                ch = "|"
            else:
                ch = "\\" if (dx > 0) == (dy > 0) else "/"
            self.garland.append((y, x, ch, (y, x) in hangs))
        gset = set(pts)

        # --- palline ------------------------------------------------------------------
        cand = [c for row in self.leaves[2:] for c in row if c[4] >= 2 and (c[0], c[1]) not in gset]
        rng.shuffle(cand)
        target = int(T * 1.7)
        chosen = []
        for c in cand:
            if len(chosen) >= target:
                break
            if all(not (abs(c[0] - d[0]) <= 1 and abs(c[1] - d[1]) < 4) for d in chosen):
                chosen.append(c)
        chosen.sort(key=lambda c: (c[0], c[1]))
        self.baubles = []
        for c in chosen:
            r = rng.random()
            col = (225, 25, 45) if r < 0.66 else ((255, 200, 50) if r < 0.83 else (205, 215, 230))
            self.baubles.append((c[0], c[1], col, rng.random() * 6.28))
        bset = {(b[0], b[1]) for b in self.baubles}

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
        tips = sorted(t for t in tips if t not in bset)
        self.lights = [(y, x, lcols[n % len(lcols)], rng.random() * 6.28, "*o"[n % 2])
                       for n, (y, x) in enumerate(tips)]

        # --- stella --------------------------------------------------------------------
        star = [" \\|/ ", "-=*=-", " /|\\ "]
        cells = []
        for r, line in enumerate(star):
            for c, ch in enumerate(line):
                if ch != " ":
                    cells.append((math.hypot((c - 2) / 2.0, r - 1), self.star_y + r, cx - 2 + c, ch))
        cells.sort()
        self.star = [(y, x, ch) for _, y, x, ch in cells]

        # --- regali ----------------------------------------------------------------------
        self.present_l = make_present(cx - 15, self.base_y, 12, 4, (200, 25, 40), (255, 205, 50))
        self.present_r = make_present(cx + 4, self.base_y, 10, 3, (45, 115, 235), (255, 95, 95))

        # --- scritta -----------------------------------------------------------------------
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

        # --- neve e stelle di sfondo -------------------------------------------------------------
        sh = max(1, avail)
        self.snow = []
        for _ in range(max(30, cols * sh // 32)):
            layer = rng.choice((0, 0, 1, 1, 2))
            self.snow.append([rng.random() * cols, rng.random() * sh,
                              (1.6, 3.2, 5.5)[layer] * rng.uniform(0.8, 1.3), layer,
                              rng.random() * 6.28])
        self.stars = [(rng.randrange(cols), rng.randrange(max(1, int(sh * 0.75))),
                       rng.choice(".+*."), rng.random() * 6.28, rng.uniform(0.8, 2.2))
                      for _ in range(max(10, cols * sh // 110))]

        self.n_letters = len(self.text)

    # ---------------------------------------------------------------------- #
    def step(self, dt):
        h = max(1, self.avail)
        for p in self.snow:
            p[1] += p[2] * dt
            if p[1] >= h:
                p[1] -= h
                p[0] = random.random() * self.cols

    def compose(self, t, info):
        cols, rows, T, cx = self.cols, self.rows, self.T, self.cx
        cv = [[BLANK] * cols for _ in range(rows)]
        sin = math.sin

        # stelle e neve (sotto a tutto: l'albero le copre)
        for x, y, ch, ph, sp in self.stars:
            b = 0.5 + 0.5 * sin(t * sp + ph)
            if b > 0.35:
                v = int(80 + 175 * b)
                cv[y][x] = (ch, (v, v, min(255, v + 15)), BLACK)
        snow_cols = ((95, 100, 115), (165, 170, 185), (245, 248, 255))
        snow_chr = (".", ".", "*")
        h = self.avail
        for x, y, sp, layer, ph in self.snow:
            xx = int(x + sin(t * 0.7 + ph) * (0.6 + layer * 0.9)) % cols
            yy = int(y)
            if 0 <= yy < h:
                cv[yy][xx] = (snow_chr[layer], snow_cols[layer], BLACK)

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

        # tronco
        pt = prog(t, "trunk")
        if pt > 0:
            lim = pt * 3
            for r, y, x, ch, col in self.trunk:
                if r < lim:
                    cv[y][x] = (ch, col, scale(col, 0.3))

        # ghirlanda
        pg = prog(t, "garland")
        n_g = int(math.ceil(pg * len(self.garland)))
        for idx in range(n_g):
            y, x, ch, hang = self.garland[idx]
            wave_ = 0.5 + 0.5 * sin(t * 6 - idx * 0.45)
            col = mix((255, 200, 50), (255, 252, 215), wave_ * 0.8)
            if hang:
                col = WHITE
            if pg < 1 and idx >= n_g - 3:
                col = WHITE
            cv[y][x] = (ch, col, (70, 48, 6))

        # palline
        pb = prog(t, "baubles")
        n_b = int(math.ceil(pb * len(self.baubles)))
        for idx in range(n_b):
            y, x, col, ph = self.baubles[idx]
            k = 0.85 + 0.15 * sin(t * 2 + ph)
            c = mix(col, WHITE, 0.6) if (pb < 1 and idx == n_b - 1) else scale(col, k)
            cv[y][x] = ("O", c, scale(col, 0.32))

        # lucine
        pl = prog(t, "lights")
        n_l = int(math.ceil(pl * len(self.lights)))
        for idx in range(n_l):
            y, x, col, ph, ch = self.lights[idx]
            if pl < 1 and idx >= n_l - 2:
                c = WHITE
            else:
                c = scale(col, 0.40 + 0.60 * (0.5 + 0.5 * sin(t * 3.2 + ph)))
            cv[y][x] = (ch, c, scale(col, 0.18))

        # regali (cadono con rimbalzo)
        pp = prog(t, "presents")
        for cells, u in ((self.present_l, clamp(pp / 0.6)),
                         (self.present_r, clamp((pp - 0.35) / 0.65))):
            if u <= 0:
                continue
            off = -int(round((1 - bounce(u)) * 12))
            for y, x, ch, fg, bg in cells:
                yy = y + off
                if 0 <= yy < rows and 0 <= x < cols:
                    cv[yy][x] = (ch, fg, bg)

        # scritta
        px = prog(t, "text")
        n_t = int(math.ceil(px * len(self.text)))
        for idx in range(n_t):
            y, x, ch, col = self.text[idx]
            if px >= 1:
                col = mix(col, WHITE, 0.35 * max(0.0, sin(t * 4 - idx * 0.5)))
            cv[y][x] = (ch, col, BLACK)
        if 0 < px < 1 and n_t < len(self.text):
            y, x, _, _ = self.text[n_t]
            cv[y][x] = ("_", WHITE, BLACK)

        # stella
        ps = prog(t, "star")
        n_s = int(math.ceil(ps * len(self.star)))
        pulse = 0.5 + 0.5 * sin(t * 4)
        for idx in range(n_s):
            y, x, ch = self.star[idx]
            col = mix(GOLD, WHITE, 0.25 + 0.6 * pulse) if ch == "*" else mix((255, 190, 30), GOLD, pulse)
            cv[y][x] = (ch, col, BLACK)

        counts = (n_l, len(self.lights), n_b, len(self.baubles), n_t, self.n_letters)
        self.draw_panel(cv, t, info, counts)
        return cv

    def draw_panel(self, cv, t, info, counts):
        cols = self.cols
        y0 = self.rows - self.panel_h
        n_l, N_l, n_b, N_b, n_t, N_t = counts
        phase_i, comment = 0, PHASES[0][3]
        for i, (n, s, d, cmt) in enumerate(PHASES):
            if t >= s:
                phase_i, comment = i + 1, cmt
        done = t >= END
        if done:
            comment = "// done. merry christmas 2026 :)   (Ctrl+C to quit)"
        tot = clamp(t / END)
        bw = max(10, min(30, cols - 62))
        filled = int(tot * bw)
        bar = "[" + "#" * filled + "-" * (bw - filled) + "]"
        dim, grn, cyn = (90, 100, 95), (110, 220, 130), (110, 200, 235)
        puts(cv, y0, 0, ("+-- thinkinggods.ascii " + "-" * cols)[:cols], (60, 120, 80))
        puts(cv, y0 + 1, 1, "> xmas_tree.js ", grn)
        puts(cv, y0 + 1, 16, "%s %3d%%  phase %d/%d  t=%5.1fs  frame %06d"
             % (bar, int(tot * 100), min(phase_i, len(PHASES)), len(PHASES), t, info["frame"]),
             (235, 200, 90))
        puts(cv, y0 + 2, 3, comment[:cols - 4], (120, 170, 120))
        puts(cv, y0 + 3, 1, "lights %03d/%03d | baubles %03d/%03d | letters %02d/%02d | %2.0f fps"
             % (n_l, N_l, n_b, N_b, n_t, N_t, info["fps"]), cyn)
        puts(cv, y0 + 4, 1, ("~ %s | %s" % (info["music"].name, info["music"].status))[:cols - 2], dim)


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
#  Rendering
# --------------------------------------------------------------------------- #
def row_str(row):
    out = []
    app = out.append
    cf = cb = None
    for cell in row:
        if cell is BLANK:
            if cb != BLACK:
                app("\x1b[48;2;0;0;0m")
                cb = BLACK
            app(" ")
            continue
        ch, fg, bg = cell
        if bg != cb:
            app("\x1b[48;2;%d;%d;%dm" % bg)
            cb = bg
        if ch != " " and fg != cf:
            app("\x1b[38;2;%d;%d;%dm" % fg)
            cf = fg
        app(ch)
    return "".join(out)


def run(music):
    out = sys.stdout
    out.write(ENTER)
    out.flush()
    size, world, prev = None, None, None
    t0 = last = time.perf_counter()
    frame, fps = 0, float(FPS)
    try:
        while True:
            now = time.perf_counter()
            dt = min(0.1, now - last)
            last = now
            if dt > 0:
                fps = fps * 0.9 + (1.0 / dt) * 0.1
            sz = shutil.get_terminal_size((100, 36))
            if sz != size:
                size = sz
                prev = None
                out.write(CLEAR)
                world = World(sz.columns, sz.lines) if sz.columns >= 50 and sz.lines >= 24 else None
            if world is None:
                out.write("\x1b[1;1H\x1b[38;2;255;200;80mTerminale troppo piccolo: servono almeno 50x24 "
                          "(ora %dx%d).\x1b[0m" % (size.columns, size.lines))
                out.flush()
                time.sleep(0.25)
                continue
            world.step(dt)
            cv = world.compose(now - t0, {"frame": frame, "fps": min(fps, FPS), "music": music})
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
        music.stop()
        out.write(LEAVE)
        out.write("Buon Natale! Musica fermata, terminale ripristinato.\n")
        out.flush()


def snapshot(sec, cols, rows):
    w = World(cols, rows)
    music = Music(enabled=False)
    for _ in range(40):
        w.step(0.05)
    cv = w.compose(sec, {"frame": int(sec * FPS), "fps": 30.0, "music": music})
    sys.stdout.write("\n".join(row_str(r) + RESET for r in cv) + "\n")


def main(argv):
    custom, sound, snap = None, True, None
    cols_rows = (100, 40)
    for a in argv[1:]:
        if a in ("-h", "--help"):
            print(__doc__)
            return 0
        if a == "--no-sound":
            sound = False
        elif a.startswith("--snapshot="):          # debug: stampa un solo fotogramma
            snap = float(a.split("=", 1)[1])
        elif a.startswith("--size="):
            cols_rows = tuple(int(v) for v in a.split("=", 1)[1].split("x"))
        else:
            custom = a
    if custom and not os.path.isfile(custom):
        print("File audio non trovato: %s" % custom, file=sys.stderr)
        return 2
    if snap is not None:
        snapshot(snap, *cols_rows)
        return 0
    if not sys.stdout.isatty():
        print("Serve un terminale interattivo (stdout non e' un TTY).", file=sys.stderr)
        return 1
    if os.name == "nt":
        os.system("")  # abilita le sequenze ANSI su Windows 10+
    music = Music(custom, sound)
    atexit.register(music.stop)
    for sig in (getattr(signal, "SIGTERM", None), getattr(signal, "SIGHUP", None)):
        if sig is not None:
            signal.signal(sig, lambda *_: sys.exit(0))
    music.start()
    run(music)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
