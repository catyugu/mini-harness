# Models

Models owns the Pi adapter, independently configured provider Entries and their management API. Model routing, recent selection and credentials retain their own owners. External providers contribute through the public source/adapter contract.

## Model contributions

[`@catyugu/mini-harness/llm`](../llm/src/api.ts) exposes `ModelSource` and `ModelCatalogPort`. A source lists discoverable models and resolves a choice together with its capabilities; optional `available()` can wait for asynchronous availability information. [`@catyugu/mini-harness/llm/vocabulary`](../llm/src/shared/vocabulary.ts) defines model choices and capability records.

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

## Provider Entries and credentials

The [base Profile](../../../profiles/base.patch.yml) declares each native provider as a separate `@catyugu/mini-harness/plugins/model-provider` Entry. Its Config contains its stable credential `id` and optional endpoint/model overrides. The Pi adapter supplies read-only native templates; it does not register an aggregate provider source. An example custom provider is:

```yaml
- insert:
    - id: provider-local
      name: @catyugu/mini-harness/plugins/model-provider
      config:
        id: local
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

Each Entry registers its own `ModelSource` and a matching immutable provider generation with `harnessModels`. A request binding retains that generation. Replacing, disabling or removing the Entry cancels its owned requests through Cordis; a stream never resolves a newer provider halfway through a request. Scope and priority selection are owned exclusively by `harnessModels`. The management registry holds live Entry references and their explicit IDs, not another routing catalog.

Omitted native `models` inherits the Pi template; `models: []` intentionally publishes an empty catalog. An edited native derivative records `templateId`, preserving its protocol and native metadata independently of display names and reordered models. A missing template rejects activation and the Profile transaction rolls back. Independent models use the provider connection. `thinkingLevelMap`, `compat` and `cost` use Pi's actual schemas, with compatibility checked against the selected protocol.

**Settings → Model** supports custom and native providers, API keys, endpoints, protocol selection, manual model creation, capabilities, ordering and discovery. Changing a custom protocol asks before clearing incompatible model settings. **Restore default models** changes only the draft until Save. Draft discovery changes no persistent state: the entered key wins, otherwise the explicitly selected Entry's saved key can test a changed endpoint; environment and native credentials are used only for that saved connection. Retained discovered models keep their metadata, and models absent from the discovery listing remain in the draft.

Every existing-provider edit and removal carries its `entryId` and configuration `version`. The Profile owner checks the version in the same serialized operation that validates, reconciles and writes the whole provider Config. Public model metadata is replaced as a complete value; private `apiKeyEnv` and `headers` source expressions remain untouched. Restoring inherited configuration removes this target's override and preserves the inherited raw expressions. There is no aggregate provider diff or source-rewrite service.

Credentials belong to `.credentials.yaml` (`version: 1`, `refs`, `records`) under `llm-pi-ai/<provider-id>`. Keys never enter Profile Config or management responses. Blank key input preserves a saved key. Disabling or reconfiguring a provider Entry preserves its credential. Removing a native provider disables its inherited Entry and keeps the credential for re-enablement. Explicitly deleting a custom provider removes its saved credential after the Profile commit, unless another Entry still references that stable provider ID. Credential writes and Profile writes have separate durable owners; a failed credential write does not undo an already accepted Profile commit.

Removed native providers remain available in **Add provider**. Management reads their disabled Profile declaration and native template without activating a model source or authentication task. Saving re-enables the same Entry and retains its stored credential, with configuration and enablement checked against one version in one Profile transaction. Disabled parent groups remain disabled.

One Provider instance owns one authentication task. Activation or a committed credential change starts it; ordinary catalog reads join existing work. Replaced checks abort and drain their predecessors, and removal drains the Entry's remaining work. The native five-second deadline is per provider. Errors leave only that provider unconfigured and retain its saved credential. The Pi credential bridge serializes asynchronous updates over the shared credential document. Native templates and protocol execution have one application owner, even when provider Entries are scoped.

## 提供方条目与配置

每个提供方都由独立的 `model-provider` Cordis 条目管理。内置配置只声明提供方 ID，模型定义仍来自 Pi 的只读模板。自定义提供方在同一条目中声明协议、端点、凭据引用和模型目录。可单独启用、禁用、覆盖和移除任意提供方；作用域选择只由 `harnessModels` 决定。

绑定一次模型请求时会固定提供方配置代次。条目被替换或停用时，Cordis 取消该条目拥有的请求，流式调用不会转向更新后的全局配置。管理接口返回明确的 `entryId` 和配置版本，保存与移除都需要提交该版本。版本冲突、配置验证失败和激活失败不会写入配置文件。

省略内置提供方的 `models` 表示继承 Pi 模板，空数组表示主动清空目录。原生衍生模型通过 `templateId` 保留协议和模型元数据。界面支持端点修改、API 密钥、手工模型、发现模型、拖动排序、能力设置和恢复默认模型。发现操作只更新草稿；保存才提交完整条目配置。

密钥始终由独立的 `.credentials.yaml` 文档拥有，按稳定的提供方 ID 保存。配置文件与浏览器响应不含密钥；停用或修改条目保留凭据，移除内置提供方属于停用继承条目，也保留凭据。显式删除自定义提供方时，在 Profile 提交成功后删除其已保存凭据；仍被其他条目引用的凭据会保留。私有字段中的原始表达式会保留，恢复继承配置也保留原始表达式。每个条目独立拥有有时限的认证任务，目录读取只等待已有任务，不重新触发认证检查。

移除的内置提供方仍可从“添加提供方”恢复。管理界面只读取已停用的 Profile 声明和原生模板，不创建模型来源或认证任务。保存时在同一次版本校验事务中更新配置并重新启用原条目，继续使用已保存的凭据；不会启用已停用的父分组。

## Model selection and preferences

[`@catyugu/mini-harness/llm/selection`](../llm/src/shared/selection.ts) provides model, thinking-level and image-capability selection helpers. An explicit unknown model is an error. An inherited thinking level is retained only when supported; explicit `null` clears it. New images require an image-capable model, while historical images can be presented as text placeholders.

The `model-selection` entry provides `harnessModelSelection` through `ModelSelectionPolicy` from `@catyugu/mini-harness/llm/selection`. Selection prefers explicit options, then the selected branch's model, then the application preference. The policy returns the resolved model binding and thinking level, or a reason why the selection is unavailable. The default Conversation strategy passes explicit `{ models, recent }` values from the actual scope, along with requested options and the branch selection. Policies consume these read-only capabilities instead of an arbitrary Cordis Context; a replacement can capture other dependencies declared by its own plugin. Admission and execution share the same choice semantics.

The optional `harnessModelPreference` tracks the recent application choice. It observes `conversation/input-delivered` and remembers the effective model only for an explicit user selection; inherited choices and programmatic inputs do not overwrite it. The browser reads the current preference, which the plugin persists as its native Config. The catalog publishes source and adapter changes directly. The preference service returns the persisted choice independently of catalog availability. Selection resolves it in the caller's scope, and the model directory presents it only while the choice is visible. Transient catalog changes do not erase a user choice. Observation failures are logged without failing the committed operation. A rejected preference update leaves the previous accepted choice and does not fail an accepted run.

## Verification

[Adapter tests](tests/adapter.test.ts) cover native protocol conversion, credentials, refresh failures and cancellation. [Preference tests](../../../test/system/model-persistence.test.ts) cover scoped runs, restarts and failed writes. See [scoped providers](../../../docs/scoped-providers.md), [configuration](../../../docs/configuration.md) and the [package index](../../../docs/packages.md).

The browser [`miniModels` service](../../client/models/src/browser/api.ts) owns the model catalog and validates Composer submissions. The Models feature owns the ordinary Composer model seat and its root, model, thinking-level and detail panes. Its `conversation.model.label`, `.options` and `.pane` children support inline labels and menu extensions. Settings use controlled native fields over the injected catalog. The Composer previews its draft selection from that same catalog. On delivery, the server resolves the model and thinking level in the conversation scope and records the effective selection in the transcript.

The Composer keeps the two-level menu from [DSH ModelSelect](https://github.com/deepseek-ai/deepseek-harness/blob/741a7ae1a55f760398cf93ae3fd9dbd97cb07e90/packages/client/ui-model-selection/src/client/ModelSelect.tsx): Model and Thinking level open their respective panes, with model options grouped by provider. The model pane always offers search, including small catalogs. Search matches each query word as a case-insensitive substring of any configured provider or model name/ID; clearing it restores all provider groups. The search field stays visible while results scroll, and choosing a model closes the menu and returns focus to its trigger. The menu is 320px wide on desktop and constrained by the available viewport on narrow screens.
