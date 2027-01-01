# boncstack

My agent-agnostic workflow for agentic coding projects, built so Claude Code, Codex, Google Antigravity, or any other coding agent can work across the same repos as one coherent system. A second skill, [`icm-architect`](icm-architect/README.md), designs, audits, or reorganizes a workspace so its structure tells an agent what to read and when. A third, [`promo-video`](promo-video/SKILL.md), makes ads and walkthrough videos of my products. The `boncstack` skill turns whichever agent you open into the orchestrator. It owns the spec, the contracts, the merges, and the final verification, while subagents write most of the code and I make the decisions.

## Agent-agnostic by design

Most agent setups lock rules, hooks, and session state to one tool. `boncstack` keeps the workflow independent of any provider so you can run multiple subscriptions in parallel or switch apps mid-build without losing your guardrails or context.

- **Provider-neutral core, checked in CI.** Every core rule file (`SKILL.md`, `phases.md`, `pausing.md`, `sleep-mode.md`, `hackathon.md`) uses abstract `Strong`, `Standard`, and `Light` tiers instead of model names or app-specific tools. [`tests/apps.test.mjs`](tests/apps.test.mjs) fails CI if a model name, app-only tool, or provider config path leaks outside `boncstack/apps/`.
- **One thin adapter per harness.** [`boncstack/apps/`](boncstack/apps) ships adapters for Claude Code, Codex, and Google Antigravity, plus [`other.md`](boncstack/apps/other.md) as a template for adding another harness. Each adapter maps the same contract (model tiers, effort levels, subagent launch and isolation, hooks, skills, context, and usage limits) so changing an app means editing one file.
- **Cross-app guardrails wired in one command.** Running `sync-scripts.mjs --write` installs the same shared safety scripts (`guard-main-checkout.mjs`, `compact-hooks.mjs`, `merge-gate.mjs`, `scan-secrets.sh`, `test-queue.py`) and merges native hook wiring for `.claude/settings.json`, `.codex/hooks.json`, and `.agents/hooks.json` together, handling each app's payload format and exit behavior transparently. CI tests all three hook integrations.
- **Pause in one app, continue in another.** Repos share one `AGENTS.md` (with `CLAUDE.md` pointing to it via `@AGENTS.md`) and keep `RESUME-*.md` notes, briefs, and review reports outside any app's private session folder. Stop a build in Claude Code, say "continue" in Codex or Antigravity, and the next session rebuilds live state from git and GitHub and carries on with decisions and approvals intact.
- **Consistent quality gates across different app capabilities.** When an app lacks a feature such as compaction hooks or live usage reporting, [`environment.md`](boncstack/environment.md) adjusts how the gate is met rather than dropping the gate.

### Architecture and maintenance

