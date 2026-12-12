# UI Gateway

Publishes the browser composition derived from the Profile and its active server Entries. It serves the bootstrap and projection change feed through Transport. UI Runtime mounts the entries in a separate Cordis graph.

## Activation and endpoints

The [Web Profile](../../../profiles/web.patch.yml) enables the Gateway as `core:ui`. The [manifest](src/index.ts) injects the Profile, Loader, routes and revision notifications.

| Endpoint             | Response                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/bootstrap` | The browser entries and any per-entry publication errors in Transport's [bootstrap format](../../transport/src/shared/client-bootstrap.ts). |
| `GET /api/changes`   | Newline-delimited JSON beginning with a revision snapshot and followed by projection change notices.                                        |

The Web listener uses `harnessGateway.asset(pathname)` to look up published plugin resources. If Cordis reactivates the listener during a Profile transaction, it reopens the active port without rotating the credential. Transport handles response framing, heartbeats and slow clients.

## Browser publication

Client plugins export their browser implementation at `<entry>/client`. A paired plugin also exports a Host implementation at `<entry>`; a Client-only plugin is discovered by the Loader without creating a Host Fiber. Gateway publishes the Client address without importing the Client in Node. Metadata from a paired Host module or a Client-only `<entry>/metadata` export may declare shared endpoint descriptors in `clientEndpoints`. Gateway checks the authoritative Transport route registry after graph reconciliation; a missing route suppresses the dependent Client entry without disabling an independent Host service or requiring a particular API provider ID.

Shipped browser modules use their canonical compiled URLs so their imports share the same Cordis runtime. The generated browser asset manifest lists the actual executable dependency closure, boot address, import map and entry-owned CSS. Host plugin entries and unresolved browser imports fail the build; Gateway serves only the generated static resources and the active entries' stylesheets. External resources use versioned URLs and include the selected entry, ordered styles and the contents of an explicitly named public build directory. Publish dedicated browser output. See the [plugin packaging reference](../../../docs/plugins.md) for the metadata fields.

Gateway refreshes publication when the Loader settles a composition change or a top-level server entry changes activation state. An asset discovery failure appears as a browser diagnostic for that entry. The server entry can still activate and provide services.

Gateway publishes only fields marked public by each active Host Entry's Config schema, with the configuration version for that schema's Profile/Home target. The mirror is keyed by the full runtime Entry identity, independently of Client publication. Host configuration editors live in Settings and use the Profile transaction; Gateway does not own a second write path. Native nested Profile declarations retain their full Client identities.

## Verification

[Browser graph tests](../../../test/system/browser-graph.test.ts) cover canonical module URLs, publication errors, and the external asset allowlist. [Browser projection tests](../../client/ui-runtime/tests/projections.test.ts) cover the receiving side.

## 客户端发布

Gateway 分别发布 Client 模块列表和公开配置镜像。Client 依赖使用共享 endpoint 描述符声明，由真实路由注册决定可用性。公开字段由 Config schema 标注，配置版本来自相应 Profile/Home 写入目标。普通配置改动只更新镜像，模块身份变化才调整 Client 图。配置写入由统一 Profile 事务负责。
