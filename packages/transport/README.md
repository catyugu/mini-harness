# Transport

Route, upgrade and projection-domain registrations are owned by the calling Fiber. Register directly; early withdrawal drains accepted work. A single Transport request registry tracks HTTP and upgrade work, including withdrawn registrations until their work settles. A configuration request can withdraw its own route without joining itself.

Provides HTTP route and upgrade registration, request lifetimes, and projection-change notices. Transport owns routing and request lifetimes. Feature plugins own the shared input/output schemas and domain operations; Transport performs boundary validation. [Web App](../app/web-app/README.md) owns the Web listener and authentication.

## Native composition and public API

The Web bundle enables [`@catyugu/mini-harness/transport/runtime`](src/runtime.ts) for `harnessChanges`, `harnessRoutes` and `harnessUpgrades`.

External server plugins import [`@catyugu/mini-harness/transport`](src/index.ts) for `RoutePort`, `RouteRequest`, `HttpError`, `HttpReply`, upgrade contracts and the trusted network-forwarding contract. Register routes directly through the injected service:

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import { endpoint, Type } from '@catyugu/mini-harness/transport/endpoint';

export const status = endpoint({
  method: 'GET',
  path: '/api/extensions/example/status',
  input: Type.Object({}),
  output: Type.Object({ ready: Type.Boolean() }),
});
export const inject = ['harnessRoutes'];
export function apply(ctx: Context) {
  ctx.harnessRoutes.register(status, () => ({ ready: true }));
}
```

The [greeting route example](../../docs/examples/greeting-service/src/route.ts) shows a route consuming another plugin's service.

The internal [`client-bootstrap` contract](src/shared/client-bootstrap.ts) is the wire format a browser host reads from `GET /api/bootstrap`: the published browser entries, their per-entry publication errors and the epoch/revision a browser reconciles. Its TypeBox schema derives the wire type and validates the boundary; [Web App](../app/web-app/README.md) produces it and [Web Shell](../app/web-app/src/browser/index.html) consumes it.

## Routes, errors and cancellation

Routes match an HTTP method and literal or named-parameter path. Duplicate method/path registrations are rejected; literal paths take precedence over parameterized paths. Parameters are URL-decoded, and malformed encoding is rejected.

An endpoint describes method/path, flattened input fields, output schema, status and optional stream/body limits. The runtime extracts path parameters, decodes GET query values or JSON body fields, then validates before invoking `handler(input, request)`. It validates JSON results and typed stream items before publishing them. `RouteRequest` supplies raw request/response and cancellation. The explicit `raw(method, path, handler)` route is reserved for specialized file, response-stream or PTY transfers. An ordinary return value becomes JSON with the declared status (200 by default); `HttpReply` supplies another status and headers. `HttpError` expresses an expected failure using the shared error-code/status mapping. A handler that writes to `response` directly owns that response's framing.

The request signal combines client disconnect, route-work cancellation and application shutdown. Route admission ends as soon as its owning activation begins unloading. Its asynchronous disposer removes the registration, then cancels and drains pending handler work. A handler removing its own route is excluded from that drain to avoid waiting on itself. Keep any dependent resource alive until the disposer resolves.

Handler work ends when its returned promise settles. A stream or upgraded connection that outlives that promise needs its own cleanup tied to the response/socket and feature lifetime; the route registry does not infer this lifetime from the open connection. Application shutdown seals all route admission, aborts active requests and ends open responses. Upgrade dispatch similarly provides a connection signal and drains pending handler work when unregistered.

## Projection changes

The native [`harnessChanges` contract](src/index.ts) registers domains, increments revisions on invalidation and publishes snapshots or change notices with an optional resource ID. Registering a domain and subscribing to notices both return disposers. Revision counters remain process-local; notices carry no authoritative feature payload and are not durable history.

Features own the corresponding snapshot routes. Transport registers and streams `/api/changes`, and [Web Shell](../app/web-app/src/browser/index.html) routes them to browser projection owners. The internal [`eventStream`](src/http.ts) helper uses newline-delimited JSON with heartbeats and closes slow readers when buffered output exceeds its limit. Return its `closed` promise from a streaming route so route withdrawal closes and drains the stream. It is not a separate public SDK export.

## Verification

[Plugin lifecycle tests](../../test/plugins/lifecycle.test.ts) cover route and upgrade disposal, body cancellation and self-removal. [Navigation/shutdown tests](../../test/system/navigation-shutdown.test.ts) verify active-request cancellation and projection-stream closure. [API tests](../../test/system/api-features.test.ts) cover trusted forwarding through the common route registry.

See [Host](../app/host/README.md), [Platform](../platform/README.md), [security](../../SECURITY.md), and the [transport subsystem](../../docs/subsystems/transport.md).

## Remote capability projection

`defineRemoteService(name, endpoints)` defines a semantic service name and a canonical wire contract. Native object-form injection checks the expected descriptor; a different or partial contract cannot satisfy the same injection. `harnessRoutes.expose(contract, handlers)` validates the complete handler set and installs all routes in one Fiber-owned registration. The registry derives service availability directly from live route records. A new activation receives a new provider token; typed calls carry that token in an HTTP header so a stale handle cannot invoke a replacement. The token is not a credential.

The Client projects the authenticated snapshot into ordinary Cordis providers. The projected service exposes typed methods directly on Context. Cordis tracks the consuming activation, and methods combine request, caller and provider signals. Provider replacement or connection loss retires the corresponding Fiber. There is no import registry, route gate or generated stub. See [Plugin packaging](../../docs/plugins.md#browser-entries) for authoring.

## Client boundary

Import `setCredential`, `api`, `call`, `remoteCall`, `stream` and `observeChanges` as needed from `@catyugu/mini-harness/transport/client`. The browser client owns the tab credential, authenticated requests and change-feed reconnection without importing UI infrastructure. The page owns launch-token acquisition. `remoteCall(ctx, endpoint, input, signal?)` derives its input and result types from that descriptor, uses the authenticated browser client and combines request and plugin lifetime. `stream` validates each event against the same declared output schema. Features do not use arbitrary `call<T>()` casts or maintain separate URL, input and output definitions. Actual third-party schemas may be adapted with their declared types; an empty or permissive schema does not validate a claimed DTO.

## 传输契约

共享 endpoint 在一处声明方法、路径、输入和输出 schema。Host 与 Client 从该声明推导类型，Transport 统一完成边界校验。业务调用不再拼接 URL、复制 DTO 或依靠无依据的泛型断言。文件与 PTY 等特殊传输使用明确的 raw 路由。请求信号组合调用者、插件和应用生命周期，路由撤销会取消并等待其工作结束。
