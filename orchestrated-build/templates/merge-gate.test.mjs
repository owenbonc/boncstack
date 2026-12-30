import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { problems } from './merge-gate.mjs';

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
  body: reviewed,
  statusCheckRollup: [{ name: 'check', conclusion: 'SUCCESS' }],
  ...overrides,
});

describe('merge gate', () => {
  it('lets an open, reviewed PR with green checks merge', () => {
    assert.deepEqual(problems(pr()), []);
  });

  it('accepts commit statuses, which report state and context', () => {
    assert.deepEqual(problems(pr({ statusCheckRollup: [{ context: 'ci/legacy', state: 'SUCCESS' }] })), []);
  });

  it('refuses a review line left empty', () => {
    const body = reviewed.replace('- no-comments: nothing to remove', '- no-comments:');
    assert.deepEqual(problems(pr({ body })), ['"## Review" has no filled "- no-comments:" line']);
  });

  it('refuses review lines outside the Review section', () => {
    const body = `## What\n- deslop: x\n- no-comments: x\n- ponytail-review: x\n\n## Review\n`;
    assert.equal(problems(pr({ body })).length, 3);
  });

  it('refuses a PR with no body', () => {
    assert.equal(problems(pr({ body: null })).length, 3);
  });

  it('refuses failing, pending and missing checks', () => {
    assert.deepEqual(problems(pr({ statusCheckRollup: [{ name: 'check', conclusion: 'FAILURE' }] })), [
      'CI "check" is failure',
    ]);
    assert.deepEqual(problems(pr({ statusCheckRollup: [{ name: 'check', conclusion: null, state: 'PENDING' }] })), [
      'CI "check" is pending',
    ]);
    assert.deepEqual(problems(pr({ statusCheckRollup: [] })), ['no CI check ran on the head commit']);
  });

  it('lets skipped checks through but still refuses failing or pending ones beside them', () => {
    const skipped = { name: 'smoke', conclusion: 'SKIPPED' };
    assert.deepEqual(problems(pr({ statusCheckRollup: [{ name: 'check', conclusion: 'SUCCESS' }, skipped] })), []);
    assert.deepEqual(problems(pr({ statusCheckRollup: [{ name: 'check', conclusion: 'FAILURE' }, skipped] })), [
      'CI "check" is failure',
    ]);
    assert.deepEqual(problems(pr({ statusCheckRollup: [{ name: 'check', conclusion: null, state: 'PENDING' }, skipped] })), [
      'CI "check" is pending',
    ]);
  });

  it('refuses a PR whose only checks were skipped, since nothing ran', () => {
    assert.deepEqual(problems(pr({ statusCheckRollup: [{ name: 'smoke', conclusion: 'SKIPPED' }] })), [
      'no CI check ran on the head commit',
    ]);
  });

  it('refuses drafts and closed PRs', () => {
    assert.deepEqual(problems(pr({ isDraft: true })), ['the PR is a draft']);
    assert.deepEqual(problems(pr({ state: 'MERGED' })), ['the PR is merged']);
  });
});
