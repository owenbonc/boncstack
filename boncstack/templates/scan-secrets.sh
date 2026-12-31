#!/bin/bash
# Scans HEAD, remotes, tags and any passed refs (merge resolutions, commit metadata and tag names/messages included)
# for secrets and personal data, because a key or a CV line deleted later still leaks once pushed. Prints paths,
# commits, tags and key names only, never the match itself. A scan that can't run fails.
set -uo pipefail
root="$(git rev-parse --show-toplevel)" || exit 1
cd "$root" || exit 1
tmp="$(mktemp -d)" || exit 1
trap 'trap "" HUP INT TERM; rm -rf "$tmp"' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
chmod 700 "$tmp" || exit 1
history="$tmp/history"
messages="$tmp/messages"
patterns="$tmp/patterns"

rand="$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')" || exit 1
[ "${#rand}" -eq 32 ] || exit 1
marker="__SCAN_${rand}__"

refs=(HEAD --remotes --tags)
for ref in ${1+"$@"}; do
  [ -z "$ref" ] && continue
  oid="$(git rev-parse --verify --quiet --end-of-options "$ref^{commit}")" || {
    printf 'scan-secrets: invalid ref: %s\n' "$ref" >&2
    exit 1
  }
  refs+=("$oid")
done

# No match is a successful scan. Invalid patterns and read errors are not.
matches() {
  grep "$@" || test "$?" -eq 1
}

