import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
  assert.match(before.stdout, /missing: scripts\/test-queue\.py/);
  assert.equal(sync('--write').status, 0);
  assert.equal(sync().status, 0);
  assert.equal(run('shasum', '-a', '256', '-c', 'scripts/shared.sha256').status, 0);
  assert.equal(run('scripts/merge-gate.mjs').status, 64);
  assert.equal(run('scripts/test-queue.py', '--help').status, 0);
});

test('an edited copy fails the checksum and is named, and nothing is written without --write', (t) => {
  const { dir, run, sync } = project(t);
  sync('--write');
  appendFileSync(path.join(dir, 'scripts', 'merge-gate.mjs'), '// local edit\n');
  assert.notEqual(run('shasum', '-a', '256', '-c', 'scripts/shared.sha256').status, 0);
  for (let i = 0; i < 2; i += 1) assert.equal(sync().stdout, 'different: scripts/merge-gate.mjs\n');
});

test("a project that takes one script keeps its own versions of the others", (t) => {
  const { dir, sync } = project(t);
  const gate = path.join(dir, 'scripts', 'merge-gate.mjs');
  mkdirSync(path.dirname(gate));
  writeFileSync(gate, '// stricter\n');
  assert.equal(sync('--write', 'compact-hooks.mjs').status, 0);
  for (const args of [[], ['--write']]) {
    const { status, stdout } = sync(...args);
    assert.equal(status, 0);
    assert.match(stdout, /own, left alone: guard-main-checkout\.mjs, merge-gate\.mjs, scan-secrets\.sh, test-queue\.py/);
  }
  assert.equal(readFileSync(gate, 'utf8'), '// stricter\n');
  assert.equal(existsSync(path.join(dir, 'scripts', 'scan-secrets.sh')), false);
  assert.equal(sync('--write', 'no-such.mjs').status, 64);
});

test('wires every app to run the scripts, and leaves the hooks and settings of the project alone', (t) => {
  const { dir, sync } = project(t);
  const antigravity = path.join(dir, '.agents', 'hooks.json');
  const claude = path.join(dir, '.claude', 'settings.json');
  const codex = path.join(dir, '.codex', 'hooks.json');
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
  const own = { type: 'command', command: 'node scripts/own.mjs' };
  const kept = [
    'scripts/scan-secrets.sh',
    'node tools/scripts/merge-gate.mjs --check',
    'node scripts/merge-gate.mjs',
    'node scripts/own.mjs && node scripts/guard-main-checkout.mjs',
    'node scripts/wrap.mjs scripts/guard-main-checkout.mjs',
    'node .claude/scripts/guard-main-checkout.mjs',
  ].map((command) => ({ type: 'command', command, timeout: 30 }));
  mkdirSync(path.dirname(antigravity));
  writeFileSync(
    antigravity,
    JSON.stringify({
      'lint-checker': { PostToolUse: [{ matcher: 'run_command', hooks: [own] }] },
      'guard-main-checkout': { enabled: false },
    }),
  );
  mkdirSync(path.dirname(claude));
  writeFileSync(
    claude,
    JSON.stringify({
      permissions: { allow: ['Bash(ls)'] },
      hooks: {
        PreToolUse: [{ matcher: 'Edit', hooks: [own, { type: 'command', command: 'node "$CLAUDE_PROJECT_DIR"/scripts/guard-main-checkout.mjs' }] }],
        Stop: [{ hooks: kept }],
      },
    }),
  );
  assert.match(sync().stdout, /hooks missing or different: \.agents\/hooks\.json/);
  assert.match(sync().stdout, /hooks missing or different: \.claude\/settings\.json\nhooks missing or different: \.codex\/hooks\.json/);
  assert.equal(existsSync(codex), false);
  sync('--write');
  assert.equal(sync().status, 0);
  assert.deepEqual(read(antigravity)['lint-checker'], { PostToolUse: [{ matcher: 'run_command', hooks: [own] }] });
  assert.equal(read(antigravity)['guard-main-checkout'].enabled, false);
  assert.match(read(antigravity)['guard-main-checkout'].PreToolUse[0].matcher, /edit_file/);
  assert.deepEqual(read(claude).permissions, { allow: ['Bash(ls)'] });
  assert.deepEqual(read(claude).hooks.PreToolUse[0], { matcher: 'Edit', hooks: [own] });
  assert.deepEqual(read(claude).hooks.Stop, [{ hooks: kept }]);
  assert.equal(read(claude).hooks.PreToolUse.length, 2);
  assert.match(read(codex).hooks.PreToolUse[0].matcher, /apply_patch/);
});

test("stops before it replaces a project's own script that nobody named", (t) => {
  const { dir, sync } = project(t);
  const scan = path.join(dir, 'scripts', 'scan-secrets.sh');
  mkdirSync(path.dirname(scan));
  writeFileSync(scan, '# mine\n');
  const refused = sync('--write');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /its own scan-secrets\.sh/);
  assert.equal(readFileSync(scan, 'utf8'), '# mine\n');
  assert.equal(existsSync(path.join(dir, 'scripts', 'shared.sha256')), false);
  assert.equal(sync('--write', 'scan-secrets.sh').status, 0);
});

test('wires only the scripts a project takes', (t) => {
  const { dir, sync } = project(t);
  sync('--write', 'compact-hooks.mjs');
  const { hooks } = JSON.parse(readFileSync(path.join(dir, '.codex', 'hooks.json'), 'utf8'));
  assert.deepEqual(Object.keys(hooks), ['SessionStart']);
  assert.equal(existsSync(path.join(dir, '.agents', 'hooks.json')), false);
});

test('every script runs when the skill is loaded through a linked folder', (t) => {
  const { dir, run } = project(t);
  const linked = path.join(dir, 'linked');
  symlinkSync(templates, linked);
  assert.equal(run('node', path.join(linked, 'merge-gate.mjs')).status, 64);
  assert.equal(run(path.join(linked, 'test-queue.py'), '--help').status, 0);
  assert.equal(run('node', path.join(linked, 'strip-comments.mjs')).status, 64);
  assert.equal(run('node', path.join(linked, 'sync-scripts.mjs')).status, 1);
  const hook = spawnSync('node', [path.join(linked, 'compact-hooks.mjs')], { input: 'not json', encoding: 'utf8' });
  assert.match(hook.stderr, /compact-hooks:/);
});
