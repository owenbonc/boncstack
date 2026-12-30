#!/usr/bin/env node
// Usage, from a project: node "$SKILL_DIR/templates/sync-scripts.mjs" [--write [<script>...]]
// This skill holds the only version anyone edits of the scripts projects share. A project's scripts/shared.sha256
// lists the ones it takes; every other script there is the project's own and is never touched. Alone, this lists
// missing or different copies (exit 1). With --write it copies them in and records their checksums, which verify.sh
// checks wherever it runs. Named scripts join the project's list, and a project with no list takes them all.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SHARED = ['compact-hooks.mjs', 'guard-main-checkout.mjs', 'merge-gate.mjs', 'scan-secrets.sh'];

const [flag, ...named] = process.argv.slice(2);
if ((flag !== undefined && flag !== '--write') || named.some((name) => !SHARED.includes(name))) {
  process.stderr.write(`usage: node sync-scripts.mjs [--write [<script>...]]\nscripts: ${SHARED.join(', ')}\n`);
  process.exit(64);
}
const write = flag === '--write';
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const scripts = path.join(root, 'scripts');
const list = path.join(scripts, 'shared.sha256');
const listed = existsSync(list) ? readFileSync(list, 'utf8') : null;
const taken = SHARED.filter((name) => named.includes(name) || (listed?.includes(`  scripts/${name}\n`) ?? named.length === 0));

const wanted = new Map(taken.map((name) => [name, readFileSync(new URL(name, import.meta.url))]));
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
const own = SHARED.filter((name) => !taken.includes(name));
if (own.length > 0) process.stdout.write(`the project's own, left alone: ${own.join(', ')}\n`);
if (stale.length > 0) {
  if (!write) process.exit(1);
  process.stdout.write('copied; review the diff and commit it\n');
}
