#!/bin/bash
# Rifa' da zero dati/conduttore.glb e dati/pubblico.glb:   bash lavori/persone_fai.sh
# Cartelle (si possono cambiare): PERSONE lavoro, ATTREZZI con node_modules (three, meshoptimizer, @gltf-transform/cli, esbuild), BLENDER eseguibile. Servono python3 con numpy, scipy e pillow, node, curl, 7z.
set -e
QUI=$(cd "$(dirname "$0")" && pwd);S=/tmp/claude-0/s/348297197493/scratchpad
export PERSONE=${PERSONE:-$S/lavoro/persone} ATTREZZI=${ATTREZZI:-$S/attrezzi} BLENDER=${BLENDER:-$S/blender/blender/blender} FILI=${FILI:-2}
mkdir -p "$PERSONE"/{cache/trame,pylib};cd "$PERSONE"
python3 "$QUI/persone_scarica.py" "$PERSONE" "$ATTREZZI"
[ -d pylib/scipy ] || python3 -m pip install --quiet --target pylib --python-version 3.11 --only-binary=:all: --no-deps "scipy<1.16" pillow   # per il Python di Blender
bl(){ PYTHONPATH="$PERSONE/pylib:$QUI" nice -n 10 "$BLENDER" -b -t $FILI --python-use-system-env --python-exit-code 1 -P "$@" | grep --line-buffered -v -E '^(Fra|Info|Blender|Read|Saved| ?$)' || [ ${PIPESTATUS[0]} = 0 ]; }
python3 "$QUI/persone_maschera.py"          # la maschera: rilievo e disegno
python3 "$QUI/persone_frac.py"              # il taglio del frac
bl "$QUI/persone_drappo.py" -- 1 90         # la stoffa si posa (5-8 minuti)
python3 "$QUI/persone_pezzi.py"             # camicia, gilet, colletto, papillon, cilindro, benda, bastone, testa
python3 "$QUI/persone_moti.py"              # i sei movimenti
python3 "$QUI/persone_conduttore.py"        # maglie leggere e mappe normali
bl "$QUI/persone_ombra.py"                  # occlusione ambientale
python3 "$QUI/persone_monta.py"
bash "$QUI/persone_chiudi.sh" cache/conduttore_grezzo.glb "$QUI/../dati/conduttore.glb"
bl "$QUI/persone_pubblico.py"
bash "$QUI/persone_chiudi.sh" cache/pubblico_grezzo.glb "$QUI/../dati/pubblico.glb"
# prova: node lavori/persone_prova.mjs dati/conduttore.glb cartella_foto 'fermo@0:fronte,cammina@0.3:trequarti'
