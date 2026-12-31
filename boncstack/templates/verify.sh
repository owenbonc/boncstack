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
  # An edit to a shared script belongs in the boncstack skill, not here.
  step shared shasum -a 256 -c scripts/shared.sha256
  step typecheck pnpm typecheck
  step lint pnpm lint
  # Parallel agents share the machine, so uncapped test workers time each other out.
  export VITEST_MAX_WORKERS="${VITEST_MAX_WORKERS:-$(( ($(getconf _NPROCESSORS_ONLN) + 1) / 2 ))}"
  # One full test run at a time across the repo's worktrees, whichever session starts it.
  lock="${VERIFY_LOCK:-/tmp/verify-$(basename "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")").lock}"
  waiting=''
  until mkdir "$lock" 2>/dev/null; do
    if [ ! -e "$lock" ] && mkdir "$lock" 2>/dev/null; then break; fi
    if [ ! -d "$lock" ] || [ -L "$lock" ] || [ ! -w "$lock" ]; then
      echo "Cannot acquire $lock" >&2
      exit 1
    fi
    holder=$(cat "$lock/pid" 2>/dev/null)
    if [[ ! "$holder" =~ ^[1-9][0-9]*$ ]]; then
      # The owner may still be publishing its PID.
      sleep 1
    elif kill -0 "$holder" 2>/dev/null; then
      if [ "$holder" != "$waiting" ]; then
        echo "Waiting for PID $holder to release $lock" >&2
        waiting=$holder
      fi
      sleep 1
      continue
    fi
    # Stay in the directory we checked so competing waiters cannot unlink a new owner's PID.
    (cd "$lock" && [ "$(cat pid 2>/dev/null)" = "$holder" ] && rm -f pid) 2>/dev/null && rmdir "$lock" 2>/dev/null
  done
  (set -C; echo "$$" > "$lock/pid") || exit 1
  unlock() { rm -f "$lock/pid" && rmdir "$lock"; }
  trap 'rm -f "$log"; unlock' EXIT
  step test pnpm test
  trap 'rm -f "$log"' EXIT
  unlock || exit 1
  step build pnpm build
fi
step secrets scripts/scan-secrets.sh

if [ "$failed" -eq 0 ]; then
  echo READY
else
  echo 'NOT READY'
  exit 1
fi
