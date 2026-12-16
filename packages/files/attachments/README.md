# Attachments

English | [中文](README.zh.md)

Choose, drop, or paste files, or use `/file`, to start [streaming uploads](../file-upload/README.md). Cancel, retry, or remove each file separately. All remaining files must be ready before sending. Switching conversations preserves the draft; `/discard` closes it. Use `@` for a live workspace path, not an attachment. [File Preview](../file-preview/README.md) opens originals.

## Ownership

Attachments checks the caller and draft target. Submission carries a digest of the ordered receipts, not bytes. Acceptance releases the draft hold after the committed record acquires its own. A SHA-256 ID grants no access: the caller needs a committed reference in the conversation. Downloads stream the original; export verifies its digest and includes its bytes.

The default store hashes once while uploading and atomically publishes a read-only file. A short Home lease serializes publication, holds, and last release. Drafts, independent conversations, and forks share one original; submission and forking do not scan the payload. A live Host lease protects in-flight uploads and drafts. Startup reconciles abandoned holds against committed history. Copy originals into a workspace before editing.

## Profile entries

The optional `attachment-input` entry supplies draft controls, history cards, and image input to Conversation. Disabling it cancels transfers and releases drafts; it does not remove saved originals or disable text or `@`. [Sessions](../../session/sessions/README.md) links retention, download, and export to committed references when an Attachments provider is active. A text-only Profile can omit the input entry and provider.
