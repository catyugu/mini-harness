# Plugin API

Plugin API defines configuration, runtime scopes and plugin-private services. It supplies Profile Scopes and Plugin Data. The vendored [Include](../../../vendor/cordis-include/src/index.ts) owns Profile persistence, and Cordis owns service injection, events and activation lifetimes. See [Host](../../app/host/README.md) and [Cordis](../../../docs/cordis.md).

## Public SDK

External plugins import the following root-package exports. The workspace package name is not an installed SDK entry.

| Import                              | Contract                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `mini-harness/configuration`        | [Native configuration validation](src/configuration.ts), persistent `ScopeAddress` and `ProfileScopes` bindings.                     |
| `mini-harness/scopes`               | [Opaque scope identities](src/scopes.ts), ancestry, contribution ranking and event targeting.                                        |
| `mini-harness/plugin-data`          | [PluginData, PluginSecrets and service declarations](src/services.ts), including `harnessPluginSettings` and `harnessPluginChanges`. |
| `mini-harness/plugin-configuration` | [PluginConfiguration](src/shared/plugin-configuration.ts) and Entry-owned configuration handles.                                     |

Use `defineConfig` as a plugin's native Cordis `Config` export. It clones the candidate, applies JSON Schema defaults, validates synchronously, then runs an optional semantic refinement. Its `jsonSchema` describes the validation contract; browser configuration views are authored separately by each plugin. The [settings cookbook](../../../docs/cookbook/adding-a-settings-page.md) and [greeting example](../../../docs/examples/greeting-service/plugin.ts) show complete declarations.

## Scope contracts

A `ScopeKey` is an opaque object compared by identity. `createScopeKey` creates it; `setScopeParent` changes its ancestry and rejects cycles. `tagScope` attaches an existing key to a Context whose lifetime is already owned by Cordis. Scope routing does not grant filesystem or process access.

`rankScoped` selects visible ancestry and orders it by nearest scope, then descending priority. `sameRank` lets a capability owner diagnose an ambiguous tie. `scopeTarget` includes unscoped listeners and listeners on the target's ancestry while preserving the caller's existing event filter. `ScopedLayers` enforces one named contribution per scope and returns nearest layers first; the consuming registry decides how those layers combine.

The optional [`mini-harness/plugins/profile-scopes`](src/scope-binding.ts) entry provides `harnessProfileScopes`. It resolves persistent addresses, such as `session:<id>`, through domain-owned Cordis services and reconciles configured groups in the shared Entry Tree. Its activation-owned composer binds child Entry declarations within the same Loader transaction as every other group.

Domain owners register address resolvers through `harnessProfileScopes.register(owner, namespace, resolve)` and call `changed` when a resource's membership or parent changes. Runtime callers use `prepare` before taking a configured `context`. Lifecycle callbacks cannot wait on their own composition. `address` exposes persistent ancestry; `forget` removes resource declarations and their private data. See the [scoped providers reference](../../../docs/scoped-providers.md) and [scope binding tests](../../../test/plugins/profile-scopes.test.ts).

## Configuration, data and observations

`PluginConfiguration` reads the owning Entry's effective configuration. `set` and `patch` go through the host's validated update transaction; a patch changes its fields together. `subscribe` reports committed value changes and is disposed with the caller. Handles are bound to both the caller and Entry lifetime, clone read values, and reject writes during plugin setup or after disposal.

The base bundle loads [`mini-harness/plugins/plugin-data`](src/data.ts), which provides `harnessPluginData`, `harnessPluginSecrets` and `harnessPluginSettings`. Data and secrets are namespaced by Entry ID and persistent scope under `plugin-data/` in the application home. Disabling an Entry retains its data. Forgetting a scope removes its data. Private names must start with a lowercase letter and may contain lowercase letters, digits and hyphens, up to 64 characters. Secret values are limited to 16 KiB of UTF-8 and stored in owner-only files on Unix and protected by DPAPI on Windows.

The Web Gateway supplies `harnessPluginChanges.invalidate()` for notifying browser projections that a plugin's data changed. See [UI Gateway](../../web/ui-gateway/README.md).

## Internal composition contracts and tests

[descriptor.ts](src/descriptor.ts) defines presentation and browser resource metadata. [profile.ts](src/profile.ts) defines launch contracts. The [Include contract](../../../vendor/cordis-include/src/profile.ts) owns the Profile service and Loader binding.

[Composition tests](../../../test/plugins/composition.test.ts), [lifecycle tests](../../../test/plugins/lifecycle.test.ts) and [live-settings tests](../../../test/system/live-settings.test.ts) cover scope selection, configuration rollback and lifetime. [Plugin development](../../../docs/plugins.md) documents module packaging; the [Task notes example](../../../docs/examples/task-notes/README.md) consumes these contracts from an external package.
