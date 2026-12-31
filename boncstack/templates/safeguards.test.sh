#!/bin/bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
reject() {
  if "$@" >"$tmp/rejected" 2>&1; then echo "Unexpected success: $1"; exit 1; fi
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
# verify.sh is only as good as the scan it calls: a failed scan is NOT READY, a missing one too.
mkdir scripts
cp "$here/verify.sh" "$here/scan-secrets.sh" scripts/
export PERSONAL_PATTERNS="$tmp/patterns"
scripts/verify.sh secrets
mkdir ../bin
cat > ../bin/pnpm <<'SH'
#!/bin/bash
[ "$1" = test ] || exit 0
[ "$(cat "$VERIFY_LOCK/pid")" = "$PPID" ] || exit 1
if [ -f ../terminate ]; then kill -TERM "$PPID"; fi
SH
chmod +x ../bin/pnpm
shasum -a 256 scripts/scan-secrets.sh > scripts/shared.sha256
(
  export PATH="$tmp/bin:$PATH" VERIFY_LOCK="$tmp/verify.lock"
  export HOLDER=$$ POLLS="$tmp/polls"
  cat > ../bin/sleep <<'SH'
#!/bin/bash
echo poll >> "$POLLS"
case $(wc -l < "$POLLS" | tr -d ' ') in
  1) echo "$HOLDER" > "$VERIFY_LOCK/pid" ;;
  2) test "$(cat "$VERIFY_LOCK/pid")" = "$HOLDER" ;;
  *) rm -f "$VERIFY_LOCK/pid" && rmdir "$VERIFY_LOCK" ;;
esac
SH
  chmod +x ../bin/sleep
  mkdir "$VERIFY_LOCK"
  scripts/verify.sh > ../wait-log 2>&1 &
  waiter=$!
  wait "$waiter"
  test ! -e "$VERIFY_LOCK"
  mkdir "$VERIFY_LOCK"
  echo "$waiter" > "$VERIFY_LOCK/pid"
  scripts/verify.sh
  test ! -e "$VERIFY_LOCK"
  test "$(wc -l < ../polls)" -eq 3
  mkdir "$VERIFY_LOCK"
  touch "$VERIFY_LOCK/pid"
  scripts/verify.sh
  test ! -e "$VERIFY_LOCK"
  test "$(wc -l < ../polls)" -eq 3
  test "$(grep -Fc "$VERIFY_LOCK" ../wait-log)" = 1
  grep -Fq "Waiting for PID $HOLDER to release $VERIFY_LOCK" ../wait-log
  touch ../terminate
  reject scripts/verify.sh
  test ! -e "$VERIFY_LOCK"
  rm ../terminate
  mkdir ../target
  ln -s "$tmp/target" "$VERIFY_LOCK"
  reject scripts/verify.sh
  grep -q "Cannot acquire" ../rejected
  rm "$VERIFY_LOCK"
  chmod 500 ../target
  VERIFY_LOCK="$tmp/target" reject scripts/verify.sh
  grep -q "Cannot acquire" ../rejected
  chmod 700 ../target
  cat > ../bin/mkdir <<'SH'
#!/bin/bash
if [ ! -f ../released ]; then touch ../released; exit 1; fi
exec /bin/mkdir "$@"
SH
  chmod +x ../bin/mkdir
  scripts/verify.sh
  test ! -e "$VERIFY_LOCK"
  cat > ../bin/ln <<'SH'
#!/bin/bash
echo "$HOLDER" > "$VERIFY_LOCK/pid"
exec /bin/ln "$@"
SH
  chmod +x ../bin/ln
  reject scripts/verify.sh
  test "$(cat "$VERIFY_LOCK/pid")" = "$HOLDER"
)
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
