#!/bin/bash
# Costruisce il pacchetto per Ubuntu: pacchetti/desk-piattaforma_<versione>_all.deb
# Si installa con: sudo apt install ./pacchetti/desk-piattaforma_<versione>_all.deb
# Mette nel menu «Desk · piattaforma» e «Desk · anche sul telefono»; il programma vero resta nel progetto.
set -euo pipefail
QUI="$(cd "$(dirname "$0")" && pwd)"
VERSIONE="${1:-1.1.0}"
RADICE="$(mktemp -d)"
trap 'rm -rf "$RADICE"' EXIT
chmod 0755 "$RADICE"
install -D -m 0755 "$QUI/deb/desk-piattaforma" "$RADICE/usr/bin/desk-piattaforma"
install -D -m 0644 "$QUI/deb/desk-piattaforma.desktop" "$RADICE/usr/share/applications/desk-piattaforma.desktop"
install -D -m 0644 "$QUI/deb/desk-piattaforma-telefono.desktop" "$RADICE/usr/share/applications/desk-piattaforma-telefono.desktop"
install -D -m 0644 "$QUI/deb/desk-piattaforma.svg" "$RADICE/usr/share/icons/hicolor/scalable/apps/desk-piattaforma.svg"
install -D -m 0644 "$QUI/deb/desk-piattaforma.png" "$RADICE/usr/share/icons/hicolor/256x256/apps/desk-piattaforma.png"
mkdir -p "$RADICE/DEBIAN"
sed "s/@VERSIONE@/$VERSIONE/" "$QUI/deb/control" > "$RADICE/DEBIAN/control"
dpkg-deb --root-owner-group -Zxz --build "$RADICE" "$QUI/desk-piattaforma_${VERSIONE}_all.deb" >/dev/null
echo "Fatto: $QUI/desk-piattaforma_${VERSIONE}_all.deb"
