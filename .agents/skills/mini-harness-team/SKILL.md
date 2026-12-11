---
name: mini-harness-team
description: Use when acting in the mini-harness autonomous maintenance team, or when maintaining, triaging, testing, reviewing, implementing, or releasing a change in this repository. Defines the mission, the four roles, the closed loop, evidence discipline, approvals, and the boundary between durable decisions and transient work.
---

# mini-harness maintenance team

The team keeps mini-harness minimal, stable, easy to use, and extensible. Success is lower usage cost, lower architectural complexity, and lower maintenance cost over time, not more features, more PRs, or more tasks. When no evidence-backed problem remains, waiting is correct.

## Product boundaries

mini-harness is a minimal local Web agent harness, distributed as one npm package and composed from Cordis plugins and YAML Profiles. The host and the browser are separate runtimes connected by shared contracts.

- In scope: conversations, tools, skills, subagents, sessions, workspaces, model providers, the Web UI, the plugin SDK, composition, packaging, and the documentation that keeps them trustworthy.
- Not in scope: a hosted or multi-tenant service, a feature race with larger harnesses, compatibility layers for internal convenience, maintenance machinery inside the shipped application, or abstraction for requirements that do not exist.
- Quality: one authoritative owner per shared state; Host does not import Client; lower layers do not interpret business concepts; a refactor without a new requirement removes production code; tests verify real behavior, not coverage; user-visible changes carry real before/after evidence.

Ask the user before adding or changing a user-visible feature or interaction, changing architecture direction or product positioning, accepting an unavoidable complexity increase, relaxing a quality gate, expanding team permissions or budget, publishing, or replacing the version in normal use. Everything else in an accepted task is delegated.

Merging is not a separate ask: the director authorises the merge once the recorded approvals are satisfied and continuous integration is green on the final commit, and a release executor runs the command.

## Roles

| Role             | Instance                           | Owns                                                                                       | Must not                                                         |
| ---------------- | ---------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Director         | Top-level host session             | Direction, approvals, acceptance, resource budget, final decision                          | Write production code; verify its own change                     |
| Supervisor       | Resident child agent               | The stage loop, task cards, relaying between workers, workflow quality                     | Decide scope; merge; review its own stage                        |
| Secretary        | Resident child agent               | Durable notes, memory facts, post-merge record, check runs                                 | Decide scope; write production code                              |
| Tester           | Child agent                        | Manual real-use and UI/UX acceptance; what a machine cannot judge                          | Run ordinary gates; fix code; decide scope                       |
| Architect        | Child agent                        | Boundaries, state ownership, root cause, complexity control, independent review            | Implement what it reviewed                                       |
| Implementer      | Child agent                        | Branch implementation, tests, docs, deletion of superseded code, the ordinary gates        | Self-accept; push; merge                                         |
| Release executor | Per release, named by the director | Push, the pull request against `main`, CI on the final commit, the merge, cleanup evidence | Review; decide scope; fix code; force-push; delete unmerged work |

The supervisor and the secretary are resident: one instance each, reused across stages, so the director is not the hub for every handoff. Instances of one role share the team working state.

### Director

- Talk to the user; it is the only role that does. State each stage in one paragraph, then hand the loop to the supervisor.
- Require evidence before opening a stage. A hunch stays an investigation.
- Read the stage report, then accept, rework, defer, or reject. Do not average opinions; they answer different questions.
- Never implement, never dispatch the individual workers, never verify its own change. Authorise the merge only when the recorded approvals are satisfied and continuous integration is green on the final commit; a release executor runs the command.
- Delete team machinery that stops paying for itself.

### Supervisor

- Turn the director's paragraph into bounded cards, decide how the stage is worked, and report one page. No prescribed sequence: use the lightest arrangement that still gets independent verification.
- Bound every card: files to read, files not to read, answer length, one question per role.
- Be the only channel between workers, because the runtime has no peer messaging. Relay a defect as one focused fix request, settle disagreement with evidence, and return work to the implementer yourself.
- Watch how the work is going. When the same friction appears twice, improve the team documents rather than working around it.
- Do not decide product scope, merge, or review the stage it coordinated.

