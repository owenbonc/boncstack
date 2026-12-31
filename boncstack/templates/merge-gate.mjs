#!/usr/bin/env node
// Usage: node merge-gate.mjs <pr> <owner/repo>
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const REVIEW_STEPS = ['deslop', 'no-comments', 'ponytail-review'];
const PLACEHOLDERS = ['', 'todo', 'tbd', 'tbc', 'tba', 'wip', 'fixme', 'na'];
const REMOVED_JOBS = '## Removed CI jobs';

const section = (body, heading) =>
  new RegExp(`^${heading}\\s*$([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm').exec((body ?? '').replace(/<!--[\s\S]*?-->/g, ''))?.[1] ?? '';

function parseScalar(raw) {
  const quoted = /^\s*(?:"([^"]*)"|'([^']*)')(?:\s+#.*)?\s*$/.exec(raw);
  return quoted ? (quoted[1] ?? quoted[2]) : raw.replace(/\s+#.*$/, '').trim();
}

function runsOnPullRequest(workflow) {
  const text = `${workflow.replace(/\r\n/g, '\n')}\n`;
  const match = /^(?:on|"on"|'on'):([ \t]*[^\n]*)\n((?:(?:[ \t]+[^\n]*|[ \t]*#[^\n]*|[ \t]*)\n)*)/m.exec(text);
  if (!match) return false;
  const inline = match[1].replace(/#.*$/, '').trim();
  if (inline) {
    if (/^["']?pull_request["']?$/.test(inline)) return true;
    if (inline.startsWith('[') && inline.endsWith(']')) {
      return inline
        .slice(1, -1)
        .split(',')
        .some((item) => /^["']?pull_request["']?$/.test(item.trim()));
    }
    return false;
  }
  const block = match[2];
  const indent = /^([ \t]+)(?![#\s])/m.exec(block)?.[1];
  if (!indent) return false;
  return new RegExp(`^${indent}(?:-\\s+["']?pull_request["']?(?:\\s*(?:#.*)?)?$|["']?pull_request["']?:(?:\\s|$))`, 'm').test(block);
}

/** The name of each check a workflow file's jobs report. Throws on a job it can't read, so none goes unrequired. */
export function jobNames(workflow) {
  const text = `${workflow.replace(/\r\n/g, '\n')}\n`;
  const jobsBlock = (text.split(/^jobs:[^\n]*\n/m)[1] ?? '').split(/^[^\s#]/m)[0] ?? '';
  const jobs = jobsBlock.split(/^ {2}(?=[^\s#])/m).slice(1);
  if (jobs.length === 0) throw new Error('the workflow has no jobs');
  const names = jobs.flatMap((job) => {
    const id = job.slice(0, job.indexOf(':'));
    const rawName = /^ {4}name: (.+)$/m.exec(job)?.[1];
    const name = rawName ? parseScalar(rawName) : id;
    if (!name.includes('${{') && !/^ {4}strategy:/m.test(job)) return [name];
    const key = /^\$\{\{ matrix\.([\w-]+) \}\}$/.exec(name)?.[1];
    const block = key && new RegExp(`^ {6}matrix:\\n {8}${key}:\\n((?: {10}.*\\n|\\s*\\n)+)(?!\\s* {8})`, 'm').exec(job)?.[1];
    const list = block?.replace(/^\s*(#.*)?\n/gm, '');
    if (!key || !list || !/^( {10}- .+\n)+$/.test(list)) throw new Error(`cannot read the names of the workflow's job ${id}`);
    return list.trimEnd().split('\n').map((line) => parseScalar(line.slice(12)));
  });
  if (new Set(names).size < names.length) throw new Error('two jobs of the workflow share a name');
  return names;
}

/** Every job name declared across workflow files triggered on pull_request. */
export function prWorkflowJobs(workflows) {
  const names = workflows.filter(runsOnPullRequest).flatMap(jobNames);
  if (new Set(names).size < names.length) throw new Error('two PR workflows share a job name');
  return names;
}

/** What stops this PR from merging; empty when it may merge. */
export function problems(pr, jobs = { base: [], merged: [] }) {
  const found = [];
  if (pr.state !== 'OPEN') found.push(`the PR is ${pr.state.toLowerCase()}`);
  if (pr.isDraft) found.push('the PR is a draft');
  const review = section(pr.body, '## Review');
  for (const step of REVIEW_STEPS) {
    const line = new RegExp(`^- ${step}:(.*)$`, 'm').exec(review);
    const words = (line?.[1] ?? '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
    if (!line || PLACEHOLDERS.includes(words)) found.push(`"## Review" has no filled "- ${step}:" line`);
    else if (/(?<!\p{L})pending(?!\p{L})/iu.test(line[1])) found.push(`"## Review" says "- ${step}:" is pending`);
  }
  const checks = pr.statusCheckRollup ?? [];
  if (checks.length === 0) found.push('no CI check ran on the head commit');
  const removed = section(pr.body, REMOVED_JOBS).split(/\r?\n/);
  const baseRef = pr.baseRefName || 'the base branch';
  for (const job of new Set([...jobs.base, ...jobs.merged])) {
    if (checks.some((check) => check.name === job)) continue;
    if (jobs.merged.includes(job)) found.push(`CI "${job}" did not run on the head commit`);
    else if (!removed.includes(`- ${job}`)) {
      found.push(
        `CI "${job}" is in ${baseRef}'s workflow but not in this PR's: merge ${baseRef} in, or if the PR removes the job, add the line "- ${job}" under "${REMOVED_JOBS}"`,
      );
    }
  }
  const started = (check) => Date.parse(check.startedAt ?? '');
  const superseded = (check) =>
    check.status === 'COMPLETED' &&
    // gh gives a run with no start time the year 1.
    started(check) > 0 &&
    checks.some((c) => c.name === check.name && c.workflowName === check.workflowName && started(c) > started(check));
  for (const check of checks) {
    // GitHub can start CI twice on one head and cancel the first run, which stays in the list.
    if (superseded(check)) continue;
    const result = check.conclusion || check.status || check.state;
    if (result !== 'SUCCESS') found.push(`CI "${check.name ?? check.context}" is ${String(result).toLowerCase()}`);
  }
  return found;
}

// Real path, because an app may load the skill through a linked folder.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [number, repo] = process.argv.slice(2);
  if (!number || !repo) {
    process.stderr.write('usage: node merge-gate.mjs <pr> <owner/repo>\n');
    process.exit(64);
  }
  const gh = (args) => execFileSync('gh', args, { encoding: 'utf8' });
  const jobsAt = (ref) => {
    const query = `?ref=${encodeURIComponent(ref)}`;
    let entries;
    try {
      entries = JSON.parse(gh(['api', `repos/${repo}/contents/.github/workflows${query}`]));
    } catch (err) {
      const detail = `${err.stdout ?? ''}${err.stderr ?? ''}`;
      if (/\b404\b/.test(detail) && !/No commit found/i.test(detail)) return [];
      throw err;
    }
    if (!Array.isArray(entries)) return [];
    const workflows = entries
      .filter((entry) => entry.type === 'file' && /\.ya?ml$/i.test(entry.name))
      .map((entry) => {
        const encodedPath = entry.path.split('/').map(encodeURIComponent).join('/');
        return gh(['api', '-H', 'Accept: application/vnd.github.raw+json', `repos/${repo}/contents/${encodedPath}${query}`]);
      });
    return prWorkflowJobs(workflows);
  };
  const pr = JSON.parse(gh(['pr', 'view', number, '--json', 'state,isDraft,body,headRefOid,baseRefName,statusCheckRollup', '--repo', repo]));
  // CI runs the workflow of the PR merged into its base, a ref GitHub keeps only while the PR is open.
  const jobs =
    pr.state === 'OPEN'
      ? { base: jobsAt(pr.baseRefName), merged: jobsAt(`refs/pull/${number}/merge`) }
      : { base: [], merged: [] };
  const found = problems(pr, jobs);
  if (found.length > 0) {
    process.stderr.write(`Not merging #${number}:\n${found.map((p) => `- ${p}`).join('\n')}\n`);
    process.exit(1);
  }
  gh(['pr', 'merge', number, '--merge', '--match-head-commit', pr.headRefOid, '--repo', repo]);
  process.stdout.write(`Merged #${number} at ${pr.headRefOid}\n`);
}
