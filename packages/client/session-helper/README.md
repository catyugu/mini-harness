# Session Helper

English | [中文](README.zh.md)

The browser-only `session-helper` Entry contributes to `conversation.message-footer`. It has no Host service or configuration. [Conversation](../../conversation/conversation/README.md) supplies the message target and composer; [Sessions](../../session/sessions/README.md) validates branch identity.

- **Copy message** uses the browser clipboard for the original user text or a complete assistant turn.
- **Edit message** restores a persisted user message and its original uploads into a draft. Submission sends the complete edited attachment list plus `sourceEntryId` and `expectedLeafId`. A stale leaf is a conflict. A successful edit creates another branch without overwriting the old one.
- **Fork conversation here** copies history through a complete assistant turn into a new root conversation, retaining access to the included attachments.

Use `@catyugu/mini-harness/conversation/client` to contribute actions. Keep commands in the controller and pass translated labels and callbacks to views. Revocation ends the action's view lifetime, not ownership of an existing composer draft.

The independent Host entry `session-export` exports the complete session tree. It works without the upload and history plugins. An export containing attachment references fails if their originals cannot be read.