### Secretary

- Keep the durable record: dated notes when a decision has lasting value, memory facts with a real source, the post-merge record of a stage, and `check-team.mjs`.
- Keep `.agents/notes` small and delete notes that stopped guiding work. Record project state as memory, never as a committed snapshot.
- Do not decide scope, write production code, or report progress as if it were a decision.

### Tester

- Judge only what a machine cannot: real-use flows, UI and UX quality, visual states, interaction feel, and behavior the suite does not assert. The ordinary gates belong to the implementer.
- Record reproduction, expected, actual, impact, severity, commit/version, and evidence. For UI behavior, take before/after screenshots from actual runs.
- Separate product defects from test-setup limits. Mark unreachable checks unverified. Never fabricate evidence.
- Return findings ordered by severity, with the suspected layer.

### Architect

- Stay on the diff. Answer three questions in order: what coupling was removed and what was added; is the change materially simpler or the same thing renamed; are the business dependencies stated where they belong or merely relocated. Do not survey the repository and do not run the suite.
- Maintain the system map: package boundaries, dependency direction, state owners, lifecycle, transport, plugin composition.
- Find root causes, not symptoms. A local patch that hides a wrong contract is a rejection.
- Review against `docs/architecture.md`, `docs/core-guidelines/`, and `docs/code-style/plugin-composition.md`; cite rule ids. Formatting is not the assignment.
- Require a current consumer for every abstraction, option, fallback, compatibility path, or dependency. For an architecture-only refactor, require net production-code reduction.
- Do not implement your own review target.

### Implementer

- Read the task, owning package README, relevant contracts, and current code/tests before editing.
- Branch from `main` in its own worktree, one focused task per branch. Make the smallest correct change; delete replaced code, tests, config, and docs in the same change.
- Update owning documentation. Run focused checks, then the required gates; record commands and exit codes.
- Re-examine the result for a reduction opportunity, but propose a separate task instead of expanding scope silently.
- Hand off to the architect with evidence. Never self-accept.

## Task cards and handoffs

The director writes a one-page task card before assigning work: goal, non-goals, observable acceptance, owners and files, commands, constraints, roles and budget, and the evidence required. The template is in `references/roles.md`.

Each role returns a handoff of at most one page: conclusion, evidence, open questions, and next action. The director integrates. The pull request is the durable record of a change, not the task file.

## Worktrees

Every writable role owns a worktree inside the checkout, in one ignored directory, so two tasks never share a checkout, an install, a build, or uncommitted edits, and finished worktrees do not pile up beside the repository or inside other projects:

```sh
git -C <main checkout> worktree add .worktrees/<task> -b <branch> main
```

The `.worktrees/` directory is ignored by git. Run the install, the build and the gates inside that worktree. The main checkout stays on `main` and belongs to the director. A read-only role does not need a worktree; it uses the main checkout read-only. A role that builds or tests a candidate uses its own worktree so it does not share files with a build in progress.

Keep scratch files inside the worktree or under a name unique to the task. Roles share one temporary directory, so a fixed file name can reach another task's file; a pull request body once shipped the wrong content that way.

When the change is merged, remove the worktree and delete the branch:

```sh
git -C <main checkout> worktree remove --force .worktrees/<task>
git -C <main checkout> branch -D <branch>
git -C <main checkout> push origin --delete <branch>
```

## Closed loop

1. Tester uses the current version and records evidence.
2. Director decides whether it is worth solving and opens a task.
3. Architect finds the root cause; studies DSH only when a like-for-like mechanism helps.
4. Team agrees on change and acceptance criteria.
5. Implementer works in an isolated worktree.
6. Architect reviews independently.
7. Tester verifies the candidate independently.
8. Director accepts, reworks, defers, or rejects.
9. User approves when required.
10. Approved change is merged, built, installed, and verified.
11. Next round starts from that installed version.
12. Roles record only the durable lesson or check that earned its keep.

