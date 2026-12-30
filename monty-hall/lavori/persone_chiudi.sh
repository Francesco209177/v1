#!/bin/bash
# comprime un GLB: trame WebP, movimenti senza chiavi inutili, geometria meshopt. uso: persone_chiudi.sh grezzo.glb finale.glb [lato massimo] [qualita']
set -e
A=${ATTREZZI:-/tmp/claude-0/s/348297197493/scratchpad/attrezzi};G="node $A/node_modules/@gltf-transform/cli/bin/cli.js";T=$(mktemp -d)
$G resample "$1" $T/a.glb --tolerance 0.00008 >/dev/null 2>&1 || cp "$1" $T/a.glb
$G webp $T/a.glb $T/b.glb --quality ${4:-82} --effort 6 >/dev/null 2>&1 || cp $T/a.glb $T/b.glb
$G meshopt $T/b.glb "$2" --level medium --quantize-position 15 --quantize-normal 10 --quantize-texcoord 13 --quantize-weight 8 >/dev/null
rm -r $T;ls -la "$2" | awk '{print $9,int($5/1024)" KB"}'
