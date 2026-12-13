#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
xmas_tree.py - Albero di Natale ASCII animato, truecolor ANSI, con musica sintetizzata.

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

Tasti:   q / Esc / Ctrl+C = esci   r = ricomincia la costruzione
         p = pausa animazione      m = pausa/riprendi musica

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
        self.name = ("stream online (mpv)" if is_url(custom) else os.path.basename(custom)) if custom \
            else "Jingle Bells / We Wish You / Silent Night"

    def start(self):
        if self.enabled:
            self.th = threading.Thread(target=self._run, daemon=True)
            self.th.start()
            if is_url(self.custom) and self.subs_on:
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
                        if msg.get("request_id") == 7:
                            got = True
                            if isinstance(msg.get("data"), (int, float)):
                                self.pos, self.pos_at = float(msg["data"]), time.time()
                                if self.status.startswith("connessione"):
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
        return (time.time() - self.play_t0) + (self.t_start or 0.0)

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
CONFIG = {"duration": 240.0, "lyrics": None, "offset": 0.0}

SCENES = [  # (nome, durata base in secondi, commento per il log)
    ("tree", 20, "// tree: the finished tree twinkles, caption on the ribbon"),
    ("fireworks", 28, "// fireworks: rockets burst over the snowy valley"),
    ("sleigh", 30, "// sleigh: a sleigh full of gifts crosses the moon"),
    ("fireplace", 30, "// fireplace: crackling fire, stockings and candles"),
    ("wreath", 26, "// wreath: holly wreath with golden sparks"),
    ("aurora", 28, "// aurora: northern lights over the village"),
]
SCENE_COMMENT = {n: c for n, _, c in SCENES}
SCENE_COMMENT["build"] = "// building the tree"
SCENE_COMMENT["finale"] = "// finale: the tree under a sky full of fireworks"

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


def bauble_lines(text):
    w = max(10, min(26, int(math.ceil(len(text) / 3.0)) + 2))
    lines = wrap_text(text, w)
    while len(lines) > 4:
        w += 3
        lines = wrap_text(text, w)
    return lines, max(len(x) for x in lines)


def shape_size(shape, text, cols, zone_h):
    n = len(text)
    if n == 0:
        return None
    if shape == "tree":
        R = max(3, int(math.ceil(math.sqrt(n))))
        w, h = 2 * R - 1, R + 2
    elif shape == "bauble":
        lines, m = bauble_lines(text)
        ry = len(lines) / 2.0 + 2.0
        rx = max((m / 2.0 + 1.5) / 0.9, 2 * ry)
        w, h = int(2 * rx) + 3, 2 * int(math.ceil(ry)) + 3
    elif shape == "arch":
        rx = max(8.0, n * 0.5)
        w, h = int(2 * rx) + 5, int(rx * 0.5) + 4
    else:
        if n > 14:
            return None
        w, h = big_width(strip_accents(text).upper()), 6
    return (w, h) if (w <= cols - 2 and h <= zone_h) else None


def caption_layout(text, idx, cols, zone_h):
    order = ["tree", "arch", "bauble", "banner"]
    k = idx % 4
    for s in order[k:] + order[:k]:
        sz = shape_size(s, text, cols, zone_h)
        if sz:
            return s, sz
    return None, None


def draw_tree_text(cv, text, cx, ytop, rev, fade, t):
    n = len(text)
    R = max(3, int(math.ceil(math.sqrt(n))))
    shown = int(rev * R * R + 0.999)
    sc = mix(GOLD, WHITE, 0.5 + 0.5 * math.sin(t * 5))
    for dx, ch in ((-2, "-"), (-1, "="), (0, "*"), (1, "="), (2, "-")):
        if shown > 0:
            setc(cv, ytop, cx + dx, ch, scale(sc, fade))
    idx = 0
    for r in range(R):
        y = ytop + 1 + r
        for c in range(-r, r + 1):
            if idx >= shown:
                break
            ci = idx
            idx += 1
            noise = ((r * 31 + c * 17) % 7) / 7.0
            bg = scale((0, 58, 14), fade * (0.7 + 0.5 * noise))
            if ci < n and text[ci] != " ":
                ch = text[ci]
                col = mix(CAP_COLS[ci % 4], WHITE, 0.3 * max(0.0, math.sin(t * 4 - ci * 0.6)))
            else:
                ch = "*+o'"[(r + c) % 4]
                col = (255, 90, 90) if (r + c) % 3 == 0 else (230, 190, 70)
                col = scale(col, 0.75)
            setc(cv, y, cx + c, ch, scale(col, fade), bg)
    if shown >= R * R:
        for dx, ch in ((-1, "|"), (0, "#"), (1, "|")):
            setc(cv, ytop + 1 + R, cx + dx, ch, scale((150, 100, 50), fade), scale((60, 35, 15), fade))


