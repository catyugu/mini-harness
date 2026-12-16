# Run a child agent with a selected model

English | [中文](adding-a-subagent-provider.zh.md)

Child agents use ordinary Sessions, Conversation and model providers. To supply another backend, [register a model provider](adding-a-model-provider.md) before selecting it for a child Run.

## Delegate through a tool

Enable model selection in the Subagents settings and allow the configured echo model. Ask a tool-capable parent to use `spawn` with a task and `model: { provider: "example", id: "echo" }`. Omit `model` to inherit the parent choice. Use `fork` when the child needs earlier history. Keep `sessionId` for the child conversation and `runId` for this particular execution. See [Subagents](../../packages/subagents/README.md).

## Submit from a plugin

See the [Task notes implementation](../../examples/task-notes/src/plugin.ts) and its [installation guide](../../examples/task-notes/README.md):

1. Validate `parentId` and `message`. Resolve `session:<parentId>` before accessing scoped model services.
2. Resolve the parent’s committed model in that composition.
3. Create an owned child with `harnessSessions.create` and submit the input through `harnessConversation.send`.
4. Capture `currentRun(child.id)` and wait on that Run ID, not whichever Run is current later.

Disconnecting the HTTP request ends only its wait. For immediate acknowledgment, keep execution in a longer-lived provider Context and return both identifiers. In a serial model tool, use a cooperative wait so queued children can run; HTTP handlers hold no Run permit. Verify cancellation, provider removal and parent deletion against the [Tasks contract](../../packages/tasks/README.md).
