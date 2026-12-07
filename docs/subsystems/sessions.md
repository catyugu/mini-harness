# Sessions and workspaces

[Workspaces](../../packages/workspaces/README.md) owns canonical workspace roots and their identities. [Sessions](../../packages/session/sessions/README.md) owns persistent conversation identities, ancestry and record semantics. The Profile supplies a [persistence provider](../../packages/session/sessions/README.md#providing-persistence). A session may be unbound to a workspace. Child sessions have normal conversation identities; they are not in-memory agent objects owned by the parent run.

## Durable and live state

The native log has a single append sequence and a selected conversation branch. Conversation Execution delivers inputs to the execution strategy and commits outputs through the session record contract. Agent receives a caller-owned context and emits native execution events. Sessions owns the durable record contract; Conversation Execution owns volatile record state and replay. The model transcript, visible history, and operational run/inbox projections are derived from those records. Conversation Execution recovers its inbox and run history through session-scoped records. Background and the conversation tool policy own their records through the same contract. Tasks owns live scheduling. The [native session log reference](../session-log.md) owns framing, branch, delivery, recovery and export semantics.

The [Conversation Titles](../../packages/conversation/conversation-title/README.md) plugin assigns the initial title after the first user input is committed. The optional AI Conversation Titles plugin may refine it asynchronously. Sessions only owns the catalog value.

## Lifecycle across domains

New work resolves session/workspace identity and configured scopes before using services. Editing a persisted user message checks its branch identity and selects a new branch. Queued messages have stable delivery IDs. A browser may reconnect to live run replay without creating new work.

Session deletion marks affected resources unavailable and drains work, then commits catalog removal with a deletion journal before removing configured scopes and stored history and attachments. Recovery finishes journaled cleanup. Workspace removal cascades through its sessions but does not delete project directories. There is no archive operation. See the owning packages for lifecycle contracts.

User-facing actions are contributed by [Conversation](../../packages/conversation/conversation/README.md) and [Session Helper](../../packages/conversation/session-helper/README.md).
