# Agent Note: UI composition reduction program

Status: active
Date: 2026-12-11

## Problem

The client UI grew by accumulation. `ui-layout` composes brand, title, navigation, page body, dialogs, the right panel and the mobile shell in one setup function, so every new region widens that function instead of adding a seat. Conversation records, tool records, picks, forms, disclosures, trees and Markdown each carry their own copy of the same behavior. The visual language lives inside feature CSS rather than in a shared contract.

The result is not one bug. It is a composition model that makes every later change larger than the one before it, and a client source that carries more duplicated behavior than it needs.

## Decision

This note fixes the program. It is the authority for scope, constraints, sequence, and acceptance. A later turn may not quietly narrow or widen it.

### Goal

Remove the redundancy, not hit a quota. The direction is that the client loses the redundancy that actually exists, and that the composition model becomes smaller and more explicit than the one it replaces. Reduction and architecture move together: deleting code in a way that makes composition worse is out of scope, and restructuring code without ever deleting anything is out of scope.

Measured on 2026-12-12 at main `f8efbd44`, client browser source is 676.8 KB. Consolidating the duplicate behavior that stages 4-8 reach can realistically remove 24-49 KB, landing at 628-653 KB. The remaining 53-78 KB needed to reach 575 KB can only come from deleting peripheral capabilities (plugins, subagents, terminal and git-diff are about 52.5 KB together; file-preview and context about 55.3 KB) or from a 50-80 KB rewrite, and both are excluded by the no-feature-deletion constraint.

The number exists to keep the work honest and to stop the program from drifting into a rewrite. It is not a budget to be metered stage by stage: guessing each stage's byte count in advance is itself a source of unnecessary complexity, and a stage whose real reduction differs from the guess is normal, not a miss to be accounted for. What is not normal is a stage that adds more than it deletes and calls the addition architecture.

### Composition model adopted

The target model is the one DSH already proves out, adapted to what mini-harness actually consumes:

Mechanisms are adopted per real consumer; a mechanism with no consumer today is not built.

- **Component Factory** replaces per-region registration helpers. One factory declaration produces the registered component, its props type, and its outlet. _Rejected on inspection_: `bind` also serves child components that are never registered, so a combined call would add a second registration path instead of replacing one, and the only factory-shaped glue in the client already lives in the tool presentation service. That stage became a smaller ownership fix instead.
- **Chain hooks** apply only where a takeover already exists; today that is the approval panel replacing `conversation.composer-view`, handled in stage 3. No general chain mechanism is built ahead of a consumer.
- **HOC wrappers** are not adopted. `bindView` already applies injection, locale and lifecycle to every registered view, and the client has no `withX` wrapper, so a second wrapping layer would duplicate it.
- **Keyed and list seats** replace dedicated single-purpose outlets where the same shape already exists.
- **Scope providers** for `session` and `session-maybe` are not adopted. Identity is already readable from `miniSessions.current` and `miniSelection`, and a provider plus a hook would be a third channel for two fields.

A mechanism from that list is adopted only where it deletes more than it adds. Adopting it with no consumer is not architecture improvement, it is a second unused abstraction. Each remaining mechanism is judged against the code its stage reaches, not in advance.

The user has withdrawn the earlier requirement that the client pre-build 100% of DSH's extension locations. Extension capability comes from the completeness of the mechanism, not from the number of preset locations: a third party may add any main panel, declare its own child slots and define its own factory, and the program does not pre-build empty hosts for capabilities mini-harness does not have. This replaces the earlier preset-location requirement. Equivalence is measured against the positions that have a consumer today, not against another framework's location list.

### Constraints

- No feature is deleted. Page selection, header title, dialogs, right panel, and mobile shell all survive as capabilities.
- No file is moved between packages to make a package look better.
- No formatting compression, minification, comment stripping, or generated-code substitution counts as reduction.
- No new CI job or matrix entry. Existing checks are used as the gates.
- No backward compatibility: replaced interfaces are removed, all callers updated, no alias and no dual path.
- No restart of the earlier attempt on its old branch. This program starts from current `main`.
- Every stage deletes more than it adds, and leaves the composition model simpler or more explicit than before it. A stage that has to add first is legitimate only when it names the deletion it enables and that deletion lands in a later stage of the same program.
- Test coverage may not shrink except where the code it covered is gone.

### Measurement

One number is reported per stage for trend, not as a gate: client browser source bytes, measured with `node .agents/skills/mini-harness-team/scripts/client-source.mjs`. The script exists so nobody argues about the trend with different arithmetic, not so a stage can be failed on a two-kilobyte difference. Production lines from `complexity.mjs` are available when a stage needs to show that a change deleted code rather than moving it between packages.

A stage description records what disappeared, in names rather than kilobytes. If the byte trend goes up over two stages while no deletion is named, that is the signal to stop, not a per-stage overrun.

