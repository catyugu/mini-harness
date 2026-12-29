# Plugin test support

English | [中文](README.zh.md)

Use `withTestContext` from `@catyugu/mini-harness/test-support` to run selected Cordis plugins in a new offline root. Set up configured plugins using `ctx.plugin` in the callback. Its result or error is returned after the root and its children are disposed. No Home, model, network or permission policy is created.

For an existing caller, pass the result of its registry’s `list(resourceId)` to `selectTool`, then invoke the binding with `runTool` from `@catyugu/mini-harness/tool-invocation`. In an isolated fixture, mount the real registry and provide its resource policy explicitly (omit the ID only for standalone static tools). Use Cordis `isolate` for service overrides. Selection never disposes a caller you supply. Direct invocation uses schema validation, the live binding, policy and cancellation, not model scheduling or Session logging. See the [greeting service test](../../examples/greeting-service/test.ts).

## Testing an installed plugin

Use `fixture(t, reply, prepare)` in `node:test` for a temporary Home, web Profile, authenticated HTTP client and local model. The optional `prepare` callback runs before startup. Use `sessionTool` to select a session binding or `sendRun` to exercise a full turn. The test closes the server and model and removes the Home, including after failed preparation.

```ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, sendRun } from '@catyugu/mini-harness/test-support';

test('local reply', async (t) => {
  const { app, request } = await fixture(t, () => 'Hello');
  const { body } = await request('/sessions', 'POST', {});
  assert.equal(await sendRun(app.runtime.ctx, body.id, 'Say hello'), 'Hello');
});
```

For a separate host process, use `createTestHome` and call `close()` after stopping the host. The lower-level `createMockProvider` and `createFixturePaths` leave server shutdown and temporary directory removal to the caller. Profiles come from the installed package. Run only trusted plugins because the temporary Home does not sandbox their code.
