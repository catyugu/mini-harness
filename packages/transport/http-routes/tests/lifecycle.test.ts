import { scopeComposition, fixture, waitUntil, writePlugin } from '@mini-harness/test-support';
import { request as httpRequest } from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

test('ordinary routes and upgrades drain on unload and can request their own removal', async (t) => {
  const { app, base, headers, paths, root, request } = await fixture(t);
  const trace = join(root, 'calls');
  const lifecycle = `
    import { appendFileSync } from 'node:fs';
    const mark = (value) => appendFileSync(${JSON.stringify(trace)}, value + '\\n');
    const wait = async (name, signal) => {
      mark(name + ':entered');
      await new Promise((done) => signal.addEventListener('abort', done, { once: true }));
      await new Promise((done) => setImmediate(done));
      mark(name + ':drained');
    };
  `;
  const drainEntry = writePlugin(
    paths.plugins,
    'drain',
    lifecycle +
      `
export const inject = ["harnessRoutes","harnessUpgrades","harnessProfile"];
export const apply = (ctx) => {
      ctx.effect(function* () {
        yield () => mark('app:disposed');
        const routes = ctx.harnessRoutes;
        yield routes.raw('GET', '/api/extensions/drain/wait', ({ signal }) => wait('http', signal));
        yield routes.raw('POST', '/api/extensions/drain/body', async ({ body }) => {
          mark('body:entered');
          try { return await body(); }
          finally { mark('body:drained'); }
        });
        yield routes.raw('POST', '/api/extensions/drain/disable', async ({ signal }) => {
          await ctx.harnessProfile.update([{ id: 'drain', disabled: true }], signal);
          return { disabled: true };
        });
        yield ctx.harnessUpgrades.register('/api/extensions/drain/socket', async (_request, _socket, _head, signal) => wait('ws', signal));
      });
    };
`,
  );
  const scopedDrainEntry = writePlugin(
    paths.plugins,
    'scoped-drain',
    lifecycle +
      `
export const inject = ["harnessRoutes"];
export const apply = (ctx) => {
      ctx.effect(function* () {
        yield () => mark('scope:disposed');
        yield ctx.harnessRoutes.raw('POST', '/api/scoped-drain/wait', ({ signal }) => wait('scope', signal));
      });
    };
`,
  );
  const session = await app.runtime.ctx.harnessSessions.create();
  const scope = `session:${session.id}` as const;
  const toggle = (active: boolean) =>
    request('/settings', 'PATCH', {
      patches: [
        app.runtime.settings.plugins.some(({ id }) => id === 'drain')
          ? { id: 'drain', disabled: !active }
          : { insert: [{ ...drainEntry, disabled: !active }] },
        scopeComposition({
          [scope]: {
            config: [{ ...scopedDrainEntry, disabled: !active }],
          },
        }),
      ],
    });
  assert.equal((await toggle(true)).status, 200);
  await app.runtime.ctx.harnessProfileScopes.resolve(scope);
  const current = request('/extensions/drain/wait');
  const currentScope = request('/scoped-drain/wait', 'POST', {});
  const bodyStatus = new Promise<number | undefined>((resolve, reject) => {
    const request = httpRequest(
      base + '/api/extensions/drain/body',
      {
        method: 'POST',
        headers: { ...headers, 'Content-Length': '20' },
      },
      (response) => {
        response.resume();
        resolve(response.statusCode);
        request.destroy();
      },
    );
    request.once('error', reject);
    request.write('{"partial":');
  });
  const closed = new Promise<void>((resolve, reject) => {
    const request = httpRequest(
      base + '/api/extensions/drain/socket',
      {
        headers: { ...headers, Connection: 'Upgrade', Upgrade: 'websocket' },
      },
      (response) => {
        response.resume();
        reject(new Error('Unexpected upgrade response ' + response.statusCode));
      },
    );
    request.once('error', (error) =>
      'code' in error && error.code === 'ECONNRESET' ? resolve() : reject(error),
    );
    request.end();
  });
  try {
    await waitUntil(
      () => (existsSync(trace) ? readFileSync(trace, 'utf8') : ''),
      (log) =>
        ['http:entered', 'ws:entered', 'scope:entered', 'body:entered'].every((entry) => log.includes(entry)),
    );
  } finally {
    assert.equal((await toggle(false)).status, 200);
  }
  const log = readFileSync(trace, 'utf8').split('\n');
  for (const [name, disposal] of [
    ['http', 'app'],
    ['ws', 'app'],
    ['scope', 'scope'],
    ['body', 'app'],
  ]) {
    const drained = log.indexOf(name + ':drained');
    assert.ok(
      drained > log.indexOf(name + ':entered') && drained < log.indexOf(disposal + ':disposed'),
      log.join(', '),
    );
  }
  await closed;
  assert.equal((await current).status, 400);
  assert.equal(await bodyStatus, 400);
  assert.equal((await currentScope).status, 400);
  await request.expect(404, '/extensions/drain/wait');
  await request.expect(404, '/scoped-drain/wait', 'POST', {});
  assert.equal((await toggle(true)).status, 200);
  const removed = await request.expect(200, '/extensions/drain/disable', 'POST');
  assert.equal(removed.body.disabled, true);
  assert.equal(app.runtime.settings.plugins.find(({ id }) => id === 'drain')?.disabled, true);
  await request.expect(404, '/extensions/drain/disable', 'POST');
});

