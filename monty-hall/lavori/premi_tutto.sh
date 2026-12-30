#!/bin/bash
# Rifa' da zero i premi: dati/auto.glb, dati/capra.glb, dati/icone.webp e le fotografie di collaudo.
# Uso: LAVORO=cartella_di_prova BLENDER=... ATTREZZI=cartella_con_node_modules ./premi_tutto.sh   (circa 5 minuti con 2 processori; python3 con numpy, scipy, pillow)
set -e; Q="$(cd "$(dirname "$0")" && pwd)"; S=/tmp/claude-0/s/348297197493/scratchpad; W="${LAVORO:-$S/lavoro/premi}"; B="${BLENDER:-$S/blender/blender/blender}"; export ATTREZZI="${ATTREZZI:-$S/attrezzi}" PROVE="$W/scaricati"
mkdir -p "$W"/{auto,capra,scaricati,finale}; bl() { nice -n 10 "$B" -b --factory-startup -t 2 -P "$@" 2>&1 | grep -E "Error|Traceback|fatto|MB" || true; }
[ -f "$PROVE/theater_01_1k.hdr" ] || curl -sSL -A "asset-fetch/1.0" -o "$PROVE/theater_01_1k.hdr" https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/theater_01_1k.hdr
LAVORO="$W/auto" node "$Q/premi_auto.mjs"
bl "$Q/premi_maglia.py" -- "$W/capra"; nice -n 10 python3 "$Q/premi_pittura.py" "$W/capra"; bl "$Q/premi_capra.py" -- "$W/capra"; node "$Q/premi_comprimi.mjs" "$W/capra/capra_grezza.glb" "$Q/../dati/capra.glb"
bl "$Q/premi_icone.py" -- "$W/capra" "$W/auto" x tutto 56 512
python3 - "$W" "$Q/../dati/icone.webp" <<'P'
import sys; from PIL import Image
S=Image.new('RGBA',(1024,512))
for i,f in enumerate(('capra/icona_capra.png','auto/icona_auto.png')): S.paste(Image.open(sys.argv[1]+'/'+f).convert('RGBA'),(512*i,0))
S.save(sys.argv[2],quality=88,method=6)
P
nice -n 10 node "$Q/premi_prova.mjs" "$W/finale"
