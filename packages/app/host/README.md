# Host

English | [中文](README.zh.md)

Host holds the exclusive Home lease, starts the selected [Profile](../profile/README.md), handles local authenticated status and stop requests, and coordinates signals, shutdown and release. Inspection does not acquire the lease. Package operations and template replacement require exclusive ownership.

The launcher composes declared CLI options without reading plugin resources. For `--detached` the child alone activates the composition. The parent waits for authenticated readiness or failure; it does not start a second graph. Plugins contribute status with `harness/status`. See [startup and shutdown](../../../docs/user/getting-started.md).
