# Conversation

Conversation owns message admission, delivery, Run coordination, transcript projection and conversation queries. Sessions owns identities, ownership, branch storage, attachments and deletion. Tasks owns scheduling and cancellation. A conversation Run occupies one exclusive Task lane and uses the Task ID as its Run ID.

The `conversation-runtime` Profile entry provides `harnessConversation`. The independent `run-execution` entry provides the default `harnessRunExecution` strategy. `conversation-services` maps Conversation commands and projections to HTTP and connects the browser services. Replacing a strategy does not replace the domain or its synchronization contract.

## Message lifecycle

[`@catyugu/mini-harness/conversation`](src/index.ts) exposes admission and query operations. `send(id, input)` returns a stable Message ID after the original input, attachments and selected delivery mode have been durably accepted. Supplying the same `messageId` again is idempotent, including after delivery, cancellation or failure. `create(input)` publishes a Session and its first ordinary accepted input together through Sessions initialization; it returns the Session summary and Message ID. Repeating the creation Message ID, including after a lost response or restart, returns that same published Session. Sessions owns the deterministic initialization identity and serializes publication.

Acceptance and delivery are separate transitions. A pending input enters model context only when Conversation commits its user transcript entry. That same commit acknowledges its Message ID. The Message ID identifies the logical input; the Entry ID identifies one branch node; transformed model content is distinct from the original text and uploads. These identities are not interchangeable.

| Delivery state             | Timeline                   | Queue projection           | Model context       |
| -------------------------- | -------------------------- | -------------------------- | ------------------- |
| Pending Steer              | Original input             | Absent                     | Absent              |
| Pending Queue or Interrupt | Absent                     | Original input             | Absent              |
| Delivered input            | Committed message          | Absent                     | Transformed content |
| Failed Steer               | Original input and failure | Absent                     | Absent              |
| Failed Queue or Interrupt  | Absent                     | Original input and failure | Absent              |

Queue is a field in the Session projection, not another stored business entity. Cancelling all queued inputs preserves Steer inputs; explicitly cancelling a Message ID removes that pending delivery. Stop pauses automatic admission, cancels pending Steer inputs and cancels only the matching Run. The Task is cancelled even if persisting the Inbox changes fails; the command still reports the storage error. Pending Queue inputs remain available for a later user submission. Accepted inputs, pause changes, cancellation and delivery failures are ordinary execution records in the Session Log.

`revise(id, input)` uses the same durable admission and Message ID receipt. Its accepted input retains the requested source branch position. Delivery moves the branch and commits the replacement message together. Failed preparation leaves the selected history unchanged. A revision cannot carry unrelated pending inputs onto its replacement branch. Its target survives restart with the accepted input.

`retry(id, runId, expectedLeafId, request)` continues a delivered failed or interrupted Run on its current branch. The caller supplies the message and origin. A user retry may resume a paused Inbox. A plugin follow-up uses the same admission rules as `send` with a plugin origin referencing the settled Run in `taskId`. This requires an idle, unpaused lane without pending input, events, restrictions or requests for user action. A new user submission or Stop revokes an undelivered follow-up. Background events retain independent delivery.

Only a user can retry a failed original submission. After a failure before delivery, the same command transitions the original accepted Message ID back to pending, reusing its original input and revision target. It validates original uploads on the server and reports missing files without changing the failure. Optional model and thinking settings apply to the retry attempt while preserving the original input, Message ID, mode and revision target. A delivered Run carries these settings on its Retry Session Event; delivery records the resulting selection on the existing branch. Explicit cancellation also dismisses failed input projections; cancelled failures are no longer retryable. Failures remain visible until they are retried or explicitly dismissed. The projected Run marks available recovery with `retryable`.

## One execution boundary

The strategy receives [`RunExecutionInput`](src/execution-api.ts). It calls `advance` before its first model request and after a complete model output and tool batch. Conversation owns the decision: admit initial work, drain every pending Steer input in order, then deliver pending plugin events. Queue inputs wait for the next Run. Interrupt accepts input and cancels the current Run; its replacement starts only after cancellation cleanup settles. Agent does not interpret these application modes.

