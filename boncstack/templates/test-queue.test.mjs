import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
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

function stopHolder(t, holder) {
  t.after(async () => {
    if (holder.child.exitCode !== null || holder.child.signalCode !== null) return;
    holder.child.kill('SIGTERM');
    const done = await Promise.race([
      holder.exited.then(() => true),
      new Promise((r) => setTimeout(() => r(false), 1000)),
    ]);
    if (!done) holder.child.kill('SIGKILL');
  });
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

  it('handles parallel startups racing to create a fresh lock file', async (t) => {
    const { dir } = scratch(t);
    for (let round = 0; round < 10; round++) {
      const freshLock = path.join(dir, `race-${round}.lock`);
      const runs = Array.from({ length: 8 }, () => start('true', { args: ['--lock', freshLock] }));
      const results = await Promise.all(runs.map((r) => r.exited));
      for (const r of results) assert.equal(r.code, 0, r.stderr);
    }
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
    stopHolder(t, holder);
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

  it('fails closed on symlink lock file, dangling symlink, directory lock path, FIFO, symlink lock directory, and non-0700 lock dir', (t) => {
    const { dir } = scratch(t);
    const target = path.join(dir, 'real.lock');
    writeFileSync(target, '');
    const symFile = path.join(dir, 'sym.lock');
    symlinkSync(target, symFile);
    const danglingSym = path.join(dir, 'dangling.lock');
    symlinkSync(path.join(dir, 'missing.lock'), danglingSym);

    const subDir = path.join(dir, 'subdir');
    mkdirSync(subDir);
    const symDir = path.join(dir, 'symdir');
    symlinkSync(subDir, symDir);

    const fifo = path.join(dir, 'fifo.lock');
    execFileSync('mkfifo', [fifo]);

    for (const [bad, pattern] of [
      [symFile, /^test-queue: cannot open lock file /],
      [danglingSym, /^test-queue: cannot open lock file /],
      [subDir, /^test-queue: /],
      [fifo, /^test-queue: .*regular file/],
      [path.join(symDir, 'x.lock'), /^test-queue: /],
    ]) {
      const res = spawnSync(queue, ['--lock', bad, 'true'], { encoding: 'utf8', timeout: 5000 });
      assert.equal(res.status, 1, bad);
      assert.match(res.stderr, pattern, `${bad}: ${res.stderr}`);
    }

    const repo = path.join(dir, 'repo');
    mkdirSync(repo);
    execFileSync('git', ['init', '-q', repo]);
    const badLockDir = path.join(dir, 'loose-locks');
    mkdirSync(badLockDir);
    chmodSync(badLockDir, 0o755);
    const { VERIFY_LOCK, ...cleanEnv } = process.env;
    const loose = spawnSync(queue, ['true'], {
      cwd: repo,
      env: { ...cleanEnv, BONCSTACK_LOCK_DIR: badLockDir },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(loose.status, 1, loose.stderr);
    assert.match(loose.stderr, /^test-queue: .*0700/, loose.stderr);
    chmodSync(badLockDir, 0o700);
    const tight = spawnSync(queue, ['true'], {
      cwd: repo,
      env: { ...cleanEnv, BONCSTACK_LOCK_DIR: badLockDir },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(tight.status, 0, tight.stderr);

    const tmpLock = `/tmp/test-queue-explicit-${process.pid}-${Date.now()}.lock`;
    t.after(() => rmSync(tmpLock, { force: true }));
    const onTmp = spawnSync(queue, ['--lock', tmpLock, 'true'], { encoding: 'utf8', timeout: 5000 });
    assert.equal(onTmp.status, 0, onTmp.stderr);
  });

  it('forwards SIGTERM and SIGHUP to the child and propagates exit codes', async (t) => {
    const { lock } = scratch(t);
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
  });

  it('stops a waiting process cleanly on SIGTERM or SIGINT without disturbing the holder', async (t) => {
    const { lock, log } = scratch(t);
    const blocker = start(`echo blocker-start >> ${log}; sleep 0.8; echo blocker-end >> ${log}`, { args: ['--lock', lock] });
    await waitFor(() => read(log) === 'blocker-start\n');

    const termWaiter = start(`echo term-ran >> ${log}`, { args: ['--lock', lock] });
    await waitFor(() => termWaiter.stderr().startsWith('test: waiting for '));
    termWaiter.child.kill('SIGTERM');
    assert.equal((await termWaiter.exited).signal, 'SIGTERM');

    const intWaiter = start(`echo int-ran >> ${log}`, { args: ['--lock', lock] });
    await waitFor(() => intWaiter.stderr().startsWith('test: waiting for '));
    intWaiter.child.kill('SIGINT');
    const intRes = await intWaiter.exited;
    assert.equal(intRes.code, 130, intRes.stderr);
    assert.deepEqual(intRes.stderr.trim().split('\n'), [`test: waiting for ${lock}`]);

    await blocker.exited;
    assert.deepEqual(lines(log), ['blocker-start', 'blocker-end']);
  });

  it('forwards direct non-TTY SIGINT to the child', async (t) => {
    const { lock } = scratch(t);
    const childScript =
      'import signal, sys, time; signal.signal(signal.SIGINT, lambda *_: sys.exit(99)); print("ready", flush=True); time.sleep(5)';
    const run = start(`exec python3 -c '${childScript}'`, { args: ['--lock', lock] });
    stopHolder(t, run);
    await waitFor(() => run.stdout() === 'ready\n');
    run.child.kill('SIGINT');
    assert.equal((await run.exited).code, 99);

    const defaultScript = 'import time; print("ready", flush=True); time.sleep(5)';
    const killed = start(`exec python3 -c '${defaultScript}'`, { args: ['--lock', lock] });
    stopHolder(t, killed);
    await waitFor(() => killed.stdout() === 'ready\n');
    killed.child.kill('SIGINT');
    assert.equal((await killed.exited).code, 130);
  });

  it('delivers exactly one SIGINT on terminal Ctrl-C in a foreground PTY', (t) => {
    const { dir, lock } = scratch(t);
    const ready = path.join(dir, 'ready');
    const countFile = path.join(dir, 'count');
    const childScript = `
import signal, sys, time
count = 0
def on_int(_sig, _frame):
    global count
    count += 1
    time.sleep(0.05)
signal.signal(signal.SIGINT, on_int)
open(sys.argv[1], "w").write("ready")
deadline = time.monotonic() + 5
while count == 0 and time.monotonic() < deadline:
    time.sleep(0.02)
time.sleep(0.3)
open(sys.argv[2], "w").write(str(count))
`;
    const ptyDriver = `
import fcntl, os, pty, select, subprocess, sys, termios, time
queue, lock, child_script, ready_path, count_path = sys.argv[1:6]
master, slave = pty.openpty()
def attach_tty():
    os.setsid()
    fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
    os.tcsetpgrp(slave, os.getpgrp())
proc = subprocess.Popen(
    [queue, "--lock", lock, "--", sys.executable, "-c", child_script, ready_path, count_path],
    stdin=slave,
    stdout=slave,
    stderr=slave,
    preexec_fn=attach_tty,
    close_fds=True,
)
os.close(slave)
deadline = time.monotonic() + 5
while not os.path.exists(ready_path) and time.monotonic() < deadline:
    time.sleep(0.02)
assert os.path.exists(ready_path), "child never became ready"
os.write(master, b"\\x03")
while proc.poll() is None:
    r, _, _ = select.select([master], [], [], 0.05)
    if r:
        try:
            os.read(master, 4096)
        except OSError:
            break
os.close(master)
sys.exit(proc.wait())
`;
    const res = spawnSync('python3', ['-c', ptyDriver, queue, lock, childScript, ready, countFile], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(read(countFile), '1');
  });

  it('preserves ignored SIGHUP (SIG_IGN) in the child', async (t) => {
    const { lock } = scratch(t);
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
    stopHolder(t, holder);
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
