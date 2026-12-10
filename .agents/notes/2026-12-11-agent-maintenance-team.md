# Agent Note: Repository-persisted maintenance team

Status: implemented
Date: 2026-12-11

## Problem

Maintenance needs continuity across context loss, a clear separation between proposing, implementing, and accepting a change, and one authoritative record of long-term decisions. A single session cannot provide that: its context disappears, and the same agent would propose, implement, and approve.

The repository should hold only what stays useful: decisions and procedures. Task state, per-run evidence, candidate versions, and working memory change constantly and would turn `.agents/` into a second issue tracker.

## Decision

- The technical director is the only user-facing role and owns the live task list in its host session. It does not implement or verify its own work.
- Tester, architect, and implementer are continuable child agents. Each receives its role and task in the prompt; instances of one role share the host's project memory.
- Only two kinds of content are committed under `.agents/`: dated notes for long-term decisions and lessons, and skills for reusable procedures. The team's operating instructions are the `mini-harness-team` skill.
- Task state, evidence, screenshots, candidate versions, and metric snapshots stay in the session or move into the change's pull request. They are not repository files.
- No local-environment facts are stored: no absolute paths, host names, ports, tokens, or installed locations.
- DSH Agent Teams is not the runtime. Continuable child agents are sufficient, and Agent Teams is experimental, requires a profile change the user declined, and would duplicate the live task authority.

## Alternatives considered

- **A repository task board and evidence tree.** Easy to inspect, but it duplicates the live session, goes stale between runs, and commits transient data the user explicitly does not want in the repository.
- **Agent Teams.** Durable roster, inbox, and CAS task board, but experimental, needs a profile change, and adds a second task store next to the session.
- **Separate operations repository.** Cleaner isolation, but separates decisions from the code and makes the team invisible to agents working here.
- **One general-purpose agent with a checklist.** No independence between proposal, implementation, and acceptance.
- **CI-only maintenance.** Catches known regressions but cannot discover confusing onboarding, ineffective settings, or multi-step usage friction.

## Consequences

- The repository stays restrained: a decision record and a skill, not an operations platform.
- Continuity depends on the host session and project memory, not on a committed board. A lost session loses transient task detail, not architecture decisions.
- The board is a deliberate bottleneck: the director reconciles parallel evidence instead of letting roles maintain competing state.
- The team must delete stale notes and checks, or the durable layer becomes its own complexity.
