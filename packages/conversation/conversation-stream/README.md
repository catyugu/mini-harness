# conversation-stream

English | [中文](README.zh.md)

Defines the snapshots and ordered updates exchanged with conversation clients. Consumers detect a sequence gap and request a new snapshot rather than guessing missing events.

- Node and Browser: `@catyugu/mini-harness/conversation-stream` (`messageModes`, `applySessionEvent`).
- Wire validation: `@catyugu/mini-harness/conversation-stream/shared` (`HistoryPositionSchema`).

Messages and timeline rows are derived from `HistoryEntrySchema`. Use `SessionDelta` for sequenced mirror updates and `StreamEvent` before the publisher assigns a sequence.
