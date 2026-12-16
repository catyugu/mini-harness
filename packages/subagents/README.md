# Subagents

English | [中文](README.zh.md)

Each child has a separate session, Inbox and Runs. Ownership determines control and deletion; copied history does not. Deleting an owner drains and removes its owned descendants. A child keeps running if the caller’s Run ends or is cancelled.

## Tools

- `spawn` starts with empty history. `fork` copies committed history up to the message before the current assistant tool-call batch, excluding the entire batch and its sibling results. Both return `sessionId` and `runId` on admission, even if queued.
- `list_agents` lists other members of the same ownership tree. `send_message` defaults to Steer and supports Queue and Interrupt. An idle recipient wakes unless paused.
- `subagent_control` permits `status` and `wait` within the same tree. Only a direct parent may use `stop` or `trajectory`. Stop requires the active Run ID and pauses delivery before cancellation. Trajectory reads clipped input, text, reasoning, calls and results without waking the child.

Without a specific Run, status and wait prefer the active Run, then the latest settlement on the selected branch. A live wait captures its target before yielding [pool capacity](../tasks/README.md). After 60 seconds it returns the current status. Timeout or caller cancellation does not cancel the target.

## Configuration

Plugins → Subagents defaults to `maxDepth` 1 and `maxParallel` 4. Initial Runs, follow-ups and automatic wakes share the pool. Lowering the limit or disabling the plugin does not revoke admitted Runs.

One global policy applies to all sessions, including nested children. Omitting `model` inherits the direct parent’s model even outside the allowlist. An override requires `allowModelSelection` and a configured application model in `allowedModels`. A session-specific catalog cannot grant permission. Unauthorized choices fail before child creation. Turning off the switch retains the list.

## Completion

Sessions commits the initial queued input and management marker together. After the first Run settles, one deduplicated timeline event reaches the direct parent outside its Inbox. A tool result already reporting settlement acknowledges that event. Restart and reactivation retry missing delivery. Follow-ups report through `send_message`. In Web, open a child from its row or creation receipt. See [delegation examples](../../docs/cookbook/adding-a-subagent-provider.md).
