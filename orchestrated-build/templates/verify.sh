#!/bin/bash
# `scripts/verify.sh` runs every check; `scripts/verify.sh secrets` runs only the history scan (the pre-push hook).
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

if [ "${1:-}" != secrets ]; then
  # An edit to a shared script belongs in the orchestrated-build skill, not here.
  step shared shasum -a 256 -c scripts/shared.sha256
  step typecheck pnpm typecheck
  step lint pnpm lint
  # Parallel agents share the machine, so uncapped test workers time each other out.
  export VITEST_MAX_WORKERS="${VITEST_MAX_WORKERS:-$(( ($(getconf _NPROCESSORS_ONLN) + 1) / 2 ))}"
  # One full test run at a time across the repo's worktrees, whichever session starts it.
  lock="${VERIFY_LOCK:-/tmp/verify-$(basename "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")").lock}"
  until mkdir "$lock" 2>/dev/null; do sleep 20; done
  trap 'rm -f "$log"; rmdir "$lock"' EXIT
  step test pnpm test
  rmdir "$lock"
  trap 'rm -f "$log"' EXIT
  step build pnpm build
fi
step secrets scripts/scan-secrets.sh

if [ "$failed" -eq 0 ]; then
  echo READY
else
  echo 'NOT READY'
  exit 1
fi
