#!/usr/bin/env node
// Usage, from a project: node "$SKILL_DIR/templates/sync-scripts.mjs" [--write]
// The scripts below are the same in every project, so this skill holds the only version anyone edits. It lists
// a project's missing or different copies (exit 1), or with --write copies them in and records their checksums
// in scripts/shared.sha256, which verify.sh checks wherever it runs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SHARED = ['compact-hooks.mjs', 'guard-main-checkout.mjs', 'merge-gate.mjs', 'scan-secrets.sh'];

const args = process.argv.slice(2);
if (args.some((arg) => arg !== '--write')) {
  process.stderr.write('usage: node sync-scripts.mjs [--write]\n');
  process.exit(64);
}
const write = args.includes('--write');
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const scripts = path.join(root, 'scripts');

const wanted = new Map(SHARED.map((name) => [name, readFileSync(new URL(name, import.meta.url))]));
const sums = [...wanted]
  .map(([name, text]) => `${createHash('sha256').update(text).digest('hex')}  scripts/${name}\n`)
  .join('');
wanted.set('shared.sha256', Buffer.from(sums));

const stale = [];
for (const [name, text] of wanted) {
  const copy = path.join(scripts, name);
  const state = !existsSync(copy) ? 'missing' : readFileSync(copy).equals(text) ? null : 'different';
  if (!state) continue;
  stale.push(`${state}: scripts/${name}`);
  if (!write) continue;
  mkdirSync(scripts, { recursive: true });
  writeFileSync(copy, text);
  if (name !== 'shared.sha256') chmodSync(copy, 0o755);
}
process.stdout.write(stale.length > 0 ? `${stale.join('\n')}\n` : 'shared scripts match\n');
if (stale.length > 0) {
  if (!write) process.exit(1);
  process.stdout.write('copied; review the diff and commit it\n');
}
