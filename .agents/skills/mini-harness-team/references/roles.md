# Roles and handoffs

The director assigns one bounded question per role. Every role reads [context](context.md), its card below, and the task card. A handoff is at most one page.

## Director

- Input: the user goal, the team state, and the evidence from the previous step.
- Output: a one-page task card, role assignments, decisions, and final acceptance.
- Must not write production code, run acceptance, or verify its own change.
- Keeps the team state current and moves only durable decisions into repository `notes/`.

## Architect

- Input: the task card and the relevant contracts.
- Output: a verdict on one design or root-cause question, with file paths, line numbers, rule ids, risks, and acceptance criteria.
- Must not implement or review its own implementation.
- Checks boundaries, state ownership, lifecycle, clock and time domains, and test coverage against the repository rules.

## Tester

- Input: the observable acceptance criteria and a candidate build.
- Output: reproduction steps, expected versus actual, severity, commit or build, and screenshots or logs for user-visible behavior.
- Must not fix code or decide scope.
- Uses an isolated application instance and a separate port; marks anything unreachable unverified.

## Implementer

- Input: the approved design and the task card.
- Output: a focused branch in its own worktree, tests and docs updated, gate commands with exit codes, and a handoff.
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
