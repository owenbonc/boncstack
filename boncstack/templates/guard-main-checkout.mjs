#!/usr/bin/env node
// Hook before a tool call: the owner's live app runs from the main checkout, so no session edits files or
// moves branches there (work happens in worktrees), and no session anywhere stops processes by name.
// Works in Claude Code, Codex and Antigravity, wired as the boncstack skill's apps/ files show.
// A guardrail against slips, not a boundary. It reads a shell command as text and is blunt about it: one that
// changes files is refused when it stands in the main checkout or names a path there, even when the change lands
// elsewhere. Only a redirect is judged by its own target. A write made by a program (`python -c`, `make`, `pnpm install`), by a script on a pipe, through a
// variable it can't resolve or by an MCP tool gets past it.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Words that run the command after them, options and their values included.
const WRAPPER = /^(?:(?:then|do|else|elif|if|while|until|!|\{|\w+=\S*|export|local)\s+|(?:sudo|command|env|nohup|exec|xargs|time|timeout|nice|caffeinate)\s+(?:-[ugCskI]\s+\S+\s+|(?:-\S+|\d\S*)\s+)*)/;
const REMOVES = /^(?:rm|mv|find\s.*\s-(?:delete|exec|execdir))(?=\s|$)/;
const WRITES = [
  /^(?:rmdir|unlink|cp|ln|touch|mkdir|tee|truncate|chmod|chown|install|rsync|ditto|patch|apply_patch|dd|gh\s+pr\s+checkout)(?=\s|$)/,
  /^(?:g?sed|perl|ruby)\s(?:.*\s)?-(?![MmIe])(?:\w*i|-in-place)/,
  /^git(?:\s+(?:-[Cc]|--work-tree|--git-dir)\s+\S+|\s+-(?!(?:[Cc]|-work-tree|-git-dir)\s)\S+)*\s+(?:add|am|apply|bisect|checkout|cherry-pick|clean|commit|merge|mv|pull|push|rebase|reset|restore|revert|rm|stash(?!\s+(?:list|show))|switch)(?=\s|$)/,
];

let antigravity = false;

function refuse(message) {
  if (antigravity) {
    process.stdout.write(`${JSON.stringify({ decision: 'deny', reason: message })}\n`);
    process.exit(0);
  }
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

const SPACE = '\x1f';

function keepOuterSpaces(text, unwrap) {
  let out = '';
  for (let i = 0; i < text.length; ) {
    if (text[i] === '$' && text[i + 1] === '(') {
      let depth = 1;
      const start = i + 2;
      for (i = start; i < text.length && depth > 0; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')') depth--;
      }
      out += depth === 0 ? `$(${unwrap(text.slice(start, i - 1))})` : `$(${unwrap(text.slice(start))}`;
    } else if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end === -1) {
        out += `\`${unwrap(text.slice(i + 1))}`;
        break;
      }
      out += `\`${unwrap(text.slice(i + 1, end))}\``;
      i = end + 1;
    } else {
      const ch = text[i++];
      out += ch === ' ' ? SPACE : /[\s;&|<>()]/.test(ch) ? '_' : ch;
    }
  }
  return out;
}

