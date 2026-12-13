import { parse } from 'yaml';
import { scopeComposition } from '../support/profile.ts';
import { sendRun } from '../support/runs.ts';
import { runTool } from '@mini-harness/tools/execution';
import { request as httpRequest } from 'node:http';
import { fixture, waitUntil } from '../support/api-fixture.ts';
import { writeClientFixture, installClientFixture, writePlugin } from '../support/plugin-fixture.ts';
import { expectPresent } from '../support/required.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MiniHarnessRuntime, storedProfile } from '../support/profile.ts';
import { createFixturePaths, createMockProvider } from '../support/mock-provider.ts';
import { writeJson } from '@mini-harness/platform/json';

test('server plugin activation does not depend on display metadata', async (t) => {
  const { app, paths } = await fixture(t);
  writePlugin(paths.plugins, 'invalid-module', 'export const setup = () => {};');
  writePlugin(paths.plugins, 'invalid-metadata', 'export function apply() {}');
  const { configuration, loader } = app.runtime;
  await assert.rejects(
    configuration.update([
      { insert: [{ id: 'invalid-module', name: '../../plugins/invalid-module/plugin.js' }] },
    ]),
    /Expected a Cordis plugin/,
  );
  assert.equal(
    storedProfile(paths).plugins.find(({ id }) => id === 'invalid-module'),
    undefined,
  );
  await configuration.update([
    { insert: [{ id: 'invalid-metadata', name: '../../plugins/invalid-metadata/plugin.js' }] },
  ]);
  assert.equal(loader.get('invalid-metadata')?.active, true);
});

