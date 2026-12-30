#!/usr/bin/env node
// Hook before a tool call: the owner's live app runs from the main checkout, so no session edits files or
// moves branches there (work happens in worktrees), and no session anywhere stops processes by name.
// Works in Claude Code and Codex, wired as the orchestrated-build skill's apps/ files show.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const input = JSON.parse(readFileSync(0, 'utf8'));
const cwd = input.cwd ?? process.cwd();
const args = input.tool_input ?? {};

// A process name matches the owner's live app as well as the server a session started.
// shortcut: reads the command as text, not as shell, so a quoted mention right after a delimiter or quote
// (`grep "a|pkill"`) is refused too; parse the shell if rewording such commands starts to cost.
const commandStart = String.raw`(?:^|[\n;&|(){}\`"']|\b(?:then|do|else|sudo|command|env|nohup|exec|xargs|time|timeout)\b)`;
const prefixArgs = String.raw`(?:(?:-\S*|\d\S*|\w+=\S*)\s+)*`;
const byName = new RegExp(`${commandStart}\\s*${prefixArgs}(?:\\S*/)?(?:pkill|killall)\\b`, 'i');
const command = input.tool_name === 'Bash' ? (args.command ?? '') : '';
if (byName.test(command) || (/\bpgrep\b/i.test(command) && /\bkill\b/i.test(command))) {
  process.stderr.write(
    "Stop only what you started, by the port it listens on: `lsof -ti tcp:<port> -sTCP:LISTEN | xargs kill`. pkill, killall and pgrep with kill can stop the owner's live app.\n",
  );
  process.exit(2);
}

let main;
try {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd,
    encoding: 'utf8',
  });
  main = path.dirname(common.trim());
} catch {
  process.exit(0);
}

function inMain(target) {
  const rel = path.relative(main, path.resolve(cwd, target));
  return (
    !rel.startsWith('..') &&
    !path.isAbsolute(rel) &&
    !rel.startsWith(path.join('.claude', 'worktrees'))
  );
}

// Codex names its files inside the patch. A patch naming none counts as an edit where the session stands.
function targets() {
  if (input.tool_name !== 'apply_patch') return [args.file_path ?? args.notebook_path ?? ''];
  const named = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm;
  const files = [...(args.command ?? '').matchAll(named)].map(([, file]) => file.trim());
  return files.length > 0 ? files : [''];
}

const editing =
  ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'apply_patch'].includes(input.tool_name) &&
  targets().some(inMain);
// shortcut: reads the command's own directory only, so `git -C <main> commit` from elsewhere passes; parse -C if that bites.
const movesBranch =
  input.tool_name === 'Bash' &&
  inMain('.') &&
  /\bgit\b[^;&|]*\b(commit|checkout|switch|reset|merge|rebase|pull|push|stash|restore|clean|cherry-pick|revert)\b/.test(
    args.command ?? '',
  );

if (editing || movesBranch) {
  process.stderr.write(
    `The owner's live app runs from ${main}: edit and commit in a worktree instead (reading is fine).\n`,
  );
  process.exit(2);
}