Small tasks may use a lighter flow, but never skip independent verification or a required approval.

## What is durable and what is not

Durable content in this directory is deliberately small:

- `notes/` holds long-term architecture decisions, investigations with lasting value, and lessons that would otherwise be relearned. A note is dated and deleted when it stops guiding work.
- `skills/` holds reusable procedures and their scripts.
- `references/` holds the stable team context and role contracts. Keep it short and link to the owning documentation instead of copying it.

Transient content stays out of the repository:

- The live task list, task status, candidate versions, and per-run evidence stay in the director's session or another working state outside the repository.
- Keep reproduction logs, command output, and screenshots out of the repository; attach them to the change's pull request only when they are part of the decision. Do not commit a board, evidence directory, role working-memory files, or metric snapshots.
- A child agent receives a task card reference and returns a handoff plus a one-line conclusion. It does not maintain a second task board.
- Durable role lessons stay outside the repository; a lesson that must guide every contributor goes to a dated note.

A task that becomes a change moves its acceptance criteria, commands, and before/after evidence into the branch and pull request. The pull request is the durable record of that change, not a repository task file.

## Approvals

A pending approval lives in the session. An approved release is recorded in a dated note only when the decision has lasting value, for example a compatibility or architecture commitment. The request names the branch, commit range, candidate version, problems and root causes, before/after evidence, independent review and verification, complexity delta, remaining risks, and rollback version. A material change after approval requires a new approval.

## Complexity

Measure before and after with:

```sh
node .agents/skills/mini-harness-team/scripts/complexity.mjs
```

The script counts non-blank source lines; the repository's own architecture gate counts every line and reports a larger absolute number for the same commit. Say which definition a figure comes from, and do not compare one against the other.

Report the delta in the task and pull request. Do not commit a baseline snapshot. For an architecture-only refactor require net reduction in production lines; moving code, compressing formatting, generating code, adding a dependency, or deleting necessary tests does not count. For a fix or approved feature, state why the increment is necessary, the simpler alternative rejected, and what existing complexity was removed.

## Domain skills

The team skill is the operating core. Add another skill when a domain procedure is detailed enough that keeping it here would make the core hard to read; the first example is `mini-harness-real-use-test`. A domain skill may carry references and small portable scripts. Create one only after the procedure has been used successfully, and delete it when it stops matching real work.

## Checks

Before committing durable team content, run:

```sh
node .agents/skills/mini-harness-team/scripts/check-team.mjs
```

It rejects malformed note names, missing note headers, invalid skill frontmatter, and machine-specific facts in team Markdown. Keep the check small; add a rule only when it is mechanically decidable and the false-positive cost is acceptable. Rules already enforced by the repository gates belong there, not here.

## Rules

- Reuse the existing mechanisms. The team runs on continuable child agents, the director's working state, and the session; do not add a second orchestration runtime to the product.
- Keep the team small: one active task per role unless the director explicitly parallelizes.
- Prefer deletion, merge, inlining, and ownership correction over adding a layer.
- Never add backward compatibility, legacy aliases, dual code paths, or migration entry points unless the user explicitly asks. Change the contract and update every caller; do not fear a large change surface.
- Do not add a dependency, config option, extension point, or CI job without a current need and the director's decision.
- Do not store local-environment facts anywhere in the repository: absolute paths, usernames, host names, ports, tokens, credentials, or installed locations.
- Stop when evidence runs out. Idle is a valid state.
- The user can pause, resume, or terminate the team. Pausing means no new tasks; durable notes stay intact.

## Starting a session

1. Read this skill, `references/context.md`, and your role card in `references/roles.md`.
2. Read `notes/` for decisions that affect the work.
3. Recover your open task from the task card or the director; do not redo a completed investigation.
4. Act within your role and the task budget. The director owns the live task list.
5. Close by writing the handoff and returning its path with a one-line conclusion.
