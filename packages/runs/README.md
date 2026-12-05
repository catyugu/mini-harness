# Conversation Execution

Conversation Execution owns run settlement, replay, input delivery, revisions and the transcript. A Run uses a Task with an exclusive conversation lane. Its Run ID is the Task ID.

## Public API

Import [`mini-harness/runs`](src/api.ts). Inject `harnessConversationExecution` to submit input, run scoped work and observe runs.

```ts
const receipt = ctx.harnessConversationExecution.send(sessionId, {
  message: 'Summarize the open changes.',
  origin: { source: 'user' },
  mode: 'interrupt',
});
```

`send` synchronously commits a message and returns its stable ID, the current queue projection and the active Run when available. An explicit message ID makes retrying acceptance idempotent within its Session. Programmatic senders supply an origin when they can identify the sender and related Task.

| Mode      | Delivery                                                                                                  |
| --------- | --------------------------------------------------------------------------------------------------------- |
| Steer     | At an available model or tool boundary. A pending steering message can skip tools that have yet to start. |
| Interrupt | Request cancellation immediately and deliver in a new Run after the previous Run drains.                  |
| Queue     | Deliver in a new Run after completion.                                                                    |

`stop` persists a pause before requesting cancellation. Subsequent explicit user input resumes delivery. Notifications accumulate in the Session Log through a pause. `cancelQueue` discards specified pending messages. `reviseAndStart` handles an explicit branch revision, which supplies its own leaf identity.

`info`, `snapshot` and `watch` expose current state and replay. `history` combines the selected branch with durable Run attribution and termination records. `currentRun` returns the current conversation run handle. Use Tasks to await it and `result` to read the saved settlement. `retryInput` reads the failed Run's input. `runTask` admits independent plugin work in the same exclusive lane and agent scope. It does not create a conversation Run record. A message in Interrupt mode cancels only a conversation Run. Tasks settlement releases the lane and triggers delivery of pending messages. Conversation Execution saves Run admission and settlement as session-scoped plugin records. Settled runs reference the original Assistant entry. `settlements(id)` lists terminal metadata, and `result(id, runId)` reads the answer for one committed run. Startup marks unfinished Runs interrupted and resumes pending messages in unpaused sessions.

`input-accepted` observes a committed input, including revisions. Its `inputEntryId` identifies the durable message. Strategies that select a model include it in the observation.

Conversation Execution owns visible transcript projection and revision preparation. Its HTTP routes expose those capabilities alongside submission, status, cancellation and the queue. A revision changes the selected branch, so replay emits a current branch snapshot when a cursor crosses a committed revision.

## Execution strategy

The `run-execution` Profile entry provides the default orchestration through [`mini-harness/runs/execution`](src/execution-api.ts). Replace that entry or isolate `harnessRunExecution` in a resource scope to supply a different execution strategy. Conversation Execution invokes the strategy under its provider Fiber and supplies a Task context whose signal follows that lifetime. It also supplies durable input and output operations. The same `deliver` operation commits the replacement input of a revision or the next pending inbox item. A strategy can accept prepared inputs directly or transform their model-visible content; it then submits assistant or tool messages. Conversation Execution writes transcript records. The durable branch commit drives replay for all visible messages, including tool results recovered from an unfinished execution. A strategy resolves when its work is complete. The last assistant message it committed supplies the answer. The strategy submission API assigns input and answer identities. Log notifications drive presentation views, which can recover through a fresh snapshot.

## Conversation hooks

[`mini-harness/runs/events`](src/execution-events.ts) declares the hooks used by Runs:

| Hook                    | Purpose                                                                       |
| ----------------------- | ----------------------------------------------------------------------------- |
| `runs/setup`            | Register scoped capabilities before execution.                                |
| `runs/records`          | Observe native events and contribute assistant record presentations.          |
| `runs/prepare-input`    | Transform prepared user content before acceptance.                            |
| `runs/project-messages` | Repeatable model-visible message projection.                                  |
| `runs/prepare-request`  | Prepare the final request once per turn.                                      |
| `runs/recover-request`  | Repair the last attempted request; the first handler to accept recovery wins. |
| `runs/model-retry`      | Return the retry delay in milliseconds before output has streamed.            |
| `runs/tool-result`      | Transform accepted tool content after raw execution is persisted.             |

These hooks are dispatched by conversation orchestration in Runs; a direct `harnessAgent.run` call uses its supplied callbacks. The native execution API and model request loop do not import session contracts. The conversation execution plugin owns scoped policy dispatch and record contributions. `runs/setup` receives the target Run Context. Resolve the target tool or prompt service from that Context and pass the contributing Context as the registration provider. Return the registration disposer (or an effect disposer for multiple registrations). Runs binds it to both the contributing Fiber and the Run, so either lifetime ending releases the contribution. Synchronous record observers own any per-run state they need. Return transformed values instead of mutating inputs. The [execution reference](../../docs/subsystems/execution.md) describes their position in the persistence flow.

Request recovery uses the last attempted request and the same turn's executor and tool capabilities. Preparation hooks and executor presentation run once per logical turn. Both preparation and recovery handlers can call `step.projectMessages(messages, signal)` to project replacement conversation messages through `runs/project-messages` and the selected model's input capabilities. This operation neither accepts nor produces a request. Put repeatable, nonpersistent message contributions in `runs/project-messages`; use `runs/prepare-request` for once-per-turn effects and final request parameters. A handler replacing projected messages or changing measured parameters must invalidate or update the input measurement.

## Record publication

Conversation Execution owns volatile record updates and their ordered replay. Plugins obtain `liveRecords(sessionId, runId)` and use its `set`, channel `append` and `remove` operations with stable record IDs. A committed Session display record with the same ID replaces its live counterpart. The producer defines the record's meaning and renderer; Runs does not interpret its channels. Runs dispatches `runs/records` to active contributors for each native Agent event.

Uncommitted text and foreground tool output stream separately from branch commits. Runs owns the bounded active output snapshot and publishes incremental output events; the durable tool result remains the final history source. The Files plugin exposes its successful writes in tool result details and derives its run summary from the conversation history.

See [execution](../../docs/subsystems/execution.md) and [the Session Log format](../../docs/session-log.md).

## Conversation tool policy

The default policy plugin provides `harnessToolPolicy` for tool admission and `harnessConversationPermissions` for the conversation's persisted mode. Read-only mode restricts descendants to tools tagged `readOnly`. The policy stores the mode in a keyed, session-scoped record and owns its HTTP routes.

Conversation Execution stores acceptance, pause, cancellation and failed delivery as session-scoped records. The committed user message acknowledges its input ID in the same write that advances the branch. The default title plugin observes committed inputs.

[Model request records](src/model-requests.ts) retain request settings, purpose, shared tool schemas and attempt metrics as session-scoped records. The default strategy and Context Management use the same recording lifecycle. Each attempt points to its request version, which identifies the Run or Task and the step for ordinary requests. Unchanged retries share that request ID. Recovery records a new request for the same step. The optional [Model Audit plugin](src/model-audit.ts) records exact request replay data and diagnostics in its own namespace.

The model context projects transcript messages, context splices and accepted tool results from the active branch. Context reads share immutable messages. The tool journal retains completed executions separately and stores only the acceptance reference and a reversible content delta. These records use the same storage interface as other plugin records. The display projection can also show inline images that have no stored upload identity.
