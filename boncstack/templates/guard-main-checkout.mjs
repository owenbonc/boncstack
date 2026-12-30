#!/usr/bin/env node
// Hook before a tool call: the owner's live app runs from the main checkout, so no session edits files or
// moves branches there (work happens in worktrees), and no session anywhere stops processes by name.
// Works in Claude Code and Codex, wired as the boncstack skill's apps/ files show.
// A guardrail against slips, not a boundary. It reads a shell command as text and is blunt about it: one that
// changes files and either runs in the main checkout or names a path there is refused, even when the change lands
// elsewhere. Only a redirect is judged by its own target. A write made by a program (`python -c`, `make`, `pnpm install`), by a script on a pipe, through a
// variable it can't resolve or by an MCP tool gets past it.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Where a command starts, wrappers such as `sudo -u me` or `xargs -n 1` included.
const START = String.raw`(?:^|[\n;&|(){}!\`]|\b(?:then|do|else|elif|if|while)\b)\s*(?:(?:sudo|command|env|nohup|exec|xargs|time|timeout|nice)\s+(?:(?:-\S+|\d\S*|\w+=\S*)\s+(?:[\w{}]+\s+(?=\S))??){0,6}|\w+=\S*\s+){0,4}(?:\S*/)?`;
const starts = (words, flags) => new RegExp(`${START}(?:${words})(?=[\\s;&|)]|$)`, flags);
const GIT = String.raw`git(?:\s+-[Cc]\s+\S+|\s+-\S+)*\s+(?:add|am|apply|bisect|checkout|cherry-pick|clean|commit|merge|mv|pull|push|rebase|reset|restore|revert|rm|stash(?!\s+(?:list|show))|switch)`;
const WRITES = [
  starts('rmdir|unlink|cp|ln|touch|mkdir|tee|truncate|chmod|chown|install|rsync|ditto|patch|apply_patch|dd'),
  starts(String.raw`(?:g?sed|perl|ruby)\s(?:[^;&|\n]*\s)?-(?![MmIe])(?:\w*i\S*|-in-place\S*)`),
  starts(`${GIT}|gh\\s+pr\\s+checkout`),
];
const REMOVES = starts(String.raw`rm|mv|find\s[^;|\n]*\s-(?:delete|exec|execdir)`);

