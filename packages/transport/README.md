# Transport

English | [中文](README.zh.md)

Use `@catyugu/mini-harness/transport/shared` for wire contracts. The Web bundle loads [HTTP routes](http-routes/README.md) for `harnessRoutes` and `harnessUpgrades`, and [projection notices](projection-notices/README.md) for `harnessChanges`. [Web App](../app/web-app/README.md) listens and checks the credential.

## Declare an endpoint once

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import { endpoint } from '@catyugu/mini-harness/transport/shared';
import { Type } from 'typebox';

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

See the [Greeting route](../../examples/greeting-service/src/route.ts) for service injection. Literal paths outrank named parameters; duplicate method/path pairs fail. The runtime combines decoded parameters with query or JSON fields and checks inputs, results and stream items. Return JSON or `HttpReply` and use `HttpError` for expected failures. Reserve `raw` for transfers with their own framing, such as files or terminals.

Host routes import `HttpReply` and `json` from `@catyugu/mini-harness/transport`; custom headers override the JSON and no-store defaults.

Caller Fiber disposal stops admission, cancels and waits for accepted handlers, excluding the handler withdrawing itself. Observe the request signal on disconnect or shutdown. Return the stream's completion promise or manage the longer response or socket lifetime separately. An open socket does not keep a settled handler registered.

## Browser boundary

Web App's `packages/app/web-app/src/client.ts` consumes `GET /api/bootstrap` and dispatches `/api/changes` to projection owners. `public/index.html` in that package is the HTML shell. Domain revisions are process-local invalidations, not recoverable feature data. Refetch the owner's snapshot after a change.

Share the endpoint descriptor with `remoteCall` or `stream` from `@catyugu/mini-harness/transport/client`. For a complete remote service, use `defineRemoteService` and `harnessRoutes.expose`. Injection checks the contract; a provider token rejects stale calls after replacement but is not a credential. Connection loss retires the projected provider. See [transport flow](../../docs/subsystems/transport.md).
