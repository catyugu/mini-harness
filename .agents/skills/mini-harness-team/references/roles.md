# Roles and handoffs

The director assigns one bounded question per role. Every role reads [context](context.md), its card below, and the task card. A handoff is at most one page.

## Director

- Input: the user goal, the team state, and the evidence from the previous step.
- Output: a one-page task card, role assignments, decisions, and final acceptance.
- Must not write production code, run acceptance, or verify its own change.
- Keeps the team state current and moves only durable decisions into repository `notes/`.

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
