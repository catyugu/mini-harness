# Conversation Execution

Conversation Execution owns run settlement, replay, input delivery, revisions and the transcript. A Run uses a Task with an exclusive conversation lane. Its Run ID is the Task ID.

## Public API

Import [`mini-harness/conversation-execution`](src/api.ts). Inject `harnessConversationExecution` to submit input, run scoped work and observe runs.

```ts
const messageId = ctx.harnessConversationExecution.send(sessionId, {
  message: 'Summarize the open changes.',
  origin: { source: 'user' },
  mode: 'interrupt',
});
```

`send` synchronously accepts an Inbox input and returns its stable message ID. An explicit message ID makes retries idempotent within the Session, including after delivery. The Inbox limits pending user and plugin messages to sixteen. Its default mode interrupts for user input and queues programmatic input. Query the queue or Run separately. Programmatic senders supply an origin when they can identify the sender and related Task.

| Mode      | Delivery                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------- |
| Steer     | At an available model or tool boundary. A pending steering message can skip tools that have yet to start. |
| Interrupt | Request cancellation immediately and deliver in a new Run after the previous Run drains.                  |
| Queue     | Deliver in a new Run after completion.                                                                    |

`createAndStart({ ownerId, origin, title, input, initialize })` creates a Session with an opening input bound to a preallocated Run ID. Use `origin: null` for empty history or a `SessionOrigin` to inherit a committed path. The optional synchronous `initialize` callback receives the allocated `{ sessionId, runId }` and returns session-scoped plugin records. Sessions persists those records, the admission, the opening input, and original uploads before publishing membership. The returned receipt identifies that Run even if it is in the pool queue, fails before accepting input, or is cancelled by a competing Interrupt. The opening input stays out of the Inbox and belongs to that Run through shutdown and recovery.

`stop(id, runId)` persists a pause before cancelling the matching live Run. A stale Run ID leaves the current Run and Inbox untouched. Subsequent explicit user input resumes delivery. Notifications accumulate in the Session Log through a pause. `cancelQueue` discards specified pending messages. `reviseAndStart` handles an explicit branch revision, which supplies its own leaf identity.

`history` reads the selected or supplied branch. `info` and `snapshot` show a persisted initial admission as queued as soon as the Session is published. `currentRun` exposes the Task handle after launch. Use `watch` for incremental replay once the Task exists and `queue` for pending deliveries and their failures. History and Inbox reads propagate log errors.

HTTP `POST /api/sessions/:id/runs` requires `target: { leafId }` for displayed history or `target: { runId }` for a live Run. An expired target is rejected before input is admitted. Native plugin deliveries may omit the target.

`retryInput` recovers the latest failed Run's accepted transcript input or its saved opening submission. The Run projection marks this capability with `retryable`. Callers can change model options when explicitly resubmitting the recovered input.

`runTask` admits independent plugin work in the same exclusive lane and agent scope. Tasks settlement releases the lane and wakes pending inputs. Interrupt only cancels conversation Runs.

Conversation Execution saves Run admission and settlement as session-scoped records. After settlement, `info` reads the latest matching outcome on the selected branch. Attempts that take no input are scoped to the history node where they settle. If a settlement write fails, existing replay subscribers still receive the terminal Task state, the Run result rejects, and Sessions reports the write through its log diagnostics. `settlements(id)` lists terminal metadata for recovery. `result(id, runId)` also reads that Run's saved answer from its assistant message. Startup marks unfinished Runs interrupted and resumes pending input in unpaused sessions.

`runs/input-accepted` observes a committed input, including revisions. Its `inputEntryId` identifies the durable message. Strategies that select a model include it. `runs/ended` publishes the durable settlement. Both Cordis events reach observers in the conversation scope.

Conversation Execution owns visible transcript projection and revision preparation. It emits `conversation/inbox-changed` when the Session Log commits a queue operation or acknowledges delivery. A revision changes the selected branch, so replay emits a current branch snapshot when a cursor crosses a committed revision.