def draw_bauble_text(cv, text, cx, ytop, rev, fade, t):
    lines, m = bauble_lines(text)
    ry = len(lines) / 2.0 + 2.0
    rx = max((m / 2.0 + 1.5) / 0.9, 2 * ry)
    rc = int(math.ceil(ry))
    cy = ytop + 2 + rc
    for yy in range(-rc, rc + 1):
        for xx in range(-int(rx) - 1, int(rx) + 2):
            d = (xx / rx) ** 2 + (yy / ry) ** 2
            if d <= 1.0:
                hl = ((xx + 0.4 * rx) / rx) ** 2 + ((yy + 0.45 * ry) / ry) ** 2
                k = 0.55 + 0.6 * math.exp(-hl * 2.2)
                base = scale((205, 25, 45), k * fade)
                edge = d > 0.82
                setc(cv, cy + yy, cx + xx, ":" if edge else " ",
                     scale((255, 170, 170), fade * 0.8), base)
    gold = scale(GOLD, fade)
    setc(cv, ytop, cx, "|", gold, BLACK)
    for dx, ch in ((-1, "["), (0, "="), (1, "]")):
        setc(cv, ytop + 1, cx + dx, ch, gold, scale((90, 60, 10), fade))
    total = sum(len(x) for x in lines)
    shown = int(rev * total + 0.999)
    cnt = 0
    for li, line in enumerate(lines):
        y = cy - len(lines) // 2 + li
        x0 = cx - len(line) // 2
        for k, ch in enumerate(line):
            if cnt >= shown:
                return
            cnt += 1
            if ch != " ":
                col = mix(CAP_COLS[(cnt) % 2], WHITE, 0.4 * max(0.0, math.sin(t * 4 - cnt * 0.5)))
                setc(cv, y, x0 + k, ch, scale(col, fade))


def draw_arch_text(cv, text, cx, ytop, rev, fade, t):
    n = len(text)
    rx = max(8.0, n * 0.5)
    ry = rx * 0.5
    by = ytop + ry + 2
    steps = int(rx * 6)
    for k in range(steps):
        if k / float(steps) > rev:
            break
        a = math.pi * 1.1 - k * (math.pi * 1.2) / steps
        gx = cx + (rx + 2.0) * math.cos(a)
        gy = by - (ry + 1.0) * math.sin(a)
        if k % 9 == 4:
            ch, col = "o", (235, 40, 55)
        elif k % 13 == 6:
            ch, col = "*", mix((255, 220, 90), WHITE, 0.5 + 0.5 * math.sin(t * 5 + k))
        else:
            ch = "@%*#"[k % 4]
            col = (30 + (k * 7) % 40, 130 + (k * 13) % 70, 40 + (k * 5) % 30)
        setc(cv, int(round(gy)), int(round(gx)), ch, scale(col, fade))
    for i, ch in enumerate(text):
        if i >= rev * n + 0.001:
            break
        a = math.pi * 1.08 - i * (math.pi * 1.16) / max(1, n - 1)
        x, y = cx + rx * math.cos(a), by - ry * math.sin(a)
        if ch != " ":
            col = mix(CAP_COLS[i % 4], WHITE, 0.3 * max(0.0, math.sin(t * 4 - i * 0.6)))
            setc(cv, int(round(y)), int(round(x)), ch, scale(col, fade))
    if rev >= 1:
        for sgn in (-1, 1):
            ex = int(round(cx + sgn * (rx + 2.6)))
            ey = int(round(by + 0.4))
            for dx, ch in ((-1, "("), (0, "@"), (1, ")")):
                setc(cv, ey, ex + dx, ch, scale((235, 40, 55), fade))


def draw_banner_text(cv, text, cx, ytop, rev, fade, t, uni=True):
    s = strip_accents(text).upper()
    total = big_width(s)
    x0 = cx - total // 2
    fill, shade = ("█", "▒") if uni else ("#", ".")
    shown = rev * total
    px = []
    xc = 0
    for c in s:
        g = FONT.get(c)
        if not g:
            continue
        for gx in range(len(g[0])):
            for gy in range(5):
                if g[gy][gx] == "#":
                    px.append((xc + gx, gy))
        xc += len(g[0]) + 1
    for gx, gy in px:
        if gx <= shown:
            setc(cv, ytop + gy + 1, x0 + gx + 1, shade, scale((110, 25, 30), fade))
    for gx, gy in px:
        if gx <= shown:
            u = clamp(gx / float(max(1, total)) + 0.12 * math.sin(t * 3 + gx * 0.3))
            col = mix(mix((255, 70, 70), GOLD, u * 2) if u < 0.5 else mix(GOLD, WHITE, (u - 0.5) * 1.6), WHITE,
                      0.25 * max(0.0, math.sin(t * 6 - gx * 0.5)))
            setc(cv, ytop + gy, x0 + gx, fill, scale(col, fade))


