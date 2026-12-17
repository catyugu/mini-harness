# Session FS

English | [中文](README.zh.md)

The base `session-fs` Entry provides `harnessSessionPersistence`. It stores one private version 3 catalog, a JSONL history per conversation and the leases that coordinate writers.

It checks identity when indexing, reading and reopening. Symbolic links, aliased hard links, replaced files and truncation of acknowledged bytes are rejected. After validating the complete prefix, writable recovery may discard an incomplete last line. Cleanup can repeat a removal safely.

See [native storage](../../../docs/session-log.md) for paths and durability and [Sessions](../sessions/README.md) for replacing this provider.

Only the writer holding `sessions/<id>.lock` may repair or append. Closing releases the lease. Each reader pins a prefix; later opens can see external appends.

Membership changes wait asynchronously for the catalog lease (up to two seconds), never retrying a commit. An update rereads `sessions.json` under its exclusive lease and atomically replaces it. Listing and lookup see one complete version without waiting for unrelated writes. A writer verifies its generation under the ID lease. A reader keeps the shared catalog lease until it pins its history file. The same `pendingCleanup` entries cover a creation interrupted before publication and resources left after deletion. Snapshot creation flushes history before publication. Deletion claims all target IDs in order, rechecks generations and descendants, then unpublishes the tree in one commit. Scope cleanup holds the ID leases, not the catalog lease. Recovery retries cleanup without publishing incomplete data.