The optional preparation callback receives the original input and the selected delivery target. It returns model-visible content and effective model options, or a rejection reason. Conversation rechecks admission restrictions before committing prepared content. A scoped `conversation/input-restriction` provider rejects user admission and suspends delivery; its `conversation/input-restriction-changed` notification resumes pending work. Plugin, agent and task inputs can still be accepted while delivery is restricted.

`postEvent(id, event)` preserves the event's plugin namespace and key, emits its owned timeline record and shares the same delivery boundary with user input. A finished tool result can acknowledge event identities through Conversation-owned event acknowledgements. Acknowledged events retain their visible record without repeating model input. `hasEvent` supports recovery and deduplication.

A strategy may supply a pure `validateInput(scope, input, previous)` admission check. Conversation invokes it before accepting user input, in the actual Session or Workspace scope and with the selected branch's model baseline. The default implementation shares Model Selection and original-image capability validation with delivery. Rejected input creates no durable acceptance; plugin input can still be accepted and fail at delivery. Repeated accepted Message IDs return their existing receipt before validation. Admission performs no input transforms or resource acquisition: `runs/prepare-input` runs only at the execution boundary. Strategies that do not use models can omit this check.

The default strategy resolves Models, Model Selection, Agent and the Tool Scheduler in the Run scope. Providers can replace the `run-execution` entry or isolate `harnessRunExecution` in a resource scope. The Run binds the selected strategy through Cordis injection; unloading that provision cancels and drains the dependent work. It can commit assistant and tool cleanup output during cancellation; retained submission methods reject after the strategy settles. `bindToolExecution` binds a committed assistant call to its selected tool before invocation; its one-shot function commits the original settlement and, when supplied, runs the model-delivery transform and commits its outcome against that same execution. The original fact and its delivery remain separately queryable; transformed content is persisted as a delta.

## Session snapshot and deltas

[`SessionSnapshot`, `SessionEvent` and `applySessionEvent`](src/shared/stream.ts) define one ordered Session mirror. Each Session has a replay epoch and sequence. Accepted input, delivery, branch changes, run transitions, live records, text output and metadata share that sequence. A subscription survives terminal Runs and idle intervals. Browser disconnect never cancels execution.

The snapshot contains the selected timeline, pending queue projection, current or latest Run, live assistant text, live records and the same summary definition used by the lightweight catalog. The server projects pending Steer as first-class input nodes. A client applies the shared reducer and does not reconstruct these nodes from Queue, infer delivery from unrelated channels or merge separate Run and history baselines.

The stream resumes with an epoch and sequence. A missing or stale epoch, an unavailable replay range or a cursor ahead of the server produces a current snapshot. Clients recover a detected sequence gap from the same contract. Branch replacement also produces a snapshot. Replay is bounded by event count and bytes. The domain retains at most 32 Session replays unless active subscribers require more; eviction only removes unwatched replays, and a later read starts a new epoch. Active Run state remains owned by its Run. A committed Profile change invalidates policy-dependent timeline projection; watched Sessions receive an ordered snapshot, and other Sessions rebuild when next read. Removing the Session or disposing the domain closes its subscribers; settling a Run does not.

The public [endpoint definitions](src/shared/endpoints.ts) separate commands from reads. Session details use `/api/sessions/:id/history` and `/api/sessions/:id/events`; independent historical branch queries use `/api/sessions/:id/branch-history`. Catalog summaries and search stay lightweight. There are no separate current-Run or Queue polling endpoints. The Web adapter validates and serializes these contracts and delegates decisions to Conversation.

## Projections and catalog queries

Conversation uses the shared [Sessions projection driver](../../session/sessions/src/projection.ts). Timeline, model context, input lifecycle, event delivery and model request settings each retain their own deterministic domain reducer. The driver owns append cursors, selected branch ancestry, branch replay and cache lifetime. Tool-call arguments are indexed while projecting the branch, rather than found by rescanning history for each tool result.

