# Plugin SDK and packaging

Expose compiled JavaScript files in your npm package's `exports`. Declare every plugin with its ordinary Host export in `name` in `cordis.patch.yml`. Its optional Client face is discovered from the same specifier followed by `/client`. Each face accepts a default Cordis plugin export or named `apply`, `inject` and `provide` exports; the Host owns the native `Config` schema. Review plugins before enabling them because they run trusted JavaScript with the application's permissions. See the [security model](../SECURITY.md).

The public SDK is in alpha; its contracts may change incompatibly before 1.0. Declare a peer dependency on the alpha version you have verified.

## React browser runtime

The Web host supplies React and React DOM 19.3.1. Import Hooks and types from `react`. Only UI Renderer imports `createRoot` from `react-dom/client`; plugin views render through their registered contribution. TypeScript browser entries use `jsx: "react-jsx"`; the generated `react/jsx-runtime` import resolves through the host too.

Build browser ESM and declare a compatible `@catyugu/mini-harness` peer dependency. Use matching React types in development. If you bundle the plugin, mark the React entry points you use, the automatic JSX runtime, and `@catyugu/mini-harness/*` external. The host Import Map resolves these modules to the shared runtime. See the [installed composer example](examples/browser-panel/web/composer.tsx).

## Activation and resources

Use a package name, an exported package subpath, or an explicit path to a compiled file. Package authors can also declare a YAML bundle under `miniHarness.bundle.patch` in its package manifest. Declare a compatible `@catyugu/mini-harness` peer dependency in npm plugins. See [Profiles](profiles.md), the [creation cookbook](cookbook/creating-a-plugin.md), and the [Task notes package](examples/task-notes/package.json).

