# Session FS

Session FS provides `harnessSessionPersistence` in the base Profile. It stores the conversation catalog as JSON, each conversation history as JSONL, and original attachments by SHA-256 content identity.

The plugin owns file layout, path validation, checksums, byte-offset indexes and flushes. It rejects symlinks and aliased hardlinks. While a history is indexed, the provider checks file identity on reads and reopen, and rejects recovery if the acknowledged bytes are truncated. Recovery can discard an incomplete final line after validating the complete prefix with Sessions. The same writer and attachment APIs support snapshot initialization. Physical cleanup covers history and owned attachments and can be repeated during recovery.

See the [native storage reference](../../../docs/session-log.md) for paths, framing and durability. The [Sessions documentation](../sessions/README.md#providing-persistence) describes replacing the provider.
