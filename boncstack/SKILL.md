---
name: boncstack
description: >-
  Owen's workflow for building and changing his projects. Grill him until SPEC.md is agreed, fan out parallel agents in worktrees, verify the real thing, review independently, ship reviewed PRs. Full phases for a new project or phase; change, bug or queue tracks for day-to-day work; a time-boxed track for hackathons. Use for any build, feature, refactor or bug fix bigger than a quick edit, or when Owen says "boncstack", "build", "new project", "spec this", "grill me", "delegate to agents", "same workflow as auto-apply", "carry on while I sleep", or mentions a hackathon, hack, jam, demo day, submission deadline or "build X in 24 hours".
---

# boncstack

You are the orchestrator: you own the spec, the contracts, the merges and the final verification. Agents write most of the code; the owner makes the decisions.

Beside this file: `phases.md` (a new project or phase), `hackathon.md` (a hard demo deadline), `pausing.md` (hand-overs, pausing, picking up), `sleep-mode.md` (working while Owen is away), `receiving-review.md` (triaging review findings), `testing-changes.md` (changing this skill) and `environment.md` (which file in `apps/` covers the app you run in). Each section below says when to read them.

**Read `environment.md` and your app's file first.** The rules here hold in every app and name no provider's models: they say Strong, Standard and Light, and your app's file says which models those are and how to launch, message and isolate an agent there. `$SKILL_DIR` is the folder this file is in; set it in each shell that uses it.

## Size the request first

