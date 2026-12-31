# Antigravity

Checked December 31, 2026, against Antigravity's built-in customization and model guides and verified on macOS.

## Models

| Tier | Model | At launch |
|---|---|---|
| Strong | Gemini 4 Neon (`High`, or `XHigh` on safety-critical or unsettled design); Gemini 4 Carbon (`High` or `Medium`) only when the session started on Carbon, Owen asks for it, or a task failed on Neon | `Model: "Gemini Neon (High)"` / `"Gemini Neon (XHigh)"` (or `"Gemini Carbon (High)"` when the session is on Carbon) |
| Standard | Gemini 4 Neon | `Model: "Gemini Neon (Medium)"` |
| Light | Gemini 4 Hydrogen, or `flash` / `flash_lite` when named tiers aren't listed | `Model: "Gemini Hydrogen (Medium)"` |

**Effort.** Thinking level is built into the `Model` string (`Low`, `Medium`, `High`, `XHigh` on Neon and Hydrogen; `Low`, `Medium`, `High` on Carbon). Pass an explicit model-and-level string on every `invoke_subagent` call: omitting `Model` defaults to `inherit`, which runs Light and Standard tasks on Strong. A session opened on `Gemini Neon (High)` is already on Strong, so do not escalate subagents to Carbon unless the session itself started on Carbon, Owen asks for it, or a Neon round failed. The tool's own text says to default to `inherit` unless the user asks: Owen asks, through this skill.

## Agents

- Launch with `invoke_subagent`, which runs in the background with an isolated context window and no parent conversation history, so each brief must stand on its own (and a blind reviewer never sees builder claims). Use `TypeName: "self"` for builders and independent reviewers, `"research"` for read-only lookups, and `"browser"` (defaulting to `Model: "flash"`) for live web UI verification.
- Message a running or finished subagent with `send_message` using its returned `conversationId`, and inspect or terminate subagents with `manage_subagents`.
- **Worktrees.** `Workspace: "share"` creates an isolated working copy sharing repo storage and `"branch"` creates an isolated clone, but `manage_subagents` (`kill`) deletes those workspaces. For builders whose branches land as PRs, prefer creating the worktree explicitly (`git worktree add -b <branch> <absolute path> <base>`) and launching with `Workspace: "inherit"`, naming the path and branch in the brief so the builder checks both (`git rev-parse --show-toplevel`, `git branch --show-current`) before its first write. If you use `share` or `branch`, integrate or push its branch before killing the subagent.
- Each brief names a report file as well as the final message.
- Keep `swarm` strictly for sessions where Owen explicitly invokes `/swarm`.

## Permissions

- `run_command` runs inside a terminal sandbox by default (workspace, artifact/scratch dir and `/tmp` writable; no network; `~/.gemini/config/` and host paths outside the workspace blocked). Commands that need network or writes outside the workspace (`git push`, `gh`, `pnpm install`, or updating a resume note in `~/<project>-notes`) need `BypassSandbox: true`, which asks Owen once per command prefix. Keep those commands prefix-matchable (avoid `$()`, wrappers and chained steps that mix sandboxed and unsandboxed work).
- Open the session on a worktree when possible so the workspace sandbox blocks writes to the main checkout at the OS level too.

## Context and usage

- **Windows.** Gemini 4 Carbon, Neon and Hydrogen each have a 1M-token context window (64k default synchronous output).
- **Reading them.** Antigravity has no session tool that reports live context size, token spend or quota (Owen can inspect quota in **Settings > Models & Usage** or `/usage` in the CLI). Record agent tokens as unknown in the agent log unless reported, and estimate context from turn count and file reads.
- **Compaction** runs automatically as context fills, and Owen can run `/compact` with optional focus instructions. Because Antigravity has no compaction hook yet, update the resume note at every milestone and before large reads, and re-read its live sections by hand after a compaction.
- **Timers and usage limits.** `schedule` sets one-shot timers (`DurationSeconds`) and recurring crons (`CronExpression`) that wake a waiting session with a notification. On personal Google AI plans, quota resets on a 5-hour/weekly window; at a limit, write the resume note with the exact next step and stop (or wait on a timer in sleep mode).

## Hooks

In the project's `.agents/hooks.json`:

```json
{
  "guard-main-checkout": {
    "PreToolUse": [
      {
        "matcher": "edit_file|write_file|run_command",
        "hooks": [
          {
            "type": "command",
            "command": "node \"$(dirname \"$(git rev-parse --path-format=absolute --git-common-dir)\")/scripts/guard-main-checkout.mjs\""
          }
        ]
      }
    ]
  }
}
```

- Antigravity's `.agents/hooks.json` uses top-level named hook objects rather than a `hooks` wrapper, sends camelCase `toolCall` payloads (`toolCall.name` and `toolCall.args`), and **fails open** on non-zero exit codes. `guard-main-checkout.mjs` detects `toolCall` and blocks by emitting `{"decision":"deny","reason":"..."}` on stdout and exiting `0`.
- Antigravity has no compaction hook event (`PreCompact` or `SessionStart` with `source: "compact"`), so `compact-hooks.mjs` is not wired here; keep the resume note current at milestones and re-read it after a compaction.

## Skills

- User skills live in `~/.agents/skills/` (symlinks work on macOS, including `boncstack`, `icm-architect` and `promo-video`), project skills in `.agents/skills/`, and plugins in `~/.gemini/config/plugins/`. Read each named skill's `SKILL.md` with `read_file`. Skills marked `disable-model-invocation: true` stay out of the default skill list, so briefs point to their `~/.agents/skills/<name>/SKILL.md` path directly. Report any missing skill and get the same instructions another way before calling its gate met.
- For code that calls Gemini, use the official `gemini-api` Marketplace plugin or official Gemini API docs.
- Antigravity reads `AGENTS.md` and `GEMINI.md` directly, globally from `~/.gemini/AGENTS.md` (linked to `~/.agents/AGENTS.md`) and hierarchically up to the repository root.

## Sessions, connectors and PRs

- Leave the resume note at an exact next step and ask Owen to open a new conversation when handing over (or use the built-in `conversations` skill only when Owen asks to manage local sessions programmatically).
- Disable unused plugins or MCP servers from the **Plugins** sidebar before a long coding session so their tool schemas do not consume context on every turn.
- Use an authenticated `gh` CLI (or the GitHub Marketplace plugin) for PRs, and `node scripts/merge-gate.mjs` to merge.
