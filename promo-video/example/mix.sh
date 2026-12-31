#!/bin/sh
# Cut the music and effects, then bring it to -15 LUFS with peaks held under -1.2 dBTP. Needs uv and ffmpeg.
set -e
cd "$(dirname "$0")"
uv run --quiet score.py
I=$(ffmpeg -nostats -i assets/audio/raw.wav -af ebur128 -f null - 2>&1 | awk '/I:/{v=$2} END{print v}')
G=$(awk "BEGIN{print -14.6-($I)}")
ffmpeg -v error -y -i assets/audio/raw.wav -af "volume=${G}dB,aresample=192000,alimiter=limit=0.84:attack=4:release=80:level=disabled,aresample=48000" -c:a pcm_s16le assets/audio/ceteris-mix.wav
rm assets/audio/raw.wav
