# Attachments

English | [中文](README.zh.md)

Choose, drop, or paste files, or use `/file`, to start [streaming uploads](../../files/file-upload/README.md). Cancel, retry, or remove each file separately. All remaining files must be ready before sending. Switching conversations preserves the draft; `/discard` closes it. Use `@` for a live workspace path, not an attachment. [File Preview](../../files/file-preview/README.md) opens originals.

## Storage and access

A draft belongs to its authenticated caller and target. Submission carries the Host’s proof of its current ordered draft manifest. The editable draft and the message ID are distinct. A rejected submission can be corrected and retried with the same message ID. If the earlier content already committed, an edited retry leaves the changes unsent. The client closes the draft after acceptance or discard. The store publishes each verified original before the message references it. A fork copies references, never the files. A content ID alone grants no access: download requires a matching input record in the requested conversation, even if another conversation references identical bytes.

Each upload streams to a unique temporary file under `attachments/v1/tmp/`. On completion, the Host publishes a read-only original at `attachments/v1/file-objects/<hex2>/<sha256>` using an atomic hard link. Concurrent Hosts verify and reuse identical content. Drafts hold references only. **Completed uploads stay on disk** even if the draft is discarded, submission fails or the last reference is deleted. Deleting a conversation revokes its download URLs. Copy originals into a workspace before editing.

Cancellation and transfer failures remove partial files. A crash may leave temporary files. Stop all Hosts sharing the Home before clearing `tmp/`. The filesystem must support hard links.

## Profile entries

- `attachments` provides the replaceable store. Without it, [Sessions](../../session/sessions/README.md) still opens, forks and deletes history. Image preparation and complete exports fail explicitly if they need unavailable bytes.
- `attachment-history` supplies historical previews, authenticated downloads and model input. File names and read-only paths accompany their user message in the model request. Inline images are marked. A later projection that replaces the content also replaces these annotations.
- `attachment-input` supplies uploads and draft controls. Disabling it cancels active transfers without disabling historical access, text or `@`.
