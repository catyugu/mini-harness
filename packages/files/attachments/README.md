# Attachments

English | [中文](README.zh.md)

Choose, drop, or paste files, or use `/file`, to start [streaming uploads](../file-upload/README.md). Cancel, retry, or remove each file separately. All remaining files must be ready before sending. Switching conversations preserves the draft; `/discard` closes it. Use `@` for a live workspace path, not an attachment. [File Preview](../file-preview/README.md) opens originals.

## Storage and access

A draft belongs to its authenticated caller and target. Submission carries the Host’s proof of its current ordered draft manifest. The editable draft and the message ID are distinct. A rejected submission can be corrected and retried with the same message ID. If the earlier content already committed, an edited retry leaves the changes unsent. The client closes the draft after acceptance or discard. The store publishes each verified original before the message references it. A fork copies references, never the files. A content ID alone grants no access: download requires a matching input record in the requested conversation, even if another conversation references identical bytes.

The local store keeps one read-only original per SHA-256 digest in the Home. Cancellation and discard remove uncommitted transfers. Startup reclaims abandoned staging directories, not those leased by live instances. Deleting a conversation revokes its download URLs but **does not erase published originals**. Even a failed submission can leave a published file. Collection is explicit and offline. Copy originals into a workspace before editing.

## Profile entries

- `attachments` provides the replaceable store. Without it, [Sessions](../../session/sessions/README.md) still opens, forks and deletes history. Image preparation and complete exports fail explicitly if they need unavailable bytes.
- `attachment-history` supplies historical previews, authenticated downloads and model input. Only files in the projected request get local paths, not files on other branches or in compacted history.
- `attachment-input` supplies uploads and draft controls. Disabling it cancels active transfers without disabling historical access, text or `@`.

## Offline collection

Before first use of an empty Home, run `mini-harness attachments-gc --init` to establish its history coverage. Stop every instance before running `mini-harness attachments-gc`; it reports candidates without deleting them. Add `--apply` to remove only verified unreachable originals.

Each participating persistence backend supplies its stable dataset ID and complete locked history view through `offlineSessionHistory`. Supply a backend module for every registered dataset; `native` selects the built-in provider and is the default. The ID names the dataset, not its directory. Missing, unknown, replaced or corrupt histories and live upload leases block collection. An existing Home without this proof is not eligible.
