# Plugin composition and packaging

Expose compiled JavaScript files in your npm package's `exports`. Declare an ordinary Node plugin specifier in `name` in `cordis.patch.yml`. The entry accepts a default Cordis plugin export or named `apply`, `inject` and `provide` exports; it owns its native `Config` schema. Review plugins before enabling them because they run trusted JavaScript with the application's permissions. See the [security model](../SECURITY.md).

Public module and service contracts are in alpha; they may change incompatibly before 1.0. Declare a peer dependency on the alpha version you have verified.

## React browser runtime

The Web host supplies React and React DOM 19.3.1. Import Hooks and types from `react`. Only UI Renderer imports `createRoot` from `react-dom/client`; plugin views render through their registered contribution. TypeScript browser entries use `jsx: "react-jsx"`; the generated `react/jsx-runtime` import resolves through the host too.

Build browser ESM and declare compatible `@catyugu/mini-harness` and `react` peer dependencies when used. Use matching React types in development. The browser preset externalizes peer names and their subpaths. The host Import Map resolves these modules to the shared runtime. See the [installed composer example](../examples/workbench/src/composer.tsx).

## Activation and resources

Use a package name, an exported package subpath, or an explicit path to a compiled file. Package authors can also export a YAML patch resource using ordinary package exports and list its specifier in the Profile's `bundles`. Declare a compatible `@catyugu/mini-harness` peer dependency in npm plugins. See [Profiles](profiles.md), the [creation cookbook](cookbook/creating-a-plugin.md), and the [Task notes package](../examples/task-notes/package.json).

The installed `@catyugu/mini-harness` package maps workspace names and exported subpaths to ordinary ESM addresses. A Host-only plugin can follow the [greeting service](../examples/greeting-service/src/index.ts). See [Distribution](development.md#distribution) for workspace assembly.

### Browser entries

Export the actual browser ESM module, for example `"./frontend/browser": { "browser": "./dist/browser/browser.js" }`. A Host plugin selects its companion during its own activation:

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import { contributeFrontend } from '@catyugu/mini-harness/platform/modules';

export function apply(ctx: Context) {
  contributeFrontend(ctx, 'browser', 'example-package/frontend/browser');
}
```

Resolve companion addresses from the owning Host module, not the selected Profile; package self-references and explicit relative paths are both valid. A frontend-only plugin needs no Host module. Select its exported module with `runtime: browser`:

```yaml
- insert:
    - id: workbench
      name: example-package/frontend/browser
      runtime: browser
```

A directly selected browser module follows the same source-relative and npm resolution rules as other [Profile Entries](profiles.md#patch-composition). Shared libraries use the selected Profile's npm environment.

Build from the owning npm package directory with the [Task notes preset](../examples/task-notes/vite.config.mjs) and ordinary `tsc` and `vite build` commands:

```ts
import { browserLibrary } from '@catyugu/mini-harness/build';

export default browserLibrary({ browser: './src/web.tsx' });
```

The TypeScript preset reads `src/` and emits JavaScript and declarations into `dist/`. The browser preset emits into `dist/browser/`, clearing only that directory. A cross-end plugin exports its Host activation at `./host` and Browser activation at `./frontend/browser`; add a root contract only when another module consumes it. Public entry files are stable; private chunks and assets are hashed. A standard equivalent Vite configuration can use relative URLs, ESM, flat public entry files at the output root and a generated `manifest.json` alongside them. That manifest is private resource information, not an npm export or activation address. Import CSS and assets normally. Relocate the output by updating the owning build and package export targets, not consumer module specifiers. Declare shared dependencies in `peerDependencies`; the preset externalizes each exact name and its subpaths while bundling private dependencies. For exceptions, use ordinary Vite configuration and override the Rollup external predicate.

To share an independently installed library, export its browser module, using the standard `browser` condition when a separate Host implementation exists. Declare the provider as a peer in its consumer and add the actual public module specifier (e.g. `example-provider/library`) to the Web App's `libraries` configuration. The app maps only its own shared browser exports and explicitly selected external libraries. A conflicting installed package instance or module URL is rejected; npm owns version-range enforcement. A missing selected module fails startup; an unselected externalized dependency fails native ESM resolution on activation. Restart the Profile and open a new page when changing shared-library selections or artifacts. Ordinary plugin toggles do not reload.

The Host owns configuration validation and persistence. Its Config schema marks public fields with `x-public: true` and editable fields with `x-editable: true`; `publicConfigSchema` marks an explicitly public object. Public values are mirrored separately from the Client roster, keyed by actual Entry identity. Client setup uses `clientConfig(ctx, schema, entryId?, target?)`, or the read-only `miniConfig.resolve(entryId)` source. Client plugins do not receive Host configuration as their `apply` argument. A form writes a complete editable subset with a version, and restores inheritance through the same Profile owner. Keep secrets outside public schemas.

Register components directly through `miniSlots.register({ name, inject, locale, store, children }, View)`, inside `miniSlots.inject(name, effect)` when the declaration belongs to another plugin. Components receive derived owner/runtime, child-render, Factory-render, store and business shares. Passive `hooks` and `keyedHooks` become selector hooks; locale supplies `t`, `text` and `formatError`. Each declaration states its kind and root/resource/optional-resource scope. The Renderer owns identity, selection, subscription and supervision; feature components do not import service owners.

Import the actual named service or view contracts used by a plugin. A contributor that only uses another plugin's augmented event or slot declarations may need an explicit type-only augmentation import for independent compilation; it is not a substitute for Cordis runtime injection.

For independently replaceable remote capabilities, define one shared contract and declare it as a normal Cordis dependency. Use a namespaced semantic service name. The normalized endpoint group (operation names, method, path and complete wire schemas) determines compatibility independently of that name: only an identical contract satisfies the injection.

```ts
// shared.ts (ordinary browser-safe module)
import { defineRemoteService, endpoint, Type, type Remote } from '@catyugu/mini-harness/transport/endpoint';

export const status = defineRemoteService('remote.example-package/status', {
  read: endpoint({
    method: 'GET',
    path: '/api/extensions/example/status',
    input: Type.Object({}),
    output: Type.Object({ ready: Type.Boolean() }),
  }),
});

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    'remote.example-package/status': Remote.Client<typeof status>;
  }
}
```

```ts
// Host plugin
import type { Context } from '@catyugu/mini-harness/cordis';
import type { RoutePort } from '@catyugu/mini-harness/transport';
import { status } from './shared.js';

