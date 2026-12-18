# conversation-submission

English | [中文](README.zh.md)

Describes an authenticated input target and the distinct submit, revise and retry requests. Use the existing message and source-entry identities; do not derive them from the HTTP request.

- types only: `@catyugu/mini-harness/conversation-submission` (`InputTarget`, `RunSubmission`).

The synchronous `conversation/compose` event maps a client-owned reference to an input part during authenticated submission, never during replay.
