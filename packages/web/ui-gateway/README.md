# UI Gateway

Publishes the browser composition derived from the Profile and its active server Entries. It serves the bootstrap and projection change feed through Transport. UI Runtime mounts the entries in a separate Cordis graph.

## Activation and endpoints

The [Web Profile](../../../profiles/web.patch.yml) enables the Gateway as `core:ui`. The [manifest](src/manifest.ts) injects the Profile, Loader, routes and revision notifications.

| Endpoint             | Response                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/bootstrap` | The browser entries and any per-entry publication errors in Transport's [bootstrap format](../../transport/src/shared/client-bootstrap.ts). |
| `GET /api/changes`   | Newline-delimited JSON beginning with a revision snapshot and followed by projection change notices.                                        |

The Web listener uses `harnessGateway.asset(pathname)` to look up published plugin resources. If Cordis reactivates the listener during a Profile transaction, it reopens the active port without rotating the credential. Transport handles response framing, heartbeats and slow clients.

## Browser publication

Every Client plugin declares an ordinary Host entry and exports its browser implementation at `<entry>/client`. Gateway resolves that export from an active Loader entry without importing the Client in Node. Client Host metadata may declare shared endpoint descriptors in `clientEndpoints`. Gateway checks the authoritative Transport route registry after graph reconciliation; a missing route suppresses the dependent Client entry without disabling its Host entry or requiring a particular API provider ID.

Shipped browser modules use their canonical compiled URLs so their imports share the same Cordis runtime. The build extracts ordered CSS imports from built-in browser entry modules; Gateway publishes their stylesheets for the lifetime of those entries. External resources use versioned URLs and include the selected entry, ordered styles and the contents of an explicitly named public build directory. Publish dedicated browser output. See the [plugin packaging reference](../../../docs/plugins.md) for the metadata fields.

The compiled browser allowlist also publishes the pinned Symbols manifest and SVG icons owned by UI Components. Other JSON metadata, source files and server modules remain private.

Gateway refreshes publication when the Loader settles a composition change or a top-level server entry changes activation state. An asset discovery failure appears as a browser diagnostic for that entry. The server entry can still activate and provide services.

Gateway publishes only fields marked public by each active Host Entry's Config schema, with the configuration version for that schema's Profile/Home target. The mirror is keyed by the full runtime Entry identity, independently of Client publication. Host configuration editors live in Settings and use the Profile transaction; Gateway does not own a second write path. Native nested Profile declarations retain their full Client identities.

## Verification

[Browser graph tests](../../../test/system/browser-graph.test.ts) cover canonical module URLs, publication errors, and the external asset allowlist. [Browser projection tests](../../client/ui-runtime/tests/projections.test.ts) cover the receiving side.

## 客户端发布

Gateway 分别发布 Client 模块列表和公开配置镜像。Client 依赖使用共享 endpoint 描述符声明，由真实路由注册决定可用性。公开字段由 Config schema 标注，配置版本来自相应 Profile/Home 写入目标。普通配置改动只更新镜像，模块身份变化才调整 Client 图。配置写入由统一 Profile 事务负责。
