import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// Real path, because git reports one and macOS's tmpdir sits behind a symlink.
const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'guard-')));
after(() => rmSync(root, { recursive: true, force: true }));
const main = path.join(root, 'app');
const inside = path.join(main, '.claude', 'worktrees', 'agent');
const beside = path.join(root, 'linked');
const git = (...args) => execFileSync('git', ['-C', main, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args]);
execFileSync('git', ['init', '-q', main]);
mkdirSync(path.join(main, 'scripts'));
copyFileSync(fileURLToPath(new URL('./guard-main-checkout.mjs', import.meta.url)), path.join(main, 'scripts', 'guard.mjs'));
writeFileSync(path.join(main, 'README.md'), 'hi\n');
git('add', '-A');
git('commit', '-qm', 'base');
git('worktree', 'add', '-q', '-b', 'one', inside);
git('worktree', 'add', '-q', '-b', 'two', beside);
writeFileSync(path.join(main, '.env'), 'A=1\n');
symlinkSync(path.join(main, '.env'), path.join(beside, '.env'));
symlinkSync(main, path.join(root, 'shortcut'));

const exitCode = (input, from = main) =>
  spawnSync(process.execPath, [path.join(from, 'scripts', 'guard.mjs')], { input: JSON.stringify(input), env: { ...process.env, APP: main } }).status;
