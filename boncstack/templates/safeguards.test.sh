#!/bin/bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
holder_pid=''
verify_pid=''
cleanup() {
  [ -n "$holder_pid" ] && kill "$holder_pid" 2>/dev/null || true
  [ -n "$verify_pid" ] && kill "$verify_pid" 2>/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT
cd "$tmp"
reject() {
  if "$@" >"$tmp/rejected" 2>&1; then echo "Unexpected success: $1"; exit 1; fi
}
no_match() {
  test -f "$2"
  if grep -q "$1" "$2"; then echo "Unexpected match: $1"; exit 1; fi
}
reject bash "$here/verify.sh" secrets
git init -q repo
cd repo
git config user.name 'Owen Yan'
git config user.email '100368790+owenbonc@users.noreply.github.com'
git commit --allow-empty -qm base
echo 'body{}/*hidden*/' > style.css
ln -s ../outside.css link.css
echo 'private' > ../outside.css
git add .
git commit -qm fixtures
echo 'dirty' > style.css
node "$here/strip-comments.mjs" HEAD~1 ../review
test "$(cat ../review/style.css)" = 'body{}'
test ! -e ../review/link.css
reject node "$here/strip-comments.mjs" HEAD~1 ../review
# verify.sh is only as good as the scan it calls: a failed scan or bad lock is NOT READY, and a bad lock never skips secrets.
mkdir scripts
cp "$here/verify.sh" "$here/scan-secrets.sh" "$here/test-queue.py" scripts/
export PERSONAL_PATTERNS="$tmp/patterns"
scripts/verify.sh secrets
mkdir ../bin
cat > ../bin/pnpm <<'SH'
#!/bin/bash
if [ "$1" = exec ]; then
  shift
  exec "$@"
fi
if [ "$1" = lint ]; then
  echo stale-lint-output
fi
exit 0
SH
cat > ../bin/vitest <<'SH'
#!/bin/bash
[ "$1" = run ] || exit 1
echo ran > ../vitest-ran
SH
chmod +x ../bin/pnpm ../bin/vitest
shasum -a 256 scripts/scan-secrets.sh scripts/test-queue.py > scripts/shared.sha256
PATH="$tmp/bin:$PATH" VERIFY_LOCK="$tmp/verify.lock" scripts/verify.sh
test "$(cat ../vitest-ran)" = ran
cp -p scripts/test-queue.py "$tmp/test-queue.py.bak"
printf '\n# tampered\n' >> scripts/test-queue.py
reject env PATH="$tmp/bin:$PATH" VERIFY_LOCK="$tmp/verify.lock" scripts/verify.sh
grep -q '^shared     FAIL$' "$tmp/rejected"
mv "$tmp/test-queue.py.bak" scripts/test-queue.py
scripts/test-queue.py --lock "$tmp/wait.lock" sh -c 'echo held > "$1"; i=0; while [ ! -f "$2" ] && [ "$i" -lt 100 ]; do i=$((i+1)); sleep 0.05; done' _ "$tmp/held" "$tmp/release" &
holder_pid=$!
for _ in $(seq 1 100); do [ -f "$tmp/held" ] && break; sleep 0.05; done
test -f "$tmp/held"
PATH="$tmp/bin:$PATH" VERIFY_LOCK="$tmp/wait.lock" scripts/verify.sh >"$tmp/wait.out" 2>"$tmp/wait.err" &
verify_pid=$!
for _ in $(seq 1 60); do grep -q "^test: waiting for $tmp/wait.lock\$" "$tmp/wait.err" && break; sleep 0.05; done
grep -q "^test: waiting for $tmp/wait.lock\$" "$tmp/wait.err"
touch "$tmp/release"
wait "$verify_pid"
wait "$holder_pid"
holder_pid=''
verify_pid=''
grep -q '^READY$' "$tmp/wait.out"
no_match 'waiting for' "$tmp/wait.out"
ln -s "$tmp/verify.lock" "$tmp/bad.lock"
reject env PATH="$tmp/bin:$PATH" VERIFY_LOCK="$tmp/bad.lock" scripts/verify.sh
grep -q '^test       FAIL$' "$tmp/rejected"
grep -q '^build      ok$' "$tmp/rejected"
grep -q '^secrets    ok$' "$tmp/rejected"
no_match 'stale-lint-output' "$tmp/rejected"
# verify.sh secrets forwards extra refs so pre-push can scan pushed OIDs that aren't HEAD.
git checkout -qb other
printf '%s%s\n' 'sk_live_' 'A1b2C3A1b2C3A1b2C3A1b2C3' > leak.txt
git add leak.txt
git commit -qm 'other branch secret'
other_oid="$(git rev-parse HEAD)"
git checkout -q -
scripts/verify.sh secrets
reject scripts/verify.sh secrets "$other_oid"
echo '[' > "$PERSONAL_PATTERNS"
reject scripts/verify.sh secrets
rm "$PERSONAL_PATTERNS" scripts/scan-secrets.sh
reject scripts/verify.sh secrets
# agent-setup.sh resets the tree, so it refuses the main checkout, unsaved work and a branch with work on it.
reject sh "$here/agent-setup.sh" HEAD
grep -q "not the main checkout" "$tmp/rejected"
git worktree add -q -b linked ../linked
echo 'unsaved' > ../linked/new.txt
(cd ../linked && reject sh "$here/agent-setup.sh" HEAD)
grep -q "uncommitted work" "$tmp/rejected"
test "$(cat ../linked/new.txt)" = unsaved
git init -q --bare ../origin.git
git remote add origin ../origin.git
git push -q origin HEAD:main
(cd ../linked && git add new.txt && git commit -qm unpushed && git push -q origin linked && reject sh "$here/agent-setup.sh" origin/main)
grep -q "already has work" "$tmp/rejected"
test "$(git -C ../linked log -1 --format=%s)" = unpushed
# A new worktree may start from the default branch with an older or newer base: neither is work. Only the reset
# is under test, so what follows it is stubbed.
git branch phase && git worktree add -q ../ahead phase
(cd ../ahead && git commit -q --allow-empty -m 'phase work' && git push -q origin phase)
git commit -q --allow-empty -m 'main moved' && git push -q origin HEAD:main && git fetch -q origin
git worktree add -q -b fresh ../fresh origin/main
(cd ../fresh && PATH="$tmp/bin:$PATH" sh "$here/agent-setup.sh" origin/phase)
test "$(git -C ../fresh log -1 --format=%s)" = 'phase work'
(cd ../fresh && PATH="$tmp/bin:$PATH" sh "$here/agent-setup.sh" origin/phase)
echo 'Safeguards passed'
