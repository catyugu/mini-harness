import assert from 'node:assert/strict';
import test from 'node:test';
import { Context, Service } from '@mini-harness/cordis';
import { browserModules } from '../src/browser/modules.ts';
import { BrowserProjections } from '../src/browser/projections.ts';
import { RemoteStore } from '@mini-harness/ui-runtime';
import { defineRemoteService, endpoint } from '@mini-harness/transport/shared';
import { Type } from 'typebox';

test('browser invalidations isolate failed projections and dispose independently', async () => {
  const ctx = new Context();
  const failures: string[] = [];
  const registry = new BrowserProjections((_domain, error) => failures.push(String(error)));
  ctx.provide('miniProjections', Service.track(registry));
  const seen: unknown[] = [];
  const register = (name: string, domain = 'sessions') =>
    ctx.miniProjections.register(domain, {
      sync: (...args) => {
        if (name === 'first' && args[0] >= 4) throw new Error('Refresh failed');
        seen.push([name, ...args]);
      },
    });
  const first = register('first');
  const second = register('second');
  register('settings', 'settings');
  await registry.dispatch({ type: 'change', domain: 'sessions', revision: 3, resourceId: 'one' });
  assert.deepEqual(seen, [
    ['first', 3, false, 'one'],
    ['second', 3, false, 'one'],
  ]);
  seen.length = 0;
  await registry.dispatch({ type: 'change', domain: 'sessions', revision: 4 });
  await registry.dispatch({ type: 'change', domain: 'sessions', revision: 5 });
  assert.deepEqual(failures, ['Error: Refresh failed']);
  assert.deepEqual(seen, [
    ['second', 4, false, undefined],
    ['second', 5, false, undefined],
  ]);
  first();
  second();
  seen.length = 0;
  await registry.dispatch({
    type: 'snapshot',
    revisions: { sessions: 5, settings: 2 },
  });
  assert.deepEqual(seen, [['settings', 2, true, undefined]]);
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

test('accepted command results fence stale refreshes and drain refreshes requested during publication', async () => {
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
      fetch: async (ids) => ids,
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
  authoritative = ['accepted', 'new-session', 'refreshed'];
  await store.refresh();
  await followUp;
  assert.deepEqual(store.getSnapshot(), ['accepted', 'new-session', 'refreshed', 'second', 'third']);
});

test('concurrent browser snapshots reconcile configuration and plugin lifetimes in order', async () => {
  const ctx = new Context();
  const modules = browserModules(ctx);
  const empty = { epoch: 'first', revision: 0, ui: [], services: [], settings: {} };
  const config = ctx.miniConfig.resolve('example');
  const peer = ctx.miniConfig.resolve('peer');
  assert.equal(config.getSnapshot(), undefined);
  const browser =
    'data:text/javascript,' +
    encodeURIComponent(`
      export function apply(ctx) {
        if (ctx.miniConfig.resolve('example').getSnapshot()?.version !== 'first')
          throw new Error('Activation observed the wrong configuration revision');
      }
    `);
  const snapshot = {
    ...empty,
    ui: [{ id: 'example', browser, styles: [] }],
    settings: {
      example: { target: 'profile' as const, config: { a: 1, b: 2 }, version: 'first' },
      peer: { target: 'home' as const, config: {}, version: 'second' },
    },
  };
  const failed = await modules.sync({
    ...snapshot,
    settings: { example: { target: 'profile' as const, config: {}, version: 'rejected' } },
  });
  assert.match(String(failed.get('example')), /wrong configuration revision/);
  const reconciled = await Promise.all([modules.sync(snapshot), modules.sync(empty)]);
  assert.deepEqual(reconciled, [new Map(), new Map()]);
  assert.equal(config.getSnapshot(), undefined);
  for (const runtime of ctx.registry.values())
    for (const fiber of runtime.fibers) assert.notEqual(fiber.entry?.options.id, 'example');
  const revisions: unknown[] = [];
  const observe = () => revisions.push([config.getSnapshot()?.version, peer.getSnapshot()?.version]);
  const release = config.subscribe(observe);
  config.subscribe(observe)();
  await modules.sync(snapshot);
  await modules.sync({
    ...snapshot,
    settings: {
      ...snapshot.settings,
      example: { target: 'profile' as const, config: { b: 2, a: 1 }, version: 'first' },
    },
  });
  assert.strictEqual(config.getSnapshot(), snapshot.settings.example);
  await modules.sync(empty);
  assert.deepEqual(revisions, [
    ['first', 'second'],
    [undefined, undefined],
  ]);
  release();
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
  const contract = defineRemoteService('remote.fixture/project', { read, write });
  const reordered = defineRemoteService('remote.fixture/project', { write, read });
  const partial = defineRemoteService('remote.fixture/project', { read });
  const incompatible = defineRemoteService('remote.fixture/project', {
    read,
    write: { ...write, output: Type.Number() },
  });
  function projection(descriptor: { name: string; endpoints: object }, provider: string) {
    const signature = JSON.stringify(descriptor.endpoints, (_, value: unknown) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : Number(a > b))))
        : value,
    );
    return { name: descriptor.name, signature, provider };
  }
  const browser =
    'data:text/javascript,' +
    encodeURIComponent(`
      export const inject = { 'remote.fixture/project': ${JSON.stringify(contract)} };
      export const provide = ['fixture'];
      export function apply(ctx) {
        const service = ctx['remote.fixture/project'];
        ctx.provide('fixture', { service, read: service.read });
      }
    `);
  const snapshot = {
    epoch: 'first',
    revision: 0,
    ui: [{ id: 'fixture', browser, styles: [] }],
    settings: {},
  };
  await modules.sync({ ...snapshot, services: [] });
  assert.equal(ctx.get('fixture'), undefined);
  for (const wrong of [partial, incompatible]) {
    assert.equal((await modules.sync({ ...snapshot, services: [projection(wrong, 'wrong')] })).size, 0);
    assert.equal(ctx.get('fixture'), undefined);
  }
  const ready = { ...snapshot, services: [projection(contract, 'first')] };
  assert.equal((await modules.sync(ready)).size, 0);
  const first = ctx.get('fixture');
  assert.ok(first);
  await modules.sync({ ...snapshot, services: [projection(reordered, 'first')] });
  assert.equal(ctx.get('fixture'), first);
  // A retained handle and a detached method must both be cancelled on caller restart,
  // even while the provider remains unchanged.
  const caller = [...ctx.registry.values()]
    .flatMap((runtime) => [...runtime.fibers])
    .find((fiber) => fiber.entry?.options.id === 'fixture');
  assert.ok(caller);
  await caller.restart();
  await assert.rejects(first.service.read({}), { name: 'AbortError' });
  await assert.rejects(first.read({}), { name: 'AbortError' });
  const current = ctx.get('fixture');
  assert.ok(current && current !== first);
  const replacement = { ...snapshot, services: [projection(contract, 'second')] };
  assert.equal((await modules.sync(replacement)).size, 0);
  await assert.rejects(current.read({}), { name: 'AbortError' });
  assert.ok(ctx.get('fixture'));
  assert.notEqual(ctx.get('fixture'), current);
  const previousEpoch = ctx.get('fixture');
  assert.ok(previousEpoch);
  const nextEpoch = { ...replacement, epoch: 'second' };
  await modules.sync(nextEpoch);
  assert.notEqual(ctx.get('fixture'), previousEpoch);
  await assert.rejects(previousEpoch.read({}), { name: 'AbortError' });
  await modules.disconnect();
  assert.equal(ctx.get('fixture'), undefined);
  assert.equal((await modules.sync(nextEpoch)).size, 0);
  assert.ok(ctx.get('fixture'));
  await ctx.fiber.dispose();
});
