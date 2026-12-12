# UI Runtime

Starts the browser Cordis graph and connects typed remote calls, public configuration mirrors and feature projections to the Host. Feature plugins retain ownership of their domain snapshots and views.

## Public contracts

| Import                                         | Responsibility                                                                                                                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@catyugu/mini-harness/ui-runtime/remote`      | `remoteCall(ctx, endpoint, input, signal?)` combines plugin/caller cancellation and validates the declared response. `call` and `stream` support explicit caller lifetimes. |
| `@catyugu/mini-harness/ui-runtime/config`      | `browserPluginId`, schema-derived `clientConfig`, and `SettingsFormModel` field staging for an explicit Host Entry and Profile/Home target.                                 |
| `@catyugu/mini-harness/ui-runtime/observable`  | The plain `getSnapshot` / `subscribe` read contract and scoped callback notifications used by Renderer injection.                                                           |
| `@catyugu/mini-harness/ui-runtime/projections` | Register feature-owned projections with `miniProjections`.                                                                                                                  |
| `@catyugu/mini-harness/ui-runtime/resource`    | `createResourceProvider` shares asynchronous resource reads by typed identity within the owning plugin.                                                                     |

The shared endpoint descriptor owns method, path, inputs and output schema. Features pass data and signals; the transport validates wire responses. The lower-level HTTP primitive remains for specialized streaming/file transfers.

`createNotifier(ownerSignal, report?)` supplies only `subscribe(listener, consumerSignal?)` and `notify()`. The feature still owns its snapshot and decides when it changes. Each subscription has an independent disposer, even when the same callback subscribes twice. Owner or consumer cancellation removes that subscription; one callback's exception is reported without skipping the remaining subscribers. The helper does not store values or register a global event channel.

## Configuration and graph lifetime

[`modules.ts`](src/browser/modules.ts) maintains a read-only `miniConfig.resolve(entryId)` source independently of the Client roster. Removing a Host configuration owner publishes absence to that source. Changes to public values update only affected sources. The native `EntryTree` reconciles when the roster or its asset identity changes, so an ordinary configuration save does not dispose unrelated plugins, dialogs or stylesheet effects.

[`clientConfig`](src/browser/config.ts) builds an editor around that source and a shared object schema. The schema determines the consumer's type through runtime validation. Its snapshot separates current, inherited and authored values from version/editability metadata. `save(config, baselineVersion)` and `restore(baselineVersion)` call the versioned Host editor, refresh the authoritative mirror and return the accepted snapshot. The caller owns its transient draft baseline; a later mirror version never silently upgrades a stale form's write. A read overtaken by a newer version refreshes and retries instead of leaving the editor stuck. React receives selector hooks and commands through the contribution’s `store` and `inject` shares. `SettingsFormModel` stages field text over that accepted source, captures its first-edit version, and owns save/restore progress and feedback. It preserves untouched override fields and retains invalid or rejected drafts. A registration can appear in both Plugins and Settings: closing either surface retains the shared draft while another reader remains. The final reader leaving discards it and invalidates pending form feedback, so a late write cannot replace a reopened draft. Shared form components only render that state.

## Startup and projections

[`boot.ts`](src/browser/boot.ts) accepts the launch token from the URL fragment, stores it in tab session storage and removes it from the URL. It reads the typed bootstrap, then observes the change feed. A new token triggers reload. An expired credential stops retries and asks for the current address printed by `mini-harness status`.

`miniBrowserProfile.failures` is the observable map of Client Entry activation and publication failures. Boot owns its snapshot; management views subscribe directly instead of copying failures into their own controls.

Feature plugins register their own projections directly. The calling Fiber owns registration and cancellation. A reconnect refresh reaches every registered domain; a domain invalidation refreshes only that domain. Invalidations are fetch hints, not another store. Projection failures are isolated. The internal `RemoteStore` is one reusable owner implementation, not a feature-specific forwarding service.

## Shared resource reads

[`createResourceProvider`](src/browser/resource.ts) evolves the asynchronous resource owner into a provider scoped to one plugin Fiber and its authorization context. The feature supplies a typed descriptor, its canonical key, a cancellable loader, and the owning `ctx.fiber`. Native Fiber work tracking owns pending reads and waits for their cleanup during unload. Separate providers never share cached values, even when their descriptor keys match. File Preview keys workspace paths and attachment identities; Client Sessions owns attachment bytes; Files keys directory reads by workspace and path. Features retain their own business state.

`source(descriptor)` returns a passive observable for one address. Obtaining it and reading its snapshot neither register the descriptor nor start work. The first subscriber holds the resource; its source identity is shared while any holder remains. The final release cancels work, discards the data and removes the descriptor from the provider. A previously obtained source can subscribe again. `source(undefined)` is an idle source. Register these sources directly in `hooks` or `keyedHooks`; a scoped view supplies its explicit session or resource identity. A provider-level `invalidate(predicate)` refreshes matching held resources. Projection listeners belong to the provider.

`acquire(descriptor, signal)` gives an explicit domain command a lease over that same resource. Concurrent holders share the loader, data and refresh. `read()` joins the current request; `refresh()` replaces it. Aborting one holder immediately rejects its pending reads and removes its subscriptions while other holders continue. Late results cannot publish after their request generation is cancelled. The provider's activation signal revokes every source and lease; obtaining a new subscription from a revoked provider fails. A domain owner that switches retained addresses acquires its replacement before releasing its previous hold.

The [resource tests](tests/resources.test.ts) cover shared reads, independent cancellation, identity changes, rejection of late results and disposal quiescence.

## 客户端运行时

运行时管理 Cordis 插件图、类型化远程调用、只读配置镜像和变更通知。业务插件拥有自己的数据，组件通过 Renderer 注入的选择器 hook 与操作回调使用这些数据，不直接持有 Context 或服务对象。

配置镜像按真实 Host Entry ID 建立，独立于 Client 模块列表及设置窗口。仅值改变时只更新对应来源，模块增删和资源变化才触发 Loader 调整。保存需要服务端配置版本；继承值、原始覆盖与当前生效值分开呈现。并发更新造成的旧读取会刷新并重试，移除条目会撤销其镜像来源。

远程调用使用共享 endpoint 描述符统一验证输入与返回值，并组合调用者和插件生命周期的取消信号。重连后的投影刷新读取权威数据；变更通知本身不保存业务状态。

## Verification

Existing [browser graph tests](../../../test/system/browser-graph.test.ts), [projection tests](tests/projections.test.ts) and [plugin browser tests](../../../test/browser/plugins.spec.ts) exercise publication, live updates, invalidation isolation and cleanup. See [Settings](../../settings/README.md) and [Transport](../../transport/README.md).
