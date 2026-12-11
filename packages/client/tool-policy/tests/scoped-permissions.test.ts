import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from 'mini-harness/cordis';
import { createNotifier } from '@mini-harness/ui-runtime/observable';
import type { ConversationPermission } from '@mini-harness/tool-policy/permissions';
import permissions, { type PermissionsModel } from '../src/browser/setup.ts';

function setup() {
  const ctx = new Context();
  ctx.provide('locale', {
    getSnapshot: () => ({ active: 'en', revision: 0 }),
    subscribe: () => () => {},
    register: () => () => {},
    bind: () => (key) => key,
    resolveText: (value) => (typeof value === 'string' ? value : value.en),
    setLocale: async () => {},
    formatError: String,
  });
  ctx.provide('miniProjections', { register: () => () => {} });
  permissions.apply(ctx);
  return ctx;
}

function ready(model: PermissionsModel) {
  if (model.getSnapshot() !== undefined) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const stop = model.subscribe(() => {
      if (model.getSnapshot() === undefined) return;
      stop();
      resolve();
    });
  });
}

test('session permissions share reads and retain the explicit write target through other view disposal', async (t) => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: { getItem: () => 'test-credential' },
  });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, 'sessionStorage', storage);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  });
  const values = new Map<string, ConversationPermission>([
    ['one', 'readOnly'],
    ['two', 'normal'],
  ]);
  const reads: string[] = [],
    writes: string[] = [];
  let rejectWrite = false;
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const id = input.split('/')[3]!;
    if (init.method === 'PATCH') {
      writes.push(id);
      if (rejectWrite) return Response.json({ error: 'Write rejected' }, { status: 503 });
      values.set(id, JSON.parse(String(init.body)).mode);
    } else reads.push(id);
    return Response.json(values.get(id));
  });
  const ctx = setup();
  t.after(() => ctx.fiber.dispose());
  const first = new AbortController(),
    retained = new AbortController(),
    other = new AbortController();
  const a = ctx.miniPermissions.forScope({ kind: 'session', sessionId: 'one' }, first.signal);
  const shared = ctx.miniPermissions.forScope({ kind: 'session', sessionId: 'one' }, retained.signal);
  const b = ctx.miniPermissions.forScope({ kind: 'session', sessionId: 'two' }, other.signal);
  assert.equal(a.getSnapshot(), undefined, 'a pending read never appears as Normal');
  await Promise.all([ready(a), ready(shared), ready(b)]);
  assert.equal(a.getSnapshot(), 'readOnly');
  assert.equal(b.getSnapshot(), 'normal');
  assert.deepEqual(reads.sort(), ['one', 'two']);
  first.abort();
  await assert.rejects(a.set('normal'), { name: 'AbortError' });
  await shared.set('normal');
  assert.deepEqual(writes, ['one']);
  assert.equal(shared.getSnapshot(), 'normal');
  assert.equal(b.getSnapshot(), 'normal');
  rejectWrite = true;
  await assert.rejects(shared.set('readOnly'), /Write rejected/);
  assert.equal(shared.getSnapshot(), 'normal', 'a rejected write keeps the accepted value');
});

test('root permissions follow workspace identity, share drafts and release observers with the plugin', async () => {
  const ctx = setup();
  const service = ctx.miniPermissions;
  const lifetime = new AbortController();
  const notices = createNotifier(lifetime.signal);
  let workspace = 'one',
    watchers = 0;
  const source = {
    getSnapshot: () => workspace,
    subscribe(notify: () => void) {
      watchers++;
      const stop = notices.subscribe(notify);
      return () => {
        watchers--;
        stop();
      };
    },
  };
  const current = ctx.miniPermissions.forScope({ kind: 'root' }, lifetime.signal, source);
  const first = ctx.miniPermissions.forScope({ kind: 'root' }, lifetime.signal, {
    getSnapshot: () => 'one',
    subscribe: () => () => {},
  });
  await current.set('readOnly');
  assert.equal(first.getSnapshot(), 'readOnly');
  workspace = 'two';
  notices.notify();
  assert.equal(current.getSnapshot(), 'normal');
  await current.set('readOnly');
  ctx.emit('conversation/created', 'one', { permissions: 'readOnly' });
  assert.equal(first.getSnapshot(), 'normal');
  assert.equal(current.getSnapshot(), 'readOnly');
  const options: Record<string, unknown> = {};
  ctx.emit('conversation/draft-options', 'two', options);
  assert.deepEqual(options, { permissions: 'readOnly' });
  await ctx.fiber.dispose();
  assert.equal(watchers, 0);
  await assert.rejects(current.set('normal'), { name: 'AbortError' });
  assert.throws(() => service.forScope({ kind: 'root' }, lifetime.signal), { name: 'AbortError' });
});
