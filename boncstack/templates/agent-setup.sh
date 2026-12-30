#!/bin/sh
# Run it once, first: the reset discards anything already on this branch.
set -eu
base="${1:?usage: scripts/agent-setup.sh <base-ref>, e.g. origin/phase-2}"
common="$(git rev-parse --path-format=absolute --git-common-dir)"
main="$(dirname "$common")"
# The reset would discard the owner's live checkout, or work an earlier agent left uncommitted.
if [ "$(git rev-parse --absolute-git-dir)" = "$common" ]; then
  echo 'Run this in a linked worktree, not the main checkout.' >&2
  exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
  echo 'This worktree has uncommitted work: commit it or move it first.' >&2
  exit 1
fi

git -c credential.helper= -c credential.helper='!gh auth git-credential' fetch -q origin
git reset -q --hard "$base"
git config user.name "Owen Yan"
git config user.email "100368790+owenbonc@users.noreply.github.com"
pnpm install --frozen-lockfile --prefer-offline
# Secrets stay in the main checkout; link, never copy, and never print them.
if [ ! -e .env ] && [ -e "$main/.env" ]; then ln -s "$main/.env" .env; fi
