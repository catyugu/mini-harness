import assert from 'node:assert/strict';
import test from 'node:test';
import { Context, Service } from 'mini-harness/cordis';
import { BrowserProjections } from '../src/browser/projections.ts';

test('browser invalidations reach only registered feature owners and dispose independently', async () => {
  const ctx = new Context();
  const registry = new BrowserProjections();
  ctx.provide('miniProjections', Service.track(registry));
  const seen: unknown[] = [];
  const first = ctx.miniProjections.register('sessions', {
    sync: (...args) => {
      seen.push(['first', ...args]);
    },
  });
  const second = ctx.miniProjections.register('sessions', {
    sync: (...args) => {
      seen.push(['second', ...args]);
    },
  });
  ctx.miniProjections.register('settings', {
    sync: (...args) => {
      seen.push(['settings', ...args]);
    },
  });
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
    revisions: {
      sessions: 5,
      settings: 2,
      plugins: 0,
      models: 0,
      workspaces: 0,
      files: 0,
      queue: 0,
    },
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
  const owner = ctx.plugin({
    inject: ['miniProjections'],
    apply(caller) {
      caller.miniProjections.register('models', {
        sync: () => {
          calls++;
        },
      });
    },
  });
  await owner;
  const pending = registry.dispatch({ type: 'change', domain: 'models', revision: 1 });
  const disposal = owner.dispose();
  await pending;
  await disposal;
  assert.equal(calls, 0);
});
