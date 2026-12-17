# Conversation

English | [中文](README.zh.md)

Import `@catyugu/mini-harness/conversation` and inject `harnessConversation`. The `conversation-runtime` Entry owns input, Run coordination and projections. `run-execution` provides a replaceable `harnessRunExecution` strategy. `conversation-services` exposes HTTP and browser services. [Sessions](../../session/sessions/README.md) owns durable identities and branches. Each Run uses its [Task](../../tasks/README.md) ID and one exclusive conversation lane.

## Acceptance and delivery

`send(id, input)` acknowledges durable acceptance of original text, named contributions and mode. Repeating a `messageId` is idempotent even after cancellation or failure. Delivery commits the transformed model input and acknowledges its message in one operation. An Entry ID identifies a branch node, not the original submission.

| State                                | Timeline                     | Queue                        | Model            |
| ------------------------------------ | ---------------------------- | ---------------------------- | ---------------- |
| Pending or failed Steer              | Original input and any error | Absent                       | Absent           |
| Pending or failed Queue or Interrupt | Absent                       | Original input and any error | Absent           |
| Delivered                            | Committed message            | Absent                       | Prepared content |

Cancelling the queue leaves Steer intact. Stopping a Run pauses the Inbox and cancels pending Steer; queued work remains for later user input. Stopping a separate `runTask`, such as manual compaction, cancels that Task without pausing the Inbox. Use the active `summary.task` identity, not the latest Run.

The browser gives each draft a `draftId` at creation. Switching workspaces or sessions preserves it; acceptance or discard ends the draft. Nothing creates a Session before the first send. A plugin supplies bounded references through `composer/submit` and resolves them against the authenticated context in `conversation/compose`. The Session checks the message identity before resolving new input. [Attachments](../../attachments/attachments/README.md) owns its draft content and display; Conversation does not know the transfer state.

## Branches and retries

`revise` preserves the selected history until preparation succeeds. Delivery atomically appends the edited input at the source parent and changes the branch. `selectBranch` requires an idle lane, no pending input and the expected leaf. `toolCallParent` identifies the position before an assistant's tool batch.

Before delivery, only a user can retry the failed original input, reusing its ID and revision target after checking original input resources. After delivery, `retry` continues the interrupted or failed Run's current branch without submitting the original message twice. Use `UserRetry` for explicit user requests. A plugin uses `send` for a follow-up referencing the delivered Run’s `taskId`. It requires an idle, unpaused and unrestricted lane and yields to a new user input or Stop.

## Execution and observation

A strategy calls `advance` before the first request and after each full response and tool batch. Conversation admits initial work, drains Steer in order, then delivers plugin events from `postEvent`. Queue waits for another Run. The strategy can validate input and prepare model-visible content. [Models](../../model/models/README.md) owns model resolution. Withdrawing the chosen strategy cancels and drains dependent work.

`conversation/input-delivered` observes both IDs and `runs/ended` reports durable settlement. They do not control admission. Startup marks unfinished Runs interrupted and recovers unpaused inputs. A settlement write fault is a log diagnostic, not a completed result. See [execution](../../../docs/subsystems/execution.md).

## Browser mirror

Use `SessionSnapshot` and `applySessionEvent` for the ordered stream at `/api/sessions/:id/events`. Delivery updates branch entries and `inputs` together. A sequence gap, expired epoch or branch replacement requires a snapshot. Use `/api/sessions/:id/branch-history` for independent historical reads. Add message or draft actions via `@catyugu/mini-harness/conversation-view/client`, as in [Session Helper](../../client/session-helper/README.md).
