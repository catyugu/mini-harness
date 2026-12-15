# Pi provider

Optional Pi transport, native catalog, custom provider connections and management UI. Generic selection and execution use [LLM](../llm/README.md) and [Models](../models/README.md).

## Pi configuration and credentials

The [base Profile](../../../profiles/base.patch.yml) enables one `@catyugu/mini-harness/provider-pi/host` plugin. Its default application configuration exposes Pi's native chat models without enumerating providers. Its sparse `providers` mapping contains only overrides and independent custom connections:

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
            thinkingLevels: { off: null, low: low, max: ultra }
            contextWindow: 32768
            maxTokens: 4096
```

The mapping key is the provider identity, shared with the credential namespace. Omitted native `models` inherits Pi's catalog; an explicit empty array publishes no models. Native derivatives specify `templateId` to preserve the template protocol and metadata. Independent models use the connection protocol. For a native catalog containing multiple protocols, new independent models use a standard compatible protocol when available; unsupported combinations are rejected. `compat` and `cost` use Pi's actual schemas.

Omit `thinkingLevels` to inherit a template (no explicit controls for independent models). An explicit mapping replaces all levels. Use `{}` for no controls, `{ high: deep }` to expose only high, and `off: null` for Pi's native off behavior. Strings such as `max: ultra` and `off: none` specify protocol values. Pi receives no reasoning option for either off or an unspecified level. Protocols can impose their own limits and remote support is checked only by making a request.

Each enabled connection contributes its own generation to `harnessModels`. A configuration update validates the candidate and replaces only changed generations. Existing bindings through other connections are unaffected. Removal withdraws the selected contribution and aborts its authentication work. A scoped Pi plugin contributes only the connections explicitly configured in that scope, using the same priority and scope resolution as third-party plugins. Disable the application Pi entry without disabling independent model plugins.

**Settings → Model** manages native and custom connections; **Settings → Plugins** manages the single Pi integration. Save and removal use the provider ID and a revision of its raw configuration, checked inside the Profile owner's serialized edit. Different providers can be edited independently; stale changes to the same provider are rejected. Private credential references and header expressions, other providers and unrelated settings are preserved. Restore removes native overrides rather than copying defaults. Discovery updates only the draft: an entered key wins; a saved custom API key can test an edited endpoint, but ambient or native credentials are used only for their saved connection. OAuth credentials are not forwarded to generic listing endpoints.

The shared `.credentials.yaml` document owns secrets under `llm-pi-ai/<provider-id>`. Blank key input preserves the saved value. Native disablement retains credentials and the provider remains available for re-enablement. Custom deletion removes its credential after the Profile commit only if no other configured Pi instance references that ID. Profile and credential commits are separate durable operations. The credential authority serializes writes across instances; a provider's bounded authentication task is refreshed on its own credential changes and ordinary listing joins existing work.

## 提供方配置

默认 Profile 只启用一个 Pi 插件；原生模型目录来自 Pi。通过 `providers` 映射声明稀疏覆盖、自定义连接和原生提供方停用状态。省略 `models` 继承原生目录，显式空数组表示清空。恢复默认值删除覆盖而不是复制默认目录。作用域内的 Pi 实例只注册显式配置的连接，模型选择仍由 `harnessModels` 负责。

配置更新仅撤回变更的提供方代次，其他提供方的请求不受影响。设置界面以提供方 ID 和配置版本编辑连接，保留其他连接和私有表达式。凭据由独立的 `.credentials.yaml` 文档拥有；停用原生提供方保留凭据，删除自定义连接后仅在没有其他引用时移除凭据。

The `provider-admin` Web entry depends on the Pi administration service and contributes its own settings page and projection. Disabling Pi withdraws its management interface while leaving the generic model directory active. Its settings do not require the generic model browser feature. The Host directory joins the active authentication work and rejects mixed Profile revisions rather than waiting for unrelated Loader work. The generic catalog refreshes from its own model-change notices. A failed credential operation does not undo the already committed Profile edit; reload before retrying the credential operation. Failed credential cleanup must be reported, not treated as a successful removal.

[Adapter tests](tests/adapter.test.ts) cover protocol conversion, credentials, refresh failures and cancellation.
