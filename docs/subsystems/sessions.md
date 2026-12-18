# Sessions and workspaces

English | [中文](sessions.zh.md)

[Workspaces](../../packages/workspaces/workspaces/README.md) owns project roots. [Sessions](../../packages/session/sessions/README.md) owns conversation identity and history. A workspace is optional; a bound conversation cannot silently fall back to another root.

## One source, different views

The [session log](../session-log.md) has one append sequence and a selected branch. [Conversation](../../packages/conversation/conversation/README.md) projects the timeline, model context and Inbox separately. Accepted Message IDs survive delivery and cancellation. The [title plugin](../../packages/conversation/conversation-title/README.md) proposes names; Sessions protects manual titles.

The browser shares one model per retained session. It owns replay, history, live state, errors and mutation guards. Multiple views can observe different IDs. When the final view and command release their claims, browser synchronization ends without cancelling server work.

## Editing and removal

[Session Helper](../../packages/conversation/message-actions/README.md) submits edits against an expected leaf. Independent forks copy the selected history and latest keyed state, not execution records. A fork copies [attachment](../../packages/attachments/attachments/README.md) references without opening the store. Deleting the source does not invalidate the fork. Deleting an owner drains its descendants. The storage provider hides the entire tree in one commit before reclaiming its resources.