const bash = (command, cwd) => exitCode({ tool_name: 'Bash', tool_input: { command }, cwd });
const edit = (file, cwd = main) => exitCode({ tool_name: 'Edit', tool_input: { file_path: file }, cwd });
const refuses = (commands, cwd) => commands.forEach((command) => assert.equal(bash(command, cwd), 2, command));
const allows = (commands, cwd) => commands.forEach((command) => assert.equal(bash(command, cwd), 0, command));
const patch = (lines, cwd) =>
  exitCode({ tool_name: 'apply_patch', tool_input: { command: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') }, cwd });

describe('main-checkout guard', () => {
  it('refuses an edit in the main checkout, from wherever the session stands', () => {
    for (const cwd of [main, inside, beside, root]) {
      assert.equal(edit(path.join(main, 'README.md'), cwd), 2, cwd);
      assert.equal(edit(path.relative(cwd, path.join(main, 'new', 'file.ts')), cwd), 2, cwd);
    }
    assert.equal(exitCode({ tool_name: 'Edit', tool_input: { file_path: path.join(main, 'README.md') }, cwd: beside }, beside), 2);
  });

  it('allows an edit in a worktree, inside the main checkout or beside it, and elsewhere', () => {
    for (const file of [path.join(inside, 'README.md'), path.join(beside, 'new', 'file.ts'), path.join(root, 'notes.md')]) {
      assert.equal(edit(file), 0, file);
    }
  });

  it('covers every editing tool of both apps, and the shell tools', () => {
    const file = path.join(main, 'README.md');
    for (const [tool_name, tool_input] of [
      ['Write', { file_path: file }],
      ['MultiEdit', { file_path: file }],
      ['NotebookEdit', { notebook_path: file }],
      ['Monitor', { command: `rm ${file}` }],
    ]) {
      assert.equal(exitCode({ tool_name, tool_input, cwd: beside }), 2, tool_name);
    }
    assert.equal(exitCode({ tool_name: 'Read', tool_input: { file_path: file }, cwd: main }), 0);
  });

  it('lets a session in the main checkout point at its resume note', () => {
    assert.equal(edit(path.join(main, '.resume-note')), 0);
    assert.equal(bash('echo /notes/RESUME-x.md > .resume-note', main), 0);
    assert.equal(bash('echo x > .resume-note.md', main), 2);
  });

  it('refuses a folder that only looks like a worktree', () => {
    assert.equal(edit(path.join(main, '.claude', 'worktrees', 'typo', 'a.ts')), 2);
    assert.equal(edit(path.join(main, '.claude', 'worktrees-old', 'a.ts')), 2);
  });

  it('follows links into the main checkout', () => {
    assert.equal(edit(path.join(root, 'shortcut', 'README.md'), beside), 2);
    assert.equal(edit(path.join(beside, '.env'), beside), 2);
    assert.equal(bash('echo B=2 >> .env', beside), 2);
  });

  it('takes the other spelling of a path on a disk that ignores case', { skip: process.platform !== 'darwin' }, () => {
    assert.equal(edit(path.join(root, 'APP', 'readme.md'), beside), 2);
  });

  it("reads every file inside Codex's patches, a move's target included", () => {
    const linked = path.join(beside, 'README.md');
    assert.equal(patch(['*** Update File: README.md'], main), 2);
    assert.equal(patch(['*** Update File: README.md'], beside), 0);
    assert.equal(patch([`*** Add File: ${linked}`], main), 0);
    assert.equal(patch([`*** Update File: ${linked}`, '*** Move to: README.md'], main), 2);
    assert.equal(patch(['*** Update File: README.md', `*** Delete File: ${path.join(main, 'README.md')}`], beside), 2);
    assert.equal(patch([], main), 2);
  });

  it('refuses a git command that moves the main checkout, however it gets there', () => {
    for (const command of [
      `git -C ${main} commit -m x`,
      `git -C ../app reset --hard`,
      `cd ${main} && git pull`,
      `cd "$APP"; git checkout main`,
      `(cd ${main}; git stash)`,
      `bash -c 'cd ${main} && git merge x'`,
      `D=${main}; git -C "$D" switch main`,
      `git --work-tree=${main} --git-dir=${main}/.git restore .`,
      `git --work-tree ${main} checkout .`,
      `true | git -c a=b -C ${main} clean -fd`,
      `git -C ${beside} -C${main} commit -m x`,
      `git -C .. -C app commit -m x`,
      `git -C .. --work-tree=app commit -m x`,
    ]) {
      assert.equal(bash(command, beside), 2, command);
    }
    assert.equal(bash('git commit -m x', main), 2);
    assert.equal(bash(`git commit -C ${beside}`, main), 2);
  });

  it('allows git in a worktree, and reading in the main checkout', () => {
    for (const command of ['git commit -m x', 'git commit -m "in the app: git -C app commit"', `cd ${inside} && git add -A && git push`]) {
      assert.equal(bash(command, beside), 0, command);
    }
    for (const command of [
      'git log --oneline',
      'git stash list',
      'git status 2>&1 | head',
      'cat README.md 2>/dev/null',
      "sed -n '1,5p' README.md",
      'grep -rn "a > b" . | wc -l',
      `git log > ${path.join(root, 'log.txt')}`,
      'find . -name "*.ts"',
      `git -C ${beside} commit -m x`,
      'git -C .. -C linked commit -m x',
      'git fetch origin && git worktree add .claude/worktrees/x -b x origin/main',
      'git log --grep merge',
      'git diff main -- scripts/merge-gate.mjs',
      `cat > ${path.join(beside, 'a.txt')} <<'EOF'\ngit commit > README.md\nEOF`,
    ]) {
      assert.equal(bash(command, main), 0, command);
    }
  });

  it('refuses a shell write to the main checkout', () => {
    const file = path.join(main, 'README.md');
    for (const command of [
      `echo x > ${file}`,
      `echo x >> "${file}"`,
      `echo x 2>&1 &> ${file}`,
      `cat <<EOF > ${file}\nhi\nEOF`,
      `cat <<EOF\nhi\nEOF\nrm ${file}`,
      `echo x | tee -a ${file}`,
      `sed -i '' s/a/b/ ${file}`,
      `perl -pi -e s/a/b/ ${file}`,
      `cp a.txt ${main}/`,
      `cp -t ${main} a.txt`,
      `mv ${file} /tmp/x`,
      `ln -sf a ${file}`,
      `rm -rf ${main}`,
      `rm -rf ${root}`,
      `dd if=/dev/zero of=${file}`,
      `find ${main} -name '*.md' -delete`,
      `find ${main} -type f -exec sed -i s/a/b/ {} +`,
      `x=$(rm ${file})`,
      `echo "$(touch ${file})"`,
      `echo "$(echo ')' ; rm ${file})"`,
      `echo "$(case x in a) rm ${file};; esac)"`,
      `if true; then touch ${file}; fi`,
      `cd ../app && touch new.txt`,
      `sudo -n env A=1 touch ${file}`,
      `cd ${main} && ls | xargs rm`,
      `apply_patch <<'EOF'\n*** Begin Patch\n*** Update File: ${file}\n*** End Patch\nEOF`,
    ]) {
      assert.equal(bash(command, beside), 2, command);
    }
    for (const command of ['echo x > new.txt', 'touch new.txt', 'for f in *; do rm "$f"; done']) {
      assert.equal(bash(command, main), 2, command);
      assert.equal(bash(command, beside), 0, command);
    }
  });

  it('keeps track of the folder it stands in', () => {
    allows([`cd ${beside} && touch a && git add -A`, `cd ${beside} && echo x > a`, `git -C ${beside} add -A`], main);
    refuses([`cd ${beside} && rm ${main}/README.md`, `ls && cd ../app && echo x > a`], main);
    refuses([`cd src; cd ${main}; echo x > a`], beside);
    allows(['cd src && rm a.ts && cd .. && git add -A', 'cd src && mv a.ts ../b.ts', 'cd src/deep && cp a ../../b', 'rm -rf dist; ls ..'], inside);
    refuses(
      [`git -C ${beside} status && git commit -am wip`, `cd ${beside} && git pull; cd -; git checkout main`, `cd ${beside} && git push; cd "$OLDPWD" && git pull`, `git -C ${beside} diff > fix.patch`],
      main,
    );
    refuses([`pushd ${beside}; git pull; popd; git checkout main`, `(cd ${beside} && ls); touch a`], main);
    allows([`(cd ${main} && ls); touch a`, `ls # later; rm ${main}/f`], beside);
    refuses(['cd .. && git -C app pull', 'cd .. && cd app && git pull', 'cd ..; cp -r linked/src app/x'], beside);
  });

  it('reads through wrappers, scripts and what xargs is fed', () => {
    const file = path.join(main, 'README.md');
    refuses(
      [
        `sudo -u owen git -C ${main} pull`,
        `env -u FOO git -C ${main} pull`,
        `timeout -s KILL 30s git -C ${main} pull`,
        `bash <<'EOF'\ncd ${main}\ngit pull\nEOF`,
        `eval "rm ${file}"`,
        `/bin/rm ${file}`,
        `export D=${main}; rm $D/README.md`,
        `find ${main}/src -name '*.ts' | xargs sed -i s/a/b/`,
        `grep -rl a ${main}/src | xargs rm`,
        `find ${main}/src -name '*.ts' | grep -v test | xargs rm`,
        `find ${main}/src |\n  head -5 | xargs rm`,
        `chmod -x ${file}`,
        `chmod 644 ${file}`,
        `patch ${file} < fix.diff`,
        `mv ${root} /tmp/x`,
        `perl -0pi -e s/a/b/ ${file}`,
        `for f in a b; do cp "$f" "${main}/$f"; done`,
        `echo x > ${main}/$(date +%s).log`,
        `rm -rf ../*`,
        `cp --target-directory=${main} a`,
        `patch -d ${main} -p1 < x.diff`,
      ],
      beside,
    );
    refuses(['gh pr checkout 5', 'git bisect start', 'ls | xargs -I {} rm {}', 'patch -p1 < x.diff'], main);
  });

  it('is not fooled by quotes, comments or a continued line', () => {
    refuses(
      [
        'git -c user.name="Owen Yan" -c user.email=o@example.com commit -m x',
        'GIT_AUTHOR_NAME="Owen Yan" git commit -am x',
        "# don't push\ngit pull\n# it's fine",
        'git \\\n  pull',
      ],
      main,
    );
    refuses([`rm "${main}/my file.txt"`, `echo x > "${main}/my notes.txt"`, `# don't keep\nrm -rf ${main}/src\n# they're old`, "# Owen's\npkill node\n# it's gone", `\\rm ${main}/f`], beside);
  });

  it('allows ordinary commands in a worktree, and saving what was read elsewhere', () => {
    const file = path.join(beside, 'README.md');
    allows(
      [
        `sed -i '' s/a/b/ ${file}`,
        `sed -i -e s/a/b/ ${file}`,
        `perl -pi -e s/a/b/ ${file}`,
        'perl -Mstrict -ne print README.md',
        `chmod +x ${file}`,
        `truncate -s 0 ${file}`,
        `patch -d ${beside} -p1 < x.diff`,
        `tee ${beside}/x < README.md`,
        `find ${beside} -name '*.bak' | grep -v x | xargs rm`,
        `echo x > ${beside}/$(date +%s).log`,
        `git commit -m "Read ${main}/README.md first"`,
        `cat > notes.md <<'EOF'\nThe app is in ${main}\nEOF`,
        `cat ${main}/README.md > README.md`,
        `cd ${beside} && apply_patch <<'EOF'\n*** Begin Patch\n*** Update File: README.md\n*** End Patch\nEOF`,
      ],
      beside,
    );
    allows(['echo x > /dev/stderr', `cat <<< "a > b"`, `git diff > ${root}/x.diff`], main);
  });

  it('refuses stopping processes by name from anywhere, and allows stopping one by its port', () => {
    assert.equal(bash('pkill node', tmpdir()), 2);
    for (const byName of [
      'pkill -f next-server',
      'lsof -ti tcp:3135; killall node',
      'cd apps/web && pkill node',
      'echo stopping\npkill node',
      'sudo -n pkill node',
      '/usr/bin/pkill node',
      'PKILL node',
      'timeout 5 killall node',
      'env FORCE=1 nohup pkill node',
      'echo node | xargs pkill',
      'bash -c "pkill node"',
      'if true; then pkill node; fi',
      'kill $(pgrep -f next-server)',
      'pgrep -f next-server | xargs kill',
      "trap 'pkill -f next-server' EXIT",
      'case $1 in stop) pkill node;; esac',
      `echo "$(echo 'a)' && pkill node)"`,
    ]) {
      assert.equal(bash(byName, beside), 2, byName);
    }
    for (const allowed of [
      'lsof -ti tcp:3135 -sTCP:LISTEN | xargs kill',
      'grep -rn pkill scripts',
      'pgrep -f next-server',
      'git commit -m "The guard refuses pkill and killall"',
      'rg -n "pkill|killall" .',
      'git commit -m "stop using; pkill node"',
      'pgrep -f x || echo "nothing to kill"',
      "cat > notes.md <<'EOF'\npkill node\nEOF",
    ]) {
      assert.equal(bash(allowed, beside), 0, allowed);
    }
  });

  it('refuses Antigravity toolCall edits and commands with JSON deny and exit 0', () => {
    const run = (toolCall, cwd = main) =>
      spawnSync(process.execPath, [path.join(main, 'scripts', 'guard.mjs')], {
        input: JSON.stringify({ hookEventName: 'PreToolUse', cwd, toolCall }),
        encoding: 'utf8',
      });
    for (const [toolCall, cwd] of [
      [{ name: 'edit_file', args: { Path: path.join(main, 'README.md') } }, main],
      [{ name: 'write_file', args: { Path: path.join(main, 'new.txt') } }, beside],
      [{ name: 'run_command', args: { CommandLine: `touch ${path.join(main, 'x')}` } }, beside],
      [{ name: 'run_command', args: { CommandLine: 'pkill node' } }, beside],
    ]) {
      const result = run(toolCall, cwd);
      assert.equal(result.status, 0, JSON.stringify(toolCall));
      assert.notEqual(result.stdout.trim(), '', JSON.stringify(toolCall));
      assert.equal(JSON.parse(result.stdout).decision, 'deny', JSON.stringify(toolCall));
    }
    for (const [toolCall, cwd] of [
      [{ name: 'edit_file', args: { Path: path.join(beside, 'README.md') } }, beside],
      [{ name: 'write_file', args: { Path: path.join(main, '.resume-note') } }, main],
      [{ name: 'run_command', args: { CommandLine: 'git status' } }, main],
    ]) {
      const result = run(toolCall, cwd);
      assert.equal(result.status, 0, JSON.stringify(toolCall));
      assert.equal(result.stdout, '', JSON.stringify(toolCall));
    }
  });

  it('refuses quoted paths into a main checkout whose own path contains a space', (t) => {
    const spacedRoot = realpathSync(mkdtempSync(path.join(tmpdir(), 'guard space-')));
    t.after(() => rmSync(spacedRoot, { recursive: true, force: true }));
    const spacedMain = path.join(spacedRoot, 'my app');
    const spacedBeside = path.join(spacedRoot, 'my linked');
    execFileSync('git', ['init', '-q', spacedMain]);
    mkdirSync(path.join(spacedMain, 'scripts'));
    copyFileSync(fileURLToPath(new URL('./guard-main-checkout.mjs', import.meta.url)), path.join(spacedMain, 'scripts', 'guard.mjs'));
    writeFileSync(path.join(spacedMain, 'README.md'), 'hi\n');
    const sgit = (...args) =>
      execFileSync('git', ['-C', spacedMain, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args]);
    sgit('add', '-A');
    sgit('commit', '-qm', 'base');
    sgit('worktree', 'add', '-q', '-b', 'work', spacedBeside);

    const guard = path.join(spacedMain, 'scripts', 'guard.mjs');
    const runClaude = (command, cwd = spacedBeside) =>
      spawnSync(process.execPath, [guard], {
        input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd }),
        encoding: 'utf8',
      }).status;
    const runAgy = (CommandLine, cwd = spacedBeside) =>
      spawnSync(process.execPath, [guard], {
        input: JSON.stringify({ hookEventName: 'PreToolUse', cwd, toolCall: { name: 'run_command', args: { CommandLine } } }),
        encoding: 'utf8',
      });

    const escapedMain = spacedMain.replaceAll(' ', '\\ ');
    const splitQuoteMain = spacedMain.replaceAll(' ', "' '");
    for (const command of [
      `touch "${spacedMain}/file"`,
      `rm '${spacedMain}/my file.txt'`,
      `echo x > "${spacedMain}/my notes.txt"`,
      `D="${spacedMain}"; rm "$D/README.md"`,
      `git -C "${spacedMain}" commit -m x`,
      `git -C"${spacedMain}" commit -m x`,
      `cd "${spacedMain}" && git pull`,
      `bash -c 'cd "${spacedMain}" && git pull'`,
      `bash -c "touch '${spacedMain}/x'"`,
      `eval "rm '${spacedMain}/README.md'"`,
      `eval "rm \\"${spacedMain}/README.md\\""`,
      `trap 'rm "${spacedMain}/x"' EXIT`,
      `echo "$(touch '${spacedMain}/x')"`,
      `touch ${escapedMain}/x`,
      `touch ${splitQuoteMain}/x`,
      `rm "${spacedMain}/$(echo README.md)"`,
      `cd .. && rm -rf "my app"`,
      `cd .. && mv "my app" /tmp/gone`,
      `git commit -m "don't stop" && rm "${spacedMain}/README.md"`,
    ]) {
      assert.equal(runClaude(command), 2, command);
      const agy = runAgy(command);
      assert.equal(agy.status, 0, command);
      assert.notEqual(agy.stdout.trim(), '', command);
      assert.equal(JSON.parse(agy.stdout).decision, 'deny', command);
    }

    for (const command of [
      `touch "${spacedBeside}/file"`,
      `cd .. && rm -rf "other dir"`,
      `git commit -m "don't stop" -m "it's ok"`,
    ]) {
      assert.equal(runClaude(command), 0, command);
      const allowed = runAgy(command);
      assert.equal(allowed.status, 0, command);
      assert.equal(allowed.stdout, '', command);
    }
  });

  it('refuses a call it cannot read', () => {
    const run = spawnSync(process.execPath, [path.join(main, 'scripts', 'guard.mjs')], { input: 'not json' });
    assert.equal(run.status, 2);
  });
});
