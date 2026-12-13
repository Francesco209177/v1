#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
xmas_tree.py - Albero di Natale ASCII animato, truecolor ANSI, con musica sintetizzata.

Uso:
    python3 xmas_tree.py                 # musica natalizia sintetizzata in Python
    python3 xmas_tree.py canzone.mp3     # usa un tuo file audio (mp3/ogg/wav/...)
    python3 xmas_tree.py "https://youtu.be/ID"   # streaming online (richiede mpv + yt-dlp)
    python3 xmas_tree.py "URL" --from=1:05 --to=1:40   # in loop solo quel tratto (mpv/ffplay)
    python3 xmas_tree.py --no-sound      # solo animazione
    python3 xmas_tree.py --ascii         # solo caratteri ASCII (font/terminali spartani)
    python3 xmas_tree.py --256           # palette a 256 colori (console Linux, vecchi terminali)

Tasti:   q / Esc / Ctrl+C = esci   r = ricomincia la costruzione
         p = pausa animazione      m = pausa/riprendi musica

Solo libreria standard. Consigliato: terminale truecolor (kitty, alacritty, foot, wezterm,
gnome-terminal, konsole...) almeno 80x34, font monospace con box-drawing.

Musica: "Jingle Bells", "We Wish You a Merry Christmas" e "Silent Night" (brani di pubblico
dominio), sintetizzati in stereo con wave/struct/math in un processo separato e riprodotti
in loop dal player di sistema (paplay / pw-play / aplay / ffplay / mpv / afplay / winsound).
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
    c += [["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet", path],
          ["mpv", "--no-video", "--really-quiet", path],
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
        self.name = ("stream online (mpv)" if is_url(custom) else os.path.basename(custom)) if custom \
            else "Jingle Bells / We Wish You / Silent Night"

    def start(self):
        if self.enabled:
            self.th = threading.Thread(target=self._run, daemon=True)
            self.th.start()

    def toggle_pause(self):
        p = self.proc
        if p is None or p.poll() is not None or os.name == "nt":
            return
        try:
            os.kill(p.pid, signal.SIGCONT if self.paused else signal.SIGSTOP)
            self.paused = not self.paused
        except OSError:
            pass

    def _loop(self, cmd):
        first, fails = True, 0
        url = is_url(cmd[-1])
        while not self.stop_ev.is_set():
            t0 = time.time()
            try:
                self.proc = subprocess.Popen(
                    cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                    stderr=subprocess.PIPE if url else subprocess.DEVNULL,
                    start_new_session=(os.name != "nt"))
            except OSError:
                return False
            self.status = ("connessione a %s..." if url else "%s (loop)") % cmd[0]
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

    def compose(self, t, info):
        cols, rows, T, cx = self.cols, self.rows, self.T, self.cx
        cv = [[BLANK] * cols for _ in range(rows)]
        sin = math.sin

        # cielo: stelle, neve, stella cadente
        for x, y, ch, ph, sp in self.stars:
            b = 0.5 + 0.5 * sin(t * sp + ph)
            if b > 0.35:
                v = int(80 + 175 * b)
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
            for y, x, ch, fg, bg in cells:
                yy = y + off
                if 0 <= yy < rows and 0 <= x < cols:
                    cv[yy][x] = (ch, fg, bg)

        # scritta
        px = prog(t, "text")
        n_t = n_on(px, len(self.text))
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
        if t >= END:
            comment = "// done. merry christmas 2026 :)"
        tot = clamp(t / END)
        frame_c, dim, grn, cyn = (60, 120, 80), (110, 115, 120), (110, 220, 130), (110, 200, 235)

        title, right = " thinkinggods.ascii ", " xmas_tree.js "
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
        puts(cv, y0 + 1, x, " %3d%%  phase %d/%d  t=%5.1fs  frame %06d"
             % (int(tot * 100), min(phase_i, len(PHASES)), len(PHASES), t, info["frame"]), (235, 200, 90))
        puts(cv, y0 + 2, 2, comment[:cols - 5], (120, 175, 125))
        puts(cv, y0 + 3, 2, "lights %03d/%03d   baubles %03d/%03d   letters %02d/%02d   %2.0f fps"
             % (n_l, N_l, n_b, N_b, n_t, N_t, info["fps"]), cyn)

        m = info["music"]
        st = m.status + (" [in pausa]" if m.paused else "")
        left = " %s %s - %s " % (CH.note, m.name, st)
        keys = " q esci  r riavvia  p pausa  m musica " + ("[PAUSA ANIM.] " if info["paused"] else "")
        left = left[:max(0, cols - 4)]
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


def run(music):
    out = sys.stdout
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
                if k in ("r", "R"):
                    clock = 0.0
                elif k in ("p", "P", " "):
                    paused = not paused
                elif k in ("m", "M"):
                    music.toggle_pause()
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


def main(argv):
    global CH, PAL
    custom, sound, snap = None, True, None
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
        if a == "--audio-test":
            return audio_test(next((x for x in argv[1:] if not x.startswith("--")), None))
        if a.startswith("--from="):
            t_from = parse_time(a.split("=", 1)[1])
        elif a.startswith("--to="):
            t_to = parse_time(a.split("=", 1)[1])
        elif a in ("--no-sound", "--mute"):
            sound = False
        elif a == "--ascii":
            uni = False
        elif a == "--256":
            truecolor = False
        elif a.startswith("--snapshot="):          # debug: stampa un solo fotogramma
            snap = float(a.split("=", 1)[1])
        elif a.startswith("--size="):
            cols_rows = tuple(int(v) for v in a.split("=", 1)[1].split("x"))
        else:
            custom = a
    CH = Charset(uni)
    PAL = Palette(truecolor)
    if custom and not is_url(custom) and not os.path.isfile(custom):
        print("File audio non trovato: %s" % custom, file=sys.stderr)
        return 2
    if snap is not None:
        snapshot(snap, *cols_rows)
        return 0
    if not sys.stdout.isatty():
        print("Serve un terminale interattivo (stdout non e' un TTY).", file=sys.stderr)
        return 1
    if os.name == "nt":
        os.system("")
    music = Music(custom, sound, t_from, t_to)
    atexit.register(music.stop)
    for sig in (getattr(signal, "SIGTERM", None), getattr(signal, "SIGHUP", None)):
        if sig is not None:
            signal.signal(sig, lambda *_: sys.exit(0))
    music.start()
    run(music)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