test('route admission closes before the owner finishes draining its Fiber', async (t) => {
  const { app, request } = await fixture(t);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const owner = app.runtime.ctx.plugin({
    inject: ['harnessRoutes'],
    apply(ctx) {
      ctx.harnessRoutes.raw('GET', '/api/extensions/draining', () => 'active');
      void ctx.fiber
        .run(async () => {
          entered.resolve();
          await release.promise;
        })
        .catch(() => {});
    },
  });
  await owner;
  await entered.promise;
  await request.expect(200, '/extensions/draining');
  const unloading = owner.dispose();
  try {
    await request.expect(404, '/extensions/draining');
  } finally {
    release.resolve();
    await unloading;
  }
});

test('remote exposure is atomic and provider revocation drains accepted work', async (t) => {
  const { app, paths, request, base } = await fixture(t);
  const trace = join(paths.home, 'remote-trace');
  const shared = `
import { appendFileSync } from 'node:fs';
import { defineRemoteService, endpoint } from '@catyugu/mini-harness/transport/shared';
import { Type } from ${JSON.stringify(import.meta.resolve('typebox'))};
const contract = defineRemoteService('remote.fixture/probe', {
  read: endpoint({ method: 'GET', path: '/api/extensions/remote-probe/read', input: Type.Object({ value: Type.String() }), output: Type.Object({ value: Type.String() }) }),
  wait: endpoint({ method: 'POST', path: '/api/extensions/remote-probe/wait', input: Type.Object({}), output: Type.Object({}) }),
});
export const inject = ['harnessRoutes'];
const handlers = {
  read: ({ value }) => ({ value }),
  wait: async (_, { signal }) => {
    appendFileSync(${JSON.stringify(trace)}, 'entered');
    if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    await new Promise(resolve => setImmediate(resolve));
    appendFileSync(${JSON.stringify(trace)}, ':drained');
    return {};
  },
};
`;
  const { configuration } = app.runtime;
  const install = (id: string, apply: string) => {
    const entry = writePlugin(paths.plugins, id, shared + apply);
    return configuration.update([{ insert: [entry] }]);
  };
  const providers = async () => {
    const { body } = await request('/bootstrap');
    return (body.services as { name: string; signature: string; provider: string }[]).filter(
      ({ name }) => name === 'remote.fixture/probe',
    );
  };
  const path = '/extensions/remote-probe/read?value=hello';
  for (const [id, source, message] of [
    [
      'remote-incomplete',
      'export function apply(ctx) { ctx.harnessRoutes.expose(contract, { read: handlers.read }); }',
      /Incomplete remote service/,
    ],
    [
      'remote-failed',
      'export function apply(ctx) { ctx.harnessRoutes.expose(contract, handlers); throw new Error("failed remote apply"); }',
      /failed remote apply/,
    ],
    [
      'remote-duplicate',
      'export function apply(ctx) { ctx.harnessRoutes.expose(contract, handlers); ctx.harnessRoutes.expose(contract, handlers); }',
      /Duplicate route/,
    ],
  ] as const) {
    await assert.rejects(install(id, source), message);
    assert.deepEqual(await providers(), []);
    await request.expect(404, path);
  }
  await install(
    'remote-probe',
    'export function apply(ctx) { ctx.harnessRoutes.expose(contract, handlers); }',
  );
  const [first] = await providers();
  assert.ok(first);
  assert.equal((await providers()).length, 1);
  const header = { 'X-Mini-Harness-Provider': first.provider };
  assert.equal((await fetch(base + '/api' + path)).status, 401);
  await request.expect(400, '/extensions/remote-probe/read', 'GET', undefined, header);
  assert.deepEqual(await request(path, 'GET', undefined, header), { status: 200, body: { value: 'hello' } });
  const pending = request('/extensions/remote-probe/wait', 'POST', {}, header).then(
    ({ status }) => status,
    () => 0,
  );
  try {
    await waitUntil(() => existsSync(trace), Boolean);
  } finally {
    await configuration.update([{ id: 'remote-probe', disabled: true }]);
  }
  assert.equal(readFileSync(trace, 'utf8'), 'entered:drained');
  assert.notEqual(await pending, 200);
  assert.deepEqual(await providers(), []);
  await request.expect(404, path, 'GET', undefined, header);
  await configuration.update([{ id: 'remote-probe', disabled: false }]);
  const [second] = await providers();
  assert.ok(second);
  assert.equal(second.name, first.name);
  assert.equal(second.signature, first.signature);
  assert.notEqual(second.provider, first.provider);
  await request.expect(503, path, 'GET', undefined, header);
  await request.expect(200, path, 'GET', undefined, { 'X-Mini-Harness-Provider': second.provider });
});
