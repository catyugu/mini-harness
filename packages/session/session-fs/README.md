# Session FS

English | [中文](README.zh.md)

The base `session-fs` Entry provides `harnessSessionPersistence`. It stores a JSON catalog, one JSONL history per conversation and original uploads addressed by content. A validated local upload directory is an optional persistence capability, not a portable assumption.

It checks identity when indexing, reading and reopening. Symbolic links, aliased hard links, replaced files and truncation of acknowledged bytes are rejected. After validating the complete prefix, writable recovery may discard an incomplete last line. Cleanup can repeat a removal safely.

See [native storage](../../../docs/session-log.md) for paths and durability and [Sessions](../sessions/README.md) for replacing this provider.

Only the writer holding `.session-locks/<id>` may repair or append. Readers inspect a complete prefix and refresh the index after external appends. Closing the writer releases the lease. `sessions.json.lock` guards a fresh catalog edit, never a network request, a resource drain or a wait for a session. A new snapshot is created exclusively and flushed once before publication. A reservation permits creating, checking removal and removing only its own IDs until disposal. It covers publication and failure cleanup without holding the catalog lock across a wait. Deletion reserves the whole tree in ID order without waiting, rechecks membership and the creation timestamp of each conversation after draining resources, and fails before removal if any writer is busy. Each conversation owns its own originals, including fork copies.
