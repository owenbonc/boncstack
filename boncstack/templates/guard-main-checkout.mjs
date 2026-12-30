#!/usr/bin/env node
// Hook before a tool call: the owner's live app runs from the main checkout, so no session edits files or
// moves branches there (work happens in worktrees), and no session anywhere stops processes by name.
// Works in Claude Code and Codex, wired as the boncstack skill's apps/ files show.
// A guardrail against slips, not a boundary: it reads shell commands as text, so a write made by a program
// (`python -c`, `make`, `pnpm install`), by a script on stdin, through a value it can't resolve or by an MCP
// tool gets past it.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Commands that change every path they name; for the second group, only the last one or -t's.
const WRITES_ALL = new Set(['rm', 'rmdir', 'unlink', 'mv', 'touch', 'mkdir', 'tee', 'truncate', 'chmod', 'chown']);
const WRITES_LAST = new Set(['cp', 'ln', 'install', 'rsync', 'ditto']);
const IN_PLACE = { sed: /^(-[a-zA-Z]*i|--in-place)/, gsed: /^(-[a-zA-Z]*i|--in-place)/, perl: /^-(?![MmIe])\w*i/ };
const GIT_MOVES = new Set([
  'add', 'am', 'apply', 'bisect', 'checkout', 'cherry-pick', 'clean', 'commit', 'merge', 'mv', 'pull', 'push', 'rebase', 'reset',
  'restore', 'revert', 'rm', 'stash', 'switch',
]);
// Words that run the command after them, each with its options that take a value.
const WRAPPERS = {
  sudo: /^-[ugpC]$/, env: /^-[uC]$/, timeout: /^-[sk]$/, nice: /^-n$/, caffeinate: /^-[tw]$/, xargs: /^-[InPLdEs]$/,
  command: null, nohup: null, exec: null, time: null, builtin: null, then: null, do: null, else: null, elif: null, if: null,
  while: null, until: null, '!': null, '{': null,
};
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);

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

/**
 * Splits a command into simple commands: words, redirect targets, a heredoc's text, whether it reads the one
 * before it, and the nested commands of each `(…)`, `$(…)` and backtick.
 */
function parse(text, start = 0, close = '') {
  const commands = [];
  const heredocs = [];
  let current = { words: [], writes: [], piped: false };
  let word = null;
  let next = 'word';
  let i = start;
  const endWord = () => {
    if (word === null) return;
    if (next === 'write') current.writes.push(word);
    else if (next === 'word') current.words.push(word);
    word = null;
    next = 'word';
  };
  const endCommand = (piped = false) => {
    endWord();
    next = 'word';
    const empty = current.words.length === 0 && current.writes.length === 0;
    if (!empty) commands.push(current);
    // A pipe that ends its line still feeds the next one.
    current = { words: [], writes: [], piped: piped || (empty && current.piped) };
  };
  const nested = (from, until) => {
    const sub = parse(text, from, until);
    commands.push({ sub: sub.commands });
    word = `${word ?? ''}$()`;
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
        else if (text.startsWith('$(', i)) i = nested(i + 2, ')');
        else word += text[i];
      }
    } else if (c === '`') {
      i = nested(i + 1, '`');
    } else if (text.startsWith('$(', i)) {
      i = nested(i + 2, ')');
    } else if (c === ')') {
      // A case label (`stop) kill …`) ends here; every other bracket closes in its own parse.
      word = null;
      current.words = [];
    } else if (c === '(') {
      endCommand();
      i = nested(i + 1, ')');
      word = null;
    } else if (c === '#' && word === null) {
      const end = text.indexOf('\n', i);
      i = (end < 0 ? text.length : end) - 1;
    } else if (text.startsWith('<<', i) && text[i + 2] !== '<') {
      const [all, tag] = /^<<-?\s*['"\\]?([\w.-]+)['"]?/.exec(text.slice(i, i + 200)) ?? ['<<'];
      if (tag) heredocs.push({ tag, command: current });
      endWord();
      i += all.length - 1;
    } else if (c === '<') {
      endWord();
      while (text[i + 1] === '<') i += 1;
      next = 'read';
    } else if (c === '>') {
      if (/^\d*$/.test(word ?? '')) word = null;
      endWord();
      // `2>&1` and `>&-` move a stream, not a file.
      const stream = /^>&(?:\d+|-)/.exec(text.slice(i, i + 20));
      if (stream) i += stream[0].length - 1;
      else {
        while (['>', '|', '&'].includes(text[i + 1])) i += 1;
        next = 'write';
      }
    } else if (c === '\n') {
      endCommand();
      for (const { tag, command } of heredocs.splice(0)) {
        const end = new RegExp(`^\\t*${tag.replaceAll('.', '\\.')}$`, 'm').exec(text.slice(i + 1));
        command.heredoc = text.slice(i + 1, end ? i + 1 + end.index : undefined);
        i = end ? i + 1 + end.index + end[0].length : text.length;
      }
    } else if (';|&'.includes(c)) {
      endCommand(c === '|' && text[i + 1] !== '|' && text[i - 1] !== '|');
    } else if (/\s/.test(c)) {
      endWord();
    } else word = (word ?? '') + c;
  }
  endCommand();
  return { commands, end: i };
}

