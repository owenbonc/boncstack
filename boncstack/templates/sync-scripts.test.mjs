import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const templates = fileURLToPath(new URL('.', import.meta.url));

function project(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'sync-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', dir]);
  const run = (command, ...args) => spawnSync(command, args, { cwd: dir, encoding: 'utf8' });
  return { dir, run, sync: (...args) => run('node', path.join(templates, 'sync-scripts.mjs'), ...args) };
}

test('reports missing copies, writes them, then agrees', (t) => {
  const { run, sync } = project(t);
  const before = sync();
  assert.equal(before.status, 1);
  assert.match(before.stdout, /missing: scripts\/scan-secrets\.sh/);
  assert.equal(sync('--write').status, 0);
  assert.equal(sync().status, 0);
  assert.equal(run('shasum', '-a', '256', '-c', 'scripts/shared.sha256').status, 0);
  assert.equal(run('scripts/merge-gate.mjs').status, 64);
});

test('an edited copy fails the checksum and is named, and nothing is written without --write', (t) => {
  const { dir, run, sync } = project(t);
  sync('--write');
  appendFileSync(path.join(dir, 'scripts', 'merge-gate.mjs'), '// local edit\n');
  assert.notEqual(run('shasum', '-a', '256', '-c', 'scripts/shared.sha256').status, 0);
  for (let i = 0; i < 2; i += 1) assert.equal(sync().stdout, 'different: scripts/merge-gate.mjs\n');
});

test('every script runs when the skill is loaded through a linked folder', (t) => {
  const { dir, run } = project(t);
  const linked = path.join(dir, 'linked');
  symlinkSync(templates, linked);
  assert.equal(run('node', path.join(linked, 'merge-gate.mjs')).status, 64);
  assert.equal(run('node', path.join(linked, 'strip-comments.mjs')).status, 64);
  assert.equal(run('node', path.join(linked, 'sync-scripts.mjs')).status, 1);
  const hook = spawnSync('node', [path.join(linked, 'compact-hooks.mjs')], { input: 'not json', encoding: 'utf8' });
  assert.match(hook.stderr, /compact-hooks:/);
});