## Execution strategy

The `run-execution` Profile entry provides the default orchestration through [`mini-harness/conversation-execution/strategy`](src/execution-api.ts). Replace that entry or isolate `harnessRunExecution` in a resource scope to supply a different execution strategy. Conversation Execution invokes the strategy under its provider Fiber and supplies a Task context whose signal follows that lifetime. The default strategy injects Models, Model Selection, Agent and the Tool Executor inside the Run scope. It also supplies durable input and output operations. `deliver()` opens the Run with its opening input, including a revision, or the next Inbox input in Interrupt, Steer, then Queue order. At later boundaries, pass `mode: 'interrupt'` or `mode: 'steer'` to deliver only that mode. A strategy can accept prepared inputs directly or transform their model-visible content; it then submits assistant or tool messages. Conversation Execution binds submissions to the current Task. To accept a journaled tool result, pass its `executionId` and transformed `content` to `toolResult`. The journal supplies the tool identity. A failed or interrupted transformation keeps the raw execution in the journal and commits a model-visible failure. The durable branch commit drives replay for all visible messages, including tool results recovered from an unfinished execution. A strategy can submit final assistant and tool messages during cancellation cleanup. Once its execution settles, its retained submission and replay operations reject further calls. The last assistant message it committed supplies the answer. The strategy submission API assigns input and answer identities. Log notifications drive presentation views, which can recover through a fresh snapshot.

The `model-selection` Profile entry provides `harnessModelSelection` for input acceptance. The policy receives the requested options, previous effective selection. It returns the effective model identity and thinking level. The default policy prefers an explicit model, then the current branch model, then the application preference. The strategy records the effective selection and remembers explicit user selections.

## Default Agent strategy hooks

[`mini-harness/conversation-execution/events`](src/execution-events.ts) declares the hooks used by the default strategy:

| Hook                    | Purpose                                                                       |
| ----------------------- | ----------------------------------------------------------------------------- |
| `runs/setup`            | Register scoped capabilities before execution.                                |
| `runs/agent-event`      | Observe native events and contribute assistant record presentations.          |
| `runs/prepare-input`    | Transform prepared user content before acceptance.                            |
| `runs/project-messages` | Repeatable model-visible message projection.                                  |
| `runs/prepare-request`  | Prepare the final request once per turn.                                      |
| `runs/recover-request`  | Repair the last attempted request; the first handler to accept recovery wins. |
| `runs/model-retry`      | Return the retry delay in milliseconds before output has streamed.            |
| `runs/tool-result`      | Transform accepted tool content after raw execution is persisted.             |

Conversation Execution dispatches `runs/setup` for the scoped run. The other hooks extend the default Agent strategy. A replacement strategy defines its own execution behavior. `runs/setup` receives the target Run Context. Resolve the target tool or prompt service from that Context and pass the contributing Context as the registration provider. Return the registration disposer (or an effect disposer for multiple registrations). Conversation Execution binds it to both the contributing Fiber and the Run, so either lifetime ending releases the contribution. Synchronous record observers own any per-run state they need. Return transformed values instead of mutating inputs. The [execution reference](../../../docs/subsystems/execution.md) describes their position in the persistence flow.

Preparation and recovery hooks transform `ModelRequestSnapshot` data. The hook context supplies the lifecycle signal. Recovery uses the last attempted request and the same turn's executor and tool capabilities. Preparation hooks and executor presentation run once per logical turn. Both preparation and recovery handlers can call `step.projectMessages(messages, signal)` to project replacement conversation messages through `runs/project-messages` and the selected model's input capabilities. This operation neither accepts nor produces a request. Put repeatable, nonpersistent message contributions in `runs/project-messages`; use `runs/prepare-request` for once-per-turn effects and final request parameters. A handler replacing projected messages or changing measured parameters must invalidate or update the input measurement.

