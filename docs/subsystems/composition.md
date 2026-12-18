# Application composition

English | [中文](composition.zh.md)

[Host](../../packages/app/host/README.md) registers each instance and keeps offline maintenance separate from active instances. [Profile](../../packages/profile/profile/README.md) creates the root Context and launches the chosen [YAML composition](../profiles.md). Include and Loader have different jobs: one resolves and writes layers, the other owns the Entry Tree.

1. The launcher selects a Profile. Plain inspection is read-only; starts, package operations and template replacement need exclusive access. [Cordis](../cordis.md) activates consumers when their dependencies appear.
2. [Scoped providers](../scoped-providers.md) map domain identities and ancestry into groups. Their Fibers own the resulting children.
3. The editor checks the Entry version in the Loader queue. The candidate must reconcile root and scoped entries and satisfy Profile requirements before persistence. Failure rolls back runtime changes.
4. Web App publishes browser entries from active contributions and explicit selections. The browser runs its own graph. Public configuration mirrors follow Host identity independently of that roster.
5. Shutdown seals admission, quiesces work, drains requests and closes the Loader. Fibers release owned effects.
