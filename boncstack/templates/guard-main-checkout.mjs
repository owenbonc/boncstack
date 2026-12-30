#!/usr/bin/env node
// Hook before a tool call: the owner's live app runs from the main checkout, so no session edits files or
// moves branches there (work happens in worktrees), and no session anywhere stops processes by name.
// Works in Claude Code and Codex, wired as the boncstack skill's apps/ files show.
// A guardrail against slips, not a boundary: it reads shell commands as text, so a write made by a program
// (`python -c`, `make`, `pnpm install`), through a variable it can't resolve, or by an MCP tool gets past it.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Every argument is a path the command changes.
const WRITES_ALL = new Set(['rm', 'rmdir', 'unlink', 'mv', 'touch', 'mkdir', 'tee', 'truncate', 'chmod', 'chown', 'patch']);
// Only the last argument, or -t's, is.
const WRITES_LAST = new Set(['cp', 'ln', 'install', 'rsync', 'ditto']);
const IN_PLACE = { sed: /^(-[a-zA-Z]*i|--in-place)/, gsed: /^(-[a-zA-Z]*i|--in-place)/, perl: /^-[a-zA-Z]*i/, ruby: /^-[a-zA-Z]*i/ };
const GIT_MOVES = new Set([
  'add', 'am', 'apply', 'checkout', 'checkout-index', 'cherry-pick', 'clean', 'commit', 'merge', 'mv', 'pull', 'push', 'read-tree',
  'rebase', 'reset', 'restore', 'revert', 'rm', 'sparse-checkout', 'stash', 'switch', 'update-index',
]);
const PREFIXES = new Set(['sudo', 'command', 'env', 'nohup', 'exec', 'time', 'timeout', 'nice', 'builtin', 'then', 'do', 'else', 'if', 'while', 'until', '!', '{']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'eval']);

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
  let head = target;
  const rest = [];
  while (!existsSync(head) && path.dirname(head) !== head) {
    rest.unshift(path.basename(head));
    head = path.dirname(head);
  }
  return path.join(realpathSync.native(head), ...rest);
}

/** The nearest checkout above a path decides, so a linked worktree inside the main one is not in it. */
function ownedByMain(target, main) {
  for (let dir = target; ; dir = path.dirname(dir)) {
    if (dir === main) return true;
    if (existsSync(path.join(dir, '.git')) || path.dirname(dir) === dir) return false;
  }
}

/** Both the name (removing a link) and what it points to (writing through one). */
const inMain = (target, main) =>
  ownedByMain(path.join(real(path.dirname(target)), path.basename(target)), main) || ownedByMain(real(target), main);

/**
 * Splits a command into simple commands: words, redirect targets, and the nested commands of each `(…)`, `$(…)` and backtick.
 * @returns {{ commands: ({ words: string[], writes: string[] } | { sub: ReturnType<typeof parse>['commands'] })[], end: number }}
 */