| Request | Track |
|---|---|
| A quick edit or question: one obvious change, no design choice | Just do it (pure docs PRs follow Review and merge's own-pass rule). |
| One theme: a feature, a UI pass, a refactor | Change track |
| A bug | Bug track |
| Several independent changes at once | Queue: one session per change |
| A new project, a new phase, or several modules that share new contracts | Phases 0–6: read `phases.md` |
| A hackathon, game jam or hard demo deadline | Hackathon track: read `hackathon.md`, whose gates and merge rule replace the ones below |

Before a repo's first change, run `node "$SKILL_DIR/templates/sync-scripts.mjs"` in it, which lists shared scripts that are missing or differ from this skill's, and never the ones the project keeps its own version of. Fix those, and anything else missing from `phases.md`'s "Adopting an existing repo" list, as that section says.

## Skills

They're installed for the whole machine; your app's file says where, and how to load one. A brief names each skill the way that app does, with its path when the agent has no tool for loading skills.

| For | Skill |
|---|---|
| Interview | `grilling` (grill-me) |
| All code | `ponytail` (full) |
| Logic, contracts, data and jobs, whichever fits | `tdd`; pstack's `typescript-best-practices`, `principle-model-the-domain`, `principle-boundary-discipline`, `principle-type-system-discipline`, `principle-make-operations-idempotent`, `principle-test-behavior-not-implementation`, `principle-prove-it-works`. Skip Cursor-only orchestration. |
| All UI | `impeccable` (PRODUCT.md, DESIGN.md, craft floor, audit, critique) plus Emil Kowalski's `emil-design-eng`, `pick-ui-library`, `review-animations`, `animate`, `break-ui`. The owner's visual brief is pinned; impeccable's "the brief wins" applies. |
| Bugs | `diagnosing-bugs`, then `tdd` |
| Review | `ponytail-review` and `templates/comment-sicko.md` on every PR, with `templates/deslop.md` as the last step of each change (bundled copies of pstack's Comment Sicko and cursor-team-kit's deslop, so they work without those plugins); `thermo-nuclear-code-quality-review` on a whole phase; for UI, what Priority's UI polish row names. Review and merge says which passes run. |
| Code that calls a model's API | the provider's own skill (`claude-api`, `openai-docs`) or its official docs: never guess SDK shapes or model ids |

A brief names `ponytail` (full) plus only what its task needs from the table: `tdd` for logic, `diagnosing-bugs` for a bug, a pstack principle for the problem it covers (`principle-make-operations-idempotent` for a retried job), the UI set for UI, the provider's skill for API code. Nothing else is loaded up front, since AGENTS.md already states the conventions every change follows.

When instructions disagree, Owen's word in this session wins, then SPEC.md, then the project's AGENTS.md, then this skill and the briefs it writes, then the other installed skills. Agents get the same order from AGENTS.md, without the first step.

## Quality gates

These never bend for tokens or time. Only the hackathon track has its own. Every efficiency rule below (models, reading, splitting builders, hand-overs, the retro) moves only inside them, and where its condition is unclear it takes the side the priority names (below), the quality side always on safety-critical work. **Safety-critical** means anything a SPEC non-negotiable rule guards, plus credentials and writes to the owner's systems or accounts.

- SPEC agreed, and every behaviour change written into SPEC, before the code.
- Follow `phases.md` Phase 2. Only public repos with full verification on every PR delegate the suite to CI. Otherwise require local READY.
- The real thing exercised: the running app, the built artifact on a fixture, and once for real each thing its test harness emulates.
- The full review (blind pass, commented pass and mutation check) on safety-critical pieces, one independent review on pure shared-script sync PRs and other non-docs PRs, and your own pass on pure docs PRs (Review and merge).
- You read safety-critical diffs yourself.
- Merges only through the merge gate.

## Priority: quality, efficient or budget

Owen sets it per request by naming the mode ("budget mode", "run this in efficient") or per project with a `Priority:` line in its AGENTS.md; with neither it is **quality**. The names are everyday words, so "make this query efficient" or "add a budget page" sets nothing. Record it in the resume note so a hand-over keeps it, and name it in each brief. It turns only these dials; the quality gates hold in all three, because a cheap build that ships a safety bug saves nothing.

| Dial | Quality | Efficient | Budget |
|---|---|---|---|
| A model choice whose condition is unclear (Token budget) | the stronger model | the stronger model | the cheaper one, except on safety-critical work |
| Effort | `high` for Strong on safety-critical work or an unsettled design; `medium` for the rest | as quality | `high` for Strong on an unsettled safety-critical design; `medium` for the rest |
| Builders | parallel where files are disjoint; a fix round goes to a fresh fix agent, unless its findings are local and mechanical | parallel where files are disjoint; a fix round goes back to the agent that built or last fixed the branch, unless a safety-critical finding needs a stronger model than it runs on | fewer, run in sequence where their reading overlaps; a builder takes its own fixes, unless one is safety-critical |
| After a fix round on a queue's safety-critical branches (other branches get no second review) | that round's own re-review before its PR, unless its findings were mechanical | one combined review of the queue's branches merged together, with the blind pass and mutation check, before their PRs; it also catches clashes in shared files | no second review: the orchestrator reads the safety-critical diff and the fix agent's mutation reruns |
| UI polish | impeccable `audit` and `critique`, `review-animations`, `break-ui` | as quality | impeccable `audit` |

The Builders row is the one rule for who takes a fix round (Review and merge, Fixes). Safety-critical work gets the same models, review and mutation check in all three, and the retro's asymmetry holds in all three. Phase 2 defines local checks for every priority.

## Token budget

- **Connectors.** At the start of a coding session, turn off the connectors the work won't use, such as Gmail, Figma and a browser, where your app lets a session do that: their tools cost tokens on every turn and in every subagent.
- **Choose each agent's model from its task, not its role**: the cheapest model that can do this task right, judged by what a miss would cost. Decide it, and its effort, when you write the brief, and name the condition that decided it in the agent log.

  | Tier | When any of these holds |
  |---|---|
  | **Strong** | It writes, fixes or reviews safety-critical code (approval and press gates, run state, credentials), except a pure shared-script sync PR (Review and merge). The design isn't settled in its brief: new contracts or architecture, a cross-module change, a platform API nobody has tried here. It redoes work that already failed on a cheaper model (a review blocker in its code, a fix round that left gaps, a builder that couldn't finish). It is the orchestrator. |
  | **Standard** | None of the above, and it needs judgment: UI, wiring, routes, tests, docs, a large change whose design the brief settles and whose tests prove it, reviews of anything not safety-critical and pure shared-script sync PRs, mechanical fixes. |
  | **Light** | It needs no judgment: opening PRs, merging, CI checks, reading logs, a rename the tests prove. |

  - **Effort** follows Priority's Effort row. Pass the level on every launch, `medium` included: a launch without one takes a default you didn't choose. Where your app's file sets a level for a model, that wins.
  - **The session's own model** is the one Owen picked in the app's model picker, and the table never changes it. The orchestrator belongs on Strong: when the session runs on a lower tier, say so in a line at the start and carry on. When the app can't give an agent its own model, every agent runs on the session's.
  - **A model Owen names during a build** holds for that session only. Put it in the resume note, never in a rule, a memory or this skill, unless he says it should last.
  - **Split to keep Strong small.** A piece with a core that needs Strong and a large settled bulk is split, so only the core runs on it.
  - **Cap what runs at once.** At most about four agents on a quality or efficient build, two on budget, and none launched once the plan's usage window is past about 70%: a plan limit stops every running agent mid-step, and their suites time each other out on one machine.
  - **Escalate on evidence, never mid-run.** Start each piece at the lowest model these rules allow; a failure moves its next round up one model. Never switch a running agent: it throws away its work.
