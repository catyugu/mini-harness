# Session Helper

Session Helper contributes copy, edit and fork actions to conversation messages. [Conversation](../../conversation/conversation/README.md) owns shared message and composer state; [Sessions](../../session/sessions/README.md) validates branch identity, and [Conversation](../../conversation/conversation/README.md) admits the replacement run.

## Usage and contributions

The Web Profile declares `session-helper` as a browser-only entry. Toggle it in Plugins to add or remove its contributions. It has no Config schema, server service or standalone SDK export.

- **Copy message** copies the action target's raw text through the browser clipboard API. The target is an original user message or a complete assistant turn, as defined by Conversation.
- **Edit message** is available for a persisted user message with a known current leaf. It opens a composer draft with the branch notice above the original attachments and text, and records `sourceEntryId` and `expectedLeafId`.
- **Fork conversation here** copies history through a complete assistant turn into a new root conversation and opens it. Retained attachments remain available in the fork.

Editing submits a new branch through the normal conversation workflow. It does not overwrite the original message or delete other branches. The expected leaf prevents a stale editor from silently revising a branch that has moved. If the history changes, the draft remains available but cannot be submitted against the new history position.

## Attachment and lifetime behavior

[Composer](../conversation/src/browser/conversation/composer-model.ts) retrieves all original uploads from Sessions by their stored attachment IDs. The revised submission contains the complete edited attachment list. Read failures propagate through the action workflow instead of silently dropping an upload.

The native browser entry injects `miniSlots`, `miniComposer`, `miniSessions`, `miniSelection` and `locale`. It contributes to the `conversation.message-footer` list slot. The renderer supplies translated labels and explicit action callbacks. Each action renders `Button` with a localized hover/keyboard `Tooltip` and owns its pending interaction state; copying uses the shared `useClipboardCopy` hook for localized feedback. Cordis owns contribution lifetimes, while Composer owns its draft independently of the helper. Attachment requests carry the action’s cancellation signal, and a cancelled action does not open a late draft. Forking targets the source Session explicitly. The Session owns the command lifetime; leaving its view does not interrupt an issued fork or navigate to the result later.

Plugins can add their own actions through `@catyugu/mini-harness/conversation/history` and draft modes through `@catyugu/mini-harness/conversation/composer`. The owning [Conversation README](../../conversation/conversation/README.md) defines those contracts. Revision validation and run submission stay in the server owners rather than being duplicated in this UI helper.

## Testing

[Revision tests](../../../test/system/revision.test.ts) cover selected-branch replacement, rejected input, retained history and stale-leaf conflicts. [Message-action browser tests](../../../test/browser/message-actions.spec.ts) cover copy, attachment restoration, revision and independent forks. See [session coordination](../../../docs/subsystems/sessions.md) for the revision flow.

## 生命周期与界面边界

消息操作通过 `conversation.message-footer` 列表 Slot 注册。组件只接收普通 props、翻译函数与动作回调；复制、编辑和分支命令在插件的控制器中执行。取消贡献会终止所属视图动作，编辑草稿仍由 Composer 独立持有。分支操作显式取得源 Session，Session 保留已发起命令直到结束。离开视图不会中止分支命令，也不会在命令结束后跳转到新分支。
