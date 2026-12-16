# Host

English | [中文](README.zh.md)

Host starts each [Profile](../profile/README.md) under a fresh ID. In the canonical Home, `instances/<id>.json` stores a private loopback endpoint and a separate random secret. A live process holds `instances/<id>.lease`. Discovery verifies live endpoints; a free lease permits crash cleanup. The ID is public, not a credential. Neither PID nor Profile is a control target.

Startup holds `.admission.lock` only through initialization and publication of the starting instance, before activation. Package operations and template replacement hold it through the entire offline change and reject any live or unverifiable owner. Ordinary inspection needs no exclusive Home. Data owners, not Host, coordinate shared state.

The launcher composes declared CLI options without reading plugin resources. For `--detached` the child alone activates the composition. The parent waits for authenticated readiness or failure; it does not start a second graph. Plugins contribute status with `harness/status`. See [startup and shutdown](../../../docs/user/getting-started.md).
