#!/bin/bash
# Portare i dati del desk su un altro PC, per farci le analisi. Senza segreti: chiavi, token e link non si copiano mai, si riscrivono a mano di là.
#
#   bash pacchetti/copia.sh fai [CARTELLA]       sul PC del desk: fa la copia nella cartella (una chiavetta), a pezzi da meno di 4 GB
#   bash pacchetti/copia.sh rimetti CARTELLA     sull'altro PC: rimette i dati al loro posto
#
# Copia: le giornate e i conti dei desk, i minuti raccolti e scaricati, le regole. Non accende e non spegne niente.
set -u -o pipefail
PROGETTO="$(cd "$(dirname "$0")/.." && pwd)"
FUORI=(secrets.json segreti.json '*.parola' '*.keystore' '*.jks' '*.lock' '.prepara*' '*.tmp')
esci() { echo "$1" >&2; exit 1; }

case "${1:-}" in
  fai)
    DOVE="${2:-$HOME}"
    [ -d "$DOVE" ] || esci "Non trovo la cartella $DOVE: la chiavetta è inserita?"
    cd "$HOME" || exit 1
    # la cartella del sito non si copia: dentro ci sono le chiavi e i link personali
    COSE=()
    for x in .desk-trading .desk-trading-* .desk-ricerca-*; do [ -d "$x" ] && [ "$x" != .desk-trading-sito ] && COSE+=("$x"); done
    [ ${#COSE[@]} -gt 0 ] || esci "Qui non ci sono dati del desk: questo comando va lanciato sul PC dove girano i desk."
    REL="$(realpath --relative-to="$HOME" "$PROGETTO")"
    for x in "$REL/dati" "$REL"/REGOLE*.md "$REL/CONTRATTO.md"; do [ -e "$x" ] && COSE+=("$x"); done
    ESCLUDI=(); for x in "${FUORI[@]}"; do ESCLUDI+=("--exclude=$x"); done
    echo "Copio $(du -ch "${COSE[@]}" 2>/dev/null | tail -n 1 | cut -f1) in $DOVE. Se ci sono vent'anni di minuti può volerci qualche minuto."
    rm -f "$DOVE"/desk-copia.tar.gz.*
    # i desk accesi scrivono mentre si copia: «file changed» (esito 1) non è un errore
    { tar --warning=no-file-changed --warning=no-file-removed "${ESCLUDI[@]}" -cf - "${COSE[@]}"; [ $? -le 1 ]; } | gzip -1 | split -b 3900m - "$DOVE/desk-copia.tar.gz." || { rm -f "$DOVE"/desk-copia.tar.gz.*; esci "La copia non è riuscita: forse non c'è spazio in $DOVE."; }
    if cat "$DOVE"/desk-copia.tar.gz.* | tar -tzf - | grep -qiE '(^|/)(secrets|segreti)\.json$|\.parola$|\.keystore$|\.jks$'; then rm -f "$DOVE"/desk-copia.tar.gz.*; esci "Mi fermo: nella copia era finito un file coi segreti. L'ho cancellata."; fi
    sync
    echo "Fatto: $(ls "$DOVE"/desk-copia.tar.gz.* | wc -l) file «desk-copia.tar.gz…», $(du -ch "$DOVE"/desk-copia.tar.gz.* | tail -n 1 | cut -f1). Chiavi e token non ci sono."
    ;;
  rimetti)
    DOVE="${2:-}"
    ls "$DOVE"/desk-copia.tar.gz.* >/dev/null 2>&1 || esci "Uso: bash pacchetti/copia.sh rimetti CARTELLA (dove ci sono i file «desk-copia.tar.gz…»)"
    # sul PC dove girano i desk non si rimette niente: si perderebbero i conti di oggi
    if grep -qE '"telegram_token": *"[^"]+"' "$HOME/.desk-trading/secrets.json" 2>/dev/null; then esci "Mi fermo: questo sembra il PC dove girano i desk (c'è il token di Telegram). Qui rimettere una copia cancellerebbe i dati di oggi."; fi
    if pgrep -f 'desk-trading.*src/(automatico|vivo|zona|servizio)\.ts|src/automatico\.ts' >/dev/null 2>&1; then esci "Mi fermo: qui c'è un desk acceso. Prima spegnilo."; fi
    cat "$DOVE"/desk-copia.tar.gz.* | tar -xzf - -C "$HOME" || esci "La copia non si legge fino in fondo: rifalla."
    echo "Fatto: dati rimessi al loro posto. Manca solo la chiave dei prezzi: «bun run fonte eodhd --ho-letto»."
    ;;
  *) esci "Uso: bash pacchetti/copia.sh fai [CARTELLA]   oppure   bash pacchetti/copia.sh rimetti CARTELLA" ;;
esac
