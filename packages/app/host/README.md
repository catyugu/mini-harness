# Host

Host owns exclusive Home process lifetime, authenticated local status/stop, terminal signals and detached spawning. It starts the selected [Profile](../profile/README.md) under the instance lease, forwards its launch facts and coordinates shutdown and lock release.

The root CLI selects the Profile and composes its plugin options. Read-only inspection does not acquire the instance lock. Package operations and template replacement require exclusive Home ownership.

`process.ts` controls the instance; `runtime.ts` owns the process-level startup and shutdown sequence. Detached launch starts only one real composition in the child; the parent waits for authenticated readiness or child failure before reporting the result. Active plugins can contribute status text through `harness/status`. The launcher does not read plugin resources.

See [Profiles](../../../docs/profiles.md), [Getting started](../../../docs/user/getting-started.md) and [process tests](../../../test/system/detached.test.ts).
