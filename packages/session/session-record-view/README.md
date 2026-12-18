# session-record-view

English | [中文](README.zh.md)

Validates and projects record presentations for readers. It does not open the underlying history file or own live execution.

- Host: `@catyugu/mini-harness/session-record-view` (`recordOwner`, `displayContent`, `validateRecordPresentation`).

Use `recordOwner` to resolve the producing Fiber to a stable identity, and `ownedRecord` to validate and snapshot its live display.
