# Another app

No file covers this app yet. Work these out before the first build, from the app itself or its documentation, and write them up as `apps/<app>.md` in the same shape as `apps/codex.md`, through a PR to this skill:

1. **Models.** Which model fills each tier? Strong is the provider's best at hard coding, Standard its everyday coding model, Light its cheapest that follows instructions reliably. With one model, use it for all three and vary the effort. When a subagent can't have its own model, run the session on Strong.
2. **Agents.** Can it launch them, name their model and effort, message them, and keep each in its own worktree?
3. **Context and usage.** What can a session read, when does it compact, and what happens at a usage limit?
4. **Hooks.** Can `scripts/guard-main-checkout.mjs` run before edits and shell commands, and `scripts/compact-hooks.mjs` after a compaction? Both read Claude Code's and Codex's JSON on stdin.
5. **Skills.** Where do they live, and does it follow a linked folder? Google Antigravity 2.0 was reported not to on macOS, so copy the folder there.
6. **Instructions.** Does it read `AGENTS.md`, or a file of its own that can point to it?

Until a point is settled, take the careful side: work alone in a worktree you made and checked, keep the note current at every milestone, and leave the independent review to a fresh session.