export const inject = ['harnessRoutes'];
export function apply(ctx: Context) {
  const routes: RoutePort = ctx.harnessRoutes;
  routes.expose(status, { read: () => ({ ready: true }) });
}
```

```ts
// Independent Client plugin
import type { Context } from '@catyugu/mini-harness/cordis';
import { status } from 'example-package/shared';

export const inject = { 'remote.example-package/status': status };
export async function apply(ctx: Context) {
  const result = await ctx['remote.example-package/status'].read({});
  // Consume result in the owning feature.
}
```

The Host exposes all required handlers atomically through Transport. The authenticated bootstrap projects only complete live service registrations and their activation identities. The Client runtime provides callable services through native Cordis. Object-form injection supplies the locally imported expected contract, not a lease or transport key; dependent Fibers wait, unload and restart when a provider changes. Typed calls bind to both caller and provider lifetimes, and an old provider handle cannot target a replacement. This is not authorization: every HTTP request still uses the existing authenticated transport. A specialized stream or raw route retains its distinct transport contract. Neither service requirements nor companion mappings belong in the Profile. A contract-only npm dependency can be bundled into the Client; the contract does not require shared ESM identity or a Web library selection. See the [greeting contract](../examples/greeting-service/src/remote.ts) and [Host provider](../examples/greeting-service/src/route.ts). The [installed-package check](../scripts/check-package.ts) bundles that export into a separate browser consumer.

Export `./locale/en.json` and `./locale/zh.json` from the package to supply catalog display fields without loading the plugin. The catalog looks for the nearest exported locale at the entry subpath or its parent. Key package metadata by its public module specifier; a composing application can supply distinct presentation for an actual Profile Entry ID when multiple entries share the same module. For example, `{ "meta": { "example-package/editor": { "title": "Editor", "description": "Edit files" } } }`. Missing fields use the Profile ID for the title and an empty description. Invalid dictionaries produce a catalog diagnostic.

To supply a catalog icon, export an image as `"./icon": "./icon.svg"` from the plugin package, or as `"./editor/icon": "./icon.svg"` when the package contains a plugin in the `editor` namespace. Like locale resources, the nearest exported icon is found by walking up from the entry subpath to the package root. Declare icons in the plugin namespace, not under individual runtime entry points such as `host` or `frontend/browser`. This optional resource works identically for built-in and external plugins, even when disabled. Use an SVG, PNG, JPEG, or WebP file of at most 256 KiB inside the owning package. Icons are rendered as images rather than inline markup; choose artwork that remains visible on both light and dark backgrounds. Missing icons use the generic plugin artwork.

Import CSS and assets from the browser source. Vite's output manifest identifies the module, relative chunks, styles, and assets the Web App can publish. Client entry styles follow Cordis activation and disposal. Shared public-library styles belong to the shell for the lifetime of its import map.

Disabling and re-enabling a contribution disposes and activates its Cordis entry. The browser reuses the module loaded from the same URL. Installing or upgrading an entry with new artifact URLs can use the existing shell import map when its shared dependencies match. Changes to the composition of already resolved shared modules require restarting the Profile and opening a new page; save any draft first. See the [installed composer example](../examples/workbench/src/composer.tsx).

## Find the owning contract

| Capability                                                       | Reference                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tasks, runs and native Agent                                     | [Tasks](../packages/tasks/README.md), [Conversation](../packages/conversation/conversation/README.md), [Agent](../packages/agent/agent/README.md)                                                                                                                             |
| Tool registration and execution                                  | [Tools](../packages/tools/README.md)                                                                                                                                                                                                                                          |
| Model source and transport                                       | [Models](../packages/model/models/README.md), [LLM](../packages/model/llm/README.md)                                                                                                                                                                                          |
| Session ownership, branches, forks and workspace access          | [Sessions](../packages/session/sessions/README.md), [persistence providers](../packages/session/sessions/README.md#providing-persistence), [Workspaces](../packages/workspaces/README.md)                                                                                     |
| Process and files                                                | [Process](../packages/system/process/README.md), [File Access](../packages/files/file-access/README.md)                                                                                                                                                                       |
| Plugin configuration, scope keys, data, secrets and observations | [Config](../packages/platform/src/config.ts), [Scopes](../packages/plugins/scopes/README.md), [Plugin data](../packages/plugins/plugin-data/README.md), [Plugins](../packages/plugins/plugins/README.md), [scoped providers](scoped-providers.md)                             |
| HTTP and projection updates                                      | [Transport](../packages/transport/README.md), [UI Runtime](../packages/client/ui-runtime/README.md)                                                                                                                                                                           |
| Browser contributions                                            | [UI Slots](../packages/client/ui-slots/README.md), [UI Layout](../packages/client/ui-layout/README.md), [Conversation](../packages/conversation/conversation/README.md), [File Preview](../packages/files/file-preview/README.md), [Settings](../packages/settings/README.md) |

The [package index](packages.md) lists the rest of the shipped capabilities. The [examples](../examples/README.md) use the ordinary public modules; use them instead of importing private workspace modules.

## 客户端开发约定

Host 的 Config schema 同时声明校验、公开字段和可编辑字段；客户端镜像按真实 Entry ID 建立。`clientConfig` 的类型来自实际 schema 校验，配置保存必须带版本，恢复操作移除写入目标的覆盖。Client `apply` 不接收 Host 配置副本。

客户端入口直接声明 `miniSlots.register({ name, inject, locale, store, children }, View)`；外部声明依赖通过 `miniSlots.inject` 管理。组件接收运行时、子插槽、Factory、store 与业务注入各自的 props，使用自动生成的选择器 hook、`t` 与 `text`。静态元数据保留中英文 `LocalizedText`，功能字典通过类型化命名空间声明。远程调用只使用共享 endpoint 描述符，不自行拼接业务 URL 或把未知 JSON 断言为 DTO。
