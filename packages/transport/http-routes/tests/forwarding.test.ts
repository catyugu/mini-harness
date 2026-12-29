import { fixture } from '@mini-harness/test-support';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

test('a trusted gateway can forward plugin routes without an additional host allowlist', async (t) => {
  const { app } = await fixture(t);
  const ctx = app.runtime.ctx;
  const release = ctx.harnessRoutes.raw('POST', '/api/extension/ping', async ({ body }) => ({
    received: await body(),
  }));
  const signal = new AbortController();
  let origin = '';
  const gateway = createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer gateway-token') {
      res.writeHead(401).end();
      return;
    }
    void ctx.harnessNetwork.forward(req, res, { origin, signal: signal.signal });
  });
  await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + (gateway.address() as AddressInfo).port;
  t.after(async () => {
    signal.abort();
    gateway.closeAllConnections();
    await new Promise<void>((resolve) => gateway.close(() => resolve()));
    await release();
  });
  const send = (path: string, headers: Record<string, string> = {}) =>
    fetch(origin + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ value: 42 }),
    });
  assert.equal((await send('/api/extension/ping')).status, 401);
  const headers = { authorization: 'Bearer gateway-token' };
  const result = await send('/api/extension/ping', headers);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { received: { value: 42 } });
  assert.equal(
    (await send('/api/extension/ping', { ...headers, origin: 'https://example.invalid' })).status,
    403,
  );
  assert.equal((await send('/api/shutdown', headers)).status, 403);
});
