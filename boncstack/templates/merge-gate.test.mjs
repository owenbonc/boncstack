import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { jobNames, problems, prWorkflowJobs } from './merge-gate.mjs';

const gate = fileURLToPath(new URL('./merge-gate.mjs', import.meta.url));

const reviewed = `## What

A change.

## Review
- deslop: removed two narrating comments
- no-comments: nothing to remove
- ponytail-review: no findings
`;

const pr = (overrides = {}) => ({
  state: 'OPEN',
  isDraft: false,
  baseRefName: 'main',
  body: reviewed,
  headRefOid: 'abc123',
  statusCheckRollup: [{ name: 'check', conclusion: 'SUCCESS' }],
  ...overrides,
});

const jobs = { base: ['check'], merged: ['check'] };

describe('merge gate', () => {
  it('lets an open, reviewed PR with green checks merge', () => {
    assert.deepEqual(problems(pr(), jobs), []);
  });

  it('accepts commit statuses, which report state and context', () => {
    assert.deepEqual(
      problems(pr({ statusCheckRollup: [...pr().statusCheckRollup, { context: 'ci/legacy', state: 'SUCCESS' }] }), jobs),
      [],
    );
  });

  it('refuses a review line left empty or filled with a placeholder', () => {
    for (const placeholder of ['', 'TODO', 'todo.', 'tbd', '_TBC_', 'WIP', 'TBA', 'FIXME', '<!-- what was removed -->', 'n/a', 'N.A.', '-', '…', '...', '?']) {
      const body = reviewed.replace('- no-comments: nothing to remove', `- no-comments:${placeholder ? ` ${placeholder}` : ''}`);
      assert.deepEqual(problems(pr({ body }), jobs), ['"## Review" has no filled "- no-comments:" line'], placeholder);
    }
  });

  it('accepts real review notes, including non-Latin text or words like none', () => {
    for (const text of ['none', 'removed a TODO', 'n/a: no comments in the diff', '無']) {
      assert.deepEqual(problems(pr({ body: reviewed.replace('nothing to remove', text) }), jobs), [], text);
    }
  });

  it('refuses a review line that starts with pending and accepts completed notes mentioning pending', () => {
    for (const text of ['pending', 'pending review', 'Pending independent review', '_pending_ review', '__Pending__', '[pending]', '(pending)']) {
      const body = reviewed.replace('no findings', text);
      assert.deepEqual(problems(pr({ body }), jobs), ['"## Review" says "- ponytail-review:" is pending'], text);
    }
    for (const text of ['verified pending check handling, no findings', 'no pending findings']) {
      const body = reviewed.replace('no findings', text);
      assert.deepEqual(problems(pr({ body }), jobs), [], text);
    }
  });

  it('refuses review lines outside the Review section, under another heading, or inside comments', () => {
    const outside = `## What\n- deslop: x\n- no-comments: x\n- ponytail-review: x\n\n## Review\n`;
    assert.equal(problems(pr({ body: outside }), jobs).length, 3);

    const lines = reviewed.split('## Review\n')[1];
    assert.equal(problems(pr({ body: `## Review\n\n## Notes\n${lines}` }), jobs).length, 3);

    const prefixed = reviewed.replace('- deslop:', 'Not done: - deslop:');
    assert.deepEqual(problems(pr({ body: prefixed }), jobs), ['"## Review" has no filled "- deslop:" line']);

    assert.equal(problems(pr({ body: reviewed.replace('## Review', '### Review') }), jobs).length, 3);
    assert.equal(problems(pr({ body: `<!--\n${reviewed}-->` }), jobs).length, 3);
  });

  it('refuses a PR with no body', () => {
    assert.equal(problems(pr({ body: null }), jobs).length, 3);
  });

  it('refuses failing, pending, in-progress (with empty-string conclusion), skipped, cancelled, neutral, timed-out, and missing checks', () => {
    assert.deepEqual(problems(pr({ statusCheckRollup: [{ name: 'check', conclusion: 'FAILURE' }] }), jobs), ['CI "check" is failure']);
    assert.deepEqual(problems(pr({ statusCheckRollup: [{ name: 'check', conclusion: null, state: 'PENDING' }] }), jobs), ['CI "check" is pending']);
    assert.deepEqual(problems(pr({ statusCheckRollup: [{ name: 'check', conclusion: '', status: 'IN_PROGRESS' }] }), jobs), ['CI "check" is in_progress']);
    assert.deepEqual(problems(pr({ statusCheckRollup: [{ name: 'check', conclusion: '', status: 'QUEUED' }] }), jobs), ['CI "check" is queued']);
    assert.deepEqual(problems(pr({ statusCheckRollup: [] }), jobs), [
      'no CI check ran on the head commit',
      'CI "check" did not run on the head commit',
    ]);
    for (const conclusion of ['SKIPPED', 'NEUTRAL', 'CANCELLED', 'TIMED_OUT']) {
      assert.deepEqual(problems(pr({ statusCheckRollup: [{ name: 'check', conclusion }] }), jobs), [`CI "check" is ${conclusion.toLowerCase()}`]);
    }
    const skipped = { name: 'smoke', conclusion: 'SKIPPED' };
    assert.deepEqual(problems(pr({ statusCheckRollup: [...pr().statusCheckRollup, skipped] }), jobs), ['CI "smoke" is skipped']);
  });

  it('refuses a head where a workflow job never reported, though every reported check is green', () => {
    const both = ['check', 'engine'];
    assert.deepEqual(problems(pr(), { base: both, merged: both }), ['CI "engine" did not run on the head commit']);
    assert.deepEqual(problems(pr(), { base: ['check'], merged: both }), ['CI "engine" did not run on the head commit']);
  });

  describe('a job that ran twice on the head', () => {
    const run = (conclusion, time, overrides = {}) => ({
      name: 'check',
      workflowName: 'CI',
      status: 'COMPLETED',
      conclusion,
      startedAt: `2026-12-25T${time}Z`,
      ...overrides,
    });
    const judge = (...runs) => [
      problems(pr({ statusCheckRollup: runs }), jobs),
      problems(pr({ statusCheckRollup: runs.toReversed() }), jobs),
    ];
    const refused = (result) => [
      [`CI "check" is ${result}`],
      [`CI "check" is ${result}`],
    ];

    it('passes on a success that started after a cancelled run', () => {
      assert.deepEqual(judge(run('CANCELLED', '07:47:41'), run('SUCCESS', '07:47:48')), [[], []]);
    });

    it('is refused when the later run failed or was cancelled', () => {
      for (const conclusion of ['CANCELLED', 'FAILURE']) {
        assert.deepEqual(judge(run('SUCCESS', '07:47:41'), run(conclusion, '07:47:48')), refused(conclusion.toLowerCase()));
      }
    });

    it('is refused while a run is still in progress or queued with no start time yet', () => {
      const success = run('SUCCESS', '07:47:41');
      assert.deepEqual(judge(success, run('', '07:47:48', { status: 'IN_PROGRESS' })), refused('in_progress'));
      assert.deepEqual(judge(success, run('', '07:47:40', { status: 'IN_PROGRESS' })), refused('in_progress'));
      assert.deepEqual(judge(success, run('', '', { status: 'QUEUED', startedAt: '0001-01-01T00:00:00Z' })), refused('queued'));
    });

    it('is refused when neither run is known to be the later one', () => {
      for (const startedAt of [undefined, '0001-01-01T00:00:00Z']) {
        assert.deepEqual(judge(run('SUCCESS', '07:47:41'), run('CANCELLED', '', { startedAt })), refused('cancelled'));
      }
      assert.deepEqual(judge(run('CANCELLED', '07:47:41'), run('SUCCESS', '07:47:41')), refused('cancelled'));
      assert.deepEqual(judge(run('CANCELLED', '07:47:41'), run('SUCCESS', '', { startedAt: undefined })), refused('cancelled'));
    });

    it('is not superseded by a later run of another job or another workflow', () => {
      assert.deepEqual(judge(run('CANCELLED', '07:47:41'), run('SUCCESS', '07:47:48', { name: 'lint' })), refused('cancelled'));
      assert.deepEqual(judge(run('CANCELLED', '07:47:41'), run('SUCCESS', '07:47:48', { workflowName: 'Release' })), refused('cancelled'));
    });
  });

  describe("a job of the base branch's workflow that the PR's workflow lacks", () => {
    const lacking = { base: ['check', 'e2e:1/2'], merged: ['check'] };
    const declared = `${reviewed}\n## Removed CI jobs\n- e2e:1/2\n`;
    const undeclared = (baseRef = 'main') => [
      `CI "e2e:1/2" is in ${baseRef}'s workflow but not in this PR's: merge ${baseRef} in, or if the PR removes the job, add the line "- e2e:1/2" under "## Removed CI jobs"`,
    ];

    it('is refused until the PR lists it as removed by exact name, naming the actual baseRefName', () => {
      assert.deepEqual(problems(pr({ baseRefName: 'phase-2' }), lacking), undeclared('phase-2'));
      assert.deepEqual(problems(pr(), lacking), undeclared());
      assert.deepEqual(problems(pr({ body: declared.replace('1/2', '1/20') }), lacking), undeclared());
      assert.deepEqual(problems(pr({ body: declared.replace('## Removed CI jobs', '## Notes') }), lacking), undeclared());
      assert.deepEqual(problems(pr({ body: declared.replace('- e2e:1/2', '<!--\n- e2e:1/2\n-->') }), lacking), undeclared());
      assert.deepEqual(problems(pr({ body: declared }), lacking), []);
      assert.deepEqual(problems(pr({ body: declared.replaceAll('\n', '\r\n') }), lacking), []);
    });

    it('is still refused, though listed, when the merged workflow still has it and it did not run', () => {
      assert.deepEqual(problems(pr({ body: declared }), { base: lacking.base, merged: lacking.base }), [
        'CI "e2e:1/2" did not run on the head commit',
      ]);
    });
  });

  it('refuses drafts and closed PRs', () => {
    assert.deepEqual(problems(pr({ isDraft: true }), jobs), ['the PR is a draft']);
    assert.deepEqual(problems(pr({ state: 'MERGED' }), jobs), ['the PR is merged']);
  });
});