function parse(text, start = 0, close = '') {
  const commands = [];
  const heredocs = [];
  let words = [];
  let writes = [];
  let word = null;
  let redirect = false;
  let i = start;
  const endWord = () => {
    if (word === null) return;
    if (redirect) writes.push(word);
    else words.push(word);
    word = null;
    redirect = false;
  };
  const endCommand = () => {
    endWord();
    redirect = false;
    if (words.length > 0 || writes.length > 0) commands.push({ words, writes });
    words = [];
    writes = [];
  };
  const nested = (from, until) => {
    const sub = parse(text, from, until);
    commands.push({ sub: sub.commands });
    return sub.end;
  };
  for (; i < text.length; i++) {
    const c = text[i];
    if (c === close) break;
    if (c === '\\') {
      i += 1;
      if (text[i] !== '\n') word = (word ?? '') + (text[i] ?? '');
    } else if (c === "'") {
      const end = text.indexOf("'", i + 1);
      word = (word ?? '') + text.slice(i + 1, end < 0 ? undefined : end);
      i = end < 0 ? text.length : end;
    } else if (c === '"') {
      word ??= '';
      for (i += 1; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === '\\') word += text[++i] ?? '';
        else if (text[i] === '`') i = nested(i + 1, '`');
        else if (text.startsWith('$(', i)) {
          i = nested(i + 2, ')');
          word += '$()';
        } else word += text[i];
      }
    } else if (c === '`') {
      i = nested(i + 1, '`');
      word = `${word ?? ''}$()`;
    } else if (text.startsWith('$(', i)) {
      i = nested(i + 2, ')');
      word = `${word ?? ''}$()`;
    } else if (c === '(') {
      endCommand();
      i = nested(i + 1, ')');
    } else if (c === '#' && word === null) {
      const end = text.indexOf('\n', i);
      i = (end < 0 ? text.length : end) - 1;
    } else if (text.startsWith('<<', i) && text[i + 2] !== '<') {
      const [all, , , tag] = /^<<(-?)\s*(['"\\]?)([\w.-]+)\2?/.exec(text.slice(i)) ?? ['<<'];
      if (tag) heredocs.push(tag);
      endWord();
      i += all.length - 1;
    } else if (c === '>') {
      if (/^(\d*|&)$/.test(word ?? '')) word = null;
      endWord();
      // `2>&1` and `>&-` move a stream, not a file.
      const stream = /^>&(?:\d+|-)/.exec(text.slice(i));
      if (stream) i += stream[0].length - 1;
      else {
        while ('>|&'.includes(text[i + 1] ?? ' ')) i += 1;
        redirect = true;
      }
    } else if (c === '\n') {
      endCommand();
      for (const tag of heredocs.splice(0)) {
        const end = new RegExp(`^\\t*${tag.replace(/[.]/g, '\\.')}$`, 'm').exec(text.slice(i + 1));
        i = end ? i + 1 + end.index + end[0].length : text.length;
      }
    } else if (c === '&' && text[i + 1] === '>') {
      endWord();
    } else if (';|&'.includes(c)) {
      endCommand();
    } else if (/\s/.test(c)) {
      endWord();
    } else word = (word ?? '') + c;
  }
  endCommand();
  return { commands, end: i };
}

/** The value a word has at run time, or null when only the shell knows it. The hook sees the session's environment. */
function expand(word, vars) {
  const value = word
    .replace(/^~(?=\/|$)/, homedir())
    .replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, braced, bare) => vars.get(braced ?? bare) ?? process.env[braced ?? bare] ?? all);
  return value.includes('$') ? null : value;
}

/** Drops assignments and wrappers such as `sudo -n` or `timeout 5`, recording assignments that stand alone. */
function unwrap(words, vars) {
  let i = 0;
  let assigned = [];
  for (; i < words.length; i++) {
    const [, name, value] = /^(\w+)=(.*)$/s.exec(words[i]) ?? [];
    if (name) assigned.push([name, value]);
    else if (words[i] === 'export') continue;
    else if (PREFIXES.has(words[i])) while (/^(-|\d)/.test(words[i + 1] ?? '')) i += 1;
    else break;
  }
  if (i === words.length) for (const [name, value] of assigned) vars.set(name, expand(value, vars) ?? `$${name}`);
  return words.slice(i);
}

/**
 * Every path the commands would change, as far as their text shows. One only the shell knows counts as the
 * directory the command stands in.
 * @returns {string[]}
 */
