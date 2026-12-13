# Models

Models owns one Pi integration, its provider connections and their management interface. Model routing, recent selection and credentials retain their own owners. External providers contribute through the public source/adapter contract.

## Model contributions

[`@catyugu/mini-harness/llm`](../llm/src/index.ts) exposes `ModelSource` and `ModelCatalogPort`. A source lists discoverable models and resolves a choice together with its capabilities; optional `available()` can wait for asynchronous availability information. [`@catyugu/mini-harness/llm`](../llm/src/index.ts) defines model choices and capability records.

Inject `harnessModels` and register a source with its matching [LLM adapter](../llm/README.md):

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import type { LlmAdapter } from '@catyugu/mini-harness/llm';
import type { ModelSource } from '@catyugu/mini-harness/llm';

export function registerProvider(ctx: Context, source: ModelSource, adapter: LlmAdapter) {
  ctx.harnessModels.register(source, adapter);
}
```

The model runtime registers each source with its adapter in a single contribution. The nearest scope wins, then higher priority. Equal-ranked matches are unavailable. `harnessModels.registerOverride` supplies transport for matching choices while retaining the winning model definition. A mutable source publishes `models/source-changed` with `catalog` for structural changes or `auth` for authentication changes. The runtime reports structural changes through `models/catalog-changed`. Model preferences revalidate on source updates and completed Profile reconciliation. Authentication changes publish `models/auth-changed` without revalidating the recent choice. The Web-only `model-admin` entry updates the browser projection when the catalog, authentication state, or recent model changes and after a Profile transaction commits. Management reads wait for Loader settlement so Entry metadata and saved configuration versions agree.

A source may resolve a dynamic model ID that it does not enumerate. A transport override uses an `accepts` predicate that checks the requested model without calling the aggregate catalog. See [adding a model provider](../../../docs/cookbook/adding-a-model-provider.md) for a complete extension workflow.

## Pi configuration and credentials

The [base Profile](../../../profiles/base.patch.yml) enables one `@catyugu/mini-harness/models/pi` plugin. Its default application configuration exposes Pi's native chat models without enumerating providers. Its sparse `providers` mapping contains only overrides and independent custom connections:

```yaml
- id: pi
  config:
    providers:
      deepseek:
        enabled: false
      openai:
        baseUrl: https://example.com/v1
      local:
        name: Local API
        api: openai-completions
        baseUrl: http://127.0.0.1:8000/v1
        apiKeyEnv: LOCAL_API_KEY
        models:
          - id: local-model
            name: Local model
            input: [text]
            reasoning: false
            contextWindow: 32768
            maxTokens: 4096
