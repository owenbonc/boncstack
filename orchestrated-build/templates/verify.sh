#!/bin/bash
# `scripts/verify.sh` runs every check; `scripts/verify.sh secrets` runs only the scans (the pre-push hook).
set -uo pipefail
root="$(git rev-parse --show-toplevel)" || exit 1
cd "$root" || exit 1
scratch="$(mktemp -d)" || exit 1
cleanup() {
  rm -f "$scratch"/{log,history,patterns}
  rmdir "$scratch"
}
trap cleanup EXIT
log="$scratch/log"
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

# No matches is a successful scan. Invalid patterns and read errors fail the gate.
matches() {
  grep "$@" || test "$?" -eq 1
}

# Paths whose history has a line matching the given grep options.
history_paths() {
  matches -E -e '^diff --git ' "$@" "$history" | awk '/^diff --git /{sub(/.* b\//, ""); path = $0; next} {print path}' | sort -u
}

# Scans every change on every ref, because a key or a CV line deleted later still leaks once pushed.
# Prints paths only, never the match itself.
scan_secrets() {
  history="$scratch/history"
  git log --all -p --no-color --no-ext-diff --format= >"$history" || return 1
  keys='sk-[A-Za-z0-9_-]{40,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
  hits="$(history_paths -e "$keys")" || return 1
  envs="$(git log --all --name-only --format= | matches -E '(^|/)\.env(\..+)?$' | matches -vE '\.(example|sample|template)$' | sort -u)" || return 1
  # The owner's own identifiers (email, phone, address): one extended regex per line, kept outside every repo.
  personal="${PERSONAL_PATTERNS:-$HOME/.config/personal-patterns}"
  mine=''
  if [ -f "$personal" ]; then
    patterns="$scratch/patterns"
    matches -vE '^[[:space:]]*(#|$)' "$personal" >"$patterns" || return 1
    if [ -s "$patterns" ]; then
      mine="$(history_paths -i -f "$patterns")" || return 1
    fi
    rm -f "$patterns"
  fi
  rm -f "$history"
  [ -z "$hits$envs$mine" ] && return 0
  [ -n "$hits" ] && printf 'key-shaped strings in history:\n%s\n' "$hits"
  [ -n "$envs" ] && printf 'env files in history:\n%s\n' "$envs"
  [ -n "$mine" ] && printf 'personal data in history:\n%s\n' "$mine"
  return 1
}

if [ "${1:-}" = secrets ]; then
  step secrets scan_secrets
else
  step typecheck pnpm typecheck
  step lint pnpm lint
  # Parallel agents share the machine, so uncapped test workers time each other out.
  export VITEST_MAX_WORKERS="${VITEST_MAX_WORKERS:-$(( ($(getconf _NPROCESSORS_ONLN) + 1) / 2 ))}"
  # One full test run at a time across the repo's worktrees, whichever session starts it.
  lock="${VERIFY_LOCK:-/tmp/verify-$(basename "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")").lock}"
  until mkdir "$lock" 2>/dev/null; do sleep 20; done
  trap 'rmdir "$lock"; cleanup' EXIT
  step test pnpm test
  rmdir "$lock"
  trap cleanup EXIT
  step build pnpm build
  step secrets scan_secrets
fi
rm -f "$log"

if [ "$failed" -eq 0 ]; then
  echo READY
else
  echo 'NOT READY'
  exit 1
fi
