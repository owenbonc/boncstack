import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const queue = fileURLToPath(new URL('./test-queue.py', import.meta.url));

function start(command, { args = [], env = {}, cwd, file = queue } = {}) {
  const child = spawn(file, [...args, 'sh', '-c', command], {
    cwd,
    env: { ...process.env, ...env },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  const exited = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code, signal) => resolve({ code, signal, stdout, stderr }));
  });
  return { child, exited, stdout: () => stdout, stderr: () => stderr };
}

function scratch(t) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'test-queue-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, lock: path.join(dir, 'test.lock'), log: path.join(dir, 'log') };
}

const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
const lines = (file) => read(file).trim().split('\n').filter(Boolean);
const lockDir = `/tmp/boncstack-locks-${process.getuid()}`;

function cleanupLocksWithPrefix(t, prefix) {
  t.after(() => {
    if (!existsSync(lockDir)) return;
    for (const file of readdirSync(lockDir)) {
      if (file.startsWith(prefix)) rmSync(path.join(lockDir, file), { force: true });
    }
  });
}

async function waitFor(check, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(`timed out after ${timeoutMs}ms`);
}

describe('test-queue.py', () => {
  it('serializes concurrent runs on the same lock and prints the wait line once to stderr', async (t) => {
    const { lock, log } = scratch(t);
    const first = start(`echo first-start >> ${log}; sleep 0.6; echo first-end >> ${log}`, { args: ['--lock', lock] });
    await waitFor(() => read(log).includes('first-start'));
    const second = start(`echo second-start >> ${log}`, { args: ['--lock', lock] });
    const [, waited] = await Promise.all([first.exited, second.exited]);
    assert.deepEqual(lines(log), ['first-start', 'first-end', 'second-start']);
    assert.equal(waited.code, 0);
    assert.equal(waited.stdout, '');
    assert.deepEqual(waited.stderr.trim().split('\n'), [`test: waiting for ${lock}`]);
  });

  it('keeps four concurrent runs from overlapping', async (t) => {
    const { lock, log } = scratch(t);
    const runs = ['a', 'b', 'c', 'd'].map((id) =>
      start(`echo ${id}-start >> ${log}; sleep 0.15; echo ${id}-end >> ${log}`, { env: { VERIFY_LOCK: lock } }),
    );
    const results = await Promise.all(runs.map((r) => r.exited));
    for (const r of results) assert.equal(r.code, 0);
    const order = lines(log);
    assert.equal(order.length, 8);
    for (let i = 0; i < 8; i += 2) assert.equal(order[i + 1], order[i].replace('-start', '-end'));
  });

  it('lets separate --name suites run concurrently', async (t) => {
    const repo = realpathSync(mkdtempSync(path.join(tmpdir(), 'queue-suites-')));
    t.after(() => rmSync(repo, { recursive: true, force: true }));
    cleanupLocksWithPrefix(t, `${path.basename(repo)}-`);
    execFileSync('git', ['init', '-q', repo]);
    const gate = path.join(repo, 'release');
    const started = path.join(repo, 'started');
    const { VERIFY_LOCK, ...cleanEnv } = process.env;
    const holder = start(`echo ready > ${started}; while [ ! -f ${gate} ]; do sleep 0.05; done`, {
      args: ['--name', 'test'],
      cwd: repo,
      env: cleanEnv,
    });
    t.after(() => holder.child.kill('SIGKILL'));
    await waitFor(() => existsSync(started));
    const other = start('echo e2e-ran', { args: ['--name', 'e2e'], cwd: repo, env: cleanEnv });
    const otherRes = await other.exited;
    writeFileSync(gate, 'go\n');
    const holderRes = await holder.exited;
    assert.equal(otherRes.code, 0);
    assert.equal(otherRes.stdout, 'e2e-ran\n');
    assert.equal(otherRes.stderr, '');
    assert.equal(holderRes.code, 0);
  });

  it('keeps the lock when SIGKILL kills test-queue.py until its orphaned child exits', async (t) => {
    const { lock, log } = scratch(t);
    const holder = start(`echo holder-start >> ${log}; sleep 0.8; echo holder-end >> ${log}`, { args: ['--lock', lock] });
    await waitFor(() => read(log) === 'holder-start\n');
    holder.child.kill('SIGKILL');
    await holder.exited;
    const next = start(`echo next-start >> ${log}`, { args: ['--lock', lock] });
    const res = await next.exited;
    assert.equal(res.code, 0);
    assert.deepEqual(lines(log), ['holder-start', 'holder-end', 'next-start']);
  });

  it('releases the lock immediately once both test-queue.py and its child are SIGKILLed', async (t) => {
    const { lock, log } = scratch(t);
    const holder = start(`echo $$ > ${log}; exec sleep 30`, { args: ['--lock', lock] });
    await waitFor(() => /^\d+\n$/.test(read(log)));
    process.kill(Number(read(log)), 'SIGKILL');
    holder.child.kill('SIGKILL');
    await holder.exited;
    const began = Date.now();
    const next = start('true', { args: ['--lock', lock] });
    assert.equal((await next.exited).code, 0);
    assert.ok(Date.now() - began < 2000);
  });

  it('shares the default lock across two worktrees even when TMPDIR differs, and isolates distinct repos', async (t) => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'queue-wt-')));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const sharedName = `${path.basename(root)}-app`;
    cleanupLocksWithPrefix(t, `${sharedName}-`);
    const main = path.join(root, 'a', sharedName);
    const worktree = path.join(root, 'wt');
    const otherRepo = path.join(root, 'b', sharedName);
    const tmpA = path.join(root, 'tmp-a');
    const tmpB = path.join(root, 'tmp-b');
    mkdirSync(main, { recursive: true });
    mkdirSync(otherRepo, { recursive: true });
    mkdirSync(tmpA);
    mkdirSync(tmpB);
    execFileSync('git', ['init', '-q', main]);
    execFileSync('git', ['-C', main, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--allow-empty', '-qm', 'init']);
    execFileSync('git', ['-C', main, 'worktree', 'add', '-q', '-b', 'wt', worktree]);
    execFileSync('git', ['init', '-q', otherRepo]);

    const log = path.join(root, 'log');
    const { VERIFY_LOCK, ...baseEnv } = process.env;
    const first = start(`echo main-start >> ${log}; sleep 0.6; echo main-end >> ${log}`, {
      cwd: main,
      env: { ...baseEnv, TMPDIR: tmpA },
    });
    await waitFor(() => read(log).includes('main-start'));
    const second = start(`echo wt-start >> ${log}`, {
      cwd: worktree,
      env: { ...baseEnv, TMPDIR: tmpB },
    });
    const other = start('echo other-ran', {
      cwd: otherRepo,
      env: { ...baseEnv, TMPDIR: tmpB },
    });
    const otherRes = await other.exited;
    assert.equal(otherRes.code, 0);
    assert.equal(otherRes.stdout, 'other-ran\n');
    assert.equal(otherRes.stderr, '');

    const [, waited] = await Promise.all([first.exited, second.exited]);
    assert.equal(waited.code, 0);
    assert.deepEqual(lines(log), ['main-start', 'main-end', 'wt-start']);
    assert.equal(statSync(lockDir).mode & 0o777, 0o700);
    assert.match(waited.stderr, new RegExp(`^test: waiting for ${lockDir.replaceAll('/', '\\/')}/`));

    const outside = spawnSync(queue, ['true'], { cwd: root, env: baseEnv, encoding: 'utf8' });
    assert.equal(outside.status, 1);
  });

  it('fails closed on symlink lock file, directory lock path, FIFO, and symlink lock directory', (t) => {
    const { dir } = scratch(t);
    const target = path.join(dir, 'real.lock');
    writeFileSync(target, '');
    const symFile = path.join(dir, 'sym.lock');
    symlinkSync(target, symFile);

    const subDir = path.join(dir, 'subdir');
    mkdirSync(subDir);
    const symDir = path.join(dir, 'symdir');
    symlinkSync(subDir, symDir);

    const fifo = path.join(dir, 'fifo.lock');
    execFileSync('mkfifo', [fifo]);

    for (const bad of [symFile, subDir, fifo, path.join(symDir, 'x.lock')]) {
      const res = spawnSync(queue, ['--lock', bad, 'true'], { encoding: 'utf8', timeout: 5000 });
      assert.equal(res.status, 1, bad);
      assert.notEqual(res.stderr.trim(), '', bad);
    }
  });

  it('forwards SIGTERM and SIGHUP to the child, propagates exit codes, and honors SIG_IGN', async (t) => {
    const { lock, log } = scratch(t);
    const holder = start('trap "exit 7" TERM; echo ready; for i in $(seq 100); do sleep 0.1; done', { args: ['--lock', lock] });
    await waitFor(() => holder.stdout() === 'ready\n');
    holder.child.kill('SIGTERM');
    assert.equal((await holder.exited).code, 7);

    const hupHolder = start('trap "exit 9" HUP; echo ready; for i in $(seq 100); do sleep 0.1; done', { args: ['--lock', lock] });
    await waitFor(() => hupHolder.stdout() === 'ready\n');
    hupHolder.child.kill('SIGHUP');
    assert.equal((await hupHolder.exited).code, 9);

    assert.equal((await start('exit 3', { args: ['--lock', lock] }).exited).code, 3);
    assert.equal((await start('kill -9 $$', { args: ['--lock', lock] }).exited).code, 137);

    // Waiting process stops on SIGTERM while holder keeps the lock.
    const blocker = start(`echo blocker-start >> ${log}; sleep 0.6; echo blocker-end >> ${log}`, { args: ['--lock', lock] });
    await waitFor(() => read(log) === 'blocker-start\n');
    const waiter = start(`echo waiter-ran >> ${log}`, { args: ['--lock', lock] });
    await waitFor(() => waiter.stderr().startsWith('test: waiting for '));
    waiter.child.kill('SIGTERM');
    assert.equal((await waiter.exited).signal, 'SIGTERM');
    await blocker.exited;
    assert.deepEqual(lines(log), ['blocker-start', 'blocker-end']);

    // Ctrl-C already goes to the terminal process group; queue ignores SIGINT after Popen.
    const noDoubleInt = start('sleep 0.3; echo ready; sleep 0.4', { args: ['--lock', lock] });
    await waitFor(() => noDoubleInt.stdout() === 'ready\n');
    noDoubleInt.child.kill('SIGINT');
    assert.equal((await noDoubleInt.exited).code, 0);

    // Ignored SIGHUP (as under nohup) stays ignored by the child.
    const ignored = start('kill -HUP $PPID; kill -HUP $$; echo survived', {
      file: 'sh',
      args: ['-c', 'trap "" HUP; exec "$@"', 'sh', queue, '--lock', lock],
    });
    const ignoredRes = await ignored.exited;
    assert.equal(ignoredRes.code, 0);
    assert.equal(ignoredRes.stdout, 'survived\n');
  });

  const queueSignalledAtStart = `
import os, runpy, signal, subprocess, sys
queue, name, when = sys.argv[1:4]
sys.argv = [queue, *sys.argv[4:]]
orig = subprocess.Popen
def signalled(*args, **kwargs):
    if when == 'before': os.kill(os.getpid(), signal.Signals[name])
    child = orig(*args, **kwargs)
    if when == 'after': os.kill(os.getpid(), signal.Signals[name])
    return child
subprocess.Popen = signalled
runpy.run_path(queue, run_name='__main__')
`;

  for (const [sig, when, code] of [
    ['SIGHUP', 'before', 129],
    ['SIGHUP', 'after', 129],
    ['SIGINT', 'before', 130],
    ['SIGINT', 'after', 130],
    ['SIGTERM', 'before', 143],
    ['SIGTERM', 'after', 143],
  ]) {
    it(`forwards ${sig} arriving right ${when} Popen and frees the lock`, async (t) => {
      const { lock } = scratch(t);
      const run = start('exec sleep 5', {
        file: 'python3',
        args: ['-c', queueSignalledAtStart, queue, sig, when, '--lock', lock],
      });
      assert.equal((await run.exited).code, code);
      const next = await start('echo ran', { args: ['--lock', lock] }).exited;
      assert.equal(next.code, 0);
      assert.equal(next.stdout, 'ran\n');
    });
  }

  it('handles CLI usage, --help, -- separator, and invalid options without waiting on the lock', async (t) => {
    const { lock } = scratch(t);
    const holder = start('echo ready; exec sleep 30', { args: ['--lock', lock] });
    t.after(() => holder.child.kill('SIGKILL'));
    await waitFor(() => holder.stdout() === 'ready\n');

    for (const [args, code] of [
      [['-h'], 0],
      [['--help'], 0],
      [[], 2],
      [['--unknown', 'true'], 2],
      [['--name'], 2],
      [['--name', '../bad', 'true'], 2],
      [['--lock'], 2],
      [['--name', 'e2e'], 2],
      [['--'], 2],
    ]) {
      const res = spawnSync(queue, args, { env: { ...process.env, VERIFY_LOCK: lock }, encoding: 'utf8', timeout: 5000 });
      assert.equal(res.status, code, JSON.stringify(args));
      assert.match(code === 0 ? res.stdout : res.stderr, /^usage: scripts\/test-queue\.py/, JSON.stringify(args));
    }

    holder.child.kill('SIGTERM');
    await holder.exited;
    const passThrough = spawnSync(queue, ['--lock', lock, '--', 'echo', '--flag'], { encoding: 'utf8' });
    assert.equal(passThrough.status, 0);
    assert.equal(passThrough.stdout, '--flag\n');
  });
});