function refuse(message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

/** The checkout that owns this script, whichever directory the session or the command stands in. */
function mainCheckout() {
  const cwd = path.dirname(fileURLToPath(import.meta.url));
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8' });
  return realpathSync.native(path.dirname(common.trim()));
}

/** Follows links, and takes the disk's own spelling, for as much of the path as exists. */
function real(target) {
  for (let head = target, rest = ''; ; rest = path.join(path.basename(head), rest), head = path.dirname(head)) {
    try {
      return path.join(realpathSync.native(head), rest);
    } catch {
      if (path.dirname(head) === head) return target;
    }
  }
}

/** The nearest checkout above a path decides, so a linked worktree inside the main one is not in it. */
function ownedByMain(target, main) {
  for (let dir = target; ; dir = path.dirname(dir)) {
    if (dir === main) return true;
    if (existsSync(path.join(dir, '.git')) || path.dirname(dir) === dir) return false;
  }
}

/** Both the name (removing a link) and what it points to (writing through one). The hooks' own pointer is no part of the app. */
const inMain = (target, main) =>
  path.basename(target) !== '.resume-note' &&
  (ownedByMain(path.join(real(path.dirname(target)), path.basename(target)), main) || ownedByMain(real(target), main));

/** The command without what it only quotes: a heredoc no shell reads, a message, a search pattern. */
function spoken(command) {
  return command
    .replace(/^(.*)<<-?\s*(['"]?)([\w.-]+)\2(.*)\n([\s\S]*?)\n\t*\3(?=\n|$)/gm, (all, before, quote, tag, after, body) =>
      /\b(?:ba|z|da)?sh\b[^|]*$/.test(before) ? `${before}${after}\n${body}` : `${before}${after}`,
    )
    .replace(/((?:\s-\w*c|\beval|\btrap)\s+)?(?:'([^']*)'|"((?:\\.|[^"\\])*)")/g, (all, script, single, double) => {
      const text = single ?? double;
      if (script || (double !== undefined && /\$\(|`/.test(text))) return `${script ?? ''};${text};`;
      return /[\s;&|<>]/.test(text) ? ' "" ' : text;
    })
    // Streams and /dev/null are no files.
    .replace(/\d*>&(?:\d|-)|(?:\d|&)?>>?\s*\/dev\/\w+/g, ' ');
}

/** The paths of the main checkout a shell command would write to, as far as its text shows. */
function shellTargets(command, cwd, main) {
  const text = spoken(command);
  if (starts('pkill|killall', 'i').test(text) || (starts('pgrep').test(text) && starts('kill').test(text))) {
    refuse(
      "Stop only what you started, by the port it listens on: `lsof -ti tcp:<port> -sTCP:LISTEN | xargs kill`. pkill, killall and pgrep with kill can stop the owner's live app.",
    );
  }
  const removes = REMOVES.test(text);
  const known = (word) =>
    word
      .replace(/^~(?=\/|$)/, homedir())
      .replace(/\$\{?(\w+)\}?/g, (all, name) => (name === 'PWD' ? cwd : (process.env[name] ?? all)))
      .replace(/[^/]*[$*?[][\s\S]*$/, '');
  // `cd <dir> && …` and `git -C <dir> …` stand elsewhere from the start.
  const [, cd, tree] = /^\s*(?:cd\s+([^\s;&|]+)\s*(?:&&|;|\n)|git\s+-C\s+(\S+))/.exec(text) ?? [];
  const from = path.resolve(cwd, known(cd ?? tree ?? '') || '.');
  const at = (dir, word) => path.resolve(dir, known(word) || '.');
  const stands = [from, ...[...text.matchAll(/\b(?:cd|pushd)\s+([^\s;&|)]+)/g)].map(([, dir]) => at(from, dir))];
  const redirects = [...text.matchAll(/>\|?\s*([^\s;&|<>)]+)/g)].flatMap(([, file]) => stands.map((dir) => at(dir, file)));
  if (!removes && !WRITES.some((pattern) => pattern.test(text))) return redirects;
  const named = text
    .split(/[\s;&|()<>=`{}]+/)
    .filter((word) => /[/.~$]/.test(word) && !word.startsWith('-'))
    .flatMap((word) => [cwd, from].map((dir) => at(dir, word)))
    // A name that stays in the folder the command left behind is only that folder.
    .filter((target) => target !== cwd);
  // Removing or moving a folder takes the main checkout along when it is somewhere inside.
  if (removes && named.some((target) => `${main}/`.startsWith(`${real(target)}/`))) return [main];
  return [from, ...named, ...(command.includes('*** Begin Patch') ? patched(command) : [])];
}

/** Codex names its files inside the patch. A patch naming none counts as an edit where the session stands. */
function patched(patch) {
  const files = [...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map(([, file]) => file.trim());
  return files.length > 0 ? files : ['.'];
}

function run() {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const cwd = input.cwd ?? process.cwd();
  const args = input.tool_input ?? {};
  const main = mainCheckout();
  let targets = [];
  if (input.tool_name === 'Bash' || input.tool_name === 'Monitor') targets = shellTargets(args.command ?? '', cwd, main);
  else if (input.tool_name === 'apply_patch') targets = patched(args.command ?? '');
  else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(input.tool_name)) {
    targets = [args.file_path ?? args.notebook_path ?? '.'];
  }
  if (targets.some((target) => inMain(path.resolve(cwd, target), main))) {
    refuse(
      `The owner's live app runs from ${main}: edit and commit in a worktree instead. Reading is fine, but not in one command with a write.`,
    );
  }
}

// Both apps let a call through when its hook fails, so a guard that can't tell refuses.
try {
  run();
} catch (error) {
  refuse(`guard-main-checkout: could not check this call, so it is refused: ${error instanceof Error ? error.message : error}`);
}