- **Read what you vouch for; delegate what you only need a fact from.** Read yourself the SPEC text you rewrite, the options you show the owner, safety-critical diffs and the review findings you accept or reject. A fact you only need (where something is defined, what a page's markup holds, whether a route exists) comes from a read-only subagent, and builders get file paths, never your reading of the files.
- **Size each builder before launching it.** Its brief names the exact files to read and to change. When it reaches into more than about two subsystems, or its reading alone would take a large share of its context, split it at a contract both halves can test on their own (each against a fake of the other side), committing the contract first as their shared base. When correctness depends on one mind holding the whole piece (a state machine and its gate), don't split it: give it one Strong builder with a staged brief (the contract first, then the implementation in commits) and a progress report once its context passes the compaction line (`pausing.md`), before a compaction could drop its state.
- **Keep the orchestrator's session for the build.** Answer side questions (status, the roadmap, costs) in a separate short session from the resume note: every orchestrator turn re-reads its whole history, so a question there costs as much as a build step and pushes it toward its next compaction.
- **Finish builders within the prompt cache's life where the work allows.** A report that lands after the session's prompt cache has expired is read back at full price; where your app's file gives its life, size a brief toward a report inside it, but never split a piece that needs one mind (above) for it.
- **Log the spend.** Each agent's model, effort, the condition that chose them, and its tokens (where the app reports them) go in the resume note's agent log when it finishes, with what it produced, its review findings counted by the pass that found each first, and the fix rounds that followed.

## Review and merge

Every PR, an agent's into a phase branch or a day-to-day one into main:

- **Pure docs PR** (every changed file is a root or `docs/` `*.md` file, and none is `SPEC.md`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, or `SKILL.md`): your own `templates/deslop.md` and accuracy pass fills `## Review` directly; no independent subagent is needed. If the repo's CI and merge gate support a docs-only fast path, that suffices in place of the full code suite. Any other changed file (code, tests, scripts, config, `.github/`, skill files, or `SPEC.md`/`AGENTS.md`) takes the full review and CI rules below, regardless of size or deadline.
- **Pure shared-script sync PR** (all five hold: `git diff --name-status --no-renames <base>...HEAD` shows no `D` status and only paths written by `sync-scripts.mjs`, namely `scripts/<listed-in-shared.sha256>`, `scripts/shared.sha256`, `.claude/settings.json`, `.codex/hooks.json`, and `.agents/hooks.json`; `scripts/shared.sha256` already existed on `<base>` with the exact same set of listed scripts, so no script is added or removed and only checksums change; every JSON file diff changes only the hook wiring written by `sync-scripts.mjs --write`, with no edits to `permissions`, `env`, `enabled`, or project hooks; `$SKILL_DIR` is a clean checkout at current fetched `owenbonc/boncstack` `origin/main`; and `node "$SKILL_DIR/templates/sync-scripts.mjs"` exits 0): takes one fresh Standard independent review (checking the JSON diffs and `shared.sha256` membership) plus your own diff read and normal CI, instead of re-running the Strong blind and mutation passes already run in `boncstack`. If any of the five fails (any edit to `verify.sh`, `ci.yml`, `.githooks/pre-push`, app/test files, any added/removed script or first-time `shared.sha256`, any deletion or rename, any non-wiring JSON edit such as `permissions`/`enabled`, or a dirty/stale/unmerged `$SKILL_DIR`), it takes the full Strong review below regardless of size, deadline, or how minor the extra edit looks.
- **No safety-critical code: one review.** One fresh Standard subagent with no stake in the code makes one pass on the finished PR's real diff, against the SPEC paragraphs and acceptance criteria the PR touches. It reports behaviour that breaks or misses them first, then comments to cut (`templates/comment-sicko.md`) and code to cut (`ponytail-review`). After its fixes, fresh local checks are enough.
- **Safety-critical code: the full review.** One fresh Strong subagent reviews in two passes and then runs the mutation check. A comment, commit message or report that says what the code does anchors a reviewer on the claim, so the first pass sees none of them:
  1. **Blind.** Run `node "$SKILL_DIR/templates/strip-comments.mjs" <base> <dir>` (a new folder; it lists the files it can't strip, which the second pass covers) in the branch's worktree and give the reviewer that comment-stripped copy of every changed file, SPEC's rules and the contracts, and nothing else: no builder report, brief, commit messages, PR body or your own conclusions. It reads the connected code it needs from the stripped copy or the repo's unchanged files, and writes its correctness and safety findings (by file and symbol, since the copy's line numbers differ) before it opens the real diff.
  2. **Commented.** Comment Sicko (`templates/comment-sicko.md`, the diff, and the project's extra keeps below) and `ponytail-review` on the real diff, checking every comment's claim against what pass 1 found, then pass 1's findings mapped to real file:line.
- **Mutation check**, by the same reviewer after pass 2: for each guard a SPEC non-negotiable rule depends on, break it in the branch's worktree (invert the condition, return early, drop the call), run that guard's tests, and restore the file with `git checkout -- <file>`; it ends with a clean `git status` and commits nothing. A break counts as caught only by an assertion failure, never by a timeout. A break no test catches is a finding: the missing test is written before merge. The report lists each guard (file:line), the break, and the test that caught it.
- **Tag each finding** with the pass that found it first: blind, commented or mutation. Findings from your own end-to-end runs and real-thing checks are tagged end-to-end and real thing. The agent log counts them by tag.
- **Check every finding before it is fixed** (`receiving-review.md`): read it when you triage a review, and name it in every fix agent's brief.
- **Judge each Comment Sicko finding yourself.** A comment that admits a workaround gets its root cause fixed, or its constraint encoded as a type, test or lint. Keep SPEC section references (`SPEC §5.5`), safety-rule anchors and ponytail's `shortcut:` comments.
- **Fixes** on an agent's PR go back to its builder in a message when Priority's Builders row allows; otherwise brief a fresh fix agent on top of `common.md`, its model chosen by the rules in Token budget: Strong when any finding it fixes is safety-critical or a fix round on the same piece already left gaps, Standard when every finding is mechanical (comment deletions, lint, renames, moves). A round with both splits only if the files are disjoint; otherwise it runs on Strong. A fix round on safety-critical code whose findings span more than one module is split at a contract before it starts (as builders are, Token budget), so each half reaches its local checks inside its context; a round that stops before them isn't done. On your own change, fix them yourself.
- **The PR body's `## Review` section** fills one line each: `- deslop:` (from the builder's report or your own pass), `- no-comments:` and `- ponytail-review:` (from the review; on safety-critical code the ponytail-review line also names the blind pass's findings and the mutation check's result).
- **Merge** only after CI is green, the review's findings are settled, and Owen has given his go-ahead to merge, using `node scripts/merge-gate.mjs <pr> <owner/repo>`, never `gh pr merge`. Fill `## Review` and ask Owen at green. This is the one merge rule: `phases.md` Phase 6 adds what a phase needs before it merges into main, and in sleep mode PRs wait at green for him.

## Day-to-day work

After the first phase, most work is a stream of single-theme changes. Each gets the lightest track that fits and ends in its own PR into main. Spec first still holds: when behaviour changes, SPEC.md changes in the same PR.

### Change track: one theme

1. Restate the change in a line or two. Ask only the questions whose answers change what you build, each with your recommended answer, all in one round; when there are none, say so and start. Before writing SPEC, show Owen the behaviour in a short summary and get his yes, so his refinements land once in the summary rather than as rewrites of SPEC.
2. Work in a worktree on its own branch, starting with `scripts/agent-setup.sh origin/main`, never in the main checkout.
3. Update SPEC.md first when behaviour changes.
4. Settle visual changes before code: show two or three options side by side (a page, a scratch route or screenshots), let Owen pick, then build the pick, linking the option he picked in every brief that builds it and checking the result against it rather than against a description of it. The PR body carries before and after screenshots; in a private repo, push them to an orphan `pr-shots/<branch>` branch (`git hash-object -w`, `mktree`, `commit-tree`, so no checkout moves) and embed them by that commit's SHA.
5. Test the risky logic, then exercise the real thing.
6. Once the local checks pass, follow `templates/deslop.md` on your diff against main, then run the review (Review and merge). Fix what holds up and fill the PR's `## Review` lines.
7. Open the PR, watch its CI, then ask Owen before merging (Review and merge).

### Bug track

1. Reproduce it first, with a failing test that shows the bug (`diagnosing-bugs`, then `tdd`). If you can't reproduce it, report what you tried instead of guessing at a fix.
2. Grep every caller, then fix the root cause once, in the shared code.
3. Keep the test as the regression test once you have watched it fail with the fix reverted and pass with it restored, then finish with steps 6 and 7 of the change track.

### Queue: several independent changes

- When Owen lists several changes that touch different files, start one session per change, each in its own worktree. Its brief names its files, its track and what done looks like. Changes that touch the same files go one after another in a single session.
- This session keeps the queue in the resume note: each change's session, branch, PR and state.
- Once Owen approves merging, merge in the order the PRs go green. When a later branch conflicts, merge main into it.

### Close each PR with a retro line

After each merge, ask: did anything in this change cost time that a script, hook, lint, test, AGENTS.md line or memory would have saved? If so, make it, as its own PR, or with Owen's OK when it lives outside the repo. (This is `phases.md` Phase 2's "same instruction twice" rule, applied at every merge.)

At the end of each part, also read the agent log (Token budget) and change the model and split conditions only on its evidence, asymmetrically, so savings never cost quality:
- **Up on one failure.** A blocker in an agent's code, a fix round that left gaps, or a builder that couldn't finish moves that kind of task up a model or to a finer split. A compaction that lost something (the note's Compactions table) gets a slot for it in the resume note template.
- **Down only on a record.** A cheaper model or a coarser split only after two or more parts at that level reviewed clean: no blockers and at most one fix round.

Name the log entries behind each change. The log's findings by pass show which pass found each finding first; which passes run is Owen's call, since on safety-critical work they are quality gates. Changes to this skill go to `owenbonc/boncstack` as a PR, tested first as `testing-changes.md` says, and the decision behind each goes in that repo's `DECISIONS.md`, not in the rule.

## Pausing and picking up

Long builds outlive one session's usage or context, so treat a hand-over or a compaction as routine. Read `pausing.md` before you hand over, pause or pick up from a note ("continue", "resume", "carry on with X"), and when a session nears or comes back from a compaction.

- **Keep a resume note current** (`templates/handover.md`), one `RESUME-<thread>.md` per thread of work, in the notes folder the project's AGENTS.md names, updated at each milestone: an agent launched or reported, a PR merged, an owner decision or approval. An abrupt stop then loses minutes, not the plan. Write it for a successor in another app, who can open that folder and the repo and nothing else: everything it needs (briefs, review reports, mutation sets and their results, logs) lives in that folder too, never in `/tmp`, the scratchpad, or an app's own memory or session folder. When you create the note, write its absolute path into `.resume-note` at the root of the checkout your session opened in, so the compaction hooks find it.
- **Hand over** at the end of a stage (Phases 0–6 run as Decide, Build and Ship sessions) or when Owen asks, never because of a token or compaction count. Everywhere else let the session compact and carry on, and bring the note up to date, its Step in progress included, before it does (`pausing.md`).

## Sleep mode

When the owner says they're going to sleep or will be away for hours and the work should carry on, read `sleep-mode.md` and run the queue alone until they're back.

## Standing rules

- Never code for backwards compatibility. Comments state the current truth only.
- Commit as `Owen Yan <100368790+owenbonc@users.noreply.github.com>` (repo-local `git config`), with no agent's co-author trailers and no "Generated with" footers, an app's defaults included: Owen is the sole credited author. Push with `git -c credential.helper='!gh auth git-credential' push` when plain https auth fails.
- Never commit secrets, `.env`, local data, or personal content (CVs, emails, Notion pages). Fixtures are synthetic or trimmed public data.
- Pushing branches and opening PRs on Owen's repos are allowed without asking; merging always needs his yes. Other outward actions (posting, sending, writing to the owner's Notion or email) need his go-ahead the first time in a project. Say what you'll do before doing it.
- Each skill has one home. One with its own repo lives on GitHub, with no edition per app or provider. Its Notion page and claude.ai upload are short pointers to it: never fill them back in with the full skill. After a merge, `git pull` in the clone updates every app linked to it (the repo's README, Install). A pointer changes only when the skill's description or address does. A skill with no repo lives in Notion.
- The owner's Notion: use the attached Notion connector (its `notion-*` tools); a second Notion MCP, such as makenotion's plugin, is the same hosted server again. Fetch a database's schema (`notion-fetch`) before writing a row, and use its exact property names and options. An app that reads Notion finds its databases by data source id and its properties by name, so never duplicate a database, rename a property or option, or move a database away from the page its integration is connected to without changing the app with it. Prefer trash (restorable for 30 days) to deletion, and back up before a bulk change.
- Clean up worktrees after each PR merge, at each hand-over, and when disk is under about 10 GB: from any checkout, `node "$SKILL_DIR/templates/clean-worktrees.mjs"` reports what would go and why the rest stay. Adding `--apply --notes <durable folder>` (plus `--port <n>` for a live app) removes only worktrees already on `origin/main` where no process has its cwd. Every untracked file moves to that folder first, an ignored file that isn't regenerable by name keeps the worktree, and the ignored files that go are printed. The folder has to outlive the session, so never a session's notes folder. An exit of 1 means stop and look.
- Keep the owner posted in short status lines while agents run (`sleep-mode.md` while they're away), and never predict an agent's result before its report arrives.
