import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const scanner = fileURLToPath(new URL('./scan-secrets.sh', import.meta.url));
// Built at run time, so this file's own history holds no key-shaped string.
const NOTION = `ntn_${'A1b2C3d4E5'.repeat(5)}`;
const NOTION_LEGACY = `secret_${'Z9y8X7w6V5'.repeat(5)}`;
const GITHUB_PAT = `github_pat_${'Q1w2E3r4T5'.repeat(6)}`;
const APP_PASSWORD = 'abcd efgh ijkl mnop';
const SPECIALS = 'a.b*c+d?e(f)g[h]i{j}k|l^m$n\\o';

let repo = '';
afterEach(() => repo && rmSync(repo, { recursive: true, force: true }));

const git = (...args) =>
  execFileSync('git', [
    '-C',
    repo,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=/dev/null',
    ...args,
  ]);

function repoWith(files, env = '', message = 'Synthetic commit') {
  repo = realpathSync(mkdtempSync(path.join(tmpdir(), 'scan-')));
  git('init', '-q');
  for (const [name, text] of Object.entries({ 'README.md': 'A synthetic repo\n', ...files })) {
    mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    writeFileSync(path.join(repo, name), text);
  }
  git('add', '-A');
  git('commit', '-q', '-m', message);
  writeFileSync(path.join(repo, '.env'), env);
}

function scan(env = {}, args = []) {
  const run = spawnSync('bash', [scanner, ...args], {
    cwd: repo,
    env: { ...process.env, PERSONAL_PATTERNS: path.join(repo, 'no-patterns'), ...env },
    encoding: 'utf8',
  });
  return { passed: run.status === 0, output: `${run.stdout}${run.stderr}` };
}

