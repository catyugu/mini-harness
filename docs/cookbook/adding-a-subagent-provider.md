# Run a child agent with a selected provider

Child agents use ordinary Sessions, Conversation and model providers. To supply another backend, [register a model provider](adding-a-model-provider.md), then select it for a child Run.

## Configure model-driven delegation

In **Plugins → Subagents**, enable model selection, check the configured echo model and save. Ask a tool-capable agent to call `spawn` with a task and `model: { provider: "example", id: "echo" }`. Omit `model` to inherit the parent model. Use `fork` with the same arguments if the child needs the parent's prior conversation history. See [Subagents](../../packages/subagents/README.md#configuration) for model selection and limits.

Use the returned `sessionId` to find the child in the conversation tree and the `runId` to identify its initial Run, even if the child later accepts more work.

## Submit a child from a plugin

The complete [Task notes follow-up endpoint](../../examples/task-notes/src/plugin.ts) demonstrates this sequence:

1. Inject Sessions, Conversation, Models and Profile Scopes through Cordis.
2. Validate the parent and message; prepare `session:<parentId>` before resolving scoped model services.
3. Read the parent's committed model and verify it resolves in that composition.
4. Create the child with `await harnessSessions.create({ ownerId: parentId, title })` and send `harnessConversation.send(child.id, { message, model, origin })`.
5. Capture the handle from `currentRun(child.id)`, wait for it and use its Run ID to retrieve the saved result.

After enabling Task notes and sending a parent message with a configured model, call its authenticated `POST /api/extensions/task-notes/follow-up` endpoint with `parentId` and `message`. The response waits for the result. Disconnecting ends the wait. The child Run continues independently.

For an endpoint that returns after admission, select a provider Context that outlives the request and return the child and Run IDs. Observe task failure and settlement through the [Tasks contract](../../packages/tasks/README.md). If several children share a capacity limit, use a task pool owned by the plugin.

## Check lifecycle behavior

Verify model selection, queued admission, cancellation, plugin removal and parent deletion. To wait from a model tool, use the execution's cooperative wait capability. A request waiting from an HTTP route has no enclosing Run. See [Execution](../subsystems/execution.md) for how cooperative waits use pool capacity.
