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
export PERSONAL_PATTERNS="$tmp/patterns"
bash "$here/verify.sh" secrets
echo '[' > "$PERSONAL_PATTERNS"
reject bash "$here/verify.sh" secrets
echo 'fixture-unmatched' > "$PERSONAL_PATTERNS"
touch .env
git add .env
git commit -qm 'Synthetic environment file'
reject bash "$here/verify.sh" secrets
mkdir ../bin
printf '%s\n' '#!/bin/sh' 'if [ "$1" = log ]; then exit 77; fi' "exec $(command -v git) \"\$@\"" > ../bin/git
chmod +x ../bin/git
git checkout -q HEAD~1
PATH="$tmp/bin:$PATH" reject bash "$here/verify.sh" secrets
echo 'Safeguards passed'