describe('scan-secrets.sh', () => {
  it('passes a history holding no secret, though .env holds values', () => {
    repoWith(
      { 'docs/notion.md': 'A Notion token starts with ntn_ or, older, secret_.\nREAL=1\n' },
      `NOTION_TOKEN=${NOTION}\nAUTO_APPLY_REAL=1\nGMAIL_APP_PASSWORD="${APP_PASSWORD}"\n`,
    );

    assert.equal(scan().passed, true);
  });

  for (const [label, token] of [
    ['a Notion token', NOTION],
    ['a legacy Notion token', NOTION_LEGACY],
    ['a GitHub token', GITHUB_PAT],
    ...['sk_live_', 'rk_live_', 'sk_test_', 'rk_test_', 'whsec_'].map((prefix) => [
      `a Stripe ${prefix} key`, prefix + 'A1b2C3'.repeat(4),
    ]),
  ]) {
    it(`fails on ${label} in history, naming the path and never the token`, () => {
      repoWith({ 'src/notion.ts': `const token = '${token}';\n` });
      rmSync(path.join(repo, '.env'));

      const { passed, output } = scan();

      assert.equal(passed, false);
      assert.ok(output.includes('src/notion.ts'), output);
      assert.ok(!output.includes(token));
    });
  }

  it('finds a URL password under any .env name, including the decoded password', () => {
    const password = 'ab.c@d$9';
    const encoded = encodeURIComponent(password);
    repoWith(
      { 'plain.txt': password, 'encoded.txt': encoded, 'near.txt': 'abXc@d$9', 'short.txt': 'tiny%4012' },
      `DATABASE_URL=postgres://db:${encoded}@localhost/app\nOTHER=redis://:tiny%4012@db\n`,
    );

    const { passed, output } = scan();
    assert.equal(passed, false);
    assert.ok(output.includes('plain.txt (the password in DATABASE_URL)'), output);
    assert.ok(output.includes('encoded.txt (the password in DATABASE_URL)'), output);
    assert.ok(!output.includes('near.txt') && !output.includes('short.txt'));
    assert.ok(!output.includes(password) && !output.includes(encoded));
  });

  it('finds URL credentials without .env in files, commits and tags, even beside a fixture', () => {
    const password = 'S9nthet!';
    const url = `postgres://user:${password}@db.acme.internal:5432/app`;
    repoWith({ 'config.txt': `postgres://u:password@db.acme.internal ${url}` }, '', url);
    git('tag', '-a', 'v2', '-m', url);
    rmSync(path.join(repo, '.env'));

    const { passed, output } = scan();
    assert.equal(passed, false);
    assert.ok(output.includes('config.txt'), output);
    assert.ok(output.includes('commit '), output);
    assert.ok(output.includes('tag v2'), output);
    assert.ok(!output.includes(password));
  });

  it('detects URL credentials on a remote IPv6 host', () => {
    const password = 'Remote13';
    repoWith({ 'remote.txt': `redis://:${password}@[2001:db8::1]:6379` });
    const { passed, output } = scan();
    assert.equal(passed, false);
    assert.ok(output.includes('remote.txt') && !output.includes(password));
  });

  it('ignores a placeholder or variable in a local URL', () => {
    repoWith(
      { 'docs.txt': 'password changeme $EXAMPLE_KEY ${EXAMPLE_KEY}' },
      'DSN=redis://:password@db\nONE=redis://:changeme@db\nTWO=redis://:$EXAMPLE_KEY@db\nTHREE=redis://:${EXAMPLE_KEY}@db',
    );
    assert.equal(scan().passed, true);
  });

  it('passes a shortened Stripe example and a publishable key', () => {
    repoWith({ 'docs.txt': 'sk_test_' + 'A'.repeat(23) + ' pk_live_' + 'A'.repeat(32) });
    assert.equal(scan().passed, true);
  });

  it('fails closed when URL matching fails without .env', () => {
    repoWith({});
    rmSync(path.join(repo, '.env'));
    const bin = path.join(repo, 'broken-awk');
    mkdirSync(bin);
    writeFileSync(path.join(bin, 'awk'), '#!/bin/sh\ncase "$*" in *header=*) exit 77;; esac\nexec /usr/bin/awk "$@"\n');
    chmodSync(path.join(bin, 'awk'), 0o755);
    assert.equal(scan({ PATH: `${bin}${path.delimiter}${process.env.PATH}` }).passed, false);
  });

  it('redacts a key in a reported path or tag name', () => {
    const key = 'rk_live_' + 'A1b2C3'.repeat(4);
    const password = 'App$9pass';
    repoWith({ [key]: key }, `DSN=redis://:${password}@localhost`);
    git('tag', '-a', key, '-m', key);
    git('tag', '-a', password, '-m', key);
    const { passed, output } = scan();
    assert.equal(passed, false);
    assert.ok(!output.includes(key) && !output.includes(password));
  });

  it('ignores URL fixtures, short passwords and variable references', () => {
    const passwords = ['password', 'changeme', '${DB_PASSWORD}', '$DB_PASSWORD', 'short12', 'abc%40def'];
    const hosts = ['localhost', '[::1]', '127.0.0.1', 'example.com', 'db.example.com'];
    repoWith({
      'config.txt': [
        ...passwords.map((p) => `postgres://user:${p}@db.acme.internal:5432/app`),
        ...hosts.map((h) => `postgres://user:synthetic@${h}:5432/app`),
      ].join('\n'),
    });
    assert.equal(scan().passed, true);
  });

  it('fails on a secret .env value in history, naming the path and the key and never the value', () => {
    repoWith(
      {
        'config/mail.txt': `app password: ${APP_PASSWORD}\n`,
        'config/token.txt': `token ${SPECIALS} end\n`,
      },
      `GMAIL_APP_PASSWORD="${APP_PASSWORD}"\nexport EXTENSION_TOKEN='${SPECIALS}'\n`,
    );

    const { passed, output } = scan();

    assert.equal(passed, false);
    assert.ok(output.includes('config/mail.txt (the value of GMAIL_APP_PASSWORD)'), output);
    assert.ok(output.includes('config/token.txt (the value of EXTENSION_TOKEN)'), output);
    assert.ok(!output.includes(APP_PASSWORD));
    assert.ok(!output.includes('efgh'));
    assert.ok(!output.includes(SPECIALS));
  });

  it('matches a .env value as its own text, and skips one too short to mean anything', () => {
    repoWith(
      { 'config/near.txt': `token ${SPECIALS.replace('.', 'X')} end\nkey abc123 x\n` },
      `EXTENSION_TOKEN=${SPECIALS}\nNOTION_TOKEN=abc123\n`,
    );

    assert.equal(scan().passed, true);
  });

  it('passes a value the history names when its key marks no secret', () => {
    repoWith(
      {
        'apps/web/lib/setup.test.ts': "claudeCodeBin: () => '/usr/local/bin/claude',\n",
        'docs/mail.md': 'Alerts go to someone@example.com.\n',
      },
      'CLAUDE_CODE_BIN=/usr/local/bin/claude\nGMAIL_USER=someone@example.com\n',
    );

    assert.equal(scan().passed, true);
  });

  for (const [label, key, token] of [
    ['a .env token', 'EXTENSION_TOKEN', 'synthetic-extension-token-value'],
    ['a key-shaped token', null, NOTION],
  ]) {
    it(`fails on ${label} in a commit message, naming the commit and never the token`, () => {
      repoWith({}, key ? `${key}=${token}\n` : '', `Set the token to ${token}`);
      const commit = git('rev-parse', '--short', 'HEAD').toString().trim();

      const { passed, output } = scan();

      assert.equal(passed, false);
      assert.ok(output.includes(`commit ${commit}${key ? ` (the value of ${key})` : ''}`), output);
      assert.ok(!output.includes(token));
    });
  }

  for (const [key, value] of [
    ['GMAIL_PASS', 'synthetic-pass-value'],
    ['TRACKR_AUTH', 'synthetic-auth-value'],
  ]) {
    it(`fails on the value of ${key}, a key naming a pass or auth`, () => {
      repoWith({ 'config/login.txt': `login ${value}\n` }, `${key}=${value}\n`);

      const { passed, output } = scan();

      assert.equal(passed, false);
      assert.ok(output.includes(`config/login.txt (the value of ${key})`), output);
      assert.ok(!output.includes(value));
    });
  }

  for (const [label, token, named] of [
    ['a .env token', 'synthetic-merge-token-value', 'f.txt (the value of EXTENSION_TOKEN)'],
    ['a key-shaped token', NOTION, 'f.txt'],
  ]) {
    it(`fails on ${label} added in a merge’s conflict resolution, naming the path`, () => {
      repoWith({ 'f.txt': 'base\n' }, 'EXTENSION_TOKEN=synthetic-merge-token-value\n');
      git('checkout', '-q', '-b', 'side');
      writeFileSync(path.join(repo, 'f.txt'), 'side\n');
      git('commit', '-q', '-am', 'Side');
      git('checkout', '-q', '-');
      writeFileSync(path.join(repo, 'f.txt'), 'main\n');
      git('commit', '-q', '-am', 'Main');
      assert.throws(() => git('merge', '-q', 'side'));
      writeFileSync(path.join(repo, 'f.txt'), `resolved ${token}\n`);
      git('commit', '-q', '-am', 'Merge side');

      const { passed, output } = scan();

      assert.equal(passed, false);
      assert.ok(output.split('\n').map((line) => line.trim()).includes(named), output);
      assert.ok(!output.includes(token));
    });
  }

  it('fails on a token in an annotated tag’s message, naming the tag', () => {
    repoWith({}, 'EXTENSION_TOKEN=synthetic-tag-token-value\n');
    git('tag', '-a', 'v1', '-m', 'The token is synthetic-tag-token-value');

    const { passed, output } = scan();

    assert.equal(passed, false);
    assert.ok(output.includes('tag v1 (the value of EXTENSION_TOKEN)'), output);
    assert.ok(!output.includes('synthetic-tag-token-value'));
  });

  it('fails when node is missing, never skipping the values', () => {
    repoWith(
      { 'notes.txt': 'synthetic-extension-token-value\n' },
      'EXTENSION_TOKEN=synthetic-extension-token-value\n',
    );
    const bin = path.join(repo, 'no-node');
    mkdirSync(bin);
    writeFileSync(path.join(bin, 'node'), '#!/bin/sh\nexit 127\n');
    chmodSync(path.join(bin, 'node'), 0o755);

    const { passed, output } = scan({ PATH: `${bin}${path.delimiter}${process.env.PATH}` });

    assert.equal(passed, false);
    assert.ok(output.includes("couldn't read .env's values"), output);
  });

  it('fails when .env exists but is no file it can read', () => {
    repoWith({ 'notes.txt': 'nothing\n' });
    rmSync(path.join(repo, '.env'));
    mkdirSync(path.join(repo, '.env'));

    const { passed, output } = scan();

    assert.equal(passed, false);
    assert.ok(output.includes("couldn't read .env's values"), output);
  });

  it('fails on one line of a multi-line value, naming the key', () => {
    repoWith(
      { 'keys/part.txt': 'pasted line-two-of-the-key here\n' },
      'PRIVATE_KEY="line-one-of-the-key\nline-two-of-the-key"\n',
    );

    const { passed, output } = scan();

    assert.equal(passed, false);
    assert.ok(output.includes('keys/part.txt (the value of PRIVATE_KEY)'), output);
    assert.ok(!output.includes('line-two'));
  });

  it('passes a Notion data source id that the spec names, and fails the token beside it', () => {
    const id = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
    const token = 'synthetic-extension-token-value';
    repoWith(
      { 'SPEC.md': `The tracker's data source is \`${id}\`.\n` },
      `NOTION_APPLICATIONS_DS=${id}\nEXTENSION_TOKEN=${token}\n`,
    );
    assert.equal(scan().passed, true);

    rmSync(repo, { recursive: true, force: true });
    repoWith(
      { 'SPEC.md': `The tracker's data source is \`${id}\`.\n`, 'notes.txt': `${token}\n` },
      `NOTION_APPLICATIONS_DS=${id}\nEXTENSION_TOKEN=${token}\n`,
    );
    const { passed, output } = scan();
    assert.equal(passed, false);
    assert.ok(output.includes('notes.txt (the value of EXTENSION_TOKEN)'), output);
    assert.ok(!output.includes('SPEC.md'));
  });

  it('fails when any of its git reads fails', () => {
    repoWith({});
    const bin = path.join(repo, 'broken-git');
    mkdirSync(bin);
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const PATH = `${bin}${path.delimiter}${process.env.PATH}`;
    for (const read of ['log*--cc', 'log*%B', 'log*--name-only', 'for-each-ref', 'no-such-read']) {
      writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in ${read}*) exit 77;; esac\nexec ${real} "$@"\n`);
      chmodSync(path.join(bin, 'git'), 0o755);
      assert.equal(scan({ PATH }).passed, read === 'no-such-read', read);
    }
  });

  it('fails on broken owner patterns, directory patterns path, or broken symlink patterns path', () => {
    repoWith({});
    const patterns = path.join(repo, 'patterns');
    writeFileSync(patterns, '[\n');
    assert.equal(scan({ PERSONAL_PATTERNS: patterns }).passed, false);

    const patternsDir = path.join(repo, 'patterns-dir');
    mkdirSync(patternsDir);
    assert.equal(scan({ PERSONAL_PATTERNS: patternsDir }).passed, false);

    const brokenLink = path.join(repo, 'broken-patterns');
    symlinkSync(path.join(repo, 'does-not-exist'), brokenLink);
    assert.equal(scan({ PERSONAL_PATTERNS: brokenLink }).passed, false);
  });

  it('fails on the owner\u2019s own details and on a committed .env, naming the path', () => {
    repoWith({ 'app/.env': 'X=1\n', 'app/.env.example': 'X=\n' });
    const committed = scan();
    assert.equal(committed.passed, false);
    assert.ok(committed.output.includes('app/.env') && !committed.output.includes('.env.example'));
    rmSync(repo, { recursive: true, force: true });

    repoWith({ 'cv.txt': 'Call 555-0100\n' });
    const patterns = path.join(repo, 'patterns');
    writeFileSync(patterns, '# phone\n555-01[0-9]+\n');

    const { passed, output } = scan({ PERSONAL_PATTERNS: patterns });

    assert.equal(passed, false);
    assert.ok(output.includes('cv.txt') && !output.includes('555'), output);
  });

  it('fails when a commit body line starts with 0x1e followed by a secret', () => {
    const key = 'sk_live_' + 'A1b2C3'.repeat(4);
    repoWith({}, '', `Clean subject\n\n\x1efake header ${key}`);
    rmSync(path.join(repo, '.env'));
    const commit = git('rev-parse', '--short', 'HEAD').toString().trim();

    const { passed, output } = scan();

    assert.equal(passed, false);
    assert.ok(output.includes(`commit ${commit}`), output);
    assert.ok(!output.includes(key), output);
  });

  it('catches and redacts a key appearing only in an annotated or lightweight tag name', () => {
    const annotatedKey = 'sk_live_' + 'B2c3D4'.repeat(4);
    repoWith({});
    rmSync(path.join(repo, '.env'));
    git('tag', '-a', `rel-${annotatedKey}`, '-m', 'Clean release message');

    const annotated = scan();
    assert.equal(annotated.passed, false);
    assert.ok(annotated.output.includes('tag rel-[redacted]'), annotated.output);
    assert.ok(!annotated.output.includes(annotatedKey), annotated.output);

    git('tag', '-d', `rel-${annotatedKey}`);
    const lightKey = 'whsec_' + 'C3d4E5'.repeat(4);
    git('tag', `light-${lightKey}`);

    const light = scan();
    assert.equal(light.passed, false);
    assert.ok(light.output.includes('tag light-[redacted]'), light.output);
    assert.ok(!light.output.includes(lightKey), light.output);

    git('tag', '-d', `light-${lightKey}`);
    const skKey = `sk-${'F6g7H8i9J0'.repeat(4)}`;
    git('tag', '-a', `rel-${skKey}`, '-m', `token=${skKey}`);

    const skTag = scan();
    assert.equal(skTag.passed, false);
    assert.ok(skTag.output.includes('tag rel-[redacted]'), skTag.output);
    assert.ok(!skTag.output.includes(skKey), skTag.output);
  });

  it('catches and redacts personal patterns in filenames and tag names', () => {
    repoWith({ 'cv-555-0100.txt': 'Call 555-0100 for Jane\n' });
    rmSync(path.join(repo, '.env'));
    git('tag', 'v1-JANE-555-0100');
    const patterns = path.join(repo, 'patterns');
    writeFileSync(patterns, '# personal\n555-01[0-9]+\nJane\n');

    const { passed, output } = scan({ PERSONAL_PATTERNS: patterns });
    assert.equal(passed, false);
    assert.ok(output.includes('cv-[redacted].txt'), output);
    assert.ok(output.includes('tag v1-[redacted]-[redacted]'), output);
    assert.ok(!output.includes('555-0100'), output);
    assert.ok(!/jane/i.test(output), output);
  });

  it('catches secrets in commit author/committer metadata and personal patterns in messages and metadata', () => {
    const key = 'sk_live_' + 'D4e5F6'.repeat(4);
    repoWith({});
    rmSync(path.join(repo, '.env'));
    execFileSync(
      'git',
      ['-C', repo, '-c', `user.name=${key}`, '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'Clean commit'],
    );
    const commit = git('rev-parse', '--short', 'HEAD').toString().trim();

    const authorHit = scan();
    assert.equal(authorHit.passed, false);
    assert.ok(authorHit.output.includes(`commit ${commit}`), authorHit.output);
    assert.ok(!authorHit.output.includes(key), authorHit.output);

    rmSync(repo, { recursive: true, force: true });
    repoWith({}, '', 'Call 555-0199 for details');
    const patterns = path.join(repo, 'patterns');
    writeFileSync(patterns, '555-01[0-9]+\n');
    const msgCommit = git('rev-parse', '--short', 'HEAD').toString().trim();

    const msgHit = scan({ PERSONAL_PATTERNS: patterns });
    assert.equal(msgHit.passed, false);
    assert.ok(msgHit.output.includes(`commit ${msgCommit}`), msgHit.output);
    assert.ok(!msgHit.output.includes('555-0199'), msgHit.output);

    rmSync(repo, { recursive: true, force: true });
    repoWith({});
    execFileSync(
      'git',
      ['-C', repo, '-c', 'user.name=Jane 555-0142', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'Clean'],
    );
    const authorPersonal = path.join(repo, 'patterns');
    writeFileSync(authorPersonal, '555-01[0-9]+\n');
    const metaHit = scan({ PERSONAL_PATTERNS: authorPersonal });
    assert.equal(metaHit.passed, false);
    assert.ok(!metaHit.output.includes('555-0142'), metaHit.output);

    rmSync(repo, { recursive: true, force: true });
    repoWith({});
    rmSync(path.join(repo, '.env'));
    const committerKey = 'sk_live_' + 'K1l2M3'.repeat(4);
    execFileSync(
      'git',
      ['-C', repo, '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'Clean commit'],
      {
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'Clean Author',
          GIT_AUTHOR_EMAIL: 'author@example.com',
          GIT_COMMITTER_NAME: committerKey,
          GIT_COMMITTER_EMAIL: 'committer@example.com',
        },
      },
    );
    const committerCommit = git('rev-parse', '--short', 'HEAD').toString().trim();
    const committerHit = scan();
    assert.equal(committerHit.passed, false);
    assert.ok(committerHit.output.includes(`commit ${committerCommit}`), committerHit.output);
    assert.ok(!committerHit.output.includes(committerKey), committerHit.output);
  });

  it('catches a secret on a remote-tracking ref not reachable from HEAD', (t) => {
    const remoteKey = 'sk_live_' + 'N4o5P6'.repeat(4);
    repoWith({});
    rmSync(path.join(repo, '.env'));
    const bare = realpathSync(mkdtempSync(path.join(tmpdir(), 'scan-remote-')));
    t.after(() => rmSync(bare, { recursive: true, force: true }));
    execFileSync('git', ['init', '-q', '--bare', bare]);
    git('remote', 'add', 'origin', bare);
    git('checkout', '-q', '-b', 'remote-only');
    writeFileSync(path.join(repo, 'remote-leak.txt'), `${remoteKey}\n`);
    git('add', 'remote-leak.txt');
    git('commit', '-qm', 'remote secret');
    git('push', '-q', 'origin', 'remote-only');
    git('checkout', '-q', '-');
    git('branch', '-D', 'remote-only');

    const { passed, output } = scan();
    assert.equal(passed, false);
    assert.ok(output.includes('remote-leak.txt'), output);
    assert.ok(!output.includes(remoteKey), output);
  });

  it('ignores an unpushed local branch in another worktree until its ref is passed, and fails closed on invalid refs', (t) => {
    const key = 'sk_live_' + 'E5f6G7'.repeat(4);
    repoWith({});
    rmSync(path.join(repo, '.env'));
    const otherWt = realpathSync(mkdtempSync(path.join(tmpdir(), 'scan-wt-')));
    t.after(() => rmSync(otherWt, { recursive: true, force: true }));
    git('worktree', 'add', '-q', '-b', 'other-branch', otherWt);
    writeFileSync(path.join(otherWt, 'leak.txt'), `${key}\n`);
    execFileSync('git', ['-C', otherWt, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'add', 'leak.txt']);
    execFileSync('git', ['-C', otherWt, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'unpushed secret']);
    const otherOid = execFileSync('git', ['-C', otherWt, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

    assert.equal(scan().passed, true);
    assert.equal(scan({}, ['']).passed, true);

    const pushed = scan({}, [otherOid]);
    assert.equal(pushed.passed, false);
    assert.ok(pushed.output.includes('leak.txt'), pushed.output);
    assert.ok(!pushed.output.includes(key), pushed.output);

    assert.equal(scan({}, ['no-such-ref']).passed, false);
    assert.equal(scan({}, ['--max-count=0']).passed, false);
  });

  it('requires a word boundary before sk- so ask-/disk- identifiers pass while standalone sk- keys fail', () => {
    const tail = 'A1b2C3d4E5'.repeat(4);
    repoWith({ 'words.txt': `ask-${tail}\ndisk-${tail}\nmy_sk-${tail}\n` });
    rmSync(path.join(repo, '.env'));
    assert.equal(scan().passed, true);

    writeFileSync(path.join(repo, 'real.txt'), `token=sk-${tail}\n`);
    git('add', 'real.txt');
    git('commit', '-qm', 'add key');
    const hit = scan();
    assert.equal(hit.passed, false);
    assert.ok(hit.output.includes('real.txt'), hit.output);
    assert.ok(!hit.output.includes(`sk-${tail}`), hit.output);
  });

  it('fails outside a repository', () => {
    repo = realpathSync(mkdtempSync(path.join(tmpdir(), 'scan-')));
    assert.equal(scan().passed, false);
  });
});