## Record publication

Within a Run, `harnessRunRecords` supplies the same publisher to the strategy and to the target context supplied by `runs/setup`. Plugins may open, update and remove live records, then commit their own display through Sessions. A committed display replaces a live record with the same ID. Agent event observers can attach displays to an assistant commit when they require atomicity. Publication snapshots payloads and retains the last 1 Mi characters per stream channel.

Uncommitted text streams separately from branch commits. The `tool-presentation` Profile entry listens to `runs/tool-activity` and publishes foreground progress through the Run record publisher. Each model turn selects synchronous listeners in its scope. Cordis revokes their callbacks on unload while the Run continues. Final records are derived from the saved branch, share the live record ID and expose only the detail keys selected by the tool. Conversation Execution records the active Run’s display group on standalone entries when they are committed. A transcript display uses the Run ID of its message. [Conversation](../conversation/README.md) owns the tool and reasoning renderers.

The [execution events](src/execution-events.ts) also expose `conversation/tool-projection` through `mini-harness/conversation-execution/events`. Active scoped listeners can transform tool text and images for presentation. A failed or invalid transformation preserves the previous content. History and replay use the saved result when no listener is active. The native transcript, execution journal and model context retain their own data.

See [execution](../../../docs/subsystems/execution.md) and [the Session Log format](../../../docs/session-log.md).

## Branch and fork

`selectBranch(id, { leafId, expectedLeafId })` updates the active history position and leaves the session idle. Branch selection and revision share admission checks for the execution lane, user waits, pending input, and the expected history position. `fork(id, { sourceEntryId, ownerId, title })` builds the inheritable history and opens an independent session. Use a null `ownerId` for an independently owned fork and a null `sourceEntryId` for empty history.

`toolCallParent(id, runId, callId)` reads the committed parent position of the assistant message containing the specified tool call. It looks only at the active Run on the selected branch. A missing call raises `not_found`. Use the returned position as the fork origin's `entryId` to exclude the whole tool-call batch. A null position denotes empty history. `fork` validates that the chosen history is complete.

| Method and route                            | Contract                                                                                                  |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| GET `/api/sessions/:id/branches`            | Read `leafId` and `heads`.                                                                                |
| POST `/api/sessions/:id/branches/select`    | Accept `leafId` and `expectedLeafId`, then return the branch projection.                                  |
| POST `/api/sessions/:id/fork`               | Accept `sourceEntryId` and optional `title`, then return the independent session with status 201.         |
| GET `/api/sessions/:id/history?leafId=<id>` | Read the specified path. An empty `leafId` requests empty history. Omitting it returns the live snapshot. |

## Conversation tool policy

The default policy plugin provides `harnessToolPolicy` for tool admission and `harnessConversationPermissions` for the conversation's persisted mode. Read-only mode restricts descendants to tools tagged `readOnly`. The policy stores the mode in a keyed, session-scoped record. It contributes the effective read-only restriction when a fork is initialized and emits `conversation/permission-changed` after a mode is committed.

Conversation Execution stores acceptance, pause, cancellation and failed delivery as session-scoped records. The committed user message acknowledges its input ID in the same write that advances the branch. The default title plugin observes committed inputs.

[Model request records](src/model-requests.ts) retain request settings, purpose, shared tool schemas and attempt metrics as session-scoped records. The default strategy and Context Management use the same recording lifecycle. Each attempt points to its request version, which records the owning `taskId` and, for ordinary requests, the model step. Unchanged retries share that request ID. Recovery records a new request for the same step. The optional [Model Audit plugin](src/model-audit.ts) records exact request replay data and diagnostics in its own namespace.

The model context projects transcript messages, context splices and accepted tool results from the active branch. Context reads share immutable messages. The tool journal retains completed executions separately and stores only the acceptance reference and a reversible content delta. These records use the same storage interface as other plugin records. The display projection can also show inline images that have no stored upload identity.
