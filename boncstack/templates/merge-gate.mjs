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

const EVENT_NAME = /^["']?([a-z_][a-z0-9_]*)["']?$/i;
const badOn = () => {
  throw new Error("cannot read the workflow's on: trigger");
};

function parseFlowOn(source, start) {
  const open = source[start];
  const stack = [];
  let quote = null;
  let top = '';
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (quote === '"' && ch === '\\') i++;
      else if (ch === quote) quote = null;
      if (stack.length === 1) top += ch === ',' ? ' ' : ch;
      continue;
    }
    if (ch === '#') {
      const nl = source.indexOf('\n', i);
      if (nl === -1) break;
      i = nl;
      if (stack.length === 1) top += '\n';
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      if (stack.length === 1) top += ch;
      continue;
    }
    if (ch === '[' || ch === '{') {
      if (stack.length === 1) top += '?';
      stack.push(ch === '[' ? ']' : '}');
      continue;
    }
    if (ch === ']' || ch === '}') {
      if (stack.pop() !== ch) badOn();
      if (stack.length > 0) continue;
      const rest = source.slice(i + 1, source.indexOf('\n', i + 1));
      if (!/^[ \t]*(?:#.*)?$/.test(rest)) badOn();
      const parts = top.split(',').map((item) => item.trim());
      if (parts.length > 1 && parts.at(-1) === '') parts.pop();
      if (parts.length === 0 || parts.some((p) => !p)) badOn();
      const names = parts.map((item) => {
        const raw = open === '[' ? item : item.split(':')[0].trim();
        return EVENT_NAME.exec(raw)?.[1] ?? badOn();
      });
      return names.includes('pull_request');
    }
    if (stack.length === 1) top += ch;
  }
  badOn();
}

function runsOnPullRequest(workflow) {
  const text = `${workflow.replace(/\r\n/g, '\n')}\n`;
  const header = /^(?:on|"on"|'on')[ \t]*:([ \t]*[^\n]*)\n/m.exec(text);
  if (!header) badOn();
  const inline = header[1].replace(/#.*$/, '').trim();
  if (inline) {
    if (inline.startsWith('[') || inline.startsWith('{')) {
      return parseFlowOn(text, header.index + header[0].indexOf(inline[0], header[0].indexOf(':')));
    }
    return (EVENT_NAME.exec(inline)?.[1] ?? badOn()) === 'pull_request';
  }
  const after = text.slice(header.index + header[0].length);
  const block = /^((?:(?:[ \t]+[^\n]*|-[ \t]+[^\n]*|[ \t]*#[^\n]*|[ \t]*)\n)*)/.exec(after)[1];
  let offset = header.index + header[0].length;
  const lines = [];
  for (const line of block.split('\n')) {
    if (/^[ \t]*(?:#.*)?$/.test(line)) {
      if (lines.length === 0) offset += line.length + 1;
      continue;
    }
    if (lines.length === 0) offset += line.length - line.trimStart().length;
    lines.push(line);
  }
  if (lines.length === 0) badOn();
  const first = lines[0];
  const firstTrimmed = first.trimStart();
  if (firstTrimmed.startsWith('[') || firstTrimmed.startsWith('{')) {
    return parseFlowOn(text, offset);
  }
  const indent = /^([ \t]*)/.exec(first)[1];
  if (firstTrimmed.startsWith('-')) {
    const itemRe = new RegExp(`^${indent}-[ \\t]+(["']?[a-z_][a-z0-9_]*["']?)[ \\t]*(?:#.*)?$`, 'i');
    return lines.map((line) => EVENT_NAME.exec((itemRe.exec(line) ?? badOn())[1])[1]).includes('pull_request');
  }
  const keyRe = new RegExp(`^${indent}(["']?[a-z_][a-z0-9_]*["']?)[ \\t]*:(?:[ \\t]|$)`, 'i');
  let matched = false;
  for (const line of lines) {
    if (!line.startsWith(indent)) badOn();
    if (/^[ \t]/.test(line.slice(indent.length))) continue;
    const m = keyRe.exec(line) ?? badOn();
    if (EVENT_NAME.exec(m[1])[1] === 'pull_request') matched = true;
  }
  return matched;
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
    else if (/^[\s\p{P}\p{S}]*pending(?!\p{L})/iu.test(line[1])) found.push(`"## Review" says "- ${step}:" is pending`);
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
      if (/(?:\bHTTP 404\b|"status"\s*:\s*"404")/.test(detail) && !/No commit found/i.test(detail)) return [];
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
