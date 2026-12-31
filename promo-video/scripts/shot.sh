#!/bin/bash
# Stills of the finished video on one sheet: shot.sh OUT.png 12.5,13,14 [width] [columns]
set -euo pipefail
[ $# -ge 2 ] || { sed -n 2p "$0"; exit 1; }
OUT=$1; AT=$2; W=${3:-640}; C=${4:-3}; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
"$(dirname "$0")/hf.sh" snapshot --at "$AT" --no-end --keep -o "$T" >"$T/log" 2>&1 || { cat "$T/log" >&2; exit 1; }
i=0; for t in ${AT//,/ }; do ffmpeg -v error -y -i "$T/at-$(node -p "+'$t'")s.png" -vf "scale=$W:-1" "$T/$(printf 'z%03d.png' $i)"; i=$((i + 1)); done
ffmpeg -v error -y -i "$T/z%03d.png" -vf "tile=${C}x$(((i + C - 1) / C)):padding=6:color=black" -frames:v 1 "$OUT"
echo "$OUT"
