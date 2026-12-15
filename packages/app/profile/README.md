# Profile

A Profile is a named Cordis composition, its npm environment and its manifest policy. It owns addressing, inspection, initialization, module resolution and runtime boot/close. Include owns YAML composition and persistence; the Loader owns activation. Profile does not depend on Host.

The CLI inspects the effective declarations and imports selected Host modules for declarative options before initialization or activation. See [Profiles](../../../docs/profiles.md) for grammar, resolution, requirements and GUI switches.

`bootProfile()` returns the root Context and an asynchronous `close()`. Embedders prepare the Profile explicitly and must own the Home exclusively when sharing durable state. Startup checks activation failures and manifest requirements before the ready/start/open lifecycle. Close seals, quiesces, drains and disposes the composition. Plugins consume the immutable launch values and shutdown signal in `harnessLaunch`.
