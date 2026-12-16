# Session FS

English | [中文](README.zh.md)

The base `session-fs` Entry provides `harnessSessionPersistence`. It stores per-conversation JSON metadata, JSONL history and original uploads addressed by content. A validated local upload directory is an optional persistence capability, not a portable assumption.

It checks identity when indexing, reading and reopening. Symbolic links, aliased hard links, replaced files and truncation of acknowledged bytes are rejected. After validating the complete prefix, writable recovery may discard an incomplete last line. Cleanup can repeat a removal safely.

See [native storage](../../../docs/session-log.md) for paths and durability and [Sessions](../sessions/README.md) for replacing this provider.

Only the writer holding `sessions/<id>.lock` may repair or append. Closing releases the lease. Each reader pins a prefix; later opens can see external appends. A new conversation flushes its staged metadata, history and originals before publishing its header. Forks own independent copies.

A list holds `sessions/.membership.lock` in shared mode while it samples the cleanup journal and reads headers. Publication, rename and removal commit under an exclusive lease. Removal first claims all target IDs in order without waiting, then rechecks generations and descendants. One durable journal update hides the tree. Scope cleanup runs outside the membership lease while the target IDs stay reserved. Recovery can retry until all affected headers are durably gone.
