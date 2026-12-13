import assert from 'node:assert/strict';
import test from 'node:test';
import { Context, Service } from '@catyugu/mini-harness/cordis';
import { browserModules } from '../src/modules.ts';
import { BrowserProjections } from '../src/projections.ts';
import { RemoteStore } from '@mini-harness/ui-runtime';
import { defineRemoteService, endpoint, Type } from '@mini-harness/transport/endpoint';

test('browser invalidations reach only registered feature owners and dispose independently', async () => {
  const ctx = new Context();
  const registry = new BrowserProjections();
  ctx.provide('miniProjections', Service.track(registry));
  const seen: unknown[] = [];
  const register = (domain: string, name: string) =>
    ctx.miniProjections.register(domain, {
      sync: (...args) => {
        seen.push([name, ...args]);
      },
    });
  const first = register('sessions', 'first');
  const second = register('sessions', 'second');
  register('settings', 'settings');
  await registry.dispatch({ type: 'change', domain: 'sessions', revision: 3, resourceId: 'one' });
  assert.deepEqual(seen, [
    ['first', 3, false, 'one'],
    ['second', 3, false, 'one'],
  ]);
  first();
  seen.length = 0;
  await registry.dispatch({ type: 'change', domain: 'sessions', revision: 4 });
  assert.deepEqual(seen, [['second', 4, false, undefined]]);
  second();
  seen.length = 0;
  await registry.dispatch({
    type: 'snapshot',
    revisions: { sessions: 5, settings: 2 },
  });
  assert.deepEqual(seen, [['settings', 2, true, undefined]]);
});

test('a failing projection surfaces recovery while other owners still synchronize', async () => {
  const failures: string[] = [];
  const registry = new BrowserProjections((_domain, error) => {
    failures.push(String(error));
  });
  const ctx = new Context();
  ctx.provide('miniProjections', Service.track(registry));
  let healthy = false;
  ctx.miniProjections.register('plugins', {
    sync: () => {
      throw new Error('Refresh failed');
    },
  });
  ctx.miniProjections.register('plugins', {
    sync: async () => {
      healthy = true;
    },
  });
  await registry.dispatch({ type: 'change', domain: 'plugins', revision: 1 });
  await registry.dispatch({ type: 'change', domain: 'plugins', revision: 2 });
  assert.deepEqual(failures, ['Error: Refresh failed']);
  assert.equal(healthy, true);
});

test('disposing an owner cancels a queued invalidation before its fetch begins', async () => {
  const ctx = new Context();
  const registry = new BrowserProjections();
  ctx.provide('miniProjections', Service.track(registry));
  let calls = 0;
  const owner = ctx.inject(['miniProjections'], (caller) => {
    caller.miniProjections.register('models', {
      sync: () => {
        calls++;
      },
    });
  });
  await owner;
  const pending = registry.dispatch({ type: 'change', domain: 'models', revision: 1 });
  const disposal = owner.dispose();
  await pending;
  await disposal;
  assert.equal(calls, 0);
});

test('accepted command results survive an older catalog request and admission does not wait for that read', async () => {
  let complete: (rows: string[]) => void = () => {};
  let held = false;
  let authoritative = ['accepted'];
  const store = new RemoteStore(
    new AbortController().signal,
    async () =>
      held
        ? new Promise<string[]>((resolve) => {
            complete = resolve;
          })
        : authoritative,
    {
      fetch: async () => [],
      merge: (current, updated, ids) => [...current.filter((id) => !ids.has(id)), ...updated],
    },
  );
  await store.refresh();
  held = true;
  const stale = store.refresh();
  await Promise.resolve();
  const published: string[][] = [];
  store.subscribe(() => published.push(store.getSnapshot()));
  store.accept(['new-session'], ['new-session']);
  authoritative = ['accepted', 'new-session'];
  assert.deepEqual(store.getSnapshot(), authoritative);
  held = false;
  complete(['accepted']);
  await stale;
  assert.deepEqual(store.getSnapshot(), authoritative);
  assert.deepEqual(published, [authoritative], 'the stale read never replaces the accepted result');
});

