# session-selection

English | [中文](README.zh.md)

Owns the selected workspace, active conversation and current visit signal in one browser. Switching a visit does not stop independent readers of the previous conversation.

Choosing a workspace preserves its active visit when it is already selected. Starting a new conversation starts one blank visit in the requested or default workspace; repeating it renews the visit signal without discarding the draft. Deletion and catalog refresh reconcile the selection without starting another visit at the same location.

- types only: `@catyugu/mini-harness/session-selection/client` (`SelectionState`, `SelectionPort`).
- Browser: `@catyugu/mini-harness/session-selection/frontend/browser`.