This first diagram shows the **system level** (how the skill repo stays provider-neutral, syncs into every app and project repo, and lets any app step in as the orchestrator). The second diagram under [Request workflow](#request-workflow) shows the **session level** (what that active orchestrator does for a single request from intake to merge).

```mermaid
flowchart TD
    subgraph SkillRepo["One skill repo (owenbonc/boncstack)"]
        CHANGE["Rule, adapter, or script PR (logged in DECISIONS.md)"]
        CORE["Provider-neutral core rules (Strong, Standard, Light tiers)"]
        APPS["Thin app adapters (Claude Code, Codex, Antigravity, other)"]
        SCRIPTS["Shared safety scripts (guard, compact, merge-gate, secrets, queue)"]
        CI["CI checks in tests/apps.test.mjs (neutrality and all 3 hook formats)"]
        CHANGE --> CORE
        CHANGE --> APPS
        CHANGE --> SCRIPTS
        CORE --> CI
        APPS --> CI
        SCRIPTS --> CI
    end

    CLONE["One local clone at ~/repos/boncstack (one git pull updates every app)"]
    CI --> CLONE

    subgraph ProjectRepo["Any project repo"]
        ORCH["Active orchestrator (whichever app you open from symlinked skills)"]
        SUBS["Subagents in isolated worktrees (mapped to that app's tier models)"]
        STATE["Shared state outside app memory (AGENTS.md, SPEC.md, RESUME-*.md, git)"]
        GUARD["Synced guardrails (scripts/, shared.sha256, and hooks for all 3 apps)"]
        ORCH -->|"fans out"| SUBS
        ORCH <-->|"reads and writes"| STATE
        ORCH -->|"enforces"| GUARD
        STATE -.->|"switch apps anytime and say continue"| ORCH
    end

    CLONE -->|"~/.claude/skills and ~/.agents/skills"| ORCH
    CLONE -->|"sync-scripts.mjs --write"| GUARD
    ORCH -.->|"upstream fixes"| CHANGE
```

## How it works

### Request workflow

While the diagram above covers how `boncstack` itself is maintained and shared across apps, this diagram covers a single session inside a repo. The active orchestrator sizes each request first, picks a track, and drives it through checks, review, and merge.

```mermaid
flowchart TD
    R[Request] --> PQ{Priority}
    PQ -->|quality, the default| QF[Stronger model when unsure, about four agents at once, fresh fix agents, full UI polish]
    PQ -->|efficient| MG[As quality, but a builder takes its own fixes and a queue gets one combined review]
    PQ -->|budget| TF[Cheaper model when unsure, about two agents at once, a builder takes its own fixes, UI audit only]
    QF --> S{Size it}
    MG --> S
    TF --> S
    S -->|quick edit or question| D[Just do it]
    S -->|one theme| C[Change track]
    S -->|bug| B[Bug track]
    S -->|several changes| Q[Queue: one session per change]
    S -->|new project or phase| P[Phases 0-6]
    S -->|hackathon| HK[Hackathon track, with its own gates]
    Q --> C
    Q --> B
    P --> G[Grill until SPEC.md is agreed]
    G --> F[Foundation: repo, CI, contracts]
    F --> A[Parallel agents in worktrees]
    A --> V
    C --> V
    B --> V
    V[Local checks pass, then deslop] --> NS{Safety-critical code?}
    NS -->|no| ONE[One review of the real diff against the spec]
    NS -->|yes| BL[Blind review of comment-stripped code]
    ONE --> PR
    BL --> RV[Comment Sicko and ponytail-review on the real diff]
    RV --> MU[Mutation check of the safety guards]
    MU --> PR[PR with filled Review section]
    PR --> M[ask Owen, then merge-gate at green]
```

| Request | Track |
|---|---|
| Quick edit or question | Just do it |
| One theme: a feature, a UI pass, a refactor | Change track |
| A bug | Bug track: failing test first, then root-cause fix |
| Several independent changes | Queue: one session per change |
| New project, new phase, or modules sharing new contracts | Phases 0–6 |
| Hackathon, game jam or hard demo deadline | Hackathon track: one grilling round, a deployed skeleton, a freeze at 70% of the time, three clean demo runs |

The phases (`phases.md`):

0. Gather facts before asking anything
1. Grill until `SPEC.md` is agreed
2. Set up the repo: branch, CI, `verify.sh`, merge gate, main-checkout guard
3. Build a foundation, then fan out parallel agents in worktrees
4. One PR per agent, then verify the real thing
5. Independent review of the whole phase against the spec
6. Ship

Every PR gets an independent review. An ordinary change gets one pass on the real diff, against the spec. Safety-critical code gets the full set: a blind first pass on a comment-stripped copy (`templates/strip-comments.mjs`), so no comment, commit message or builder report anchors the reviewer; then Comment Sicko and `ponytail-review` on the real diff; then a mutation check that breaks each safety guard in turn, where a break no test catches gets its test before merge. The PR fills its `## Review` section, waits at green CI for my yes, and merges through `scripts/merge-gate.mjs`. Long sessions compact as often as they need, with hooks that tell the summary what to keep and put the resume note back, and a build continues in a fresh session per stage.

Ask it to carry on while you sleep and it runs in sleep mode: it works what doesn't need you, merges nothing, stops every PR at green, waits out the usage limit on a timer, and logs the night in `MORNING.md`, with a plain summary on top.

Each agent's model follows its task, not its role. The rules name three tiers, and one file per app maps them to models:

| Tier | For | Claude Code | Codex | Antigravity |
|---|---|---|---|---|
| Strong | code a non-negotiable rule guards, or a design not yet settled | Opus | GPT-6.3 Astra | Gemini 4 Neon (High; Carbon when picked) |
| Standard | settled work that needs judgment | Sonnet | GPT-6.2 Sol | Gemini 4 Neon (Medium) |
| Light | work that needs none | Haiku | GPT-6 Luna | Gemini 4 Hydrogen |

The model picked in the app's model picker is the orchestrator's; the table picks the subagents' from the same provider. Every choice is logged with its tokens, moves up a model on one failure and down only on a record of clean parts. Each request runs **quality** (the default), **efficient** or **budget**, named in the request or by a `Priority:` line in the project's AGENTS.md. Efficient is quality with two savings: a fix round goes back to the agent that built the branch, and a queue with safety-critical code gets one combined review of its branches merged together instead of a re-review after each fix round. Budget picks cheaper models and effort, sequences builders and trims UI polish and the end-to-end runs. None of this bends the quality gates: an agreed SPEC, a passing full suite, the real thing exercised, the full review of safety-critical code, one review of everything else, and merges through the gate.

## Layout

```
DECISIONS.md     the decisions behind the rules, dated (not installed)
boncstack/
  SKILL.md       sizing, tracks, priority, token budget, review and merge rules
  phases.md      Phases 0–6 and adopting an existing repo
  hackathon.md   the time-boxed track for hackathons and demo days
  pausing.md     hand-overs, compaction, pausing and picking up
  sleep-mode.md  working while I'm away
  receiving-review.md  checking review findings before fixing them
  testing-changes.md   testing a change to this skill before its PR
  environment.md which app file to read, and what holds in every app
  apps/          one file per app: models for each tier, agents, hooks, skills, limits
  templates/     scripts the same in every project, copied and wired by sync-scripts.mjs:
                 scan-secrets.sh, merge-gate.mjs, guard-main-checkout.mjs, compact-hooks.mjs, test-queue.py;
                 files each project adapts: verify.sh, agent-setup.sh, ci.yml, AGENTS.md;
                 briefs, the hand-over note and the module map; and tools run from here:
                 strip-comments.mjs (the blind review's copy), clean-worktrees.mjs
icm-architect/   the workspace skill, MIT-licensed by Jake Van Clief
promo-video/
  SKILL.md       what to ask me first, the steps, how to take feedback
  style.md       my taste: look, motion, words, the comparison, the ending, sound
  build.md       the technique, timing and traps
  starter/       a 15 second film that already runs, to copy
  example/       the Ceteris ad's storyboard and sound scripts, without its music
  scripts/       stills, render and checks
tests/           that the rules stay neutral and each app's hooks work (not installed)
```

## Where verification runs

Set `Full suite: CI` in AGENTS.md only for public repos whose CI runs all of `scripts/verify.sh` on every PR. Run typecheck, lint, changed modules’ and callers’ tests, and affected end-to-end tests locally. Wait for green CI on the exact head before merging. For private repos, hackathons and incomplete or missing CI, use `Full suite: local` and require local READY. Always exercise the real artifact and run the pre-push secrets check.

## Install

Keep one clone and link all three skills from it into each app's skills folder, so they all run the same version:

```bash
git clone https://github.com/owenbonc/boncstack ~/repos/boncstack
mkdir -p ~/.claude/skills ~/.agents/skills
for skills in ~/.claude/skills ~/.agents/skills; do   # Claude Code, then Codex and Antigravity
  ln -s ~/repos/boncstack/{boncstack,icm-architect,promo-video} "$skills/"
done
```

If a `boncstack`, `icm-architect` or `promo-video` folder is already there, move it out of the skills folder first, or `ln` fails or links to the wrong place. Move out `orchestrated-build` and `hackathon-build` too, which this skill replaces. To update every app at once, run `git -C ~/repos/boncstack pull`.

Codex shows skills by name only, so tell it when to use them. Antigravity reads `~/.agents/skills/` directly too. Keep one global instructions file for every app, `~/.agents/AGENTS.md`, and point each app at it: `ln -s ~/.agents/AGENTS.md ~/.codex/AGENTS.md`, `ln -s ~/.agents/AGENTS.md ~/.gemini/AGENTS.md`, and the line `@~/.agents/AGENTS.md` in `~/.claude/CLAUDE.md`.

Then ask the agent to build something ("new project", "spec this", "delegate to agents"), or invoke the skill by name.

To add an app, answer the questions in `boncstack/apps/other.md` in a new file beside it. To change which model fills a tier, change that app's file.

## Dependencies

The skill calls other skills by name and expects them to be installed: `grilling`, `diagnosing-bugs`, `tdd` (mattpocock/skills); `ponytail` and `ponytail-review`; pstack's `poteto-mode` principles; `impeccable` and Emil Kowalski's UI skills for UI work; `thermo-nuclear-code-quality-review`; and the provider's API skill (`claude-api`, `openai-docs`, `gemini-api`). Comment Sicko and deslop are bundled in `templates/`.

The plugins come from the marketplaces `DietrichGebert/ponytail`, `cursor/plugins` (pstack), `pbakaus/impeccable` and `mattpocock/skills`. For Emil's skills, run `npx skills@latest add emilkowalski/skills`. The thermo-nuclear review is the `cursor-team-kit/skills/thermo-nuclear-code-quality-review` folder of `cursor/plugins`, copied into your app's skills folder.

`promo-video` needs the `hyperframes` skill (`heygen-com/hyperframes`), `ffmpeg`, `ffprobe`, Node and `uv`. Its starter includes GSAP under [GSAP's own license](https://gsap.com/standard-license).

It is written for my setup (identity, GitHub account, Notion rules in the standing rules of `SKILL.md`), so edit those before reusing it.

## License

Owen Yan’s work is [MIT licensed](LICENSE). [icm-architect](icm-architect/LICENSE) retains Jake Van Clief’s MIT license. The starter’s [GSAP](https://gsap.com/standard-license) and other third-party materials retain their own licenses.
