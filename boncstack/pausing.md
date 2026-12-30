# Pausing and picking up

Read before you hand over, pause or pick up from a note, and when a session nears or comes back from a compaction. `SKILL.md`'s resume-note rule applies throughout.

## When to hand over, and when to compact

In Phases 0–6 (`phases.md`) an orchestrator session covers one stage of a part: **Decide** (grilling, SPEC, briefs), **Build** (launching builders and merging their branches) or **Ship** (review, fixes, PR, merge). It hands over at the end of its stage, and the next stage starts in a new session from the note, never in the same conversation.

Within a stage, and on the change, bug and queue tracks, which have no stages, a session that fills up compacts and carries on, as many times as it needs: no token count and no number of compactions ends a session. The app summarizes it in place; the compaction hooks (`templates/compact-hooks.mjs`, wired in `phases.md` Phase 2) put the note's live sections back after it, and tell the summary what to keep where the app allows; and its builders still report to it. A compaction's risk is a summary that drops what the next step needs, which the note guards against.

**The compaction line** is when the note has to be current: about 60k tokens below where the app compacts, which your app's file gives. Where that point is unknown, the note is current at every milestone and before any large read. When Owen sets another point, AGENTS.md records it as `Compaction: <tokens>`, and the line moves with it.

- **Measure it.** Check context at each resume-note update (your app's file, Context and usage). Where the session can't read it, estimate it, and bring the note up to date early.
- **Before a compaction.** Past the compaction line, compaction is near: bring the note up to date now, so it passes the note test without this conversation, with its Step in progress written out: for a bug the repro, the hypotheses ruled out and the current suspect; for a design discussion the options and where Owen was leaning. A partial diagnosis fits in a note only once someone writes it, and a summary that drops it throws the work away.
- **After a compaction.** The hook says how many times this session has compacted and puts back the note's live sections. Take the note's decisions as settled, check the summary's state against git as in Pick up step 2, invoke the skill again if its rules are gone, and carry on. Record in the note's Compactions table what the compaction lost (a decision re-asked, a rule broken, state rebuilt wrong), or that it lost nothing.
- **Without the hooks** (a repo not yet adopted, a hackathon), nothing counts for you or puts the note back. When a conversation opens with a summary of an earlier one, it has compacted: add a row to the Compactions table, which is then the count, and read the note's live sections (Step in progress, In flight, Next, Owner decisions) before acting.
- **The note test.** Hand over only when a fresh session could carry on from the note and SPEC alone. When the next step depends on what the note can't hold (a bug half-diagnosed, a design discussion with the owner under way, a question being asked), finish that step, write its result down, then hand over.
- **Running builders.** Builders are this session's background subagents (`phases.md` Phase 3), so their reports come back only to the session that launched them. A compaction keeps that session, so their reports keep arriving; record each builder's agent id in the note's In flight table, so the note can name it after the summary. A hand-over is different: while any builder is running, hand over only once all have reported, or once each one's brief has it write its report to a file the resume note names and the note's In flight table records its worktree and branch. Launching an agent is a milestone for the note, not a point to hand over. After a hand-over the predecessor stays idle: the successor watches the report files itself, and the predecessor acts only to resume one of its own builders, since every relay re-reads its whole history.
- **When the app can't open a session** (your app's file, Sessions), ask the owner in one line to start one before launching builders; never launch them from a session due to hand over.

## Pause safely

Before the limit, not at it, when usage or context runs low or the owner says to stop soon:

1. Finish the current step or back out of it, and start nothing new.
2. Ask each running agent to commit its finished work and write a progress section into its report (done, in progress with what's left, not started).
3. Commit your own uncommitted edits; a broken tree goes in a `wip:` commit that says so in one line. Push nothing new just to pause.
4. Bring the resume note up to date, so that another app could carry on from it, then tell the owner where it is and the first step on resume.

## Pick up from a note

The note may come from another app. You have its folder and the repo; you don't have its conversation, its memory or its agents.

1. **Find it.** `.resume-note` at the root of your worktree names it. Otherwise look in the notes folder AGENTS.md names, for the `RESUME-*.md` updated last whose Status isn't finished. With several open, list them with their dates and ask which. With none, rebuild the state from git and GitHub (step 3), show Owen what you found, and write a note before you change anything.
2. Read the note and every file it names.
3. **Rebuild the state** from git and GitHub, not memory: `git fetch`, `git worktree list`, each branch's log and status, open PRs and their CI. Where they disagree with the note, they are right about what happened and the note is right about what was decided. Say what differed.
4. **Check who else is there.** Agents in the note's In flight table belong to the session that launched them. When a row's worktree or report file changed in the last half hour, someone may still be working: leave that worktree alone and ask. Otherwise treat its agent as stopped and start a fresh one there from the brief. Never run `scripts/agent-setup.sh` in a worktree that holds work.
5. **Approvals don't carry over by themselves.** Act on one only when a row in the note's Approvals table names that action and hasn't ended. Merging, deploying, submitting, sending, spending and changing the owner's data need such a row or his word in this session. Sleep mode ended with the session it was given in.
6. Take the note's decisions as settled; treat its "done" claims as claims until you check them on the real artifact.
7. Point `.resume-note` at the note, set its Updated line, and resume at its next step. Redo nothing that finished.