function targetsOf(commands, cwd, vars, main) {
  const found = [];
  let dir = cwd;
  const at = (word) => {
    const value = expand(word, vars);
    return value === null ? null : path.resolve(dir, value);
  };
  const add = (words) => found.push(...words.map((word) => at(word) ?? dir));
  // Removing or moving a folder takes the main checkout along when it is somewhere inside.
  const takes = (words) => {
    add(words);
    if (words.some((word) => `${main}/`.startsWith(`${real(at(word) ?? dir)}/`))) found.push(main);
  };
  for (const command of commands) {
    if ('sub' in command) {
      found.push(...targetsOf(command.sub, dir, new Map(vars), main));
      continue;
    }
    add(command.writes);
    let [name = '', ...args] = unwrap(command.words, vars);
    // Its arguments arrive on stdin, relative to where it stands.
    const piped = path.basename(name) === 'xargs';
    if (piped) {
      while (/^(-|\d)/.test(args[0] ?? '')) args.shift();
      [name = '', ...args] = args;
    }
    name = path.basename(name);
    const plain = args.filter((arg) => !arg.startsWith('-'));
    if (name === 'cd' || name === 'pushd') {
      dir = at(plain[0] ?? '~') ?? dir;
    } else if (SHELLS.has(name)) {
      const script = name === 'eval' ? args.join(' ') : args[args.findIndex((arg) => /^-[a-z]*c$/.test(arg)) + 1];
      if (script !== undefined && (name === 'eval' || args.some((arg) => /^-[a-z]*c$/.test(arg)))) {
        found.push(...targetsOf(parse(script).commands, dir, new Map(vars), main));
      }
    } else if (name === 'git') {
      let where = dir;
      let i = 0;
      for (; i < args.length && args[i].startsWith('-'); i++) {
        const tree = /^--work-tree=(.*)$/.exec(args[i])?.[1];
        if (args[i] === '-C' || args[i] === '--work-tree') where = path.resolve(where, expand(args[++i] ?? '.', vars) ?? '.');
        else if (tree) where = path.resolve(where, expand(tree, vars) ?? '.');
        else if (args[i] === '-c' || args[i] === '--git-dir') i += 1;
      }
      const reads = args[i] === 'stash' && ['list', 'show'].includes(args[i + 1]);
      if (GIT_MOVES.has(args[i]) && !reads) found.push(path.join(where, '.'));
    } else if (name === 'apply_patch') {
      add(['.']);
    } else if (WRITES_ALL.has(name)) {
      (name === 'rm' || name === 'mv' ? takes : add)(plain);
      if (piped || name === 'patch') add(['.']);
    } else if (WRITES_LAST.has(name)) {
      const into = args.findIndex((arg) => arg === '-t' || arg === '--target-directory');
      const named = args.map((arg) => /^--target-directory=(.*)$/.exec(arg)?.[1]).find(Boolean);
      add([named ?? (into < 0 ? plain.at(-1) : args[into + 1]) ?? '.']);
    } else if (args.some((arg) => IN_PLACE[name]?.test(arg))) {
      add(piped ? ['.', ...plain] : plain);
    } else if (name === 'dd') {
      add(args.filter((arg) => arg.startsWith('of=')).map((arg) => arg.slice(3)));
    } else if (name === 'find' && args.some((arg) => arg === '-delete' || /^-(exec|ok)(dir)?$/.test(arg))) {
      const run = args.findIndex((arg) => /^-(exec|ok)(dir)?$/.test(arg));
      const tool = path.basename(args[run + 1] ?? '');
      const changes = WRITES_ALL.has(tool) || args.slice(run + 2).some((arg) => IN_PLACE[tool]?.test(arg));
      const roots = args.slice(0, args.findIndex((arg) => /^[-(!]/.test(arg)));
      if (args.includes('-delete') || changes) takes(roots.length > 0 ? roots : ['.']);
    }
  }
  return found;
}

// A process name matches the owner's live app as well as the server a session started.
// shortcut: reads the command as text, not as shell, so a quoted mention right after a delimiter or quote
// (`grep "a|pkill"`) is refused too; use parse() if rewording such commands starts to cost.
const commandStart = String.raw`(?:^|[\n;&|(){}\`"']|\b(?:then|do|else|sudo|command|env|nohup|exec|xargs|time|timeout)\b)`;
const prefixArgs = String.raw`(?:(?:-\S*|\d\S*|\w+=\S*)\s+)*`;
const byName = new RegExp(`${commandStart}\\s*${prefixArgs}(?:\\S*/)?(?:pkill|killall)\\b`, 'i');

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
  if (input.tool_name === 'Bash') {
    const command = args.command ?? '';
    if (byName.test(command) || (/\bpgrep\b/i.test(command) && /\bkill\b/i.test(command))) {
      refuse(
        "Stop only what you started, by the port it listens on: `lsof -ti tcp:<port> -sTCP:LISTEN | xargs kill`. pkill, killall and pgrep with kill can stop the owner's live app.",
      );
    }
    targets = targetsOf(parse(command).commands, cwd, new Map([['HOME', homedir()], ['PWD', cwd]]), main);
    if (command.includes('*** Begin Patch')) targets.push(...patched(command));
  } else if (input.tool_name === 'apply_patch') {
    targets = patched(args.command ?? '');
  } else if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(input.tool_name)) {
    targets = [args.file_path ?? args.notebook_path ?? '.'];
  }
  if (targets.some((target) => inMain(path.resolve(cwd, target), main))) {
    refuse(`The owner's live app runs from ${main}: edit and commit in a worktree instead (reading is fine).`);
  }
}

// Both apps let a call through when its hook fails, so a guard that can't tell refuses.
try {
  run();
} catch (error) {
  refuse(`guard-main-checkout: could not check this call, so it is refused: ${error instanceof Error ? error.message : error}`);
}
