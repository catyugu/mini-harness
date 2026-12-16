# Scoped service composition

English | [中文](scoped-providers.zh.md)

Application, workspace and session entries share the same Cordis contract. The Profile specifies where to mount a replacement. [Scopes](../packages/plugins/scopes/README.md) binds runtime identities. Include owns persistent addresses. Neither route selection nor isolation grants access.

## Replace one service

At application scope, disable the original provider and enable its replacement in one transaction. Two providers in one Context conflict. To keep the parent untouched, use the base bundle’s `@catyugu/mini-harness/scopes/profile-scopes` entry, the actual resource ID and an isolated group:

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

Inheritance runs from application through workspace and ancestor sessions to the current session. Only the named service is masked. Without a replacement the isolated service stays unavailable until isolation is removed. Siblings are unaffected. A fork’s history source does not determine ownership. See [Profiles](profiles.md).

## Resolve at runtime

Inject `harnessProfileScopes` and await the requested resource before reading its services. Resolve again after changes instead of caching the former Context:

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

The [follow-up route](../examples/task-notes/src/plugin.ts) demonstrates this pattern. Resolution is not a substitute for setup dependencies. Each domain registers one namespace resolver, returns an opaque key and optional parent, and notifies `changed` when membership changes. Missing resources keep groups inactive. Unloading the resolver retains configuration. Resource deletion calls `forget` to remove declarations and private data.
