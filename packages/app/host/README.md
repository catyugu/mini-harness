# Host

English | [中文](README.zh.md)

Host starts each [Profile](../../profile/profile/README.md) under a fresh ID. In the canonical Home, `instances/<id>.json` stores a private loopback endpoint and a separate random secret. A live process holds `instances/<id>.lease`. Discovery verifies live endpoints; a free lease permits crash cleanup. The ID is public, not a credential. Neither PID nor Profile is a control target.

Launchers validate plugin options once per process under `.admission.lock`. The serving process releases it after initialization and publication of the starting instance, before activation. A closing instance releases its own lease without waiting for admission. Package operations and template replacement hold it through the entire offline change and reject any live or unverifiable owner. Killing the launcher does not release a running maintenance operation. If its worker also dies, the Home remains closed: verify that the worker and all writers have stopped, inspect the Profile, then remove the Home’s `.maintenance.pending` marker before restarting. Ordinary inspection needs no exclusive Home. Data owners, not Host, coordinate shared state.

The launcher composes declared CLI options without reading plugin resources. For `--detached` the child alone activates the composition. The parent waits for authenticated readiness or failure; it does not start a second graph. Plugins contribute details to `status` with `harness/status`. Stop authenticates the target directly, without invoking these callbacks. See [startup and shutdown](../../../docs/user/getting-started.md).