test('native Cordis Config applies defaults and rejects invalid changes before setup', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const runtime = new MiniHarnessRuntime(paths);
  t.after(async () => {
    await runtime.stop();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  const folder = join(paths.plugins, 'schema');
  mkdirSync(folder);
  writeFileSync(
    join(folder, 'schema.json'),
    JSON.stringify({
      type: 'object',
      additionalProperties: false,
      required: ['count'],
      properties: {
        count: { type: 'integer', minimum: 1, maximum: 10, default: 3 },
        options: {
          type: 'object',
          default: {},
          properties: { enabled: { type: 'boolean', default: true } },
        },
      },
    }),
  );
  writeFileSync(
    join(folder, 'plugin.js'),
    `
export const inject = ["harnessProfile","harnessTools"];

import { defineConfig } from '@catyugu/mini-harness/platform/config';
import { readFileSync } from 'node:fs';
export const Config = defineConfig(JSON.parse(readFileSync(new URL('./schema.json', import.meta.url), 'utf8')), (config) => config.count === 5 ? 'Five is reserved' : undefined);

export const apply = (ctx) => {
    const changes = [];
    let previous = ctx.fiber.effectiveConfig.count;
    ctx.on('internal/update', (candidate) => {
      if (candidate.count === 6) throw new Error('Rejected by plugin');
    });
    ctx.on('profile/committed', () => {
      const { count } = ctx.fiber.effectiveConfig;
      if (previous !== count) changes.push(count);
      previous = count;
    });
    ctx.harnessTools.register({ name: 'schema_value', access: 'normal', description: 'Fixture', parameters: { type: 'object', properties: {} },
      async execute(changesToSave) {
        if (Object.keys(changesToSave).length) await ctx.harnessProfile.editConfig('schema', current => ({ ...current, ...changesToSave }));
        const { count, options } = ctx.fiber.effectiveConfig;
        return { state: 'finished', content: [{ type: 'text', text: count + ':' +
          options.enabled + ':' + changes.join(',') }] };
      }
    });
  };
`,
  );
  await runtime.start();
  await runtime.configuration.update([
    { insert: [{ id: 'schema', name: '../../plugins/schema/plugin.js', disabled: false }] },
  ]);
  const item = await runtime.ctx.harnessSessions.create();
  const tool = expectPresent(
    runtime.ctx.harnessTools
      .list({ resourceId: item.id, scope: runtime.ctx.harnessSessions.runScope(item.id) })
      .find(({ name }) => name === 'schema_value'),
    'schema tool',
  );
  assert.match(JSON.stringify(await runTool(tool, 'test', {})), /3:true/);
  await Promise.all([
    runTool(tool, 'set-count', { count: 7 }),
    runTool(tool, 'set-options', { options: { enabled: false } }),
  ]);
  assert.deepEqual(storedProfile(paths).plugins.find(({ id }) => id === 'schema')?.config, {
    count: 7,
    options: { enabled: false },
  });
  await assert.rejects(runTool(tool, 'rejected-semantics', { count: 5 }), /Five is reserved/);
  await assert.rejects(runTool(tool, 'rejected-update', { count: 6 }), /Rejected by plugin/);
  assert.deepEqual(storedProfile(paths).plugins.find(({ id }) => id === 'schema')?.config, {
    count: 7,
    options: { enabled: false },
  });
  await assert.rejects(runTool(tool, 'invalid-count', { count: 0 }), /Invalid configuration|invalid config/);
  assert.match(JSON.stringify(await runTool(tool, 'committed', {})), /7:false:7/);
  await assert.rejects(
    runtime.configuration.update([{ id: 'schema', config: { count: 0 } }]),
    /Invalid configuration|invalid config/,
  );
  assert.deepEqual(
    await runTool(tool, 'test', {}),
    await runTool(
      expectPresent(
        runtime.ctx.harnessTools
          .list({ resourceId: item.id, scope: runtime.ctx.harnessSessions.runScope(item.id) })
          .find(({ name }) => name === 'schema_value'),
        'registered schema tool',
      ),
      'test',
      {},
    ),
  );
});

test('dependent plugins restart in order and partial setup or persistence failures restore their resources', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const runtime = new MiniHarnessRuntime(paths);
  t.after(async () => {
    await runtime.stop();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  const log = join(paths.plugins, 'lifecycle.log');
  for (const id of ['base', 'dependent']) {
    const folder = join(paths.plugins, id);
    mkdirSync(folder);
    writeFileSync(
      join(folder, 'plugin.js'),
      `
export const inject = ${JSON.stringify(id === 'dependent' ? ['harnessTools', 'fixtureBase'] : ['harnessTools'])};
export const provide = ${JSON.stringify(id === 'base' ? ['fixtureBase'] : [])};

import { appendFileSync } from 'node:fs';
export const apply = (ctx, config) => {
        appendFileSync(${JSON.stringify(log)}, 'start ${id}\\n');
        ctx.effect(() => () => appendFileSync(${JSON.stringify(log)}, 'stop ${id}\\n'));
        ctx.harnessTools.register({ name: '${id}_tool', access: 'always', description: 'Fixture', parameters: {type: 'object', properties: {}},
          execute: async () => ({state: 'finished', content: [{type: 'text', text: String(config.value ?? 'original')}]}) });
        if (config.fail) throw new Error('Partial setup failed');
        if ('${id}' === 'base') ctx.provide('fixtureBase', config.value ?? 'original');
      };
`,
    );
  }
  await runtime.start();
  await runtime.configuration.update([
    { insert: [{ id: 'base', name: '../../plugins/base/plugin.js' }] },
    { insert: [{ id: 'dependent', name: '../../plugins/dependent/plugin.js' }] },
  ]);
  await assert.rejects(
    runtime.configuration.update([{ id: 'base', config: { fail: true } }]),
    /Partial setup failed/,
  );
  assert.match(
    readFileSync(log, 'utf8'),
    /stop dependent\nstop base\nstart base\nstop base\nstart base\nstart dependent/,
  );
  const item = await runtime.ctx.harnessSessions.create();
  assert.equal(
    runtime.ctx.harnessTools
      .list({ resourceId: item.id, scope: runtime.ctx.harnessSessions.runScope(item.id) })
      .filter(({ name }) => name === 'base_tool').length,
    1,
  );
  const configurationFile = join(paths.home, 'profiles', 'web', 'cordis.patch.yml');
  const saved = readFileSync(configurationFile, 'utf8');
  rmSync(configurationFile);
  mkdirSync(configurationFile);
  try {
    await assert.rejects(
      runtime.configuration.update([{ id: 'base', config: { value: 'replacement' } }]),
      /EISDIR|illegal operation|EPERM|rename/,
    );
  } finally {
    rmSync(configurationFile, { recursive: true });
    writeFileSync(configurationFile, saved);
  }
  const restored = expectPresent(
    runtime.ctx.harnessTools
      .list({ resourceId: item.id, scope: runtime.ctx.harnessSessions.runScope(item.id) })
      .find(({ name }) => name === 'base_tool'),
    'restored tool',
  );
  assert.match(JSON.stringify(await runTool(restored, 'test', {})), /original/);
  assert.ok(
    runtime.ctx.harnessTools
      .list({ resourceId: item.id, scope: runtime.ctx.harnessSessions.runScope(item.id) })
      .some(({ name }) => name === 'dependent_tool'),
  );
});

test('cyclic services stay waiting without activating either plugin', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const runtime = new MiniHarnessRuntime(paths);
  t.after(async () => {
    await runtime.stop();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  for (const [id, dependency] of [
    ['first', 'second'],
    ['second', 'first'],
  ] as const) {
    const folder = join(paths.plugins, id);
    mkdirSync(folder);
    writeFileSync(
      join(folder, 'plugin.js'),
      `export const inject = [${JSON.stringify(dependency)}]; export const provide = [${JSON.stringify(id)}]; export function apply() { throw new Error('Should not mount'); }`,
    );
  }
  await runtime.start();
  await runtime.configuration.update([
    { insert: [{ id: 'first', name: '../../plugins/first/plugin.js' }] },
    { insert: [{ id: 'second', name: '../../plugins/second/plugin.js' }] },
  ]);
  for (const id of ['first', 'second']) {
    assert.equal(runtime.loader.get(id)?.active, false);
    assert.equal(runtime.loader.get(id)?.error, undefined);
  }
});

test('disabled optional builtins cannot block boot or reload because their config is malformed', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const runtime = new MiniHarnessRuntime(paths);
  t.after(async () => {
    await runtime.stop();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  writeJson(join(paths.home, 'profiles', 'web', 'cordis.patch.yml'), [
    ...parse(readFileSync(join(paths.home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')),
    { id: 'subagents', disabled: true, config: { maxDepth: 100 } },
  ]);
  const restored = new MiniHarnessRuntime(paths);
  t.after(() => restored.stop());
  await restored.start();
  assert.equal(restored.loader.get('subagents')?.fiber, undefined);
  await restored.configuration.update([{ id: 'subagents', config: { maxDepth: 101 } }]);
  await assert.rejects(
    restored.configuration.update([{ id: 'subagents', disabled: false }]),
    /Invalid configuration|invalid config/,
  );
  await restored.configuration.update([{ id: 'theme', config: { appearance: 'dark' } }]);
  const conversation = await restored.ctx.harnessSessions.create();
  assert.equal(await sendRun(restored.ctx, conversation.id, 'Main agent still works'), 'Mock response');
  await restored.configuration.update([
    { id: 'subagents', disabled: false, config: { maxDepth: 2, model: null } },
  ]);
  assert.ok(
    restored.ctx.harnessTools
      .list({
        resourceId: conversation.id,
        scope: restored.ctx.harnessSessions.runScope(conversation.id),
      })
      .some(({ name }) => name === 'spawn'),
  );
});

test('an optional plugin that fails at startup reports its state without blocking other capabilities', async (t) => {
  const mock = await createMockProvider();
  const { root, paths } = createFixturePaths(mock.url);
  const folder = join(paths.plugins, 'fails-to-start');
  mkdirSync(folder);
  writeFileSync(join(folder, 'plugin.js'), "export default () => { throw new Error('Startup failed'); };");
  writeClientFixture(folder, 'export default () => {};');
  installClientFixture(paths, 'fails-to-start');
  writeJson(join(paths.home, 'profiles', 'web', 'cordis.patch.yml'), [
    ...parse(readFileSync(join(paths.home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')),
    {
      insert: [
        {
          id: 'fails-to-start',
          name: 'fails-to-start',
        },
      ],
    },
  ]);
  const restarted = new MiniHarnessRuntime(paths);
  t.after(async () => {
    await restarted.stop();
    await mock.close();
    rmSync(root, { recursive: true, force: true });
  });
  await restarted.start();
  assert.match(String(restarted.loader.get('fails-to-start')?.error), /Startup failed/);
  const port = await restarted.ctx.harnessWeb.listen(0);
  const response = await fetch('http://127.0.0.1:' + port + '/api/bootstrap', {
    headers: { Authorization: 'Bearer ' + restarted.ctx.harnessWeb.token },
  });
  assert.equal(response.status, 200);
  const bootstrap: import('@mini-harness/transport/client-bootstrap').BrowserBootstrap =
    await response.json();
  assert.ok(!bootstrap.ui.some(({ id }) => id === 'fails-to-start'));
  await restarted.configuration.update([{ id: 'theme', config: { appearance: 'dark' } }]);
  assert.equal(restarted.settings.plugins.find(({ id }) => id === 'theme')?.config?.appearance, 'dark');
  await restarted.configuration.update([{ id: 'fails-to-start', disabled: true }]);
  assert.equal(restarted.loader.get('fails-to-start')?.fiber, undefined);
});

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
  writePlugin(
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
  writePlugin(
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
          : { insert: [{ id: 'drain', name: '../../plugins/drain/plugin.js', disabled: !active }] },
        scopeComposition({
          [scope]: {
            config: [{ id: 'scoped-drain', name: '../../plugins/scoped-drain/plugin.js', disabled: !active }],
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
  assert.equal((await request('/extensions/drain/wait')).status, 404);
  assert.equal((await request('/scoped-drain/wait', 'POST', {})).status, 404);
  assert.equal((await toggle(true)).status, 200);
  const removed = await request('/extensions/drain/disable', 'POST');
  assert.equal(removed.status, 200);
  assert.equal(removed.body.disabled, true);
  assert.equal(app.runtime.settings.plugins.find(({ id }) => id === 'drain')?.disabled, true);
  assert.equal((await request('/extensions/drain/disable', 'POST')).status, 404);
});

test('an update cannot await another Profile transaction from a live callback', async (t) => {
  const { app, paths } = await fixture(t);
  writePlugin(
    paths.plugins,
    'reentrant',
    `
    export const inject = ['harnessProfile'];
    export function apply(ctx) {
      ctx.on('internal/update', async (next) => {
        if (next.recursive) await ctx.harnessProfile.update([{ id: 'reentrant', config: { value: 99 } }]);
      });
    }
  `,
  );
  const { configuration, loader } = app.runtime;
  await configuration.update([
    { insert: [{ id: 'reentrant', name: '../../plugins/reentrant/plugin.js', config: { value: 1 } }] },
  ]);
  await assert.rejects(
    configuration.update([{ id: 'reentrant', config: { recursive: true } }]),
    /cannot wait for its own Profile update/,
  );
  assert.deepEqual(loader.get('reentrant')?.fiber?.effectiveConfig, { value: 1 });
  assert.deepEqual(storedProfile(paths).plugins.find(({ id }) => id === 'reentrant')?.config, { value: 1 });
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
  assert.equal((await request('/extensions/draining')).status, 200);
  const unloading = owner.dispose();
  try {
    assert.equal((await request('/extensions/draining')).status, 404);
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
import { defineRemoteService, endpoint, Type } from '@catyugu/mini-harness/transport/endpoint';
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
    writePlugin(paths.plugins, id, shared + apply);
    return configuration.update([{ insert: [{ id, name: '../../plugins/' + id + '/plugin.js' }] }]);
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
    assert.equal((await request(path)).status, 404);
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
  assert.equal((await request('/extensions/remote-probe/read', 'GET', undefined, header)).status, 400);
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
  assert.equal((await request(path, 'GET', undefined, header)).status, 404);
  await configuration.update([{ id: 'remote-probe', disabled: false }]);
  const [second] = await providers();
  assert.ok(second);
  assert.equal(second.name, first.name);
  assert.equal(second.signature, first.signature);
  assert.notEqual(second.provider, first.provider);
  assert.equal((await request(path, 'GET', undefined, header)).status, 503);
  assert.equal(
    (await request(path, 'GET', undefined, { 'X-Mini-Harness-Provider': second.provider })).status,
    200,
  );
});
