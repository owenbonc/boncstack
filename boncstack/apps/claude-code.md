# Claude Code

Checked December 30, 2026.

## Models

| Tier | Model | At launch |
|---|---|---|
| Strong | Opus | `model: "opus"` |
| Standard | Sonnet | `model: "sonnet"` |
| Light | Haiku | `model: "haiku"` |

**Effort.** All three default to `medium`. A subagent launched without an effort runs at the session's level when it shares the session's model, and at its own model's default otherwise, so pass the level on every launch.

## Agents

- Launch with the Agent tool, in the background, with `isolation: "worktree"`. Its worktree lands in `.claude/worktrees/` and starts from the remote's default branch, so `scripts/agent-setup.sh` moves it to the right base.
- Message a running or finished one with SendMessage. It reports only to the session that launched it, and its completion notice gives its `subagent_tokens`.
- For a fact, use the read-only `Explore` agent.

## Context and usage

- **Reading them.** `get_usage`, one of the desktop app's session tools, reports the session's context and the plan's usage. The terminal CLI and cloud sessions lack it: estimate context from the turn count and the size of what you have read.
- **Windows.** Current Opus, Sonnet and Haiku models have 1M-token windows.
- **Compaction** runs at about 400k tokens, the default since version 2.1.334 (rolled out progressively), so the compaction line is about 340k. `/autocompact` shows or changes it, as does the "Auto-compact window" row in `/config`; cloud sessions use `CLAUDE_CODE_AUTO_COMPACT_WINDOW`. Owen can also run `/compact` with instructions on what to keep.
- **The usage window.** The plan's usage resets on a 5-hour window, and reaching its limit stops every running agent mid-step. A background timer's exit wakes a waiting session, so a timer that ends just after the reset resumes the work.
- **The prompt cache** lasts about an hour; a turn after it expires reads the history back at full price.

## Hooks

In the project's `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [{ "matcher": "Edit|Write|MultiEdit|NotebookEdit|Bash|Monitor", "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/scripts/guard-main-checkout.mjs || exit 2" }] }],
    "PreCompact": [{ "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/scripts/compact-hooks.mjs" }] }],
    "SessionStart": [{ "matcher": "compact", "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR\"/scripts/compact-hooks.mjs" }] }]
  }
}
```

A `PreCompact` hook's stdout becomes instructions for the summary, and its exit 2 blocks the compaction. `SessionStart` output joins the context, but past 10,000 characters it is saved to a file with only a 2,000-character preview shown. Hooks also fire inside subagents, whose input then carries an `agent_id`. `|| exit 2` refuses the call when the guard itself can't run, since any other failure lets it through.

## Skills

- User skills are in `~/.claude/skills/`, plugins in `~/.claude/settings.json` with a cache under `~/.claude/plugins/`. Invoke them with the Skill tool: plugin skills as `plugin:skill` (`mattpocock-skills:grilling`, `mattpocock-skills:diagnosing-bugs`, `ponytail:ponytail`, `ponytail:ponytail-review`, the `pstack:` skills, `impeccable:impeccable`), user skills by bare name (`emil-design-eng`, `break-ui`, `thermo-nuclear-code-quality-review`). A subagent without the tool reads the skill's `SKILL.md` from those folders.
- For code that calls Claude, use `claude-api`.
- `ListSkills` shows whether a skill also has a claude.ai upload, which for a repo-backed one is a pointer. Use the installed copy where there is one.
- Claude Code reads `CLAUDE.md`, so each project has one containing `@AGENTS.md`.

## Sessions, connectors and PRs

- The desktop app opens a new session through Remote Control, shown as a card. With no card, the app can't open one, and it may refuse to with nobody there.
- Connectors are turned off and on with the `ccd_connectors` tools.
- PRs are bound to the session with the `ccd_pr` tools, which also offer Auto-fix.
- The app's keep-awake setting holds only while a session is working, so a wait on a timer can outlast it, and `request_keep_awake` may be refused.
