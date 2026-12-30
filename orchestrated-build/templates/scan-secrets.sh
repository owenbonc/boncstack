#!/bin/bash
# Scans every change (a merge's resolution included) and every commit and tag message on every ref for
# secrets and personal data, because a key or a CV line deleted later still leaks once pushed. Prints
# paths, commits, tags and key names only, never the match itself. A scan that can't run fails.
set -uo pipefail
root="$(git rev-parse --show-toplevel)" || exit 1
cd "$root" || exit 1
history="$(mktemp)" || exit 1
messages="$(mktemp)" || exit 1
patterns="$(mktemp)" || exit 1
trap 'rm -f "$history" "$messages" "$patterns"' EXIT
separator="$(printf '\036')"

# No match is a successful scan. Invalid patterns and read errors are not.
matches() {
  grep "$@" || test "$?" -eq 1
}

history_paths() {
  matches -E -e '^diff --(git|cc) ' "$@" "$history" | awk '/^diff --git /{sub(/.* b\//, ""); path = $0; next} /^diff --cc /{sub(/^diff --cc /, ""); path = $0; next} {print path}' | sort -u
}

# A message opens with a line of the record separator and its commit or tag, which no message line can pass for.
message_refs() {
  matches -E -e "^$separator" "$@" "$messages" | awk -v mark="$separator" 'index($0, mark) == 1 {ref = substr($0, 2); next} {print ref}' | sort -u
}

# `KEY pattern` for each line of each secret .env value, read as the app reads the file; the pattern
# is an extended regex matching only that text. A path or an id isn't secret and the history may
# name it, and a value under 8 characters ("1", "true") would match anything.
env_patterns='
const env = require("node:util").parseEnv(require("node:fs").readFileSync(".env", "utf8"));
for (const [key, value] of Object.entries(env)) {
  if (!/token|key|secret|pass|auth/i.test(key)) continue;
  for (const line of value.split("\n").map((l) => l.trim()).filter((l) => l.length >= 8)) {
    console.log(key, line.replace(/[.*+?(){|[\\$]/g, "[$&]").replace(/\^/g, "\\^"));
  }
}'

# Each value goes to grep on stdin, so none is ever an argument or a file.
stored_values() {
  node -e "$env_patterns" 2>/dev/null | while read -r key pattern; do
    paths="$(printf '%s\n' "$pattern" | history_paths -f /dev/stdin)" || exit 1
    refs="$(printf '%s\n' "$pattern" | message_refs -f /dev/stdin)" || exit 1
    printf '%s\n%s\n' "$paths" "$refs" | sed "/^\$/d; s/\$/ (the value of $key)/"
  done
}

git log --all -p --cc --no-color --no-ext-diff --format= >"$history" || exit 1
git log --all --format="%x1ecommit %h%n%B" >"$messages" || exit 1
git for-each-ref refs/tags --format='%(if:equals=tag)%(objecttype)%(then)%1etag %(refname:short)%0a%(contents)%(end)' >>"$messages" || exit 1

keys='sk-[A-Za-z0-9_-]{40,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|ntn_[A-Za-z0-9]{40,}|secret_[A-Za-z0-9]{40,}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
hits="$(history_paths -e "$keys" && message_refs -e "$keys")" || exit 1

stored=''
unread=''
if [ -e .env ] || [ -L .env ]; then
  stored="$(stored_values)" || unread="couldn't read .env's values: the scan needs node and a readable .env"
fi

envs="$(git log --all --name-only --format= | matches -E '(^|/)\.env(\..+)?$' | matches -vE '\.(example|sample|template)$' | sort -u)" || exit 1

# The owner's own identifiers (email, phone, address): one extended regex per line, kept outside every repo.
personal="${PERSONAL_PATTERNS:-$HOME/.config/personal-patterns}"
mine=''
if [ -f "$personal" ]; then
  matches -vE '^[[:space:]]*(#|$)' "$personal" >"$patterns" || exit 1
  if [ -s "$patterns" ]; then
    mine="$(history_paths -i -f "$patterns")" || exit 1
  fi
fi

[ -z "$hits$stored$unread$envs$mine" ] && exit 0
[ -n "$unread" ] && printf '%s\n' "$unread"
[ -n "$hits" ] && printf 'key-shaped strings in history:\n%s\n' "$hits"
[ -n "$stored" ] && printf '.env values in history:\n%s\n' "$stored"
[ -n "$envs" ] && printf 'env files in history:\n%s\n' "$envs"
[ -n "$mine" ] && printf 'personal data in history:\n%s\n' "$mine"
exit 1
