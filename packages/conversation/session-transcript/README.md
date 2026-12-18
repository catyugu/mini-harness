# session-transcript

English | [中文](README.zh.md)

Reads and writes the transcript records for user, assistant and tool messages. Read the stored message identity rather than inferring it from layout or timestamp.

- Host: `@catyugu/mini-harness/session-transcript` (`transcriptNamespace`, `isUserRecord`).

`firstUserInput(log)` returns the first identified user submission in journal order, with its entry ID and presentation. The title providers check that identity before using the submitted text or label.
