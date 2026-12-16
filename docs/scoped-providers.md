# Scoped service composition

Application, workspace and session entries use the same Cordis plugin contract. The configuration selects which services a resource inherits and where a replacement is mounted. Runtime scope identity and persistent Profile addresses are separate contracts; [Scopes](../packages/plugins/scopes/README.md) owns runtime bindings; [Include](../vendor/cordis-include/src/profile.ts) owns persistent Profile addresses.

## Configure a replacement

The [plugin composition contracts](code-style/plugin-composition.md) distinguish scope routing, contribution selection and lifetime from authorization.

At the application level, disable the existing provider and enable its replacement in one update. Two providers of the same service in one Context conflict.

The shipped base Profile includes `@catyugu/mini-harness/scopes/profile-scopes`. Include this entry in custom Profiles that use scoped composition. Declare resource groups under the scope binding Entry with the actual workspace or session ID, and use `isolate` for the services the child overrides.

```yaml
- id: core:profile-scopes
  group: true
  config:
    - id: workspace:0123456789abcdef0123456789abcdef
      name: cordis:group
      group: true
      isolate: { exampleGreeting: true }
      config:
        - id: workspace-greeting
          name: '@example/greeting'
```

Inheritance follows application → workspace → ancestor session → session. Only the named services are masked. If an isolated replacement is unavailable, the child does not fall back to its parent; removing the isolation declaration restores inheritance. Sibling scopes are unaffected. The `config` list follows the same Entry and layer rules as the top-level `plugins` list. See [Profiles](profiles.md#compose-bundles-and-entries).

The scope plugin binds configured resource addresses to Cordis groups. A scoped Entry's runtime ID follows its declaration path, including the scope binding Entry and resource address. Runtime ancestry follows session ownership and workspace membership. Fork provenance does not participate in scope resolution. Only configured scopes and the resource bindings they depend on are tracked. A rejected update reconciles the groups back to the accepted configuration.

## Resolve a configured composition

In a runtime handler, wait for the requested address to settle before using its services:

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import type { ScopeAddress } from '@catyugu/mini-harness/cordis-include/profile';
import type { ModelChoice } from '@catyugu/mini-harness/llm';
import type { ModelCatalogPort } from '@catyugu/mini-harness/llm';

export async function resolveModel(
  ctx: Context,
  address: ScopeAddress,
  choice: ModelChoice,
  signal: AbortSignal,
) {
  const scope = await ctx.harnessProfileScopes.resolve(address, signal);
  const models: ModelCatalogPort | undefined = scope.get('harnessModels');
  if (!models) throw new Error('Model catalog is unavailable');
  return models.resolve(choice);
}
```

The caller must inject `harnessProfileScopes`; the selected composition must supply the requested domain service. Resolve the Context again after configuration changes instead of caching a removed provider. The [Task notes follow-up](../examples/task-notes/src/plugin.ts) demonstrates this sequence in an authenticated route.

Preparing configuration is a runtime operation, not a plugin-setup dependency substitute. Tools, prompt sections, model catalogs and LLM adapters use the calling Cordis Context and their capability-specific contribution rules. Pass a runtime scope key explicitly only when an API needs to select another resource's contributions.

## Bind domain identities

Workspaces and Sessions own resource identity and ancestry. Each domain registers one namespace resolver with `harnessProfileScopes.register(owner, namespace, resolve)`. It resolves an address to `{ key, parent? }`, or returns `undefined` for an absent resource. After membership or ancestry changes, the owner notifies `changed(address)`.

An absent resource leaves its group inactive. Unloading a resolver owner drops the groups that depend on it and retains their configuration. Resource deletion calls `harnessProfileScopes.forget` to remove the configuration and private data. See [Session coordination](subsystems/sessions.md) for the durable deletion order.

The built-in workspace catalog, session registry and model store are application resource owners. Mount each once in the application composition. Scoped model sources, adapters and tools can inherit these resources and register their own capabilities. Plugins with independent persistent state use their entry-specific plugin data directory.

Runtime scope keys are opaque objects. Sessions exposes standing and execution identities through `scope(id)` and `runScope(id)`; workspace ancestry follows the optional Workspace provider's lifetime. The Web plugin editor manages top-level entries only. These are contribution-routing mechanisms, not access boundaries: read-only conversation policy and File Access retain their own contracts; the Process provider controls where commands run.

See [composition](subsystems/composition.md), [Plugins](../packages/plugins/plugins/README.md) and the [scoped example](../examples/greeting-service/src/tool.ts) for the cooperating owners.
