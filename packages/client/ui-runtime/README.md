# UI Runtime

Starts the browser Cordis graph and connects typed remote calls, public configuration mirrors and feature projections to the Host. Feature plugins retain ownership of their domain snapshots and views.

## Public contracts

| Import                                | Responsibility                                                                                                                                                              |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mini-harness/ui-runtime/remote`      | `remoteCall(ctx, endpoint, input, signal?)` combines plugin/caller cancellation and validates the declared response. `call` and `stream` support explicit caller lifetimes. |
| `mini-harness/ui-runtime/config`      | `browserPluginId` and schema-derived `clientConfig` for an explicit Host Entry and Profile/Home target.                                                                     |
| `mini-harness/ui-runtime/observable`  | The plain `getSnapshot` / `subscribe` read contract used by Renderer injection.                                                                                             |
| `mini-harness/ui-runtime/projections` | Register feature-owned projections with `miniProjections`.                                                                                                                  |

The shared endpoint descriptor owns method, path, inputs and output schema. Features pass data and signals; the transport validates wire responses. The lower-level HTTP primitive remains for specialized streaming/file transfers.

## Configuration and graph lifetime

[`modules.ts`](src/browser/modules.ts) maintains a read-only `miniConfig.resolve(entryId)` source independently of the Client roster. Removing a Host configuration owner publishes absence to that source. Changes to public values update only affected sources. The native `EntryTree` reconciles when the roster or its asset identity changes, so an ordinary configuration save does not dispose unrelated plugins, dialogs or stylesheet effects.

[`clientConfig`](src/browser/config.ts) builds an editor around that source and a shared object schema. The schema determines the consumer's type through runtime validation. Its snapshot separates current, inherited and authored values from version/editability metadata. `save(config, baselineVersion)` and `restore(baselineVersion)` call the versioned Host editor, refresh the authoritative mirror and return the accepted snapshot. The caller owns its transient draft baseline; a later mirror version never silently upgrades a stale form's write. A read overtaken by a newer version refreshes and retries instead of leaving the editor stuck. React receives only injected selector hooks and command callbacks through `miniSlots.bind`.

## Startup and projections

[`boot.ts`](src/browser/boot.ts) accepts the launch token from the URL fragment, stores it in tab session storage and removes it from the URL. It reads the typed bootstrap, then observes the change feed. A new token triggers reload. An expired credential stops retries and asks for the current address printed by `mini-harness status`.

Feature plugins register their own projections directly. The calling Fiber owns registration and cancellation. A reconnect refresh reaches every registered domain; a domain invalidation refreshes only that domain. Invalidations are fetch hints, not another store. Projection failures are isolated. The internal `RemoteStore` is one reusable owner implementation, not a feature-specific forwarding service.

## 客户端运行时

运行时管理 Cordis 插件图、类型化远程调用、只读配置镜像和变更通知。业务插件拥有自己的数据，组件通过 Renderer 注入的选择器 hook 与操作回调使用这些数据，不直接持有 Context 或服务对象。

配置镜像按真实 Host Entry ID 建立，独立于 Client 模块列表及设置窗口。仅值改变时只更新对应来源，模块增删和资源变化才触发 Loader 调整。保存需要服务端配置版本；继承值、原始覆盖与当前生效值分开呈现。并发更新造成的旧读取会刷新并重试，移除条目会撤销其镜像来源。

远程调用使用共享 endpoint 描述符统一验证输入与返回值，并组合调用者和插件生命周期的取消信号。重连后的投影刷新读取权威数据；变更通知本身不保存业务状态。

## Verification

Existing [browser graph tests](../../../test/system/browser-graph.test.ts), [projection tests](tests/projections.test.ts) and [plugin browser tests](../../../test/browser/plugins.spec.ts) exercise publication, live updates, invalidation isolation and cleanup. See [Settings](../../settings/README.md) and [Transport](../../transport/README.md).