matching_lines() {
  local header=$1
  shift
  if [ "$1" != urls ]; then
    matches -E -e "$header" "$@"
    return
  fi
  matches -E -e "$header" -e '://.*@' "$2" | awk -v header="$header" '
    $0 ~ header { print; next }
    {
      while (match($0, /[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^:[:space:]\/@?#]*:[^[:space:]\/@?#]+@([a-zA-Z0-9_.-]+|\[[a-fA-F0-9:.]+\])/)) {
        url = substr($0, RSTART, RLENGTH)
        $0 = substr($0, RSTART + RLENGTH)
        sub(/^[^:]+:\/\/[^:]*:/, "", url)
        split(url, parts, "@")
        gsub(/%[[:xdigit:]][[:xdigit:]]/, "_", parts[1])
        if (length(parts[1]) < 8 || tolower(parts[1]) ~ /^(password|changeme|\$[a-z_][a-z0-9_]*|\$\{[^}]+\})$/) continue
        if (tolower(parts[2]) ~ /^(localhost|\[::1\]|127\.0\.0\.1)$|(^|\.)example\.com$/) continue
        print "hit"
        next
      }
    }'
}

history_paths() {
  matching_lines '^diff --(git|cc) ' "$@" "$history" | awk '/^diff --git /{sub(/.* b\//, ""); path = $0; next} /^diff --cc /{sub(/^diff --cc /, ""); path = $0; next} {print path}' | sort -u
}

message_refs() {
  matching_lines "^$marker" "$@" "$messages" | awk -v mark="$marker" 'index($0, mark) == 1 {ref = substr($0, length(mark) + 1); next} {print ref}' | sort -u
}

# `kind KEY pattern` for each line of each secret .env value, read as the app reads the file; the pattern
# is an extended regex matching only that text. A path or an id isn't secret and the history may
# name it, and a value under 8 characters ("1", "true") would match anything.
env_patterns='
const { readFileSync } = require("node:fs");
const env = require("node:util").parseEnv(readFileSync(".env", "utf8"));
let report = process.argv[1] === "redact" ? readFileSync(0, "utf8") : null;
function emit(kind, key, value) {
  for (const line of value.split("\n").map((l) => l.trim()).filter((l) => l.length >= 8)) {
    if (report !== null) report = report.replaceAll(line, "[redacted]");
    else console.log(kind, key, line.replace(/[.*+?(){|[\\$]/g, "[$&]").replace(/\^/g, "\\^"));
  }
}
for (const [key, value] of Object.entries(env)) {
  if (/token|key|secret|pass|auth/i.test(key)) emit("value", key, value);
  const password = URL.parse(value)?.password;
  if (!password) continue;
  let decoded = password;
  try { decoded = decodeURIComponent(password); } catch {} // A percent sign can be literal.
  if (decoded.length < 8 || /^(password|changeme|\$[a-z_]\w*|\$\{[^}]+\})$/i.test(decoded)) continue;
  emit("password", key, decoded);
  if (decoded !== password) emit("password", key, password);
}
if (report !== null) process.stdout.write(report);'

# Each value goes to grep on stdin, so none is ever an argument or a file.
stored_values() {
  node -e "$env_patterns" 2>/dev/null | while read -r kind key pattern; do
    label="the value of $key"
    [ "$kind" = password ] && label="the password in $key"
    paths="$(printf '%s\n' "$pattern" | history_paths -f /dev/stdin)" || exit 1
    refs="$(printf '%s\n' "$pattern" | message_refs -f /dev/stdin)" || exit 1
    printf '%s\n%s\n' "$paths" "$refs" | sed "/^\$/d; s/\$/ ($label)/"
  done
}

git log "${refs[@]}" -p --cc --no-color --no-ext-diff --format= >"$history" || exit 1
git log "${refs[@]}" --format="${marker}commit %h%n%an <%ae>%n%cn <%ce>%n%B" >"$messages" || exit 1
git for-each-ref refs/tags --format="${marker}tag %(refname:short)%0a%(refname:short)%(if:equals=tag)%(objecttype)%(then)%0a%(taggername) %(taggeremail)%0a%(contents)%(end)" >>"$messages" || exit 1

common_keys='([sr]k_(live|test)_|whsec_)[A-Za-z0-9]{24,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|ntn_[A-Za-z0-9]{40,}|secret_[A-Za-z0-9]{40,}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
keys="(^|[^A-Za-z0-9_-])sk-[A-Za-z0-9_-]{40,}|$common_keys"
redact_keys="sk-[A-Za-z0-9_-]{40,}|$common_keys"
hits="$( (history_paths -e "$keys" && message_refs -e "$keys" && history_paths urls && message_refs urls) | sort -u )" || exit 1

stored=''
unread=''
if [ -e .env ] || [ -L .env ]; then
  stored="$(stored_values)" || unread="couldn't read .env's values: the scan needs node and a readable .env"
fi

envs="$(git log "${refs[@]}" --name-only --format= | matches -E '(^|/)\.env(\..+)?$' | matches -vE '\.(example|sample|template)$' | sort -u)" || exit 1

# The owner's own identifiers (email, phone, address): one extended regex per line, kept outside every repo.
personal="${PERSONAL_PATTERNS:-$HOME/.config/personal-patterns}"
mine=''
if [ -e "$personal" ] || [ -L "$personal" ]; then
  if [ ! -f "$personal" ] || [ ! -r "$personal" ]; then
    printf 'scan-secrets: unreadable personal patterns: %s\n' "$personal" >&2
    exit 1
  fi
  matches -vE '^[[:space:]]*(#|$)' "$personal" >"$patterns" || exit 1
  if [ -s "$patterns" ]; then
    mine="$( (history_paths -i -f "$patterns" && message_refs -i -f "$patterns") | sort -u )" || exit 1
  fi
fi

[ -z "$hits$stored$unread$envs$mine" ] && exit 0
# A reported path or tag can itself contain a secret.
redact() {
  if [ -f .env ] && [ -z "$unread" ]; then
    node -e "$env_patterns" redact 2>/dev/null
  else
    cat
  fi
}
redact_personal() {
  if [ -s "$patterns" ]; then
    awk '
      NR == FNR {
        p = tolower($0)
        gsub(/\[:upper:\]/, "[:lower:]", p)
        pats[++n] = p
        next
      }
      {
        for (i = 1; i <= n; i++) {
          out = ""
          s = $0
          ls = tolower(s)
          while (match(ls, pats[i])) {
            if (RLENGTH == 0) break
            out = out substr(s, 1, RSTART - 1) "[redacted]"
            s = substr(s, RSTART + RLENGTH)
            ls = substr(ls, RSTART + RLENGTH)
          }
          $0 = out s
        }
        print
      }
    ' "$patterns" -
  else
    cat
  fi
}
{
  [ -n "$unread" ] && printf '%s\n' "$unread"
  [ -n "$hits" ] && printf 'keys or URL credentials in history:\n%s\n' "$hits"
  [ -n "$stored" ] && printf '.env values in history:\n%s\n' "$stored"
  [ -n "$envs" ] && printf 'env files in history:\n%s\n' "$envs"
  [ -n "$mine" ] && printf 'personal data in history:\n%s\n' "$mine"
} | redact | redact_personal | sed -E "s/($redact_keys)/[redacted]/g"
exit 1