/** The command with nothing left to misread: no comments, no heredoc a shell doesn't read, no spaces inside quotes. */
function plain(command, depth = 0) {
  const step = (
    depth === 0
      ? command.replace(/^(.*)<<-?\s*(['"]?)([\w.-]+)\2(.*)\n([\s\S]*?)\n\t*\3(?=\n|$)/gm, (all, before, quote, tag, after, body) =>
          /\b(?:ba|z|da)?sh\b[^|]*$/.test(before) ? `${before}${after}\n${body}` : `${before}${after}`,
        )
      : command
  ).replace(
    /\\\n|(?<![^\s;])#[^\n]*|\\ |\\'|((?:\s-\w*c|\beval|\btrap)\s+)?(?:'([^']*)'|"((?:\\.|[^"\\])*)")/g,
    (all, script, single, double) => {
      if (all === '\\ ') return SPACE;
      if (all === "\\'") return "'";
      const text = single ?? double;
      if (text === undefined) return ' ';
      if (script) {
        const inner = double !== undefined ? text.replace(/\\(["$`\\])/g, '$1') : text;
        return `${script};${depth < 4 ? plain(inner, depth + 1) : inner};`;
      }
      if (double !== undefined && /\$\(|`/.test(text)) {
        return keepOuterSpaces(text, (sub) => (depth < 4 ? plain(sub, depth + 1) : sub));
      }
      return text.replaceAll(' ', SPACE).replace(/[\s;&|<>()]/g, '_');
    },
  );
  // Streams and /dev/null are no files.
  return depth === 0 ? step.replace(/\d*>&(?:\d|-)|(?:\d|&)?>>?\s*\/dev\/\w+/g, ' ') : step;
}

/** The paths a shell command would change, as far as its text shows, taken in order from the folder each part stands in. */
function shellTargets(command, cwd, main) {
  const targets = [];
  const names = new Set();
  const vars = new Map([['PWD', cwd]]);
  const outer = [];
  let dir = cwd;
  let last = cwd;
  let piped = [];
  const at = (word) =>
    path.resolve(
      dir,
      word
        .replace(/^~(?=\/|$)/, homedir())
        .replace(/\$\{?(\w+)\}?/g, (all, name) => vars.get(name) ?? process.env[name] ?? all)
        .replaceAll(SPACE, ' ')
        // From here on only the shell knows the name: the folder before it counts.
        .replace(/[^/]*[$*?[][\s\S]*$/, '') || '.',
    );
  for (const [, part, end] of plain(command).matchAll(/([^\n;&|()`]*)(\|\||[\n;&|()`]|$)/g)) {
    let text = part.trim();
    for (const [, file] of text.matchAll(/>\|?\s*([^\s<>]+)/g)) targets.push(at(file));
    for (const [, name, value] of text.matchAll(/(?:^|\s)(\w+)=(\S*)/g)) if (/^(?:(?:export|local)\s+)?(?:\w+=\S*\s*)+$/.test(text)) vars.set(name, value);
    const fed = /\bxargs\b/.test(text);
    for (let next; (next = text.replace(WRAPPER, '')) !== text; ) text = next;
    text = text.replace(/^\\?(?:\S*\/)?(?=\w)/, '');
    const words = text.split(/[\s=<>{}]+/).slice(1).filter(Boolean);
    const [name] = text.split(/\s/);
    names.add(name.toLowerCase());
    const paths = words.filter((word) => /[/.~$*]/.test(word) && !word.startsWith('-')).map(at);
    const remove = REMOVES.test(text);
    if (name === 'cd' || name === 'pushd') [last, dir] = [dir, words[0] === '-' || words[0] === '$OLDPWD' ? last : at(words[0] ?? '~')];
    else if (name === 'popd') [last, dir] = [dir, last];
    else if (remove || WRITES.some((pattern) => pattern.test(text))) {
      const elsewhere = name === 'git' && /^git\s(?:.*\s)??(?:-C\s*|--work-tree[\s=]+)(\S+)/.exec(text)?.[1];
      const candidates = remove ? words.filter((word) => !word.startsWith('-')).map(at) : paths;
      const touched = [elsewhere ? at(elsewhere) : dir, ...candidates, ...(fed ? piped : [])];
      // Removing or moving a folder takes the main checkout along when it is somewhere inside.
      const takes = remove && touched.slice(1).some((target) => `${main}/`.startsWith(`${real(target)}/`));
      targets.push(...touched, ...(takes ? [main] : []));
    }
    piped = end === '|' ? [...piped, ...paths] : text === '' && end === '\n' ? piped : [];
    if (end === '(') outer.push(dir);
    if (end === ')') dir = outer.pop() ?? dir;
  }
  if (names.has('pkill') || names.has('killall') || (names.has('pgrep') && names.has('kill'))) {
    refuse(
      "Stop only what you started, by the port it listens on: `lsof -ti tcp:<port> -sTCP:LISTEN | xargs kill`. pkill, killall and pgrep with kill can stop the owner's live app.",
    );
  }
  return command.includes('*** Begin Patch') ? [...targets, ...patched(command)] : targets;
}

/** Codex names its files inside the patch. A patch naming none counts as an edit where the session stands. */
function patched(patch) {
  const files = [...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map(([, file]) => file.trim());
  return files.length > 0 ? files : ['.'];
}

function run() {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  antigravity = Boolean(input.toolCall) || input.hookEventName === 'PreToolUse';
  const cwd = input.cwd ?? process.cwd();
  const name = antigravity ? input.toolCall?.name : input.tool_name;
  const args = antigravity ? (input.toolCall?.args ?? {}) : (input.tool_input ?? {});
  const main = mainCheckout();
  let targets = [];
  if (name === 'Bash' || name === 'Monitor') targets = shellTargets(args.command ?? '', cwd, main);
  else if (name === 'run_command') targets = shellTargets(args.CommandLine ?? '', cwd, main);
  else if (name === 'apply_patch') targets = patched(args.command ?? '');
  else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) {
    targets = [args.file_path ?? args.notebook_path ?? '.'];
  } else if (['edit_file', 'write_file'].includes(name)) {
    targets = [args.Path ?? '.'];
  }
  if (targets.some((target) => inMain(path.resolve(cwd, target), main))) {
    refuse(
      `The owner's live app runs from ${main}: edit and commit in a worktree instead. Reading is fine, but not in one command with a write.`,
    );
  }
}

// Apps let a call through when its hook fails, so a guard that can't tell refuses.
try {
  run();
} catch (error) {
  refuse(`guard-main-checkout: could not check this call, so it is refused: ${error instanceof Error ? error.message : error}`);
}
