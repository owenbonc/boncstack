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

const SHARED = ['compact-hooks.mjs', 'guard-main-checkout.mjs', 'merge-gate.mjs', 'scan-secrets.sh', 'test-queue.py'];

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

// With no list yet, a script of the same name may be the project's own: only its name on the command line replaces it.
const own = SHARED.filter((name) => !taken.includes(name));
const unclaimed = [...wanted].filter(([name, text]) => {
  const copy = path.join(scripts, name);
  return listed === null && !named.includes(name) && existsSync(copy) && !readFileSync(copy).equals(text);
});
if (write && unclaimed.length > 0) {
  process.stderr.write(
    `this project has its own ${unclaimed.map(([name]) => name).join(', ')}: compare them, then name after --write every script it takes\n`,
  );
  process.exit(1);
}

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

// Only a command exactly as an apps/ file has shown it, the older `--show-toplevel` form included, is the skill's to replace.
const ROOTS = ['"$CLAUDE_PROJECT_DIR"/', '"$(git rev-parse --show-toplevel)/', '"$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/'];
const shipped = new Set(
  taken.flatMap((name) => ROOTS.map((root) => `node ${root}scripts/${name}${root.startsWith('"$CLAUDE') ? '' : '"'}`)).flatMap((command) => [command, `${command} || exit 2`]),
);
const ours = (/** @type {{ command?: string }} */ hook) => shipped.has(hook.command ?? '');
const keep = (/** @type {Group[]} */ groups, /** @type {(hook: { command?: string }) => boolean} */ wanted) =>
  groups.map((group) => ({ ...group, hooks: (group.hooks ?? []).filter(wanted) })).filter((group) => group.hooks.length > 0);

/** The project's hooks, with those that only run a script it takes replaced by the ones shown for the app. */
function wire(/** @type {Record<string, Group[]>} */ now, /** @type {Record<string, Group[]>} */ shown) {
  /** @type {Record<string, Group[]>} */
  const hooks = {};
  for (const event of new Set([...Object.keys(now), ...Object.keys(shown)])) {
    const groups = [...keep(now[event] ?? [], (hook) => !ours(hook)), ...keep(shown[event] ?? [], ours)];
    if (groups.length > 0) hooks[event] = groups;
  }
  return hooks;
}

const apps = new URL('../apps/', import.meta.url);
for (const app of readdirSync(apps)) {
  const [, file, wiring] = /In the project's `([^`]+)`:\n\n```json\n([\s\S]*?)```/.exec(readFileSync(new URL(app, apps), 'utf8')) ?? [];
  if (!file || !wiring) continue;
  const settings = path.join(root, file);
  const now = existsSync(settings) ? JSON.parse(readFileSync(settings, 'utf8')) : {};
  const shown = JSON.parse(wiring);
  let next;
  if (shown.hooks) {
    const hooks = wire(now.hooks ?? {}, shown.hooks);
    if (isDeepStrictEqual(hooks, now.hooks ?? {})) continue;
    next = { ...now, hooks };
  } else {
    next = { ...now };
    for (const [name, events] of Object.entries(shown)) {
      const { enabled, ...nowEvents } = now[name] ?? {};
      const wired = wire(nowEvents, events);
      if (Object.keys(wired).length > 0) next[name] = enabled === undefined ? wired : { enabled, ...wired };
      else if (enabled === undefined) delete next[name];
      else next[name] = { enabled };
    }
    if (isDeepStrictEqual(next, now)) continue;
  }
  stale.push(`hooks missing or different: ${file}`);
  if (!write) continue;
  mkdirSync(path.dirname(settings), { recursive: true });
  writeFileSync(settings, `${JSON.stringify(next, null, 2)}\n`);
}
process.stdout.write(stale.length > 0 ? `${stale.join('\n')}\n` : 'shared scripts and hooks match\n');
if (own.length > 0) process.stdout.write(`the project's own, left alone: ${own.join(', ')}\n`);
if (stale.length > 0) {
  if (!write) process.exit(1);
  process.stdout.write('copied; review the diff and commit it\n');
}