/** Values the text gives, then the session's own environment, which the hook shares. */
const expand = (word, vars) =>
  word
    .replace(/^~(?=\/|$)/, homedir())
    .replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, braced, bare) => vars.get(braced ?? bare) ?? process.env[braced ?? bare] ?? all);

/** Leaves the command itself: no assignments (recorded when they stand alone) and no wrapper such as `sudo -u me`. */
function unwrap(words, vars) {
  const assigned = [];
  let xargs = false;
  let i = 0;
  for (; i < words.length; i++) {
    const [, name, value] = /^(\w+)=(.*)$/s.exec(words[i]) ?? [];
    if (name) assigned.push([name, value]);
    else if (['export', 'local', 'readonly'].includes(words[i])) continue;
    else if (Object.hasOwn(WRAPPERS, words[i])) {
      xargs ||= words[i] === 'xargs';
      const takesValue = WRAPPERS[words[i]];
      while (/^(-|\d)/.test(words[i + 1] ?? '')) i += takesValue?.test(words[i + 1]) ? 2 : 1;
    } else break;
  }
  if (i === words.length) for (const [name, value] of assigned) vars.set(name, expand(value, vars));
  return { name: path.basename(words[i] ?? '').toLowerCase(), args: words.slice(i + 1), xargs };
}

/** Arguments that aren't options or, for the options given, their values. */
function operands(args, takesValue) {
  return args.filter((arg, i) => arg !== '' && !arg.startsWith('-') && !(i > 0 && takesValue?.test(args[i - 1])));
}

