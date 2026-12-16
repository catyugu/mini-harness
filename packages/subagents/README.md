# Subagents

Subagents is an optional Cordis plugin for cooperation between conversations in an ownership tree. A child has its own Session, Inbox and Runs. Subagents owns child creation policy, concurrency limits and initial Run completion notices.

## Tools

- `spawn` starts a child with an empty history and submits the requested task.
- `fork` starts a child with inherited history and submits the requested task. It copies the committed history through the position immediately before the assistant message that opened the active tool-call batch. This excludes the whole batch, including any sibling tool results already committed. The child shares the workspace but has independent history and execution.
- `list_agents` lists every other Session in the caller's ownership tree with its title and available Run status. This includes ancestors, siblings and descendants.
- `send_message` delivers to another Session in the same tree. It defaults to Steer and also accepts Interrupt and Queue. Sending leaves the sender's Run active. An idle recipient wakes automatically unless paused.
- `subagent_control` supports `status`, `wait`, `stop` and `trajectory`. Status and wait can target another Session in the same tree. Stop and trajectory are limited to a direct child. Stop requires a matching active Run and pauses automatic delivery in that child before requesting cancellation.

Both `spawn` and `fork` inherit the direct parent's model by default. To let the agent choose another model, enable **Allow the agent to choose models for subagents** and check the configured models it may use. Turning the switch off preserves your selections.

The plugin exposes an optional `model` argument only when `allowModelSelection` is enabled and at least one entry in `allowedModels` is currently configured. Each entry is a `{ provider, id }` pair. Omitting the argument always inherits the parent model, even if it is outside the list. Unauthorized overrides are rejected before creating a session.

Pass `sessionId` to identify the target of a control action and an optional `runId` to select a specific Run. If you omit `runId`, the tool uses the live Run or the latest settlement on the selected branch. When the Session has no Run, status can still return its identity and title. Status and wait include the selected Run's outcome and saved answer when available.

`trajectory` reads a direct child without sending, stopping or waking anything. It returns `sessionId`, `title`, `run` and `steps`, where `run` reduces the live or latest Run to `id` and `state`. Each step is `input`, `text` or `reasoning` with clipped `text`; `tool-call` with `tool` and clipped `arguments`; or `tool-result` with `tool`, `state` and, when recorded, `elapsedMs` and clipped `text`. A live child contributes its running tool records and its uncommitted assistant text. One answer holds the last `steps` steps (default 8, at most 20) and clips every text or argument to 200 characters; those bounds are enforced by the tool, not by the caller. The action fails for a target that is not a direct child, an unknown Session, and a child with no recorded steps.

Wait returns immediately for a settled Run. Waiting for a live Run requires the caller's cooperative wait capability, which yields pool capacity while retaining its exclusive Session lane. Wait captures the target Run ID before suspending, so a follow-up Run cannot replace the result. A wait expires after 60 seconds and returns the current status instead of cancelling the target Run. Cancellation also leaves the target Run active.

## Configuration

Use **Plugins → Subagents** to set the maximum child depth and the number of concurrent child Runs. The defaults are one child level and four concurrent Runs. The same pool applies to initial Runs, follow-ups and automatic wakeups in sessions managed by Subagents. The pool governs admission only; disabling Subagents does not revoke already admitted Runs. Lowering the limit lets active Runs finish before admitting more work. See the [plugin schema](src/index.ts).

Both creation tools accept optional `provider` and `model` overrides. An explicit provider selects that provider and uses its default model if no model ID is supplied. Without a provider override, the configured child model takes precedence over the parent model, and an explicit model ID uses that selected provider. The child resolves the selection when it accepts the task.

## Completion and recovery

Subagents initializes the child with an ordinary queued input and its managed-session marker. Sessions publishes both together. Conversation admits the input through the normal Inbox path. After Conversation commits the child's first Run settlement, Subagents posts one completion event to the direct parent's timeline, outside the Inbox. A tool result that already supplied the settlement acknowledges the event without repeating its model-visible content. Automatic notices cover only the initial Run. Follow-up Runs can report results through `send_message`.

At startup and when the plugin is re-enabled, Subagents uses the managed-session marker and first saved settlement to retry delivery. The event has a stable identity, so recovery can deduplicate it even after the parent has consumed it.

## Web views

The Web Profile lists direct children beside the working directory with their latest Run status and duration. Open a row or a successful creation receipt to navigate to the child. Stop in the child conversation cancels its active Run. The list uses the session projection independently of the background jobs panel.
