# Session FS

English | [中文](README.zh.md)

The base `session-fs` Entry provides `harnessSessionPersistence`. It stores a JSON catalog, one JSONL history per conversation and original uploads addressed by content. A validated local upload directory is an optional persistence capability, not a portable assumption.

It checks identity when indexing, reading and reopening. Symbolic links, aliased hard links, replaced files and truncation of acknowledged bytes are rejected. After validating the complete prefix, writable recovery may discard an incomplete last line. Cleanup can repeat a removal safely.

See [native storage](../../../docs/session-log.md) for paths and durability and [Sessions](../sessions/README.md) for replacing this provider.
