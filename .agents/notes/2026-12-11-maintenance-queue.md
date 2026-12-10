# Agent Note: Maintenance queue

Status: active
Date: 2026-12-11

## Queue

1. Create the default workspace under the application home (`fix/default-workspace`).
2. Raise test and CI throughput.
3. Remove the `harnessToolProtocol` service.

One change per branch and pull request. Throughput comes first because every later change pays its gates, and because the removal is easier to verify on a tree whose suites already run fast. The overlap is small: the removal deletes one test file's protocol fixtures and nothing the throughput work would otherwise migrate.

## 2. Raise test and CI throughput

Measure before changing anything: per-file wall time for the Node suites, per-spec wall time for the browser suites, and the duration of each continuous-integration job. Fix what the numbers rank, in this order of suspicion:

- Browser suites run one worker while every launch already takes an isolated application home and a free port.
- Node suites cap concurrency low on Windows; the isolation of the suites decides how far that can rise.
- Every integration job repeats the same build, and the OS and Node matrix repeats the same suites.
- Suites that need the same fixture start a fresh application instead of sharing one.
- Real waits that exist only to let time pass become mock timers.

Acceptance: each gate reports a before and after wall-clock time, no behavior loses coverage, and continuous integration stays green.

## 3. Remove `harnessToolProtocol`

`harnessToolProtocol` has no production implementation. Only a test provides one, so every execution path pays for an extension point that no user can reach.

It also asks the wrong layer to solve the problem. Conversation builds the model request and Agent loops over the response; how a model expresses and parses tool calls belongs to the LLM adapter. The repository already has three overlapping mechanisms for the same needs: `runs/prepare-request`, the LLM adapter, and the replaceable `harnessToolExecutor`.

Delete the `ToolProtocol` interface, the `harnessToolProtocol` service declaration and lookup, `AgentTurn.protocol`, the `present()` and `interpret()` branches, the `executor-response` diagnostic, and its documentation. Fold the remaining `ToolTurn` fields into Conversation's `StepContext`. Keep `invalid-tool-calls`, tool-call identity validation, `harnessToolExecutor`, the LLM adapter, and the request Transform.

Third-party tools use `harnessTools.register()` like every built-in plugin; no replacement interface is needed.

Acceptance: no reference to `harnessToolProtocol` or `ToolProtocol` remains, the agent-execution tests keep their executor-replacement coverage, `pnpm run check` stays green and production lines go down.

## Merging

A change merges when its recorded approvals are satisfied and continuous integration is green on the final commit. The director merges. The implementer does not.
