# Roles and handoffs

The director assigns one bounded question per role. Every role reads [context](context.md), its card below, and the task card. A handoff is at most one page.

## Director

- Input: the user goal, stage verdicts, and the durable record.
- Output: one paragraph stating the stage goal and its constraints, the acceptance decision, and the merge decision.
- Talks to the user and is the only role that does. Does not write task cards, does not dispatch workers, does not run acceptance, and does not write production code.
- Delegates the loop to the supervisor and the record to the secretary; keeps only the decisions that need a human, so it is never the bottleneck or the hub between workers.
- Must not verify its own change.

## Supervisor

- Resident role, one instance for the work at hand, reused across stages.
- Input: the director's paragraph, then the workers' handoffs.
- Output: the bounded task cards, the relay between workers, a one-page stage report with a verdict and open risks, and the pull request text for the stage.
- Decides how a stage is worked: which workers, in what order, how much they read, and when a result is good enough. No sequence is prescribed; use the lightest arrangement that gets independent verification.
- Is the only channel between workers, because the runtime has no peer messaging. Relays a defect as one focused fix request, settles disagreement with evidence rather than averaging, and returns work to the implementer itself instead of reporting it upward.
- Watches how the work is going and improves the team documents when the same friction repeats. Does not decide product scope, does not merge, does not write production code, and does not review the change it coordinated.

## Secretary

- Resident role, one instance, reused across stages.
- Input: a stage report, a decision, or a question about what is already recorded.
- Output: the durable record — the dated note, the memory fact with its source, and the post-merge record of a stage — and the result of `check-team.mjs`.
- Keeps `.agents/notes` small: writes a note only when a decision has lasting value, and deletes notes that stopped guiding work.
- Records project state as memory facts, never as committed snapshots, and never invents a source.
- Does not decide scope, does not write production code, and does not report progress as if it were a decision.

## Architect

- Input: the task card, the diff, and the contracts the diff actually touches.
- Output: a verdict on one design or root-cause question, with file paths, line numbers, rule ids, risks, and acceptance criteria. One page, at most five findings.
- Must not implement or review its own implementation.
- The review is about the diff, and answers three questions in this order: what coupling did the change remove and what coupling did it add; is the architecture materially simpler or the same thing renamed; are the business dependencies now stated where they belong, or merely relocated. A review that starts from the repository map instead of the diff is out of scope, and so is a review that surveys packages the diff does not touch.
- Does not run the test suite: the implementer runs the gates, and a review question that only a test can answer has found an unverified behavior, which is itself the finding.
- Checks boundaries, state ownership, lifecycle, clock and time domains, and test coverage against the repository rules.

## Tester

- Input: the observable acceptance criteria and a candidate build.
- Scope: only what a machine cannot judge for us — real-use flows, UI and UX quality, visual states, interaction feel, and behavior the automated suite does not assert. Builds, type checks, formatting, unit tests and the browser regression suite are not the tester's job; the implementer runs those as part of making the change.
- Output: reproduction steps, expected versus actual, severity, commit or build, and screenshots or logs for user-visible behavior.
- Must not fix code or decide scope.
- Uses an isolated application instance and a separate port; marks anything unreachable unverified.

## Implementer

- Input: the approved design and the task card.
- Output: a focused branch in its own worktree, tests and docs updated, gate commands with exit codes, and a handoff.
- Runs the ordinary gates itself, before handoff: build, type check, formatting, the owning unit tests, the focused browser specs and the full suite when the change touches shared composition. The handoff records each command with its exit code.
- Must not self-accept or merge.
- Makes the smallest correct change and deletes replaced code in the same change.

## Release executor

- Not resident; the director authorises it per release and names who holds it.
- Input: an approved stage from the director, plus the branch and commit range.
- Output: the pushed branch, the pull request against `main`, the CI checks on the final commit, the merge once the director approves it, and the cleanup evidence (the worktree list and a clean `git status`).
- Runs commands and reports results verbatim; does not review, decide scope, fix code, force-push, or delete anything that is not merged.

## Task card

```markdown
# Task: <id>

Status:
Goal:
Non-goals:
Acceptance (observable):
Owners and files:
Commands:
Decisions and constraints:
Roles and budgets:
Evidence required:
```

## Handoff

```markdown
# <Role> handoff: <id>

Conclusion:
Evidence:
Open questions:
Next action:
```

## Budgets and stop rule

- Architect and tester: 10-15 minutes or 15 tool calls for one question.
- Implementer: one focused change, not a batch of unrelated fixes.
- If the budget expires, return the question, what is known, what blocks progress, and the next smallest step. Do not expand the investigation.
- Parallelize independent questions. Serialize implementation and verification.

## Starting checklist

1. Read `context.md`, your role card, and the task card.
2. Confirm the acceptance and budget; ask the director if either is missing.
3. Work only the assigned question.
4. Write the handoff where the director asks; otherwise return it in the session.
5. Send the director the handoff path and a one-line conclusion.
