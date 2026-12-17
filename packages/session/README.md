# Session history and storage

English | [中文](README.zh.md)

A branch, an owned child session and a stored file have different lifetimes. Change how data is stored without changing the identity rules.

| Package                                    | Responsibility                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------- |
| [sessions](sessions/README.md)             | Owns identities, ancestry, history branches, resource lifetime and deletion.    |
| [session-fs](session-fs/README.md)         | Persists the catalog and JSONL history on disk.                                 |
| [session-export](session-export/README.md) | Streams portable session history and referenced originals.                      |
| `session-data`                             | Session metadata and its wire schema.                                           |
| `session-log`                              | Typed log records and the read/write port.                                      |
| `record-presentation`                      | Public record presentation and live display contract.                           |
| `session-record-view`                      | Validate presentation and project displayed records.                            |
| `session-store`                            | Replaceable persistence contract and snapshot validation.                       |
| `session-jsonl`                            | Versioned JSONL history encoding used by the file backend and portable exports. |
| `session-projection`                       | Incremental projections over a session log.                                     |
| `session-http`                             | HTTP adapter and its shared endpoint schema.                                    |