Run settlement projection adapts Sessions' existing namespace index through the same driver. It selects appended or changed indexed records before reading their payloads. Repeated catalog queries therefore do not load transcript messages. A source identity is replaced when Sessions reopens the underlying history. Catalog and details use the same Run and summary definitions.

Session metadata, waiting-for-user facts, branch-specific terminal outcomes and log diagnostics are assembled here. Search also uses a domain projection. Feature data such as permissions, questions, approvals and context statistics remain with their respective plugins, which can use the same Sessions driver.

## Lifecycle and extension hooks

Run admission and settlement are execution records. On startup, the Inbox reducer uses Sessions' namespace indexes to inspect admission and transcript records without reading unrelated plugin payloads. It opens branch history only when unfinished Runs or plugin-event delivery require it. Unfinished Runs are durably marked interrupted and unpaused accepted work resumes. Normal cancellation retains the Task's `cancelled` state and records `cancellationReason: 'stop' | 'interrupt'` only when Conversation issued that explicit action. Other Task cancellations have no invented reason; process recovery uses `interrupted`. History and incremental mirrors share the same termination projection.

A failed settlement write rejects the Run result and exposes the Sessions log diagnostic; subscribers can still observe the terminal Task state. `settlements` reads recovery metadata, and `result` derives the delivered answer only for a completed Run. `assistantEntryId` identifies the last raw Assistant since the last input boundary, even on failure or truncation. Read it with `transcriptMessage(sessions.entry(id, assistantEntryId))`.

`runTask` admits independent caller-owned work in the same exclusive conversation lane and scope. Its settlement releases the lane and wakes pending conversation work. Interrupt only cancels conversation Runs. Deleting a Session drains its owned tasks before storage removal.

`conversation/input-delivered`, declared by [Input](../input/README.md), reports both the Message ID and committed Entry ID, including revisions. It also reports the source and requested/effective models. `runs/ended` reports a durable settlement. These Cordis observers run in the conversation scope and do not own delivery decisions.

The default strategy's [`@catyugu/mini-harness/conversation`](src/execution-events.ts) contract includes setup, input transformation, repeatable message projection, request preparation and recovery, retry policy, assistant presentation and tool-result transformation. Handlers return transformed values. Request preparation runs once per logical turn; recovery uses the last attempted request. `step.projectMessages` reuses the selected model's complete message projection when preparing a replacement request. The [execution reference](../../../docs/subsystems/execution.md) explains the cross-package flow.

Within a session task, `harnessConversation.records(sessionId)` binds live publication to the calling plugin activation. `summary.task` identifies the active lane task, separately from the latest Agent Run. Stop cancels that identity through `POST /api/sessions/:id/tasks/:taskId/cancel`; Agent Run cancellation also pauses the Inbox. A publisher presents an owned live record with its existing ID during an assistant commit, or omits the ID for a new durable display. Committed display identities replace corresponding live records. The independently enabled `tool-presentation` entry projects tool activity; plugins own the meaning and renderers of their own records. The optional feature's `tool-presentation/content` event transforms display content without changing the transcript or model context. The [Conversation frontend](src/browser/conversation/conversation.tsx) supplies the default views.

`selectBranch` requires an idle lane, no pending input and an expected selected leaf. Sessions owns independent forks, inheritance and uploads. `toolCallParent` resolves the current Run's committed assistant boundary for a particular tool call, allowing a fork to exclude the whole batch. Model context completes missing tool results without changing stored history or re-executing unknown effects.

## Verification

[Strategy tests](tests/agent-execution.test.ts) exercise complete tool batches, greedy Steer delivery, event ordering, transformed content, cancellation and alternate strategies. [Run integration tests](../../../test/system/runs.test.ts) cover admission, Session replay, restart, write faults and branch ownership. [Session Log tests](../../session/sessions/tests/log.test.ts) cover append-only reduction, branch replay and indexed projections. See also the [Session Log format](../../../docs/session-log.md).
