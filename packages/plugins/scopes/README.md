# Profile scopes

Scope identities and persistent bindings are owned here. Import `@catyugu/mini-harness/scopes`.

## Scope contracts

A `ScopeKey` is an opaque object compared by identity. `createScopeKey` creates it and can read its parent from the owning domain. `tagScope` attaches an existing key to a Context whose lifetime is already owned by Cordis. Scope routing does not grant filesystem or process access.

`rankScoped` selects visible ancestry and orders it by nearest scope, then descending priority. `sameRank` lets a capability owner diagnose an ambiguous tie. `scopeTarget` includes unscoped listeners and listeners on the target's ancestry while preserving the caller's existing event filter. `ScopedLayers` enforces one named contribution per scope and returns nearest layers first; the consuming registry decides how those layers combine.

The optional [`@catyugu/mini-harness/plugins/profile-scopes`](src/scope-binding.ts) entry provides `harnessProfileScopes`. It resolves persistent addresses, such as `session:<id>`, through domain-owned Cordis services and reconciles configured groups in the shared Entry Tree. Its activation-owned composer binds child Entry declarations within the same Loader transaction as every other group.

Domain owners register address resolvers through `harnessProfileScopes.register(owner, namespace, resolve)` and call `changed` when a resource's membership or parent changes. Runtime callers use `resolve` to wait for and obtain a configured Context. Lifecycle callbacks cannot wait on their own composition. `address` exposes persistent ancestry; `forget` removes resource declarations and their private data. See the [scoped providers reference](../../../docs/scoped-providers.md) and [scope binding tests](../../../test/plugins/profile-scopes.test.ts).

