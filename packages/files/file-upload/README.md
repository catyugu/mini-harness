# File upload

English | [中文](README.zh.md)

The Web Profile loads `@catyugu/mini-harness/file-upload/host`. Its browser companion adds file input, drop, paste, `/file`, draft status and history cards to [Conversation](../../conversation/conversation/README.md). Use `@` for a workspace path, not a copy. [File Preview](../file-preview/README.md) opens the source or the saved original.

## From draft to message

Adding a file immediately starts or queues its own Worker and raw HTTP request. The parallelism limit applies to active workers, not file count or size. Cancel stops that file without stopping the Agent; Retry starts from byte zero. Remove deletes that staged reference and closes its draft preview. Send waits for all remaining files to be ready. Switch conversations without moving the files; use `/discard` to close a draft.

The Host checks the authenticated client and target, then hashes and writes request bytes incrementally. A submission carries a bounded reference to the ordered manifest, not bytes. [Sessions](../../session/sessions/README.md) takes over originals only on acceptance. The saved presentation has names, types, sizes and content IDs, not draft receipts. Model requests read ordinary files through their paths; supported images are read only when preparing an input and are subject to the model's media constraints. Disk space, network proxies and image decoding still impose practical limits.

## Disable or inspect

Stopping the plugin cancels pending work and removes its staged files. Committed originals and message text remain. You can still send text and `@` references. Re-enable to see saved cards or edit a message that needs their content. Removing a card while editing does not delete the history original.

The standard public exports and [Inspect](../../inspect/README.md) show installed contracts without activating the plugin. This plugin does not need Inspect to transfer or retry files.