The installed `@catyugu/mini-harness` manifest defines the public SDK. The build collects shipped entries from the workspace packages and exports them under `@catyugu/mini-harness/plugins/*`. Host maps server SDK imports to the running installation, and the browser uses an import map for browser-safe SDK exports. See [Distribution](development.md#distribution) and [Cordis](cordis.md).

### Browser entries

A plugin package exports its Host module at `.` (or an ordinary subpath such as `./editor`) and its Client module at `./client` (or `./editor/client`). A Client-only plugin exports an empty Host `apply`. Node never imports the Client module. Declare the ordinary Host name in the Profile; a local module loaded by direct file path is Host-only.

The Host owns configuration validation and persistence. Its Config schema marks public fields with `x-public: true` and editable fields with `x-editable: true`; `publicConfigSchema` marks an explicitly public object. Public values are mirrored separately from the Client roster, keyed by actual Entry identity. Client setup uses `clientConfig(ctx, schema, entryId?, target?)`, or the read-only `miniConfig.resolve(entryId)` source. Client plugins do not receive Host configuration as their `apply` argument. A form writes a complete editable subset with a version, and restores inheritance through the same Profile owner. Keep secrets outside public schemas.

Register components directly through `miniSlots.register({ name, inject, locale, store, children }, View)`, inside `miniSlots.inject(name, effect)` when the declaration belongs to another plugin. Components receive derived owner/runtime, child-render, Factory-render, store and business shares. Passive `hooks` and `keyedHooks` become selector hooks; locale supplies `t`, `text` and `formatError`. Each declaration states its kind and root/session/session-maybe scope. The Renderer owns identity, selection, subscription and supervision; feature components do not import service owners.

Independent API adapters register shared endpoint descriptors through `harnessRoutes.register(endpoint, handler)`. A Client Host face may declare those same descriptors in `metadata.clientEndpoints`; Gateway publishes it only while the required endpoints are active, independently of API provider Entry IDs. Client calls use `remoteCall(ctx, endpoint, input, signal?)`, and the transport validates the declared response.

Export JSON dictionaries at `<plugin specifier>/locale/en.json` and `/locale/zh.json` to supply catalog display fields without loading the plugin. For example, a package root exports `"./locale/en.json": "./locale/en.json"`; a plugin at `./editor` exports `"./editor/locale/en.json": "./locale/en.json"`. Each dictionary contains `{ "meta": { "example-package/editor": { "title": "Editor", "description": "Edit files", "icon": "files" } } }`. Key each metadata entry by its public plugin specifier, not its Profile entry ID. Each built-in workspace package owns one flat `locale/` directory and exports its language files under `./locale/`. The build exposes the same dictionaries at the logical resource names of its plugin entries. Related entries share the package locale file, but each has its own metadata. The catalog retains `LocalizedText` instead of preselecting a language; the Renderer resolves it when displayed. Independently replaceable business plugins belong in separate workspace packages under their domain directory. Missing entries or fields use the title derived from the Profile entry ID and an empty description; entries declared by direct file path have no exported locale. Invalid dictionaries produce a catalog diagnostic without changing activation. `plugin.json` is reserved for browser resource declarations.

Built-in browser entry modules declare their stylesheets using ordered side-effect CSS imports. The build extracts these imports into entry-owned stylesheet manifests; Profile YAML only selects plugins. For external browser assets, `browserDirectory` can designate a dedicated public build directory. Use `browserStyles` in browser metadata to specify the order; otherwise CSS in the public directory is discovered. External assets use versioned URLs, while shipped modules use their canonical compiled URLs. See [UI Gateway](../packages/web/ui-gateway/README.md) for publication and [Settings](../packages/settings/README.md) for configuration views.

## Find the owning contract

| Capability                                                       | Reference                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tasks, runs and native Agent                                     | [Tasks](../packages/tasks/README.md), [Conversation](../packages/conversation/conversation/README.md), [Agent](../packages/agent/agent/README.md)                                                                                                                             |
| Tool registration and execution                                  | [Tools](../packages/tools/README.md)                                                                                                                                                                                                                                          |
| Model source and transport                                       | [Models](../packages/model/models/README.md), [LLM](../packages/model/llm/README.md)                                                                                                                                                                                          |
| Session ownership, branches, forks and workspace access          | [Sessions](../packages/session/sessions/README.md), [persistence providers](../packages/session/sessions/README.md#providing-persistence), [Workspaces](../packages/workspaces/README.md)                                                                                     |
| Process and files                                                | [Process](../packages/system/process/README.md), [File Access](../packages/files/file-access/README.md)                                                                                                                                                                       |
| Plugin configuration, scope keys, data, secrets and observations | [Plugin API](../packages/plugins/plugin-api/README.md), [Plugins](../packages/plugins/plugins/README.md), [scoped providers](scoped-providers.md)                                                                                                                             |
| HTTP and projection updates                                      | [Transport](../packages/transport/README.md), [UI Runtime](../packages/client/ui-runtime/README.md)                                                                                                                                                                           |
| Browser contributions                                            | [UI Slots](../packages/client/ui-slots/README.md), [UI Layout](../packages/client/ui-layout/README.md), [Conversation](../packages/conversation/conversation/README.md), [File Preview](../packages/files/file-preview/README.md), [Settings](../packages/settings/README.md) |

The [package index](packages.md) lists the rest of the shipped capabilities. The [examples](examples/README.md) use the public SDK; use them instead of importing private workspace modules.

## 客户端开发约定

Host 的 Config schema 同时声明校验、公开字段和可编辑字段；客户端镜像按真实 Entry ID 建立。`clientConfig` 的类型来自实际 schema 校验，配置保存必须带版本，恢复操作移除写入目标的覆盖。Client `apply` 不接收 Host 配置副本。

客户端入口直接声明 `miniSlots.register({ name, inject, locale, store, children }, View)`；外部声明依赖通过 `miniSlots.inject` 管理。组件接收运行时、子插槽、Factory、store 与业务注入各自的 props，使用自动生成的选择器 hook、`t` 与 `text`。静态元数据保留中英文 `LocalizedText`，功能字典通过类型化命名空间声明。远程调用只使用共享 endpoint 描述符，不自行拼接业务 URL 或把未知 JSON 断言为 DTO。
