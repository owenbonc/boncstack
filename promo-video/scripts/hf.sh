#!/bin/bash
# HyperFrames' CLI, without telemetry, in the current folder.
export DO_NOT_TRACK=1 HYPERFRAMES_NO_TELEMETRY=1
for t in ffmpeg ffprobe node; do command -v $t >/dev/null || { echo "missing: $t" >&2; exit 1; }; done
exec node "$HOME/.agents/skills/hyperframes/scripts/plugin-cli.mjs" "$@"
