# Environment

The rules say what to do; your app's file says how to do it there. Read the one for the app you run in before you start:

| App | File |
|---|---|
| Claude Code, in the terminal, the Claude desktop app or the cloud | `apps/claude-code.md` |
| Codex, in the app, the CLI or an IDE | `apps/codex.md` |
| Google Antigravity, in the app, the CLI or an IDE | `apps/antigravity.md` |
| Anything else | `apps/other.md` |

An app file answers the same questions in every app: which models fill the tiers, how to launch and message an agent and keep it in its own worktree, what a session can read about its context and usage, how compaction and the hooks work, where skills live, and how to open sessions and PRs. When an app changes, change its file and nothing else. A rule that names one app's model, tool or path belongs there too.

## The same everywhere

- **A capability the app lacks** changes how a gate is met, never whether it is. With no subagents, do independent pieces one after another, and leave the independent review open until a fresh session or another reviewer has done it: reviewing your own work doesn't count. With no hooks, do what the hook does by hand.
- **Something you can't read** (context, usage, an agent's tokens or model) is recorded as unknown, never guessed as a fact.
- **Another provider** can review or build only when Owen has allowed it for that project. Never send a project's code or data to a new provider to satisfy a rule here.
- **Keeping the Mac awake.** `pmset -g` shows whether it sleeps. With `SleepDisabled 1` it stays up, lid closed included. With 0, `caffeinate -i -t <seconds>` keeps it up, but a closed lid still sleeps it.