def draw_caption(cv, text, idx, cols, zy0, zy1, tl, dur, t):
    zone_h = zy1 - zy0
    shape, size = caption_layout(text, idx, cols, zone_h)
    rev = clamp(tl / max(0.5, min(1.4, dur * 0.3)))
    fade = clamp((dur - tl) / 0.5)
    cx = cols // 2
    if shape is None:                       # niente forma che entri: riga semplice
        s = text[:cols - 4]
        for k, ch in enumerate(s):
            if k < rev * len(s):
                setc(cv, zy0 + zone_h // 2, cx - len(s) // 2 + k, ch, scale(CAP_COLS[k % 4], fade))
        return
    ytop = zy0 + (zone_h - size[1]) // 2
    if shape == "tree":
        draw_tree_text(cv, text, cx, ytop, rev, fade, t)
    elif shape == "bauble":
        draw_bauble_text(cv, text, cx, ytop, rev, fade, t)
    elif shape == "arch":
        draw_arch_text(cv, text, cx, ytop, rev, fade, t)
    else:
        draw_banner_text(cv, text, cx, ytop, rev, fade, t, CH.uni)


def draw_ribbon(cv, text, cols, cx, y, tl, dur, t):
    """Nastro di parole: ogni lettera cade e rimbalza al suo posto, con una scintilla
    sull'ultima arrivata; poi brilla a onda e si dissolve."""
    text = text[:max(4, cols - 12)]
    s = "* " + text + " *"
    x0 = cx - len(s) // 2
    for x in range(x0 - 3, x0 + len(s) + 3):
        setc(cv, y, x, " ", WHITE, BLACK)
    step = min(0.045, max(0.012, dur * 0.25 / max(1, len(s))))
    fade = clamp((dur - tl) / 0.5)
    newest = -1
    for k, ch in enumerate(s):
        ak = tl - k * step
        if ak < 0:
            break
        newest = k
        if ch == " ":
            continue
        u = clamp(ak / 0.4)
        yoff = -int(round((1.0 - bounce(u)) * 2))
        col = GOLD if (k < 2 or k >= len(s) - 2) else CAP_COLS[k % 4]
        col = mix(col, WHITE, 0.35 * max(0.0, math.sin(t * 5 - k * 0.5)))
        if u < 1.0:
            col = mix(col, WHITE, 0.5 * (1.0 - u))
        setc(cv, y + yoff, x0 + k, ch, scale(col, fade), BLACK)
    if 0 <= newest < len(s) - 1 and fade > 0.5:
        sp = "*+"[int(t * 12) % 2]
        setc(cv, y - 1, x0 + newest + 1, sp, scale(mix(GOLD, WHITE, 0.5), fade), BLACK)


def load_lyrics(path, offset, D):
    """Legge un file .lrc ([mm:ss.xx]testo) oppure un testo semplice (una riga per frase).
    I testi li fornisce l'utente: il programma non contiene testi di canzoni."""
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
        room = max(0.0, D - END - 25.0)
        k = clamp(room / total, 0.0, 2.0)
        t = END
        self.segs = [("build", 0.0, END)]
        for n, d, _ in SCENES:
            dd = d * k
            if dd >= 4.0:
                self.segs.append((n, t, t + dd))
                t += dd
        self.segs.append(("finale", t, 1e9))

    def at(self, t):
        last = len(self.segs) - 1
        for i, (n, a, b) in enumerate(self.segs):
            if t < b or i == last:
                ts = t - a
                dur = (b - a) if i < last else max(1.0, self.D - a)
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


# --- omino pixel (originale) che ogni tanto passa a salutare ----------------------- #
M_PAL = {"R": (215, 40, 50), "F": (250, 250, 255), "W": (232, 240, 252), "B": (105, 135, 190),
         "E": (25, 25, 40), "O": (255, 150, 50), "G": (40, 165, 85)}
M_BODY = [".....FF...", "....RRR...", "...RRRRR..", "..RRRRRRR.", ".FFFFFFFFF", "..WWWWWW..",
          "..WEWWEW..", "..WWOOWW..", "..WWWWWW..", ".GGGGGGGG.", ".WWWWWWWW."]
M_FEET = [["..WW..WW..", ".BBB..BBB."], ["...WW.WW..", "..BBB.BBB."]]
M_MSGS = ["Buon Natale!", "Ho ho ho!", "Auguri a tutti!", "Che bella serata!", "Felice anno nuovo!",
          "Pace e gioia!"]
M_FIRST, M_EVERY, M_LEN = 32.0, 37.0, 12.0


def draw_mascot(cv, cols, avail, t):
    k = int((t - M_FIRST) // M_EVERY)
    if t < M_FIRST or k < 0:
        return
    ts = t - (M_FIRST + M_EVERY * k)
    if ts >= M_LEN:
        return
    xt = int(cols * (0.2 + 0.6 * ((k * 0.37) % 1.0))) - 10
    left_in = k % 2 == 0
    xa, xb = (-22, cols + 2) if left_in else (cols + 2, -22)
    walking = ts < 4.0 or ts >= 9.0
    if ts < 4.0:
        x = xa + (xt - xa) * (ts / 4.0)
    elif ts < 9.0:
        x = xt
    else:
        x = xt + (xb - xt) * ((ts - 9.0) / 3.0)
    x = int(x)
    body = [list(r) for r in M_BODY]
    beat = int(t * 6) % 2
    if not walking:                                   # saluta con il braccio
        body[8][0] = "W"
        if beat:
            body[7][0] = "W"
    rows = ["".join(r) for r in body] + M_FEET[beat if walking else 0]
    top = avail - 2 - len(rows) + 1 - (beat if walking else 0)
    for r, line in enumerate(rows):
        for c, ch in enumerate(line):
            col = M_PAL.get(ch)
            if col is None:
                continue
            if ch == "W" and c >= 7:
                col = scale(col, 0.88)
            for dx in (0, 1):
                xx, yy = x + 2 * c + dx, top + r
                if 0 <= yy < avail and 0 <= xx < cols:
                    cv[yy][xx] = (" ", WHITE, col)
    if not walking and 4.3 <= ts <= 8.7:
        msg = " %s " % M_MSGS[k % len(M_MSGS)]
        bx = int(clamp(x + 10 - len(msg) // 2, 1, cols - len(msg) - 2))
        by = top - 4
        fr = (200, 220, 255)
        for i in range(len(msg) + 2):
            ch_t = CH.tl if i == 0 else (CH.tr if i == len(msg) + 1 else CH.h)
            ch_b = CH.bl if i == 0 else (CH.br if i == len(msg) + 1 else CH.h)
            setc(cv, by, bx + i, ch_t, fr, (18, 22, 40))
            setc(cv, by + 2, bx + i, ch_b, fr, (18, 22, 40))
        setc(cv, by + 1, bx, CH.v, fr, (18, 22, 40))
        setc(cv, by + 1, bx + len(msg) + 1, CH.v, fr, (18, 22, 40))
        for i, ch in enumerate(msg):
            setc(cv, by + 1, bx + 1 + i, ch, (255, 235, 150), (18, 22, 40))
        setc(cv, by + 3, int(clamp(x + 10, 1, cols - 2)), "v", fr)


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
        self.chimneys = []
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
            self.fw.append({"t0": tt, "x": frng.uniform(cols * 0.12, cols * 0.88),
                            "y": frng.uniform(2, max(4.0, avail * 0.42)), "lx": 0.0,
                            "kind": kind, "sz": frng.uniform(0.85, 1.2), "pts": pts})
            self.fw[-1]["lx"] = self.fw[-1]["x"] + frng.uniform(-6, 6)
            tt += frng.uniform(0.45, 1.3)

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
        ribbon = cap is not None and (t >= END or t < PH["text"][0])
        if ribbon:
            draw_ribbon(cv, cap[0], cols, cx, self.text_y, cap[1], cap[2], t)
        else:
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
    def compose(self, t, info):
        name, ts, dur, fade, si = self.tl.at(t)
        m = info.get("music")
        if (m is not None and m.sub_items and self.caps.source == "greetings"):
            self.caps.set_items(m.sub_items, True, "subs")   # testi del video, a tempo
        ct = t
        if self.caps.synced:   # le parole seguono la canzone che si sente, non l'orologio
            if m is not None and m.enabled and m.custom:
                sp = m.song_pos()
                ct = sp if sp is not None else -1.0
        cap = self.caps.at(ct)
        cols, rows, avail = self.cols, self.rows, self.avail
        info = dict(info)
        info["scene"] = (name, si, len(self.tl.segs))
        info["cap"] = (cap[0] + 1, len(self.caps.items)) if cap else (0, len(self.caps.items))
        full = (len(self.lights), len(self.lights), len(self.baubles), len(self.baubles),
                self.n_letters, self.n_letters)
        if name in ("build", "tree", "finale"):
            te = t if name == "build" else END + 6.0 + ts
            capr = (cap[3], ct - cap[1], cap[2] - cap[1]) if cap else None
            cv, counts = self.compose_tree(te, info, capr, fw=(ts if name == "finale" else None))
        else:
            cv = [[BLANK] * cols for _ in range(rows)]
            counts = full
            self.draw_sky(cv, t)
            getattr(self, "scene_" + name)(cv, ts, dur)
            if cap:
                tl, cdur = ct - cap[1], cap[2] - cap[1]
                if name == "wreath":
                    self.caption_in_wreath(cv, cap[3], tl, cdur, t)
                else:
                    zy0, zy1 = self.zone
                    draw_caption(cv, cap[3], cap[0], cols, zy0, zy1, tl, cdur, t)
        if fade < 1.0:
            for y in range(avail):
                row = cv[y]
                for x in range(cols):
                    c = row[x]
                    if c is not BLANK:
                        row[x] = (c[0], scale(c[1], fade), scale(c[2], fade))
        if t >= END:
            draw_mascot(cv, cols, avail, t)
        self.draw_panel(cv, t, info, counts)
        return cv

    def draw_sky(self, cv, t):
        cols, sin = self.cols, math.sin
        for x, y, ch, ph, sp in self.stars:
            b = 0.5 + 0.5 * sin(t * sp + ph)
            if b > 0.35:
                v = int(80 + 175 * b)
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

    def draw_fireworks(self, cv, ts):
        S = min(1.2, max(0.5, self.avail / 28.0))
        gy = self.avail - 1 - self.lh
        for b in self.fw:
            a = ts - b["t0"]
            if a < -0.95 or a > 3.0:
                continue
            bx, by = b["x"], b["y"]
            if a < 0:                                   # razzo in salita
                u = (a + 0.95) / 0.95
                yy = gy + (by - gy) * (u ** 0.8)
                xx = b["lx"] + (bx - b["lx"]) * u
                for k in range(4):
                    setc(cv, int(round(yy + k)), int(round(xx)), "|" if k == 0 else ".",
                         scale((255, 230, 160), 1 - k * 0.22))
                continue
            willow = b["kind"] == "willow"
            life = 2.8 if willow else 2.2
            if a > life:
                continue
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
        self.zone = (my + int(mr) + 3, self.avail - self.lh - 1)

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
            self._blit(cv, sock[0], sx, ytop + 3, sc)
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
        for k in range(N):
            a = k * 2 * math.pi / N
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
            a = 2 * math.pi * j / 12 + 0.26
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

    def caption_in_wreath(self, cv, text, tl, dur, t):
        cx, cy, rx, ry = getattr(self, "wreath", (self.cols // 2, self.avail // 2, 20, 8))
        lines = wrap_text(text, max(10, int(rx * 1.05)))[:max(1, int(ry * 1.4))]
        rev = clamp(tl / max(0.5, min(1.4, dur * 0.3)))
        fade = clamp((dur - tl) / 0.5)
        total = sum(len(x) for x in lines)
        shown, cnt = int(rev * total + 0.999), 0
        for li, line in enumerate(lines):
            y = cy - len(lines) // 2 + li
            x0 = cx - len(line) // 2
            for k, ch in enumerate(line):
                if cnt >= shown:
                    return
                cnt += 1
                if ch != " ":
                    col = mix(CAP_COLS[cnt % 4], WHITE, 0.3 * max(0.0, math.sin(t * 4 - cnt * 0.6)))
                    setc(cv, y, x0 + k, ch, scale(col, fade), BLACK)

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
        tot = clamp(t / CONFIG["duration"])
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
        if a == "--audio-test":
            return audio_test(next((x for x in argv[1:] if not x.startswith("--")), None))
        if a.startswith("--from="):
            t_from = parse_time(a.split("=", 1)[1])
        elif a.startswith("--to="):
            t_to = parse_time(a.split("=", 1)[1])
        elif a in ("--no-sound", "--mute"):
            sound = False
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
    atexit.register(music.stop)
    for sig in (getattr(signal, "SIGTERM", None), getattr(signal, "SIGHUP", None)):
        if sig is not None:
            signal.signal(sig, lambda *_: sys.exit(0))
    music.start()
    run(music)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
