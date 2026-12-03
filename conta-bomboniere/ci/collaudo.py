#!/usr/bin/env python3
"""Collaudo dell'APK su un emulatore appena creato, collegato con adb.

Installa l'APK, registra 12 bomboniere per Bono, chiude l'app, la riapre e controlla che il
conteggio sia rimasto. Salva una schermata a ogni passo.

Uso: collaudo.py ContaBomboniere.apk cartella-delle-schermate
"""
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

PACKAGE = "io.github.francesco209177.contabomboniere"


def adb(*args, check=True):
    result = subprocess.run(["adb", *args], capture_output=True, timeout=120)
    if check and result.returncode != 0:
        sys.exit(f"adb {' '.join(args)} non riuscito:\n{result.stderr.decode(errors='replace')}")
    return result.stdout


def screen_nodes():
    """Testo e posizione di ciò che è sullo schermo: [(etichetta, x, y)]."""
    # uiautomator aspetta che lo schermo sia fermo e ogni tanto rinuncia: in quel caso si riprova.
    adb("shell", "uiautomator", "dump", "/sdcard/schermo.xml", check=False)
    xml = adb("shell", "cat", "/sdcard/schermo.xml", check=False)
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        return []
    nodes = []
    for node in root.iter("node"):
        label = f"{node.get('text', '')} {node.get('content-desc', '')}".strip()
        left, top, right, bottom = (int(n) for n in node.get("bounds").replace("][", ",").strip("[]").split(","))
        if label:
            nodes.append((label, (left + right) // 2, (top + bottom) // 2))
    return nodes


def wait_for(text, seconds=40):
    """Aspetta che sullo schermo compaia un testo e ne restituisce il centro."""
    deadline = time.time() + seconds
    nodes = []
    while time.time() < deadline:
        nodes = screen_nodes()
        for label, x, y in nodes:
            if text in label:
                return x, y
        time.sleep(1)
    sys.exit(f"«{text}» non è comparso. Sullo schermo c'era: {[label for label, _, _ in nodes]}")


def tap(text):
    x, y = wait_for(text)
    adb("shell", "input", "tap", str(x), str(y))


def screenshot(folder, name):
    (folder / f"{name}.png").write_bytes(adb("exec-out", "screencap", "-p"))


def start_app():
    adb("shell", "am", "start", "-W", "-n", f"{PACKAGE}/.MainActivity")


def main():
    apk, folder = sys.argv[1], Path(sys.argv[2])
    folder.mkdir(parents=True, exist_ok=True)

    # Su un telefono già in uso il collaudo sporcherebbe i conteggi veri.
    if PACKAGE in adb("shell", "pm", "list", "packages", PACKAGE).decode():
        sys.exit("L'app è già installata: il collaudo va fatto solo su un emulatore pulito.")

    adb("install", apk)
    start_app()
    wait_for("Totale bomboniere")
    # Le altre persone stanno più in basso e su uno schermo piccolo non si vedono senza scorrere.
    for name in ("Bono", "Vecchia"):
        wait_for(name)
    screenshot(folder, "1-primo-avvio")

    tap("Aggiungi consegna di Bono")
    wait_for("Quante bomboniere")
    adb("shell", "input", "text", "12")
    wait_for("12")
    screenshot(folder, "2-nuova-consegna")
    tap("Salva")
    wait_for("Aggiunte 12 bomboniere a Bono")
    screenshot(folder, "3-consegna-registrata")

    tap("Storico")
    wait_for("Oggi")
    screenshot(folder, "4-storico")

    # Chiusura completa e riapertura: il conteggio deve arrivare dal file salvato.
    adb("shell", "am", "force-stop", PACKAGE)
    start_app()
    wait_for("Ultima: oggi, +12")
    screenshot(folder, "5-dopo-il-riavvio")

    crashes = adb("logcat", "-d", "-b", "crash").decode(errors="replace")
    if PACKAGE in crashes:
        sys.exit(f"L'app è andata in errore:\n{crashes}")
    print("Collaudo riuscito: la consegna è stata registrata ed è rimasta dopo il riavvio.")


if __name__ == "__main__":
    main()