/** What the commands would change and which commands they run, as far as their text shows. */
function survey(commands, cwd, vars, main) {
  const targets = [];
  const names = [];
  let dir = cwd;
  const visited = [];
  // Where only the shell knows the rest, the folder before it stands in: the command's own when there is none.
  const at = (word) => {
    const known = /^[^$*?[]*/.exec(expand(word, vars))[0];
    return path.resolve(dir, known === expand(word, vars) ? known : known.slice(0, known.lastIndexOf('/') + 1));
  };
  const add = (words) => targets.push(...words.map(at));
  // Removing or moving a folder takes the main checkout along when it is somewhere inside.
  const takes = (words) => {
    add(words);
    if (words.some((word) => `${main}/`.startsWith(`${real(at(word))}/`))) targets.push(main);
  };
  const follow = (nested) => {
    const found = survey(nested, dir, new Map(vars), main);
    targets.push(...found.targets);
    names.push(...found.names);
  };
  for (const [n, command] of commands.entries()) {
    if (command.sub) {
      follow(command.sub);
      continue;
    }
    add(command.writes);
    const { name, args, xargs } = unwrap(command.words, vars);
    names.push(name);
    // What xargs passes on comes down its pipeline: the paths named there, else where it stands.
    const fed = [];
    for (let k = n; xargs && commands[k]?.piped; k--) fed.push(...(commands[k - 1].words ?? []).slice(1).filter((word) => /^\.|\//.test(word)));
    const piped = xargs && fed.length === 0 ? ['.'] : fed;
    if (name === 'cd' || name === 'pushd') {
      const to = operands(args)[0];
      visited.push(dir);
      dir = args[0] === '-' ? (visited.at(-2) ?? dir) : at(to ?? '~');
    } else if (name === 'popd') {
      dir = visited.pop() ?? dir;
    } else if (SHELLS.has(name) || name === 'eval') {
      const flag = args.findIndex((arg) => /^-[a-z]*c$/.test(arg));
      const script = name === 'eval' ? args.join(' ') : flag < 0 ? command.heredoc : args[flag + 1];
      if (script) follow(parse(script).commands);
    } else if (name === 'trap') {
      follow(parse(args[0] ?? '').commands);
    } else if (name === 'git') {
      let where = dir;
      let i = 0;
      for (; args[i]?.startsWith('-'); i++) {
        const tree = /^--work-tree=(.*)$/.exec(args[i])?.[1];
        if (args[i] === '-C' || args[i] === '--work-tree') where = path.resolve(where, at(args[++i] ?? '.'));
        else if (tree) where = at(tree);
        else if (args[i] === '-c' || args[i] === '--git-dir') i += 1;
      }
      if (GIT_MOVES.has(args[i]) && !(args[i] === 'stash' && ['list', 'show'].includes(args[i + 1]))) targets.push(where);
    } else if (name === 'gh') {
      if (args[0] === 'pr' && args[1] === 'checkout') add(['.']);
    } else if (name === 'apply_patch') {
      targets.push(...patched(command.heredoc ?? args[0] ?? '').map((file) => path.resolve(dir, file)));
    } else if (name === 'patch') {
      const into = args.indexOf('-d');
      add([into < 0 ? '.' : args[into + 1], ...operands(args, /^-[dipo]$/)]);
    } else if (WRITES_ALL.has(name)) {
      const paths = operands(args, name === 'truncate' ? /^-[sr]$/ : undefined);
      // The mode comes first, unless it looks like an option (`-x`).
      if (/^ch(mod|own)$/.test(name) && !args.some((arg) => /^-[rwxst]+$/.test(arg))) paths.shift();
      (name === 'rm' || name === 'mv' ? takes : add)([...paths, ...piped]);
    } else if (WRITES_LAST.has(name)) {
      const into = args.findIndex((arg) => arg === '-t' || arg === '--target-directory');
      const named = args.map((arg) => /^--target-directory=(.*)$/.exec(arg)?.[1]).find(Boolean);
      const last = named ?? (into < 0 ? operands(args).at(-1) : args[into + 1]);
      if (last && !/^[\w.@-]+:/.test(last)) add([last]);
    } else if (args.some((arg) => IN_PLACE[name]?.test(arg))) {
      const files = operands(args, /^(-\w*[ef]|--expression|--file)$/);
      if (!args.some((arg) => /^(-\w*[ef]|--expression|--file)/.test(arg))) files.shift();
      add([...files, ...piped]);
    } else if (name === 'dd') {
      add(args.filter((arg) => arg.startsWith('of=')).map((arg) => arg.slice(3)));
    } else if (name === 'find') {
      const run = args.findIndex((arg) => /^-(exec|ok)(dir)?$/.test(arg));
      const tool = path.basename(args[run + 1] ?? '');
      const roots = args.slice(0, args.findIndex((arg) => /^[-(!]/.test(arg)));
      if (args.includes('-delete') || (run >= 0 && (WRITES_ALL.has(tool) || args.slice(run + 2).some((arg) => IN_PLACE[tool]?.test(arg))))) {
        takes(roots.length > 0 ? roots : ['.']);
      }
    }
  }
  return { targets, names };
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
  if (input.tool_name === 'Bash' || input.tool_name === 'Monitor') {
    const found = survey(parse(args.command ?? '').commands, cwd, new Map([['PWD', cwd]]), main);
    targets = found.targets;
    const runs = (name) => found.names.includes(name);
    if (runs('pkill') || runs('killall') || (runs('pgrep') && runs('kill'))) {
      refuse(
        "Stop only what you started, by the port it listens on: `lsof -ti tcp:<port> -sTCP:LISTEN | xargs kill`. pkill, killall and pgrep with kill can stop the owner's live app.",
      );
    }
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
