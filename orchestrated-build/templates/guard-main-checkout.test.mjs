import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const guard = fileURLToPath(new URL('./guard-main-checkout.mjs', import.meta.url));
// Real path, because git reports one and macOS's tmpdir sits behind a symlink.
const main = realpathSync(mkdtempSync(path.join(tmpdir(), 'guard-')));
const worktree = path.join(main, '.claude', 'worktrees', 'agent');
execFileSync('git', ['init', '-q', main]);
mkdirSync(worktree, { recursive: true });
after(() => rmSync(main, { recursive: true, force: true }));

const exitCode = (input) =>
  spawnSync(process.execPath, [guard], { input: JSON.stringify({ cwd: main, ...input }) }).status;

describe('main-checkout guard', () => {
  it('refuses an edit in the main checkout', () => {
    const edit = { tool_name: 'Edit', tool_input: { file_path: path.join(main, 'README.md') } };
    assert.equal(exitCode(edit), 2);
  });

  it('allows an edit in a worktree', () => {
    const edit = { tool_name: 'Edit', tool_input: { file_path: path.join(worktree, 'README.md') } };
    assert.equal(exitCode(edit), 0);
  });

  it('refuses a commit from the main checkout and allows one from a worktree', () => {
    const commit = { tool_name: 'Bash', tool_input: { command: 'git commit -m x' } };
    assert.equal(exitCode(commit), 2);
    assert.equal(exitCode({ ...commit, cwd: worktree }), 0);
  });

  it('allows reading git history in the main checkout', () => {
    assert.equal(exitCode({ tool_name: 'Bash', tool_input: { command: 'git log --oneline' } }), 0);
  });

  it('refuses stopping processes by name from anywhere, and allows stopping one by its port', () => {
    const bash = (command, cwd) => exitCode({ tool_name: 'Bash', tool_input: { command }, cwd });
    assert.equal(bash('pkill node', tmpdir()), 2);
    for (const byName of [
      'pkill -f next-server',
      'lsof -ti tcp:3135; killall node',
      'cd apps/web && pkill node',
      'echo stopping\npkill node',
      'sudo -n pkill node',
      '/usr/bin/pkill node',
      'PKILL node',
      'timeout 5 killall node',
      'env FORCE=1 nohup pkill node',
      'echo node | xargs pkill',
      'bash -c "pkill node"',
      'if true; then pkill node; fi',
      'kill $(pgrep -f next-server)',
      'pgrep -f next-server | xargs kill',
    ]) {
      assert.equal(bash(byName, worktree), 2, byName);
    }
    for (const allowed of [
      'lsof -ti tcp:3135 -sTCP:LISTEN | xargs kill',
      'grep -rn pkill scripts',
      'pgrep -f next-server',
      'git commit -m "The guard refuses pkill and killall"',
    ]) {
      assert.equal(bash(allowed, worktree), 0, allowed);
    }
  });

  it("reads the files inside Codex's patches, a move's target included", () => {
    const patch = (...lines) => ({
      tool_name: 'apply_patch',
      tool_input: { command: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') },
    });
    const inside = path.join(worktree, 'README.md');
    assert.equal(exitCode(patch('*** Update File: README.md')), 2);
    assert.equal(exitCode({ ...patch('*** Update File: README.md'), cwd: worktree }), 0);
    assert.equal(exitCode(patch(`*** Add File: ${inside}`)), 0);
    assert.equal(exitCode(patch(`*** Update File: ${inside}`, '*** Move to: README.md')), 2);
    assert.equal(exitCode(patch()), 2);
  });
});
