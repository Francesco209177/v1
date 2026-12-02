#!/usr/bin/env bash
# Installa Matter Echo Bridge come servizio systemd su Linux (Raspberry Pi OS, Debian, Ubuntu).
# Va eseguito con sudo dalla cartella del progetto:   sudo deploy/install.sh
#
# Cosa fa:
#   1. compila il progetto e lo copia in /opt/matter-echo-bridge (solo dipendenze di produzione)
#   2. crea l'utente di sistema "meb", senza shell e senza home
#   3. installa il servizio systemd e il comando "meb" in /usr/local/bin
# I dati restano in /var/lib/matter-echo-bridge e non vengono toccati dagli aggiornamenti.
# Per disinstallare: sudo deploy/uninstall.sh
set -euo pipefail

PREFIX="${MEB_PREFIX:-/opt/matter-echo-bridge}"
SERVICE_USER="meb"
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ "${EUID}" -ne 0 ]]; then
    echo "Esegui questo script con sudo." >&2
    exit 1
fi
if ! command -v node >/dev/null 2>&1; then
    echo "Node.js non trovato. Serve Node.js 22.13 o successivo (https://nodejs.org)." >&2
    exit 1
fi
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit((a===20&&b>=19)||(a===22&&b>=13)||a>22?0:1)'; then
    echo "Node.js $(node --version) è troppo vecchio: serve 20.19+ oppure 22.13+." >&2
    exit 1
fi

echo "==> Compilazione"
cd "${PROJECT_DIR}"
npm ci
npm run build

echo "==> Copia in ${PREFIX}"
install -d -m 0755 "${PREFIX}"
rm -rf "${PREFIX}/dist" "${PREFIX}/node_modules"
cp -R dist package.json package-lock.json config deploy docs README.md "${PREFIX}/"
(cd "${PREFIX}" && npm ci --omit=dev --ignore-scripts)
chmod 0755 "${PREFIX}/dist/src/cli/main.js"

echo "==> Utente di servizio ${SERVICE_USER}"
if ! id "${SERVICE_USER}" >/dev/null 2>&1; then
    useradd --system --no-create-home --shell /usr/sbin/nologin "${SERVICE_USER}"
fi

echo "==> Comando meb"
cat > /usr/local/bin/meb <<WRAPPER
#!/bin/sh
# Esegue meb come utente del servizio, sulla directory dei dati del servizio.
if [ "\$(id -un)" = "${SERVICE_USER}" ]; then
    MEB_DATA_DIR=/var/lib/matter-echo-bridge exec node ${PREFIX}/dist/src/cli/main.js "\$@"
fi
# Le credenziali per l'abbinamento passano come variabili d'ambiente, mai come argomenti visibili tra i processi.
exec sudo --preserve-env=MEB_WIFI_PASSWORD,MEB_THREAD_DATASET -u ${SERVICE_USER} \\
    env MEB_DATA_DIR=/var/lib/matter-echo-bridge node ${PREFIX}/dist/src/cli/main.js "\$@"
WRAPPER
chmod 0755 /usr/local/bin/meb

echo "==> Servizio systemd"
install -m 0644 "${PREFIX}/deploy/systemd/matter-echo-bridge.service" /etc/systemd/system/matter-echo-bridge.service
systemctl daemon-reload
systemctl enable matter-echo-bridge.service
systemctl restart matter-echo-bridge.service

cat <<'DONE'

Installazione completata.
  Stato del servizio:   systemctl status matter-echo-bridge
  Log:                  journalctl -u matter-echo-bridge -f
  Prova senza rete:     meb selftest
  Diagnosi della rete:  meb diagnose
  Prossimi passi:       docs/03-installazione.md
DONE
