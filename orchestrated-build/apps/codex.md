# Codex

From OpenAI's documentation as of December 30, 2026 (learn.chatgpt.com/docs: models, subagents, hooks, skills, configuration). Not yet run on a real build: note what doesn't hold in the resume note and fix it here.

## Models

| Tier | Model | At launch |
|---|---|---|
| Strong | GPT-6.3 Astra, or GPT-6.2 Sol at `xhigh` when the model picker doesn't offer Astra | `gpt-6.3-astra` |
| Standard | GPT-6.2 Sol | `gpt-6.2-sol` |
| Light | GPT-6 Luna | `gpt-6-luna` |

**Effort.** Levels are `low`, `medium`, `high`, `xhigh`, `max` and `ultra`, the last three only where the model supports them. Name it on every launch: Astra defaults to `low`, which is below what the rules ask of a Strong agent. Luna starts at `high`.

## Agents

- Codex launches subagents when the owner, AGENTS.md or a skill asks. This skill does, wherever its rules call for an agent.
- **Name the model and the effort in the spawn request.** An unnamed one takes `agents.default_subagent_model` and `agents.default_subagent_reasoning_effort` from `config.toml`, then the parent's, so a Light task would run on the session's Strong model. A custom agent file (`.codex/agents/` or `~/.codex/agents/`) wins over the spawn request. After the first launch, check which model the agent really ran on.
- Subagents may share the session's folder, so make each builder's worktree first: `git worktree add -b <branch> <absolute sibling path> <base>`. Its brief gives that path and branch, and it checks both (`git rev-parse --show-toplevel`, `git branch --show-current`) before its first write.
- Each brief names a report file as well as the final message.
- `agents.max_concurrent_threads_per_session` caps how many run at once.

## Context and usage

- **Windows.** Astra has 272k tokens by default and Sol 500k. `model_context_window` in `config.toml` raises either.
- **Compaction** runs at `model_auto_compact_token_limit`, or at the model's own default when that is unset. The compaction line is about 60k below the limit when it is set. Otherwise it is unknown: bring the note up to date at every milestone and before any large read.
- Nothing here says a finished timer wakes a waiting session, so at a usage limit write the note, with the exact next step, and stop.

## Hooks

In the project's `.codex/hooks.json`:

```json
{
  "hooks": {
    "PreToolUse": [{ "matcher": "^(Bash|apply_patch)$", "hooks": [{ "type": "command", "command": "node \"$(git rev-parse --show-toplevel)/scripts/guard-main-checkout.mjs\"" }] }],
    "SessionStart": [{ "matcher": "^compact$", "hooks": [{ "type": "command", "command": "node \"$(git rev-parse --show-toplevel)/scripts/compact-hooks.mjs\"" }] }]
  }
}
```

- Hooks run only once Owen has reviewed and trusted them (`/hooks` in the CLI), and again after any change to them. Until then, check the folder and branch by hand before every write, and re-read the note's live sections after a compaction.
- There is no `PreCompact` entry, because Codex ignores that hook's text. The note, not the summary, is what carries over.
- `SessionStart` output past about 2,500 tokens is shown as a preview, so read the note itself when the sections look cut.

## Skills

- User skills are in `~/.agents/skills/`, a project's in `.agents/skills/`. Read each skill's `SKILL.md` at the path the session's skill list gives. Report one that is missing, and get the same instructions another way before you call its gate met.
- For code that calls OpenAI, use `openai-docs`.
- Codex reads `AGENTS.md` itself.

## Sessions, connectors and PRs

- Start a successor session only with a tool the session has. Otherwise leave the note at an exact next step and ask Owen to open one.
- Use an authenticated `gh` or the GitHub connector for PRs. Leave connectors' settings alone.
