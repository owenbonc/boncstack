#!/bin/bash
# Renders the film in the current folder and checks the result: render.sh OUT.mp4 [MIX.wav], with the mix whenever the film has sound
set -uo pipefail
[ $# -ge 1 ] || { sed -n 2p "$0"; exit 1; }
V=$1; MIX=${2:-}; H=$(cd "$(dirname "$0")" && pwd); T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; BAD=0
bad() { echo "FAIL $1"; BAD=1; }
for f in *.js; do [ -e "$f" ] && { node --check "$f" || exit 1; }; done
"$H/hf.sh" check --json >"$T/check.json" 2>"$T/check.err" & CHECK=$!
"$H/hf.sh" render --fps 60 --quality delivery -o "$V" >"$T/render.log" 2>&1 || { cat "$T/render.log" >&2; exit 1; }
grep "rendered" "$T/render.log"
wait $CHECK; grep -m1 '"ok"' "$T/check.json" | grep -q true && echo "hyperframes check ok" || bad "hyperframes check: run hf.sh check --json"
S=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$V"); ROWS=$(awk "BEGIN{print int((int($S + 0.5) + 10) / 11)}")
ffprobe -v error -show_entries stream=codec_name,width,height,nb_frames,duration -of compact "$V"
ffmpeg -v error -y -i "$V" -vf "fps=1,scale=360:-1,tile=11x$ROWS:padding=4:color=black" -frames:v 1 "${V%.*}.png" & SHEET=$!
ffmpeg -v error -i "$V" -f null - 2>"$T/decode" &
[ -n "$MIX" ] && { ffmpeg -nostats -i "$V" -af ebur128=peak=true -vn -f null - 2>&1 | awk '/^ +I:/{i=$2} /^ +Peak:/{p=$2} END{print i, p}' >"$T/level" & }
[ -n "$MIX" ] && { uv run --quiet --with numpy python "$H/lag.py" "$V" "$MIX" || bad "sound offset"; }
wait $SHEET && echo "contact sheet ${V%.*}.png" || bad "contact sheet"
wait
[ -s "$T/decode" ] && bad "decoding: $(head -3 "$T/decode")"
if [ -n "$MIX" ]; then
  read -r I PEAK <"$T/level"; echo "loudness $I LUFS, peak $PEAK dBFS"
  awk "BEGIN{exit !($I > -16 && $I < -13 && $PEAK < -1)}" || bad "level: wants -13 to -16 LUFS with peaks under -1"
fi
[ -z "$MIX" ] && ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 "$V" | grep -q . && bad "the film has sound but no mix was given, so it went unchecked"
exit $BAD
