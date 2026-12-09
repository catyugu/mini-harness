# Session FS

Session FS provides `harnessSessionPersistence` in the base Profile. It stores the catalog as JSON and conversation histories as JSONL. Sessions owns original uploads independently.

The plugin owns file layout, path validation, checksums, byte-offset indexes and flushes. It rejects symlinks and aliased hardlinks. While a history is indexed, the provider checks file identity on reads and reopen, and rejects recovery if the acknowledged bytes are truncated. Recovery can discard an incomplete final line after validating the complete prefix with Sessions. History removal is safe to repeat during cleanup recovery.

See the [native storage reference](../../../docs/session-log.md) for paths, framing and durability. The [Sessions documentation](../sessions/README.md#providing-persistence) describes replacing the provider.
