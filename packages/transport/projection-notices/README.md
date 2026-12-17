# projection-notices

English | [中文](README.zh.md)

Owns process-local revision counters and subscriptions. Its browser client reconnects to the change stream; each consumer reloads its own authoritative data.

- Node and Browser: `@catyugu/mini-harness/projection-notices/shared` (`ProjectionNoticeSchema`, `ProjectionNotice`).
- Host: `@catyugu/mini-harness/projection-notices` (`ProjectionPort`).
- Browser: `@catyugu/mini-harness/projection-notices/client` (`observeChanges`).
