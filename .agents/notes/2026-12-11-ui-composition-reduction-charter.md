# Agent Note: UI composition reduction program

Status: active
Date: 2026-12-11

## Problem

The client UI grew by accumulation. `ui-layout` composes brand, title, navigation, page body, dialogs, the right panel and the mobile shell in one setup function, so every new region widens that function instead of adding a seat. Conversation records, tool records, picks, forms, disclosures, trees and Markdown each carry their own copy of the same behavior. The visual language lives inside feature CSS rather than in a shared contract.

The result is not one bug. It is a composition model that makes every later change larger than the one before it, and a client source that is roughly fifteen percent larger than the same behavior needs.

## Decision

This note fixes the program. It is the authority for scope, constraints, sequence, and acceptance. A later turn may not quietly narrow or widen it.

### Goal

Reduce client browser source by at least 101.2 KB, from a 674.3 KB baseline to 573.2 KB or less, while making the composition model smaller and more explicit than the one it replaces. Reduction and architecture must move together: a change that only deletes code in a way that makes composition worse is out of scope, and a change that only restructures code without deleting any is out of scope.

### Composition model adopted

The target model is the one DSH already proves out, adapted to what mini-harness actually consumes:

- **Component Factory** replaces per-region registration helpers. One factory declaration produces the registered component, its props type, and its outlet.
- **Chain hooks** replace hardcoded takeovers and wrapper ordering, so a later registration does not require editing the earlier one.
- **HOC wrappers** carry cross-cutting presentation instead of repeating it per view.
- **Keyed and list seats** replace dedicated single-purpose outlets where the same shape already exists.
- **Scope providers** for `session` and `session-maybe` replace prop drilling of conversation identity.

A mechanism from that list is adopted only where a real caller exists in this repository. Adopting it with no consumer is not architecture improvement, it is a second unused abstraction.

### Constraints

- No feature is deleted to reach the number. Page selection, header title, dialogs, right panel, and mobile shell all survive as capabilities.
- No file is moved between packages to make a per-package number look better.
- No formatting compression, minification, comment stripping, or generated-code substitution counts toward the target.
- No new CI job or matrix entry. Existing checks are used as the gates.
- No backward compatibility: replaced interfaces are removed, all callers updated, no alias and no dual path.
- No restart of the earlier attempt on its old branch. This program starts from current `main`.
- Every PR must be net-negative in production lines and must leave the composition model strictly simpler or more explicit than before it.
- The measured target is a target, not a claimed achievement. A PR that misses its planned reduction is reported as a miss, not absorbed into the total.
- Test coverage may not shrink except where the code it covered is gone.

### Measurement

Two numbers are tracked per PR, both before and after, in the PR description:

- **Client source bytes**: TypeScript, TSX and CSS under the client packages' browser sources, excluding tests, vendored files, and type declarations. This is the number the 101.2 KB target uses.
- **Production lines**: non-blank production lines over every package's source, reported by `complexity.mjs` (baseline 418 files, 34,752 lines). This is the number that shows whether a change actually deleted code or only moved it, because it does not change when a file crosses a package boundary. It is a different scope from the client byte metric (201 files), so the two never match and are not supposed to.

A PR whose byte delta is negative but whose line delta is positive is treated as a regression and must be explained or reworked.

## Sequence

One integration branch, `refactor/ui-composition`, cut from `main`. Work reaches `main` through a single final integration pull request after the last stage gate passes. Intra-branch stages are pull requests against the integration branch, each with its own gate.

Each stage gate requires: the focused checks green, the before and after measurement recorded, the architecture delta stated in one paragraph, and architect review. A stage that fails its gate blocks the next stage rather than being carried.

| PR  | Branch                         | Stage  | Content                                          | Planned bytes |
| --- | ------------------------------ | ------ | ------------------------------------------------ | ------------- |
| 1   | `refactor/ui-01-factory`       | 0, 1a  | Component Factory; tool records onto it          | -3 KB         |
| 2   | `refactor/ui-02-main`          | 2      | keyed `main` seat; `header.title`; lifecycle fix | -5 KB         |
| 3   | `refactor/ui-03-chain`         | 1b     | chain takeover for composer                      | -2 KB         |
| 4   | `refactor/ui-04-primitives`    | 3a     | listbox, disclosure, field primitives            | -6 KB         |
| 5   | `refactor/ui-05-history`       | 4a, 1c | history records; HOC code block                  | -24 KB        |
| 6   | `refactor/ui-06-composer-nav`  | 4b, 1d | composer and navigation; scope providers         | -22 KB        |
| 7   | `refactor/ui-07-sidebar-files` | 5, 6   | sidebar, settings, files, icons                  | -22 KB        |
| 8   | `refactor/ui-08-visual-gates`  | 7, 8   | CSS consolidation; visual gates; acceptance      | -21 KB        |

Planned total is -105 KB against a measured -103.5 KB requirement (676.7 KB baseline, 573.2 KB target), leaving about 1.5 KB of reserve.

PR 4 was re-baselined from -11 KB to -6 KB before its first line was written. A census found that the pickers, form, select field and copy button it planned to introduce already exist with consumers on `main`; the stage is an absorption stage, and the measured duplication it can still absorb is 6.3 KB, not 11. Taking the difference out of PR 8's CSS plan would double-count the same bytes rather than delete them. The 4.7 KB gap is therefore carried by the remaining stages, which must find it as real deletion, not as a moved number.

The final integration pull request carries the whole delta, the per-PR ledger, and the acceptance evidence. It does not restate the intermediate branch history.

## Approval gates

- Starting PR 1 needs the user's approval of this note.
- Each subsequent PR needs its predecessor's gate to have passed.
- The final integration onto `main` needs the architect's stage review and the tester's acceptance report.
- The user approves the integration pull request, not each stage.
- If a stage cannot stay net-negative without deleting a feature, work stops and reports; it does not delete the feature.

## Stop rule

The program stops and reports to the user when any of these hold:

- Two consecutive stages miss their planned reduction by more than half.
- A stage requires deleting a capability to reach its number.
- A stage's architecture delta is a move rather than a simplification, and the reviewer cannot state what got simpler.
- The integration branch and `main` diverge faster than the stages complete.

## Alternatives considered

- **Delete the page subsystem and the header contract.** The largest single reduction available, but it removes page selection, which the user kept in scope. It is a feature decision, not a refactor.
- **Per-package byte targets.** They reward moving a file across a package boundary, which is the exact accounting trick this program forbids.
- **One large pull request.** No stage gate, so a wrong architecture direction is discovered only after everything is written against it.
- **Several parallel branches with independent merges.** The stages share the composition model; parallel merges would make every stage rebase against a model that is still moving.
- **Adopt every DSH mechanism.** Chain keys, HOC, scopes and Factory are proven in DSH, but this repository has no consumer for several of them. Adding them unused would grow the client, not reduce it.

## Consequences

- The program is bounded by stages, so a wrong direction costs one stage rather than the whole budget.
- The byte target is verifiable but the line count is what keeps it honest; a PR must satisfy both.
- The composition model resists the next feature instead of absorbing it: new regions register, they do not widen `ui-layout`.
- The reserve is thin. A stage that misses by more than a few KB moves the total below target, and the shortfall is reported rather than hidden by an extra deletion.
