#!/usr/bin/env node
// Usage, from a project: node "$SKILL_DIR/templates/sync-scripts.mjs" [--write [<script>...]]
// This skill holds the only version anyone edits of the scripts projects share. A project's scripts/shared.sha256
// lists the ones it takes; every other script there is the project's own and is never touched. Alone, this lists
// missing or different copies (exit 1). With --write it copies them in and records their checksums, which verify.sh
// checks wherever it runs. Named scripts join the project's list, and a project with no list takes them all.
// The hooks that run them are compared too, against the wiring each apps/ file shows, and --write puts them in
// the project's file for that app. Hooks and settings of the project's own stay as they are.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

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

/** @typedef {{ matcher?: string, hooks: { type: string, command: string }[] }} Group */

const running = (/** @type {string[]} */ names) => (/** @type {{ command?: string }} */ hook) =>
  names.some((name) => hook.command?.includes(`scripts/${name}`));
const keep = (/** @type {Group[]} */ groups, /** @type {(hook: { command?: string }) => boolean} */ wanted) =>
  groups.map((group) => ({ ...group, hooks: group.hooks.filter(wanted) })).filter((group) => group.hooks.length > 0);

/** A project's file with an app's hooks for the scripts it takes, and none for a shared script it doesn't have. */
function wire(/** @type {{ hooks?: Record<string, Group[]> }} */ settings, /** @type {Record<string, Group[]>} */ shown) {
  const replaced = running(SHARED.filter((name) => taken.includes(name) || !existsSync(path.join(scripts, name))));
  /** @type {Record<string, Group[]>} */
  const hooks = {};
  for (const event of new Set([...Object.keys(settings.hooks ?? {}), ...Object.keys(shown)])) {
    const groups = [
      ...keep(settings.hooks?.[event] ?? [], (hook) => !replaced(hook)),
      ...keep(shown[event] ?? [], running(taken)),
    ];
    if (groups.length > 0) hooks[event] = groups;
  }
  return { ...settings, hooks };
}

const apps = new URL('../apps/', import.meta.url);
for (const app of readdirSync(apps)) {
  const [, file, wiring] = /In the project's `([^`]+)`:\n\n```json\n([\s\S]*?)```/.exec(readFileSync(new URL(app, apps), 'utf8')) ?? [];
  if (!file || !wiring) continue;
  const settings = path.join(root, file);
  const now = existsSync(settings) ? JSON.parse(readFileSync(settings, 'utf8')) : { hooks: {} };
  const next = wire(now, JSON.parse(wiring).hooks);
  if (isDeepStrictEqual(next.hooks, now.hooks ?? {})) continue;
  stale.push(`hooks missing or different: ${file}`);
  if (!write) continue;
  mkdirSync(path.dirname(settings), { recursive: true });
  writeFileSync(settings, `${JSON.stringify(next, null, 2)}\n`);
}
process.stdout.write(stale.length > 0 ? `${stale.join('\n')}\n` : 'shared scripts and hooks match\n');
const own = SHARED.filter((name) => !taken.includes(name));
if (own.length > 0) process.stdout.write(`the project's own, left alone: ${own.join(', ')}\n`);
if (stale.length > 0) {
  if (!write) process.exit(1);
  process.stdout.write('copied; review the diff and commit it\n');
}
