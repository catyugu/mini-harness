# Session FS

English | [中文](README.zh.md)

The base `session-fs` Entry provides `harnessSessionPersistence`. It stores one private version 3 catalog, a JSONL history per conversation and content-addressed uploads. A validated local upload directory is an optional persistence capability, not a portable assumption.

It checks identity when indexing, reading and reopening. Symbolic links, aliased hard links, replaced files and truncation of acknowledged bytes are rejected. After validating the complete prefix, writable recovery may discard an incomplete last line. Cleanup can repeat a removal safely.

Before publication, Session FS copies an original from a sealed file and publishes it atomically by content ID. A fork copies referenced originals directly. Downloads stream the bytes instead of collecting the whole file in the JS heap.

See [native storage](../../../docs/session-log.md) for paths and durability and [Sessions](../sessions/README.md) for replacing this provider.

Only the writer holding `sessions/<id>.lock` may repair or append. Closing releases the lease. Each reader pins a prefix; later opens can see external appends. Forks own independent copies of uploaded files.

An update rereads `sessions.json` under its exclusive lease and atomically replaces it. A list sees one complete version. The same `pendingCleanup` entries cover a creation interrupted before publication and resources left after deletion. Creating a snapshot flushes history and originals before publication. Deletion claims all target IDs in order, rechecks generations and descendants, then unpublishes the tree in one commit. Scope cleanup holds the ID leases, not the catalog lease. Recovery retries cleanup without publishing incomplete data.
