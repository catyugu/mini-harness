# Plugin API

Plugin API defines configuration, runtime scopes and plugin-private services. It supplies Profile Scopes and Plugin Data. The vendored [Include](../../../vendor/cordis-include/src/index.ts) owns Profile persistence, and Cordis owns service injection, events and activation lifetimes. See [Host](../../app/host/README.md) and [Cordis](../../../docs/cordis.md).

## Public SDK

External plugins import the following root-package exports. The workspace package name is not an installed SDK entry.

| Import                                                  | Contract                                                                                                         |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `@catyugu/mini-harness/plugin-api/config-schema`        | Browser-safe public/editable Config schema annotations.                                                          |
| `@catyugu/mini-harness/plugin-api/configuration`        | [Native configuration validation](src/configuration.ts), persistent `ScopeAddress` and `ProfileScopes` bindings. |
| `@catyugu/mini-harness/plugin-api/scopes`               | [Opaque scope identities](src/scopes.ts), ancestry, contribution ranking and event targeting.                    |
| `@catyugu/mini-harness/plugin-api`                      | [PluginData, PluginSecrets and service declarations](src/index.ts).                                              |
| `@catyugu/mini-harness/plugin-api/plugin-configuration` | [Helpers](src/shared/plugin-configuration.ts) for finding the owning Entry's Fiber.                              |

Use `defineConfig` as a plugin's native Cordis `Config` export. It clones the candidate, applies JSON Schema defaults, validates synchronously, then runs an optional semantic refinement. Its `jsonSchema` describes validation and public/editable fields. `publicConfigSchema` marks an explicitly public object. Client types derive from the same object schema, and browser views remain plugin-owned. The [settings cookbook](../../../docs/cookbook/adding-a-settings-page.md) and [greeting example](../../../docs/examples/greeting-service/plugin.ts) show complete declarations.

## Scope contracts

A `ScopeKey` is an opaque object compared by identity. `createScopeKey` creates it and can read its parent from the owning domain. `tagScope` attaches an existing key to a Context whose lifetime is already owned by Cordis. Scope routing does not grant filesystem or process access.

`rankScoped` selects visible ancestry and orders it by nearest scope, then descending priority. `sameRank` lets a capability owner diagnose an ambiguous tie. `scopeTarget` includes unscoped listeners and listeners on the target's ancestry while preserving the caller's existing event filter. `ScopedLayers` enforces one named contribution per scope and returns nearest layers first; the consuming registry decides how those layers combine.

The optional [`@catyugu/mini-harness/plugins/profile-scopes`](src/scope-binding.ts) entry provides `harnessProfileScopes`. It resolves persistent addresses, such as `session:<id>`, through domain-owned Cordis services and reconciles configured groups in the shared Entry Tree. Its activation-owned composer binds child Entry declarations within the same Loader transaction as every other group.

Domain owners register address resolvers through `harnessProfileScopes.register(owner, namespace, resolve)` and call `changed` when a resource's membership or parent changes. Runtime callers use `resolve` to wait for and obtain a configured Context. Lifecycle callbacks cannot wait on their own composition. `address` exposes persistent ancestry; `forget` removes resource declarations and their private data. See the [scoped providers reference](../../../docs/scoped-providers.md) and [scope binding tests](../../../test/plugins/profile-scopes.test.ts).

## Configuration, data and observations

Host plugins read runtime configuration through the owning Fiber. Client plugins use `miniConfig` / `clientConfig` by actual Entry identity. Profile edits use the validated Profile transaction. `profile/committed` observes transactions after persistence.

The base bundle loads [`@catyugu/mini-harness/plugins/plugin-data`](src/data.ts), which provides `harnessPluginData` and `harnessPluginSecrets`. Data is namespaced by Entry ID and persistent scope under `plugin-data/` in the application home. Secrets are namespaced records in the single `.credentials.yaml` document. Disabling an Entry retains its data. Forgetting a scope removes its data. Private names must start with a lowercase letter and may contain lowercase letters, digits and hyphens, up to 64 characters. Secret values are limited to 16 KiB of UTF-8 and stored in the owner-only credential document on Unix. On Windows, restrict access to the application home with filesystem permissions.

## Internal composition contracts and tests

[descriptor.ts](src/descriptor.ts) defines plugin presentation metadata. Launch contracts belong to [Host](../../app/host/src/index.ts). The [Include contract](../../../vendor/cordis-include/src/profile.ts) owns the Profile service and Loader binding.

[Composition tests](../../../test/plugins/composition.test.ts), [lifecycle tests](../../../test/plugins/lifecycle.test.ts) and [live-settings tests](../../../test/system/live-settings.test.ts) cover scope selection, configuration rollback and lifetime. [Plugin development](../../../docs/plugins.md) documents module packaging; the [Task notes example](../../../docs/examples/task-notes/README.md) consumes these contracts from an external package.
