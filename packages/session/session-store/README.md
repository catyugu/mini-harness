# session-store

English | [中文](README.zh.md)

Defines snapshots, readers, writers and reservations for a replaceable session backend. The backend chooses filesystem locks or transactions and must honor the writer lifecycle. The backend publishes a read-only ID index in catalog order and validates ownership before exposing each revision.

- Host: `@catyugu/mini-harness/session-store` (`SessionSnapshot`, `SessionSnapshotInput`).
