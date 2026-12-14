# Auto continue

This optional Profile entry owns follow-up policy. Conversation owns admission, the Inbox and each Run. For the controls, see [Using mini-harness](../../docs/user/getting-started.md#continue-a-task).

## Configuration

The [configuration schema](src/index.ts) defines the defaults and bounds. `defaultMode` applies to sessions without an explicit mode. `graceMs` gives the user time to intervene. After the first recovery, the delay doubles from `cooldownMs` up to `maxBackoffMs`, with the grace period as a floor. `maxRetries` counts accepted recovery inputs across the task, including length, silent, repetition and startup recovery. Set it to zero to disable recovery attempts. Request-level retries and context repair finish before this policy evaluates a failure.

`resumeOnStartup` and `resumeWindowMs` limit recovery to recent interruptions with delivered input. The selected history node supplies the activity time. A restarted host discards uncommitted automatic follow-ups. Ordinary pending messages remain with Conversation. A confirmed lack of external network interfaces defers transient recovery without spending a retry. Proxy environments and missing interface information are inconclusive. No probe contacts the provider.

`continuePrompt` guides recovery. `loopPrompt` and `maxLoopIterations` control successful follow-ups. The `stopMarker` must occupy a line in the delivered answer outside quotes and code fences. New user input resets both budgets on delivery. Choosing a mode explicitly resets them too. Pause cancels scheduled work and retains the budget. Resume arms future settlements. Neither action resumes a stopped Inbox.

## Execution and replacement

A replacement can disable this entry and register its own Cordis plugin using [Conversation](../conversation/conversation/README.md) and [Sessions](../session/sessions/README.md). Observe `runs/ended`, read the original response through `transcriptMessage`, and use `result` for the final answer. A strategy that emits no model facts retains startup recovery when it delivers input. Streaming guards depend on the available observations. They compare long repeated prose lines or repeated single calls with identical arguments and results. The guard cancels the matching handle and waits for settlement before scheduling a change of approach.

Each plan captures the durable history position and sequence. New commits revoke it. Admission checks the current lane, selected Run, pending work, pause, restrictions and waiting status. The plugin owns its timer and cancels undelivered inputs on disposal. The model must verify external state before acting on incomplete tool history. A missing result leaves side effects unknown. No tool is automatically replayed and external actions have no exactly-once guarantee.

Child recovery requires `resumeSubagents`. Each child has its own mode and budgets and uses the existing pool. The direct parent receives events linking the original and replacement Run IDs and reporting the later outcome. [Subagent waits and initial notices](../subagents/README.md) still settle for the requested Run. A parent may see the first failure before recovery starts and should check the child before reassigning work.
