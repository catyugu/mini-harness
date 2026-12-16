# Profile scopes

English | [中文](README.zh.md)

`@catyugu/mini-harness/scopes` routes contributions by identity, not permission. `createScopeKey` creates an opaque `ScopeKey` with an optional parent supplied by the resource owner. `tagScope` attaches it to a Cordis-owned Context. Filesystem access and command execution still require their own authorization.

`rankScoped` orders visible ancestors nearest first, then by descending priority. `sameRank` detects ties. `scopeTarget` preserves the event filter and includes unscoped listeners plus the target’s ancestry. `ScopedLayers` allows one named contribution per scope; the consumer decides how visible layers combine.

The optional `@catyugu/mini-harness/scopes/profile-scopes` entry supplies `harnessProfileScopes`. It reconciles [persistent groups](../../../docs/scoped-providers.md) within the Loader transaction. Domain owners register address resolvers and call `changed` when membership changes. Runtime callers await `resolve`, never from lifecycle callbacks waiting on their own composition. `address` exposes ancestry; `forget` removes declarations and private data.