## Sequence

Each stage is a pull request against `main`, with its own gate. CI runs on the stage pull request, and a stage starts from the `main` the previous stage left. The program keeps no long-lived integration branch; only a change too large to land in stages would need a transition branch.

Each stage gate requires: the focused checks green, a one-paragraph statement of what got simpler and what disappeared, and architect review. A gate that fails blocks the next stage rather than being carried.

| PR  | Branch                         | Content                                          | What disappears                                                                                                                                        |
| --- | ------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `refactor/ui-01-records`       | tool record registration; record key owned once  | per-plugin record key composition; the renderer-then-register two-step                                                                                 |
| 2   | `refactor/ui-02-main`          | keyed `main` seat; `header.title`; lifecycle fix | the split `app.body` / `page.body` seats; the single-consumer `miniHeader` service                                                                     |
| 3   | `refactor/ui-03-approval`      | approval renders inside the composer it blocks   | the composer-view takeover, its `priority: 1` key and the pending remove/re-register dance                                                             |
| 4   | `refactor/ui-04-primitives`    | absorb holdouts into existing primitives         | the second form contract; own pickers, copy buttons, disclosure CSS                                                                                    |
| 5   | `refactor/ui-05-history`       | history records; code block as a wrapper         | record branches duplicated between row kinds; Markdown copy code                                                                                       |
| 6   | `refactor/ui-06-composer-nav`  | composer, navigation, identity                   | conversation identity props (`sessionId`, `leafId`, `visit`) read from the existing session and selection services; duplicated composer and nav wiring |
| 7   | `refactor/ui-07-sidebar-files` | sidebar, settings, files, icons                  | sidebar seat boilerplate; duplicate file icons; settings section scaffolding                                                                           |
| 8   | `refactor/ui-08-visual-gates`  | CSS consolidation; visual gates; acceptance      | feature CSS that repeats the shared sheets                                                                                                             |

The end number is a direction, and the honest figure is measured when the program lands. The expected landing range is 628-653 KB with no feature removed; if the program lands above it, that is reported as the outcome, not papered over with an extra deletion or by moving CSS between stages.

PR 4 is an absorption stage, not a construction stage: the pickers, form, select field and copy button already exist on `main` with consumers. A census rejected the merges that would grow the client (a picker covering all four callers, a disclosure component, a field component, merging the immediate-save select into the drafted form, a dialog primitive for two renames). Those rejections are recorded so they are not re-proposed: a shared surface with one prop per caller is not a reduction.

Each stage pull request carries its own delta and acceptance evidence; it does not restate the history of the stages before it.

## Approval gates

- Starting PR 1 needs the user's approval of this note.
- Each subsequent PR needs its predecessor's gate to have passed.
- The last stage pull request needs the architect's stage review and the tester's acceptance report.
- The user approves this note and the program, not each stage pull request.
- If a stage cannot delete more than it adds without removing a capability, work stops and reports; it does not remove the capability.

## Stop rule

The program stops and reports to the user when any of these hold:

- Two consecutive stages add more than they delete and a reviewer cannot name what got simpler.
- A stage needs to remove a capability to make progress.
- A stage's architecture delta is a move rather than a simplification.
- `main` moves the composition model faster than the stages land, so each stage rebases against a model that is still moving.

## Alternatives considered

- **Delete the page subsystem and the header contract.** The largest single reduction available, but it removes page selection, which the user kept in scope. It is a feature decision, not a refactor.
- **Per-package byte targets.** They reward moving a file across a package boundary, which is the exact accounting trick this program forbids.
- **One large pull request.** No stage gate, so a wrong architecture direction is discovered only after everything is written against it.
- **Several parallel branches with independent merges.** The stages share the composition model; parallel merges would make every stage rebase against a model that is still moving.
- **Adopt every DSH mechanism.** Chain keys, HOC, scopes and Factory are proven in DSH, but this repository has no consumer for several of them. Adding them unused would grow the client, not reduce it.
- **Extract the right panel into its own package.** It is 512 lines of geometry over a generic owner key; moving it changes no dependency and the frame still hosts it.
- **Session scope providers.** Identity is already readable from `miniSessions.current` and `miniSelection`; a provider plus a hook would be a third channel for two fields.
- **Reach fifteen percent by deleting a capability set.** The outer panels or the two large feature packages would supply the missing 53-78 KB, but this program forbids deleting user-visible capabilities, so the target moved rather than the scope.

## Consequences

- The program is bounded by stages, so a wrong direction costs one stage rather than the whole budget.
- The composition model resists the next feature instead of absorbing it: new regions register, they do not widen `ui-layout`.
- The trend is visible without pretending to predict it: the reduction is measured when work lands, and a program that ends above the intended number says so.