```

The mapping key is the provider identity, shared with the credential namespace. Omitted native `models` inherits Pi's catalog; an explicit empty array publishes no models. Native derivatives specify `templateId` to preserve the template protocol and metadata. Independent models use the connection protocol. For a native catalog containing multiple protocols, new independent models use a standard compatible protocol when available; unsupported combinations are rejected. `thinkingLevelMap`, `compat` and `cost` use Pi's actual schemas.

Each enabled connection contributes its own generation to `harnessModels`. A configuration update validates the candidate and replaces only changed generations. Existing bindings through other connections are unaffected. Removal withdraws the selected contribution and aborts its authentication work. A scoped Pi plugin contributes only the connections explicitly configured in that scope, using the same priority and scope resolution as third-party plugins. Disable the application Pi entry without disabling independent model plugins.

**Settings → Model** manages native and custom connections; **Settings → Plugins** manages the single Pi integration. Save and removal use the provider ID and a revision of its raw configuration, checked inside the Profile owner's serialized edit. Different providers can be edited independently; stale changes to the same provider are rejected. Private credential references and header expressions, other providers and unrelated settings are preserved. Restore removes native overrides rather than copying defaults. Discovery updates only the draft: an entered key wins; a saved custom API key can test an edited endpoint, but ambient or native credentials are used only for their saved connection. OAuth credentials are not forwarded to generic listing endpoints.

The shared `.credentials.yaml` document owns secrets under `llm-pi-ai/<provider-id>`. Blank key input preserves the saved value. Native disablement retains credentials and the provider remains available for re-enablement. Custom deletion removes its credential after the Profile commit only if no other configured Pi instance references that ID. Profile and credential commits are separate durable operations. Pi's asynchronous credential bridge serializes writes across instances; a provider's bounded authentication task is refreshed on its own credential changes and ordinary listing joins existing work.

## 提供方配置

默认 Profile 只启用一个 Pi 插件；原生模型目录来自 Pi。通过 `providers` 映射声明稀疏覆盖、自定义连接和原生提供方停用状态。省略 `models` 继承原生目录，显式空数组表示清空。恢复默认值删除覆盖而不是复制默认目录。作用域内的 Pi 实例只注册显式配置的连接，模型选择仍由 `harnessModels` 负责。

配置更新仅撤回变更的提供方代次，其他提供方的请求不受影响。设置界面以提供方 ID 和配置版本编辑连接，保留其他连接和私有表达式。凭据由独立的 `.credentials.yaml` 文档拥有；停用原生提供方保留凭据，删除自定义连接后仅在没有其他引用时移除凭据。

## Model selection and preferences

[`@catyugu/mini-harness/llm`](../llm/src/index.ts) provides model, thinking-level and image-capability selection helpers. An explicit unknown model is an error. An inherited thinking level is retained only when supported; explicit `null` clears it. New images require an image-capable model, while historical images can be presented as text placeholders.

The `model-selection` entry provides `harnessModelSelection` through `ModelSelectionPolicy` from `@catyugu/mini-harness/llm`. Selection prefers explicit options, then the selected branch's model, then the application preference. The policy returns the resolved model binding and thinking level, or a reason why the selection is unavailable. The default Conversation strategy passes explicit `{ models, recent }` values from the actual scope, along with requested options and the branch selection. Policies consume these read-only capabilities instead of an arbitrary Cordis Context; a replacement can capture other dependencies declared by its own plugin. Admission and execution share the same choice semantics.

The optional `harnessModelPreference` tracks the recent application choice. It observes `conversation/input-delivered` and remembers the effective model only for an explicit user selection; inherited choices and programmatic inputs do not overwrite it. The browser reads the current preference, which the plugin persists as its native Config. The catalog publishes source and adapter changes directly. The preference service returns the persisted choice independently of catalog availability. Selection resolves it in the caller's scope, and the model directory presents it only while the choice is visible. Transient catalog changes do not erase a user choice. Observation failures are logged without failing the committed operation. A rejected preference update leaves the previous accepted choice and does not fail an accepted run.

## Verification

[Adapter tests](tests/adapter.test.ts) cover native protocol conversion, credentials, refresh failures and cancellation. [Preference tests](../../../test/system/model-persistence.test.ts) cover scoped runs, restarts and failed writes. See [scoped providers](../../../docs/scoped-providers.md), [configuration](../../../docs/configuration.md) and the [package index](../../../docs/packages.md).

The browser [`miniModels` service](src/browser/models.ts) owns the model catalog and validates Composer submissions. The Models feature owns the ordinary Composer model seat and its root, model, thinking-level and detail panes. Its `conversation.model.label`, `.options` and `.pane` children support inline labels and menu extensions. Settings use controlled native fields over the injected catalog. The Composer previews its draft selection from that same catalog. On delivery, the server resolves the model and thinking level in the conversation scope and records the effective selection in the transcript.

The Composer keeps the two-level menu from [DSH ModelSelect](https://github.com/deepseek-ai/deepseek-harness/blob/741a7ae1a55f760398cf93ae3fd9dbd97cb07e90/packages/client/ui-model-selection/src/client/ModelSelect.tsx): Model and Thinking level open their respective panes, with model options grouped by provider. The model pane always offers search, including small catalogs. Search matches each query word as a case-insensitive substring of any configured provider or model name/ID; clearing it restores all provider groups. The search field stays visible while results scroll, and choosing a model closes the menu and returns focus to its trigger. The menu is 320px wide on desktop and constrained by the available viewport on narrow screens.
