# Conversation

Composes the conversation screen, navigation, editing drafts and user-visible history. It owns browser selection and interaction state, and projects Sessions and Conversation Execution into views. Sessions owns persistent conversations, branches and attachments; Conversation Execution owns execution admission and replay.

## State and composition

- `conversation-services`: session catalog, identity-stable Client Session Models, ID selection and composer state, with independent workspace-tab synchronization.
- `conversation`: default frame, history, composer, attachments and navigation.

[Sending Mode](../sending-mode/README.md) supplies delivery strategy and controls.

The `conversation-execution-web` adapter serves execution commands. The `tool-policy-web` adapter serves permissions and publishes its browser service and default picker. The shared services remain available without the conversation view.

[Sessions](../../session/sessions/README.md) owns persistent operations; [Conversation Execution](../conversation-execution/README.md) owns admission and replay. Client `miniSessions.acquire(id, consumerSignal)` retains one shared model for that identity. Each model owns history, branch selection, current Run, replay connection, queue, request/connection errors and its mutation guard. Several views can retain the same Session or different Sessions concurrently. Selection contains IDs; it does not own these models. The last consumer release ends browser synchronization, while server Runs continue independently.

A Session model reads a history baseline, follows ordered replay and reconciles history at settlement. Cancel targets its displayed Run. Submit, revise, retry and branch selection serialize against that model's state and send the expected leaf or Run identity; the Host rejects stale targets. List summaries hint that a retained model should refresh, without becoming a second history store. Recovery clears the corresponding model error, and reusing another Session does not overwrite its state.

**Default sending mode** edits `sending-mode.config.messageMode` in the [web Profile](../../../profiles/web.patch.yml). A conversation can override the default while a Run is active. Plugins contribute workspace draft options through `conversation/draft-options`. Composer sends them with the creation request, and Sessions publishes the conversation after the owning plugins validate and persist its initial state. The `composer/before-send` hook receives the proposed input and can return a rejection reason. Composer publishes attachment and submission failures on the originating draft through its existing subscription. Draft attachment keys identify an attachment for its lifetime. Draft snapshots reuse immutable options, attachments, and revision metadata until those values change; view subscriptions can select these fields independently.

Confirmed single and bulk deletion leave any selected conversation in the affected ownership tree before the delete request. Leaving ends its visit, and the affected conversations cannot be opened while the deletion is pending.

## Public browser contracts

| Import                                                                                                | Contract                                                                                  |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [`mini-harness/conversation/session-data`](../../client/conversation/src/browser/session-data/api.ts) | `miniSessions` catalog and per-ID `ClientSession` models, commands and attachment reads.  |
| [`mini-harness/conversation/composer`](../../client/conversation/src/browser/composer-api.ts)         | `miniComposer` owns drafts, attachment preparation, submission, commands and completions. |
| [`mini-harness/conversation/history`](../../client/conversation/src/browser/history-api.tsx)          | Typed history, record and message-footer Slot owner props.                                |
| [`mini-harness/conversation/selection`](../../client/conversation/src/browser/selection.ts)           | `miniSelection` owns selected IDs and interaction scope.                                  |
| [`mini-harness/conversation/permissions`](../../client/tool-policy/src/browser/setup.ts)              | Permission commands and read-only state; unavailable permissions cannot be edited.        |
| [`mini-harness/conversation/sending-mode`](../../client/sending-mode/src/browser/setup.ts)            | Delivery mode and the typed default Config mirror.                                        |
| [`mini-harness/conversation/tool-presentation`](../../client/conversation/src/browser/tool-api.ts)    | Tool-card presentation and labels over typed record props.                                |
| [`mini-harness/conversation/feedback`](../../client/conversation/src/browser/feedback.ts)             | Frame feedback for the current view lifetime.                                             |

## Renderer replacement

The default conversation view occupies key `composer` in `conversation.composer-view`. History occupies key `history` in `conversation.history`. A higher-priority contribution with the same key replaces that renderer through [UI Slots](../../client/ui-slots/README.md). The browser service entries stay active when their default views are removed or replaced. View bindings acquire the selected Session and Composer reads its own draft snapshot. Composer owns slash-command resolution and execution, including when a replacement view calls `send()`. Slash commands use the same completion contract as other triggers. Use the renderer's signal for view-specific subscriptions and requests.

