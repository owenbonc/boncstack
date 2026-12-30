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
echo 'Safeguards passed'
