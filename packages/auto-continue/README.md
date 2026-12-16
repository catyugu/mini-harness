# Auto continue

English | [中文](README.zh.md)

This optional plugin schedules follow-ups. [Conversation](../conversation/conversation/README.md) still admits inputs and owns the Inbox. `defaultMode` applies until the session chooses `off`, `recovery` or `loop`. An explicit choice or a newly delivered user message resets both budgets. Off cancels scheduled follow-ups for this conversation and its descendants.

## Budget and recovery

After request retries and context repair, `maxRetries` limits accepted recovery inputs for length, silence, repeated output and interruption. Zero disables recovery. `graceMs` leaves time to intervene. After the first recovery, delay doubles from `cooldownMs` up to `maxBackoffMs`, never below the grace period. A confirmed lack of network interfaces defers transient retries without charging one; no provider probe is sent.

`resumeOnStartup` and `resumeWindowMs` restrict startup recovery to recent interruptions with delivered input. Uncommitted automatic follow-ups are discarded on restart. Ordinary pending messages remain. `continuePrompt` guides recovery; `loopPrompt` and `maxLoopIterations` govern follow-ups after success. A `stopMarker` must occupy a line outside quotations and code fences.

## Protect the next Run

The plugin observes `runs/ended` and binds each plan to the durable branch position and sequence. New commits revoke stale plans. Admission rechecks the lane, pending inputs and waiting state. Repeated long lines or identical calls and results may stop the current handle before a new approach. Never replay a tool automatically: a missing result leaves side effects unknown.

Child recovery requires `resumeSubagents` and uses the existing pool. Each child has its own budget. The direct parent receives events linking old and new Run IDs. [Subagent waits](../subagents/README.md) still settle for the requested Run; check later status before reassigning.