describe('jobNames', () => {
  const workflow = (body) => `on:\n  push:\n\njobs:\n${body}`;

  it('reads jobs by name or id, ignores step names and comments, and handles trailing top-level keys', () => {
    const text = workflow(`  # Why.
  lint:
    runs-on: ubuntu-latest
    steps:
      - run: pnpm lint
        name: A step
  types: # a note
    name: Type checks
  quoted:
    name: "Build & check" # inline note
concurrency:
  group: ci
`);
    assert.deepEqual(jobNames(text), ['lint', 'Type checks', 'Build & check']);
  });

  it('throws when two jobs share a name', () => {
    assert.throws(() => jobNames(workflow('  a:\n    name: check\n  b:\n    name: check\n')), /two jobs of the workflow share a name/);
  });

  const matrix = (keys, name = '${{ matrix.parts }}') =>
    workflow(`  verify:\n    strategy:\n      matrix:\n${keys}    name: ${name}\n`);
  const parts = '        parts:\n          - a\n';
  const include = '        include:\n          - parts: b\n';

  it('expands single-key matrix job names', () => {
    assert.deepEqual(jobNames(matrix(`${parts}\n          # A note between two values.\n          - b e2e:1/2\n`)), ['a', 'b e2e:1/2']);
    assert.deepEqual(jobNames(matrix(parts, "'${{ matrix.parts }}'")), ['a']);
  });

  for (const [label, text] of [
    ['no jobs', 'on:\n  push:\n'],
    ['a list on one line', matrix('        parts: [a, b]\n')],
    ['another key after the list', matrix(parts + include)],
    ['another key after a blank line', matrix(`${parts}\n${include}`)],
    ['another key before the list', matrix(include + parts)],
    ['values indented further', matrix('        parts:\n            - a\n')],
    ['a value over two lines', matrix(`${parts}            b\n`)],
    ['a list of comments', matrix('        parts:\n          # a\n')],
    ['a name with text before the matrix value', matrix(parts, 'test ${{ matrix.parts }}')],
    ['a name with text after the matrix value', matrix(parts, '${{ matrix.parts }} test')],
    ['a matrix with no name', workflow(`  verify:\n    strategy:\n      matrix:\n${parts}`)],
  ]) {
    it(`throws instead of returning a partial list for ${label}`, () => {
      assert.throws(() => jobNames(text), /^(Error: )?(the workflow has no jobs|cannot read the names of the workflow's job verify)$/);
    });
  }
});

describe('prWorkflowJobs', () => {
  const testYml = `name: Tests
on:
  push:
    branches: [main]
  pull_request:

jobs:
  test:
    runs-on: macos-latest
`;
  const ciYml = `name: CI
on: [push, pull_request]
jobs:
  check:
    name: CI check
    runs-on: ubuntu-latest
`;
  const releaseYml = `name: Release
on:
  push:
    tags: ['v*']
jobs:
  release:
    if: github.event_name == 'pull_request'
    runs-on: ubuntu-latest
`;
  const dispatchYml = `name: Manual
on:
  # pull_request:
  workflow_dispatch:
    inputs:
      pull_request:
        description: PR number
jobs:
  manual:
    runs-on: ubuntu-latest
`;

  it('collects jobs from all PR-triggered workflows and skips tag-only and dispatch-only workflows', () => {
    assert.deepEqual(prWorkflowJobs([testYml, ciYml, releaseYml, dispatchYml]), ['test', 'CI check']);
  });

  it('supports scalar, list, 0-indent list, flow mapping, multiline flow sequence, and quoted on: forms and ignores pull_request_review', () => {
    const scalar = `on: pull_request\njobs:\n  a:\n    runs-on: ubuntu-latest\n`;
    const list = `"on":\n  - push\n  - pull_request\njobs:\n  b:\n    runs-on: ubuntu-latest\n`;
    const zeroIndentList = `on:\n- push\n- pull_request\njobs:\n  c:\n    runs-on: ubuntu-latest\n`;
    const zeroIndentNoPr = `on:\n- push\n- workflow_dispatch\njobs:\n  c2:\n    runs-on: ubuntu-latest\n`;
    const flowMap = `on: { pull_request: {} }\njobs:\n  d:\n    runs-on: ubuntu-latest\n`;
    const flowMapNested = `on: { push: { branches: [main] }, pull_request: { types: [opened, synchronize] } }\njobs:\n  e:\n    runs-on: ubuntu-latest\n`;
    const flowMapMultiline = `on: {\n  push: { branches: [main] },\n  pull_request: {}\n}\njobs:\n  f:\n    runs-on: ubuntu-latest\n`;
    const flowMapNoPr = `on: { push: { tags: ['v*'] } }\njobs:\n  g:\n    runs-on: ubuntu-latest\n`;
    const multiFlowSeq = `on: [\n  push,\n  pull_request\n]\njobs:\n  h:\n    runs-on: ubuntu-latest\n`;
    const multiFlowSeqNoPr = `on: [\n  push,\n  workflow_dispatch,\n]\njobs:\n  h2:\n    runs-on: ubuntu-latest\n`;
    const commentedFlowSeq = `on:\n  #   [\n  [\n    pull_request\n  ]\njobs:\n  h3:\n    runs-on: ubuntu-latest\n`;
    const reviewOnly = `on:\n  pull_request_review:\n    types: [submitted]\njobs:\n  i:\n    runs-on: ubuntu-latest\n`;
    assert.deepEqual(
      prWorkflowJobs([
        scalar,
        list,
        zeroIndentList,
        zeroIndentNoPr,
        flowMap,
        flowMapNested,
        flowMapMultiline,
        flowMapNoPr,
        multiFlowSeq,
        multiFlowSeqNoPr,
        commentedFlowSeq,
        reviewOnly,
      ]),
      ['a', 'b', 'c', 'd', 'e', 'f', 'h', 'h3'],
    );
  });

  for (const [label, workflow] of [
    ['missing on:', `jobs:\n  a:\n    runs-on: ubuntu-latest\n`],
    ['empty on:', `on:\njobs:\n  a:\n    runs-on: ubuntu-latest\n`],
    ['YAML alias', `on: *shared_triggers\njobs:\n  a:\n    runs-on: ubuntu-latest\n`],
    ['YAML merge key', `on:\n  <<: *base\njobs:\n  a:\n    runs-on: ubuntu-latest\n`],
    ['unclosed flow sequence', `on: [\n  push\njobs:\n  a:\n    runs-on: ubuntu-latest\n`],
    ['unclosed flow mapping', `on: { pull_request: {\njobs:\n  a:\n    runs-on: ubuntu-latest\n`],
  ]) {
    it(`throws (fails closed) when on: cannot be parsed (${label})`, () => {
      assert.throws(() => prWorkflowJobs([workflow]), /cannot read the workflow's on: trigger/);
    });
  }

  it('throws when two PR-triggered workflows define the same job name', () => {
    const dupA = `on: pull_request\njobs:\n  check:\n    runs-on: ubuntu-latest\n`;
    const dupB = `on:\n  pull_request:\njobs:\n  other:\n    name: check\n`;
    assert.throws(() => prWorkflowJobs([dupA, dupB]), /share a job name/);
  });
});

describe('merge-gate CLI workflow discovery', () => {
  it('discovers PR workflows on baseRefName and refs/pull/<n>/merge, enforces removed base jobs, and handles 404 vs 500', (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'merge-gate-cli-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const fakeGh = path.join(dir, 'gh');
    const state = path.join(dir, 'state.json');
    writeFileSync(
      fakeGh,
      `#!/usr/bin/env node
const fs = require('node:fs');
const cfg = JSON.parse(fs.readFileSync(${JSON.stringify(state)}, 'utf8'));
const args = process.argv.slice(2);
if (args[0] === 'pr' && args[1] === 'view') {
  process.stdout.write(JSON.stringify(cfg.pr));
} else if (args[0] === 'pr' && args[1] === 'merge') {
  process.stdout.write('merged ' + args.join(' '));
} else if (args[0] === 'api') {
  const endpoint = args.at(-1);
  const ref = new URL('https://x/' + endpoint).searchParams.get('ref');
  if (cfg.failRef && ref === cfg.failRef) {
    process.stderr.write(cfg.failMessage);
    process.exit(1);
  }
  if (ref !== 'phase-2' && ref !== 'refs/pull/42/merge') {
    process.stderr.write('unexpected ref: ' + ref);
    process.exit(1);
  }
  if (endpoint.includes('/contents/.github/workflows?')) {
    process.stdout.write(JSON.stringify([
      { name: 'test.yml', path: '.github/workflows/test.yml', type: 'file' },
      { name: 'release.yaml', path: '.github/workflows/release.yaml', type: 'file' },
    ]));
  } else if (endpoint.includes('test.yml')) {
    const baseExtra = ref === 'phase-2' ? '  legacy:\\n    runs-on: ubuntu-latest\\n' : '';
    process.stdout.write('on:\\n  pull_request:\\njobs:\\n  test:\\n    runs-on: macos-latest\\n' + baseExtra);
  } else if (endpoint.includes('release.yaml')) {
    process.stdout.write('on:\\n  push:\\n    tags: [v*]\\njobs:\\n  release:\\n    runs-on: ubuntu-latest\\n');
  } else {
    process.stderr.write('unexpected endpoint: ' + endpoint);
    process.exit(1);
  }
}
`,
    );
    chmodSync(fakeGh, 0o755);
    const run = (repo = 'owenbonc/boncstack') =>
      spawnSync(process.execPath, [gate, '42', repo], {
        env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` },
        encoding: 'utf8',
      });

    writeFileSync(state, JSON.stringify({ pr: pr({ baseRefName: 'phase-2', statusCheckRollup: [{ name: 'test', conclusion: 'SUCCESS' }] }) }));
    const missingBaseJob = run();
    assert.equal(missingBaseJob.status, 1);
    assert.match(missingBaseJob.stderr, /CI "legacy" is in phase-2's workflow but not in this PR's/);

    const withRemoved = `${reviewed}\n## Removed CI jobs\n- legacy\n`;
    writeFileSync(
      state,
      JSON.stringify({ pr: pr({ baseRefName: 'phase-2', body: withRemoved, statusCheckRollup: [{ name: 'test', conclusion: 'SUCCESS' }] }) }),
    );
    const ok = run();
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /Merged #42 at abc123/);

    writeFileSync(
      state,
      JSON.stringify({ pr: pr({ baseRefName: 'phase-2', body: withRemoved, statusCheckRollup: [{ name: 'other', conclusion: 'SUCCESS' }] }) }),
    );
    const missingJob = run();
    assert.equal(missingJob.status, 1);
    assert.match(missingJob.stderr, /CI "test" did not run on the head commit/);

    writeFileSync(
      state,
      JSON.stringify({
        pr: pr({ baseRefName: 'phase-2', statusCheckRollup: [{ name: 'test', conclusion: 'SUCCESS' }] }),
        failRef: 'phase-2',
        failMessage: 'gh: Not Found (HTTP 404)\n',
      }),
    );
    const noBaseWorkflows = run();
    assert.equal(noBaseWorkflows.status, 0, noBaseWorkflows.stderr);
    assert.match(noBaseWorkflows.stdout, /Merged #42 at abc123/);

    writeFileSync(
      state,
      JSON.stringify({
        pr: pr({ baseRefName: 'phase-2', statusCheckRollup: [{ name: 'test', conclusion: 'SUCCESS' }] }),
        failRef: 'refs/pull/42/merge',
        failMessage: 'gh: No commit found for the ref refs/pull/42/merge (HTTP 404)\n',
      }),
    );
    const missingRef = run();
    assert.notEqual(missingRef.status, 0);

    writeFileSync(
      state,
      JSON.stringify({
        pr: pr({ baseRefName: 'phase-2', statusCheckRollup: [{ name: 'test', conclusion: 'SUCCESS' }] }),
        failRef: 'phase-2',
        failMessage: 'gh: Internal Server Error (HTTP 500)\n',
      }),
    );
    const serverError = run();
    assert.notEqual(serverError.status, 0);

    writeFileSync(
      state,
      JSON.stringify({
        pr: pr({ baseRefName: 'issue-404', statusCheckRollup: [{ name: 'test', conclusion: 'SUCCESS' }] }),
        failRef: 'issue-404',
        failMessage:
          'gh: Get "https://api.github.com/repos/owenbonc/site-404/contents/.github/workflows?ref=issue-404": dial tcp: i/o timeout (HTTP 500)\n',
      }),
    );
    const timeoutWith404Url = run('owenbonc/site-404');
    assert.equal(timeoutWith404Url.status, 1);
    assert.equal(timeoutWith404Url.stdout, '');
  });
});
