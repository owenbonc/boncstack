# <PROJECT> <thread>: resume point

- Status: <open | waiting on the owner | finished>
- Updated: <date, time>, from <app>
- Objective and agreed scope: <one or two lines, and what is out>

Read this, then every file it names, and pick up as `pausing.md` says. Its decisions are settled; its "done" claims are checked on the real artifact before you build on them.

## Standing rules
- Priority: <quality | efficient | budget> (`SKILL.md`, Priority).
- `AGENTS.md` and `SPEC.md` §<non-negotiable rules>.
- Project-specific: where the owner's live app runs and what never to touch there; how to push and merge; scratch-server ports; disk or cost limits.

## State
- Branch `<branch>` at `<sha>`, from `<base>` at `<sha>`, pushed: yes/no; merged into it: #<n> <what>, …
- Worktree: <absolute path>; uncommitted: <files, or none>.
- Done, each with its evidence: <what> (<command run and its result, or the PR and its CI>).
- Migrations: <list>.

## In flight
| Work | Agent id | Worktree | Branch | Brief | Report file (a builder still running writes here) | Last commit, uncommitted files |
|---|---|---|---|---|---|---|
| | | | | | | |

A builder's report as a message reaches only the session that launched it, so hand over while one runs only when its row names the file its brief told it to write. An agent id works only in the session that launched it. If an agent stopped before finishing: read its report and its worktree's `git log`/`git status`, then start a fresh agent in that worktree with the brief plus "already done: …".

## Step in progress
Before a compaction (past the compaction line) and when handing over mid-step: what is known, so neither loses anything.
- A bug: the repro, the hypotheses ruled out, the current suspect.
- A design discussion: the options on the table and where Owen was leaning.

## Agent log
| Agent | Task | Model, effort | Condition that chose them | Tokens | Produced | Review findings by the pass that found each first (blind, commented, mutation, end-to-end, real thing), fix rounds after |
|---|---|---|---|---|---|---|
| | | | | | | |

## Compactions
| Session | Compactions | What each lost (a decision re-asked, a rule broken, state rebuilt wrong), or nothing |
|---|---|---|
| | | |

## Owner decisions since the spec was agreed
- <decision, in the owner's words where they matter>, written into SPEC? yes/no.
- Open questions waiting on the owner: <numbered, with the recommendation>.

## Approvals
Only what a row names, only until it ends. Sleep mode's go when the owner is back. With no row, ask.
| The owner's words | Covers | Given | Ends |
|---|---|---|---|
| | | | |

## Next, in order
1. …

Point the next session only at examples you have opened ("do it as PR #n did"): it follows the pointer instead of the rule.

## Known follow-ups
- …

## Where things are
Briefs, reports, scripts, fixtures, the drafted PR body: <paths>.
