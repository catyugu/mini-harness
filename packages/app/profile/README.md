# Profile

English | [中文](README.zh.md)

A Profile is a named Cordis composition, its npm environment and manifest policy. The Profile package locates and initializes it, resolves modules and owns boot and close. Include composes and persists YAML; the Loader activates entries. Profile does not depend on Host.

The CLI inspects effective declarations and imports selected Host modules to collect options before activation. A declaration can use `offlineUpgrade(home)` to detect a pending upgrade without writing. Only the serving process runs the returned function after verifying that no other instance owns the Home. Help and configuration dumps never run it. See [Profiles](../../../docs/profiles.md) for resolution, required capabilities and visible switches.

Embedders prepare the Profile and coordinate offline changes because `bootProfile()` does not register CLI control endpoints. Every launch exposes a read-only `harnessLaunch.instanceId`. Use it for diagnostics, never as a secret or a storage namespace. `bootProfile()` returns the root Context and asynchronous `close()`. Startup checks activation failures and requirements before ready, start and open. Close seals admission, quiesces, drains and disposes the graph. Plugins read immutable launch data and request shutdown through `harnessLaunch`.