test('refresh requests during and immediately after publication are drained', async () => {
  const store = new RemoteStore(new AbortController().signal, async () => ['first'], {
    fetch: async (ids) => ids,
    merge: (current, updated, ids) => [...current.filter((id) => !ids.has(id)), ...updated],
  });
  let followUp: Promise<void> | undefined;
  store.subscribe(() => {
    const rows = store.getSnapshot();
    if (!rows.includes('second')) void store.refreshIds(['second']);
    else if (!rows.includes('third')) {
      queueMicrotask(() => {
        followUp = store.refreshIds(['third']);
      });
    }
  });
  await store.refresh();
  await followUp;
  assert.deepEqual(store.getSnapshot(), ['first', 'second', 'third']);
});

test('concurrent browser snapshots reconcile configuration and plugin lifetimes in order', async () => {
  const ctx = new Context();
  const modules = browserModules(ctx);
  const empty = { ui: [], services: [], settings: {} };
  await modules.sync(empty);
  const browser =
    'data:text/javascript,' +
    encodeURIComponent(`
      export function apply(ctx) {
        if (ctx.miniConfig.resolve('example').getSnapshot()?.version !== 'first')
          throw new Error('Activation observed the wrong configuration revision');
      }
    `);
  const snapshot = {
    ui: [{ id: 'example', browser, styles: [] }],
    services: [],
    settings: { example: { config: {}, version: 'first' } },
  };
  const failed = await modules.sync({
    ...snapshot,
    settings: { example: { config: {}, version: 'rejected' } },
  });
  assert.match(String(failed.get('example')), /wrong configuration revision/);
  const activation = modules.sync(snapshot);
  const removal = modules.sync(empty);
  assert.equal((await activation).size, 0);
  assert.equal((await removal).size, 0);
  assert.equal(ctx.miniConfig.resolve('example').getSnapshot(), undefined);
  for (const runtime of ctx.registry.values())
    for (const fiber of runtime.fibers) assert.notEqual(fiber.entry?.options.id, 'example');
  await ctx.fiber.dispose();
  await assert.rejects(modules.sync(empty), /Entry tree is closed/);
});

test('native remote dependency waits for exact compatibility and retires replaced providers', async () => {
  const ctx = new Context();
  const modules = browserModules(ctx);
  const read = endpoint({
    method: 'GET',
    path: '/api/fixture',
    input: Type.Object({}),
    output: Type.String(),
  });
  const write = endpoint({
    method: 'POST',
    path: '/api/fixture',
    input: Type.Object({ value: Type.String() }),
    output: Type.String(),
  });
  const contract = defineRemoteService('fixture/project:1', { read, write });
  const reordered = defineRemoteService('fixture/project:1', { write, read });
  const partial = defineRemoteService('fixture/project:1', { read });
  const incompatible = defineRemoteService('fixture/project:1', {
    read,
    write: { ...write, output: Type.Number() },
  });
  assert.equal(contract.key, reordered.key);
  assert.notEqual(contract.key, partial.key);
  assert.notEqual(contract.key, incompatible.key);
  const browser =
    'data:text/javascript,' +
    encodeURIComponent(`
      export const inject = [${JSON.stringify(contract.key)}];
      export const provide = ['fixture'];
      export function apply(ctx) { ctx.provide('fixture', {}); }
    `);
  const snapshot = { ui: [{ id: 'fixture', browser, styles: [] }], settings: {} };
  for (const wrong of [partial, incompatible]) {
    assert.equal(
      (await modules.sync({ ...snapshot, services: [{ key: wrong.key, provider: 'wrong' }] })).size,
      0,
    );
    assert.equal(ctx.get('fixture'), undefined);
  }
  const ready = { ...snapshot, services: [{ key: contract.key, provider: 'first' }] };
  assert.equal((await modules.sync(ready)).size, 0);
  const first = ctx.get('fixture');
  const lease = ctx.get(contract.key);
  assert.ok(first && lease);
  await modules.sync(ready);
  assert.equal(ctx.get('fixture'), first);
  const replacement = { ...snapshot, services: [{ key: contract.key, provider: 'second' }] };
  assert.equal((await modules.sync(replacement)).size, 0);
  assert.ok(lease.signal.aborted);
  assert.ok(ctx.get('fixture'));
  assert.notEqual(ctx.get('fixture'), first);
  await modules.disconnect();
  assert.equal(ctx.get('fixture'), undefined);
  assert.equal((await modules.sync(replacement)).size, 0);
  assert.ok(ctx.get('fixture'));
  await ctx.fiber.dispose();
});
