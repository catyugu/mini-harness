# Session FS

Session FS provides `harnessSessionPersistence` in the base Profile. It stores the conversation catalog as JSON, each conversation history as JSONL, and original attachments by SHA-256 content identity.

The plugin owns file layout, path validation, checksums, byte-offset indexes and flushes. It checks for symlinks, aliased hardlinks and files replaced while open. Recovery can discard an incomplete final line after validating the complete prefix with Sessions. Physical deletion covers history and owned attachments and can be repeated during recovery.

See the [native storage reference](../../docs/session-log.md) for paths, framing and durability. The [Sessions documentation](../sessions/README.md#providing-persistence) describes replacing the provider.
