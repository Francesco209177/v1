#!/usr/bin/env bash
# Rimuove il servizio e il programma. I dati (abbinamenti compresi) restano in /var/lib/matter-echo-bridge
# a meno di usare --purge. Prima di cancellare i dati disaccoppia le prese (meb remove) e togli il bridge
# dall'app Alexa, altrimenti le prese conservano un abbinamento orfano fino al loro reset di fabbrica.
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
    echo "Esegui questo script con sudo." >&2
    exit 1
fi
systemctl disable --now matter-echo-bridge.service 2>/dev/null || true
rm -f /etc/systemd/system/matter-echo-bridge.service /usr/local/bin/meb
systemctl daemon-reload
rm -rf "${MEB_PREFIX:-/opt/matter-echo-bridge}"
if [[ "${1:-}" == "--purge" ]]; then
    rm -rf /var/lib/matter-echo-bridge
    userdel meb 2>/dev/null || true
    echo "Programma e dati rimossi."
else
    echo "Programma rimosso. Dati conservati in /var/lib/matter-echo-bridge (usa --purge per cancellarli)."
fi
