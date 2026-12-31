import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const skill = fileURLToPath(new URL('../boncstack/', import.meta.url));
const read = (file) => readFileSync(path.join(skill, file), 'utf8');
const files = readdirSync(skill, { recursive: true }).filter((file) => file.endsWith('.md'));

test('only the app files name a model or an app-only tool', () => {
  const bound = /\b(?:Opus|Sonnet|Haiku|Astra|Luna|GPT-\d|Carbon|Neon|Hydrogen|SendMessage|spawn_agent|invoke_subagent)\b|~\/\.(?:claude|codex|gemini)\/|isolation: "worktree"/;
  for (const file of files.filter((name) => !name.startsWith('apps'))) {
    read(file).split('\n').forEach((line, i) => assert.doesNotMatch(line, bound, `${file}:${i + 1}`));
  }
});

test('every app file fills all three tiers and is listed in environment.md', () => {
  const apps = files.filter((name) => name.startsWith('apps'));
  assert.deepEqual(apps.map((name) => path.basename(name)).sort(), ['antigravity.md', 'claude-code.md', 'codex.md', 'other.md']);
  for (const app of apps) assert.ok(read('environment.md').includes(`apps/${path.basename(app)}`), app);
  for (const app of ['apps/antigravity.md', 'apps/claude-code.md', 'apps/codex.md']) {
    for (const tier of ['Strong', 'Standard', 'Light']) assert.match(read(app), new RegExp(`^\\| ${tier} \\| \\S`, 'm'), app);
  }
});

test('every file the rules point at exists', () => {
  for (const file of files) {
    for (const [, target] of read(file).matchAll(/`((?:templates|apps)\/[\w.-]+\.\w+)`/g)) {
      if (target.includes('<')) continue;
      assert.doesNotThrow(() => read(target), `${file} → ${target}`);
    }
  }
});

function wired(app) {
  const { hooks } = JSON.parse(/```json\n([\s\S]*?)```/.exec(read(app))[1]);
  return (event) => hooks[event][0].hooks[0].command;
}

for (const [app, edit] of [
  ['apps/claude-code.md', (file) => ({ tool_name: 'Edit', tool_input: { file_path: file } })],
  ['apps/codex.md', (file) => ({ tool_name: 'apply_patch', tool_input: { command: `*** Begin Patch\n*** Update File: ${file}\n*** End Patch` } })],
]) {
  test(`${app}: its hook commands guard the main checkout and put the note back`, (t) => {
    const main = realpathSync(mkdtempSync(path.join(tmpdir(), 'app hooks-')));
    const linked = `${main} linked`;
    t.after(() => [main, linked].forEach((dir) => rmSync(dir, { recursive: true, force: true })));
    const git = (...args) => execFileSync('git', ['-C', main, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args]);
    git('init', '-q');
    execFileSync('node', [path.join(skill, 'templates', 'sync-scripts.mjs'), '--write'], { cwd: main });
    mkdirSync(path.join(main, 'src'));
    writeFileSync(path.join(main, 'src', 'a.txt'), 'a\n');
    git('add', '-A');
    git('commit', '-qm', 'base');
    git('worktree', 'add', '-q', '-b', 'work', linked);
    const { CLAUDE_PROJECT_DIR, ...env } = process.env;
    const run = (command, root, input) =>
      spawnSync('sh', ['-c', command], {
        cwd: path.join(root, 'src'),
        env: app.includes('claude') ? { ...env, CLAUDE_PROJECT_DIR: root } : env,
        input: JSON.stringify({ cwd: path.join(root, 'src'), session_id: 's1', ...input }),
        encoding: 'utf8',
      });
    const command = wired(app);

    assert.equal(run(command('PreToolUse'), main, edit('a.txt')).status, 2);
    assert.equal(run(command('PreToolUse'), linked, edit('a.txt')).status, 0);
    assert.equal(run(command('PreToolUse'), linked, edit(path.join(main, 'a.txt'))).status, 2);

    const note = path.join(main, 'note.md');
    writeFileSync(note, '# Note\n\n## Next, in order\n1. Merge auth.\n');
    writeFileSync(path.join(main, '.resume-note'), note);
    const back = run(command('SessionStart'), main, { hook_event_name: 'SessionStart', source: 'compact' });
    assert.match(back.stdout, /Merge auth/);

    // Codex reads its hooks from the main checkout, so they run its scripts whatever branch a worktree is on.
    const guard = path.join('scripts', 'guard-main-checkout.mjs');
    rmSync(path.join(linked, guard));
    assert.equal(run(command('PreToolUse'), linked, edit('a.txt')).status, app.includes('codex') ? 0 : 2);
    rmSync(path.join(main, guard));
    assert.equal(run(command('PreToolUse'), main, edit('a.txt')).status, 2);
  });
}

test('apps/antigravity.md: its hook command guards the main checkout via JSON deny', (t) => {
  const main = realpathSync(mkdtempSync(path.join(tmpdir(), 'app hooks-')));
  const linked = `${main} linked`;
  t.after(() => [main, linked].forEach((dir) => rmSync(dir, { recursive: true, force: true })));
  const git = (...args) => execFileSync('git', ['-C', main, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args]);
  git('init', '-q');
  execFileSync('node', [path.join(skill, 'templates', 'sync-scripts.mjs'), '--write'], { cwd: main });
  mkdirSync(path.join(main, 'src'));
  writeFileSync(path.join(main, 'src', 'a.txt'), 'a\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('worktree', 'add', '-q', '-b', 'work', linked);
  const parsed = JSON.parse(/```json\n([\s\S]*?)```/.exec(read('apps/antigravity.md'))[1]);
  const command = parsed['guard-main-checkout'].PreToolUse[0].hooks[0].command;
  const run = (root, toolCall) =>
    spawnSync('sh', ['-c', command], {
      cwd: path.join(root, 'src'),
      input: JSON.stringify({ cwd: path.join(root, 'src'), hookEventName: 'PreToolUse', toolCall }),
      encoding: 'utf8',
    });

  const blocked = run(main, { name: 'edit_file', args: { Path: path.join(main, 'src', 'a.txt') } });
  assert.equal(blocked.status, 0);
  assert.equal(JSON.parse(blocked.stdout).decision, 'deny');

  const allowed = run(linked, { name: 'edit_file', args: { Path: path.join(linked, 'src', 'a.txt') } });
  assert.equal(allowed.status, 0);
  assert.equal(allowed.stdout, '');

  const crossEdit = run(linked, { name: 'edit_file', args: { Path: path.join(main, 'src', 'a.txt') } });
  assert.equal(crossEdit.status, 0);
  assert.equal(JSON.parse(crossEdit.stdout).decision, 'deny');

  const mainShell = run(main, { name: 'run_command', args: { CommandLine: 'rm a.txt' } });
  assert.equal(mainShell.status, 0);
  assert.equal(JSON.parse(mainShell.stdout).decision, 'deny');

  rmSync(path.join(linked, 'scripts', 'guard-main-checkout.mjs'));
  const stillAllowed = run(linked, { name: 'edit_file', args: { Path: path.join(linked, 'src', 'a.txt') } });
  assert.equal(stillAllowed.status, 0);
  assert.equal(stillAllowed.stdout, '');
});
