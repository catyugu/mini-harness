# Sessions and workspaces

[Workspaces](../../packages/workspaces/README.md) owns canonical workspace roots and their identities. [Sessions](../../packages/session/sessions/README.md) owns persistent conversation identities, ownership and record semantics. The Profile supplies a [persistence provider](../../packages/session/sessions/README.md#providing-persistence). A session may be unbound to a workspace. An owned session has its own persistent identity and execution lane. A fork can be independently owned or attached to a parent.

## Durable and live state

The native log has a single append sequence and a selected conversation branch. Conversation delivers inputs to the execution strategy and commits outputs through the session record contract. Agent receives a caller-owned context and emits native execution events. Sessions owns the durable record contract; Conversation owns volatile record state and replay. The model transcript, visible history, and operational run/inbox projections are derived from those records. Conversation recovers its inbox and run history through Execution records. Background and the conversation tool policy own their records through the same contract. Tasks owns live scheduling. The [native session log reference](../session-log.md) owns framing, branch, delivery, recovery and export semantics.

The [Conversation Titles](../../packages/conversation/conversation-title/README.md) plugin assigns the initial title after the first user input is committed. The optional AI Conversation Titles plugin may refine it asynchronously. Sessions only owns the catalog value.

## Lifecycle across domains

New work resolves session/workspace identity and configured scopes before using services. Editing a persisted user message checks its branch identity and selects a new branch. Accepted messages retain stable Message IDs through delivery and cancellation. A browser resumes the ordered Session stream without creating new work.

Session deletion marks affected resources unavailable and awaits registered resource participants (including participants draining during plugin disposal), then commits catalog removal with the cleanup journal before removing configured scopes and stored history and attachments. Recovery finishes journaled cleanup. Workspace removal invokes the current session removal authority before committing its catalog change; it rejects removal when that authority is absent. It does not delete project directories. There is no archive operation. See the owning packages for lifecycle contracts.

Forks stay readable after deletion of their source. Sessions copies the selected History path, current keyed State and referenced uploads before publication. Execution records stay in the source.

User-facing actions are contributed by [Conversation](../../packages/conversation/conversation/README.md) and [Session Helper](../../packages/client/session-helper/README.md).

## Client retention

The [Client Sessions owner](../../packages/conversation/conversation/README.md) keeps one identity-stable model per retained Session. It owns that Session's branch/history baseline, live Run, replay connection, queue, errors and mutation guard. `acquire(id, consumerSignal)` releases a consumer claim when its signal aborts; another view or an initiated command keeps synchronization alive. A command retains the model and its operation lock until settlement, independently of navigation. Selected workspace/Session IDs belong to Selection, separately from the retained models. Server execution has its own lifetime and continues after a browser model is released.

客户端会话模型按 ID 共享，由视图和已发起的命令共同持有。选择状态不拥有历史或操作锁，多个视图可以同时观察不同会话。最后一个视图退出且命令完成后结束浏览器同步，服务器执行保持独立生命周期。
