# Codex

Checked December 30, 2026, against OpenAI's documentation (learn.chatgpt.com/docs) and by driving CLI 0.180.0 with a scripted model. Marked where neither covers it. The desktop app hasn't been checked: note what doesn't hold in the resume note and fix it here.

## Models

| Tier | Model | At launch |
|---|---|---|
| Strong | GPT-6.3 Astra, or GPT-6.2 Sol at `xhigh` when the model picker doesn't offer Astra | `gpt-6.3-astra` |
| Standard | GPT-6.2 Sol | `gpt-6.2-sol` |
| Light | GPT-6 Luna | `gpt-6-luna` |

**Effort.** Levels run `low`, `medium`, `high`, `xhigh`, `max`, and `ultra` on Astra and Sol. Name one on every launch: Astra and Sol default to `low`, below what the rules ask, and Luna to `medium`. Launch Luna at `high`, where OpenAI says to start it. `codex debug models` lists what the installed version offers.

## Agents

- Codex launches subagents when the owner, AGENTS.md or a skill asks. This skill does, wherever its rules call for an agent.
- **Name the model, the effort and `fork_turns: "none"` in every `spawn_agent` call.** The tool's own text says to set a model only when the user asks: Owen asks, through this skill. Without a model it takes `agents.default_subagent_model` from `config.toml`, then the parent's, so a Light task would run on Strong. Without `fork_turns` the agent gets this whole conversation, which costs its tokens again and shows a reviewer every claim it is meant not to see. Its brief therefore has to stand on its own.
- A custom agent file (`.codex/agents/` or `~/.codex/agents/`) wins over the spawn call. After the first launch, check which model the agent really ran on.
- Subagents share the session's folder and sandbox. Make each builder's worktree first: `git worktree add -b <branch> <absolute path> <base>`, in a folder the session may write. Its brief gives that path and branch, and it checks both (`git rev-parse --show-toplevel`, `git branch --show-current`) before its first write.
- Each brief names a report file as well as the final message.
- `agents.max_concurrent_threads_per_session` caps how many run at once.

## Permissions

- The default sandbox writes only inside the session's folder and the temp folders, with no network. `.git`, `.agents` and `.codex` stay read-only even there, and so does a worktree's git folder, which sits in the main checkout. So `git commit`, `git fetch`, `git worktree add`, `gh` and `pnpm install` each need an approval: ask once, with a reusable prefix.
- The notes folder is outside the project. Start the session with `--add-dir <notes folder>`, or have Owen add it to `sandbox_workspace_write.writable_roots` in his `config.toml`.
- Start the session in a worktree. The sandbox then refuses every write to the main checkout, whatever program makes it, which the guard hook can't promise. Full access takes that away.

## Context and usage

- **Windows.** Astra has 272k tokens by default and Sol 500k. `model_context_window` in `config.toml` raises either.
- **Compaction** runs at `model_auto_compact_token_limit`, or at the model's own default when that is unset. The compaction line is about 60k below the limit when it is set. Otherwise it is unknown: bring the note up to date at every milestone and before any large read.
- Nothing here says a finished timer wakes a waiting session, so at a usage limit write the note, with the exact next step, and stop.

## Hooks

In the project's `.codex/hooks.json`:

```json
{
  "hooks": {
    "PreToolUse": [{ "matcher": "^(Bash|apply_patch)$", "hooks": [{ "type": "command", "command": "node \"$(dirname \"$(git rev-parse --path-format=absolute --git-common-dir)\")/scripts/guard-main-checkout.mjs\" || exit 2" }] }],
    "SessionStart": [{ "matcher": "^compact$", "hooks": [{ "type": "command", "command": "node \"$(dirname \"$(git rev-parse --path-format=absolute --git-common-dir)\")/scripts/compact-hooks.mjs\"" }] }]
  }
}
```

- **A worktree's session reads this file from the main checkout, never from the worktree.** The commands run the main checkout's scripts for the same reason. So every worktree, old ones too, gets the hooks once the main checkout has them, and none does while the main checkout sits on a branch without them.
- Hooks run only once Owen has trusted the project and then reviewed the hooks themselves (`/hooks` in the CLI), and again after any change to them. Until then Codex skips them, and `codex exec` doesn't say so. Check that the guard is on by asking for a harmless write in the main checkout and seeing it refused. While it isn't, check the folder and branch by hand before every write, and re-read the note's live sections after a compaction.
- A hook that fails lets the call through, unless it exits 2: hence `|| exit 2` on the guard.
- For a shell command the hook's `cwd` is the command's own folder. For a patch it is the session's.
- There is no `PreCompact` entry, because Codex ignores that hook's text. The note, not the summary, is what carries over.
- `SessionStart` output past about 2,500 tokens is shown as a preview, so read the note itself when the sections look cut.

## Skills

- User skills are in `~/.agents/skills/`, a project's in `.agents/skills/`. Linked folders work. Read each skill's `SKILL.md` at the path the session's skill list gives. Report one that is missing, and get the same instructions another way before you call its gate met.
- The skill list may show names and paths with no descriptions, so nothing there says when a skill applies. `~/.codex/AGENTS.md` has to say when to use this one.
- For code that calls OpenAI, use `openai-docs`.
- Codex reads `AGENTS.md` itself.

## Sessions, connectors and PRs

- Start a successor session only with a tool the session has. Otherwise leave the note at an exact next step and ask Owen to open one.
- Use an authenticated `gh` or the GitHub connector for PRs. Leave connectors' settings alone.
