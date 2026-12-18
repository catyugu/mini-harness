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

- [client-sessions](client-sessions/README.md): Retains individual session mirrors, including a session not selected in the UI.
- [record-owner](record-owner/README.md): Resolve the producing Fiber to a stable record owner.
- [session-event](session-event/README.md): Identity and decoding of a posted conversation event.
- [session-event-delivery](session-event-delivery/README.md): Branch-aware event delivery and acknowledgements.
- [session-selection](session-selection/README.md): Owns the active workspace, conversation and selection lifetime.

[session-title](session-title/README.md) names the first input. Optional [ai-session-title](ai-session-title/README.md) generates a short title; Sessions protects manual edits.
