#!/bin/bash
# `scripts/verify.sh` runs every check; `scripts/verify.sh secrets [ref...]` runs only the history scan (the pre-push hook).
set -uo pipefail
root="$(git rev-parse --show-toplevel)" || exit 1
cd "$root" || exit 1
log="$(mktemp)" || exit 1
trap 'rm -f "$log"' EXIT
failed=0

step() {
  name="$1"
  shift
  if "$@" >"$log" 2>&1; then
    printf '%-10s ok\n' "$name"
  else
    printf '%-10s FAIL\n' "$name"
    tail -n 25 "$log" | sed 's/^/    /'
    failed=1
  fi
}

if [ "${1:-}" = secrets ]; then
  shift
  step secrets scripts/scan-secrets.sh ${1+"$@"}
else
  # An edit to a shared script belongs in the boncstack skill, not here.
  step shared shasum -a 256 -c scripts/shared.sha256
  step typecheck pnpm typecheck
  step lint pnpm lint
  # Parallel agents share the machine, so uncapped test workers time each other out.
  export VITEST_MAX_WORKERS="${VITEST_MAX_WORKERS:-$(( ($(getconf _NPROCESSORS_ONLN) + 1) / 2 ))}"
  # `pnpm exec` wraps test-queue.py, not the other way around: pnpm closes extra FDs before spawning.
  : >"$log"
  if pnpm exec scripts/test-queue.py --name test sh -c 'exec vitest run >"$1" 2>&1' _ "$log"; then
    printf '%-10s ok\n' test
  else
    printf '%-10s FAIL\n' test
    tail -n 25 "$log" | sed 's/^/    /'
    failed=1
  fi
  step build pnpm build
  step secrets scripts/scan-secrets.sh
fi

if [ "$failed" -eq 0 ]; then
  echo READY
else
  echo 'NOT READY'
  exit 1
fi
