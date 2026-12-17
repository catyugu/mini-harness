# session-transcript

English | [中文](README.zh.md)

Reads and writes the transcript records for user, assistant and tool messages. Read the stored message identity rather than inferring it from layout or timestamp.

- Host: `@catyugu/mini-harness/session-transcript` (`transcriptNamespace`, `isUserRecord`).

The title providers read the first named user input with `firstInputText(log, entryId)`. The projection reads a journal; it cannot rename a session.
