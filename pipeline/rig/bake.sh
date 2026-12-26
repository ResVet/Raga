#!/bin/bash
# Bakes the movements from the models in public/models. On two cores all of it takes about half an hour.
#
#   pipeline/rig/bake.sh                 everything
#   pipeline/rig/bake.sh kn-flex hp-abd  only these movements, on the skeleton and nodes of the last full run
#
# Needs gcc, node and python3 with numpy and scipy. The models are read with glTF Transform, which the app itself
# does not use:  npm i --no-save @gltf-transform/core @gltf-transform/extensions
# What is made on the way goes to .cache/rig, or to the folder in RAGA_RIG.
set -euo pipefail
cd "$(dirname "$0")"
export RAGA_RIG="${RAGA_RIG:-$(cd ../.. && pwd)/.cache/rig}"
W="$RAGA_RIG"
mkdir -p "$W/build" "$W/sol"
for x in nodes sdf solve clear follow; do gcc -O3 -march=native -ffast-math -w -o "$W/build/$x" $x.c -lm; done

if [ $# = 0 ]; then
  [ -n "${KEEP_GEO:-}" ] || node geometry.mjs # the meshes as plain arrays
  python3 frames.py                           # joints and segments of the skeleton
  python3 prep.py -s                          # bones as distance fields, muscles as nodes, the job files
  node samples.mjs                            # points on the surface of every muscle, for clear.c
  rm -f "$W"/sol/* "$W"/tracks/*
fi
node tracks.mjs "$@"                          # the bone matrices along every movement

one() { # both directions away from the anatomical position, then the check that deep muscles stay covered
  cd "$RAGA_RIG"; t=$1; job=job.txt
  case $t in sp-*|ne-*|jw-*|br|la-*) job=job-trunk.txt;; esac # the chest wall itself moves
  files=()
  for p in up down; do
    [ -f tracks/$t.$p.trk ] || continue
    ./build/solve $job tracks/$t.$p.trk sol/$t.$p.sol > sol/$t.$p.log
    files+=(tracks/$t.$p.trk sol/$t.$p.sol sol/$t.$p.fix)
  done
  loop=(); grep -q '"loop":true' tracks/$t.json && loop=(-l)
  ./build/clear $job skin.bin ${loop[@]+"${loop[@]}"} "${files[@]}" > sol/$t.chk
  echo "$t done"
}
export -f one
list=("$@"); [ $# = 0 ] && list=($(cd "$W/tracks" && ls *.json | sed 's/\.json$//'))
printf '%s\n' "${list[@]}" | xargs -P"$(nproc)" -I{} bash -euo pipefail -c 'one {}'
node pack.mjs "$@"
[ $# = 0 ] && node follow.mjs || true