Plugins contribute above the composer through `conversation.composer-header`. The outlet lets collapsible panes use the available height and scrolls when necessary. A temporary exclusive view can replace the renderer at the `composer` key and leave the Composer Model active. The composer groups auxiliary controls from `conversation.composer` in an overflow menu when space is limited. `conversation.composer-primary` reserves an inline space for a primary control. Plugins own their controls and size them to fit the space provided. See the [composer replacement example](../../../docs/examples/browser-panel/web/composer.tsx).

The history view renders assistant Markdown as text arrives and coalesces text updates per animation frame. A Client Session Model's `partialId` stays constant while `partial` grows by appending and changes when it is reset or replaced. Committed messages render immediately from history with the standard [Markdown renderer](../../client/ui-markdown/README.md).

Assistant replies can link to workspace files with standard Markdown, for example `[README.md](README.md)` or `[My File.md](<docs/My File.md>)`. The paths are relative to the conversation’s workspace. Percent-encode URL special characters in filenames, such as `%23` for `#` and `%25` for `%`. [File Preview](../../files/file-preview/README.md) opens the destination in the workspace panel and reuses an existing tab for the same path. In user messages, `@"README.md"` remains the file reference syntax.

## Message and record extensions

Message footer items register bound components in `conversation.message-footer` with a stable key and order. Their typed props identify one original user message or an assistant turn, the Session ID, branch leaf, raw text and view signal. Assistant targets contain a nonempty original-message list. Use that discriminant instead of reconstructing data from rendered DOM. Commands belong in plugin setup and are injected as callbacks; a footer component owns only local feedback state.

Record views register in keyed `conversation.record`. Renderer injection supplies selector hooks and localized copy. Business components never receive the Session or composer service itself, and do not independently subscribe to model state. A replacement history or composer view retains the same independently owned models and drafts.

Tool and record renderers use keyed priority selection. A higher priority wins; equal priorities for the same key conflict. Each renderer receives a signal valid for the contribution and the current history view and visit. Use React effect cleanup for resources tied to an individual mounted component. A tool-card part returning `undefined` or throwing displays its native fallback. Plugin display records come from the selected SessionLog branch; a missing or failed record renderer falls back to the saved title. Private record changes still advance the projected branch leaf, preventing revision actions from using a stale leaf.

The default history view collapses an assistant turn’s execution through its last group of consecutive records. Assistant text after that group stays visible, including live text as it streams. Inside the execution disclosure, assistant text separates the existing process groups. Records without a run and Run termination notices remain standalone. Expanding or collapsing a group preserves the mounted views and their disclosure state.

Tool renderers select a placement (`input`, `output`, `summary`, `status` or `action`). Input and output use their default rendering when the renderer is missing, returns `undefined`, or fails. Return `null` to omit that section. Tools supply public `displayDetails` directly; renderers read them from `ToolView.details`. The generic history renderer does not interpret tool-specific details. Live output is available through `ToolView.streams`.

The [Tool Presentation plugin](../conversation-execution/README.md#record-publication) produces foreground tool records. Use `mini-harness/conversation/tool-presentation` and the keyed record Slot to customize a named tool's card.

## Verification

[Conversation tests](../../../test/browser/conversation.spec.ts), [message-action tests](../../../test/browser/message-actions.spec.ts), [navigation tests](../../../test/browser/navigation.spec.ts) and [rendering tests](../../../test/browser/rendering.spec.ts) cover drafts, attachments, selection, actions and renderer remounting. [Record tests](../../../test/plugins/records.test.ts) cover extension records and branch projections; [running tests](../../../test/browser/running.spec.ts) exercise active-run interaction.

See [frontend composition](../../../docs/subsystems/frontend.md), [session coordination](../../../docs/subsystems/sessions.md), and the [UI component cookbook](../../../docs/cookbook/adding-a-ui-component.md).

Models writes typed options into the current draft. The tool access, approval and sending mode services own their state and submission hooks, independently of their replaceable UI contributions. Revision receipts report committed input identity directly, without a history scan.

## 独立会话模型与视图

客户端按 Session ID 持有独立模型，历史、分支、当前运行、流式重放、队列、错误和操作锁都属于该模型。多个视图可以同时观察相同或不同会话；选择状态只记录 ID。最后一个消费者退出后停止该模型的浏览器同步，不会取消独立运行的服务器任务。

组件通过 Renderer 注入的选择器 hook 读取模型片段，通过回调提交命令，不持有 Context 或服务对象。历史、记录、消息操作和输入框使用声明过的 Slot；替换默认视图不会重建会话模型或丢失草稿。本地化字典与静态元数据由 Renderer 实时解析。
