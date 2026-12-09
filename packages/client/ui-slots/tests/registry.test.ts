import test from 'node:test';
import assert from 'node:assert/strict';
import { Context, Service } from 'mini-harness/cordis';
import type { SlotOutlet } from '../src/browser/api.ts';
import { SlotRegistry } from '../src/browser/registry.ts';

declare module '../src/browser/api.ts' {
  interface SlotMap {
    'test.actions': { kind: 'list' };
    'test.body': { kind: 'single' };
    'test.primary': { kind: 'list' };
  }
}

function ViewA() {
  return null;
}

function ViewB() {
  return null;
}

function ViewC() {
  return null;
}

function setup() {
  const ctx = new Context();
  ctx.provide('miniSlots', Service.track(new SlotRegistry()));
  return ctx;
}

test('slot contributions survive replacement of their outlet owner and follow their caller Fiber', async () => {
  const ctx = setup();
  const contributor = ctx.inject(['miniSlots'], (caller) => {
    caller.miniSlots.register('test.actions', ViewA, { order: 20 });
  });
  await contributor;
  const remove = ctx.miniSlots.register('test.actions', ViewB, { order: 5 });

  let outlet!: SlotOutlet;
  const owner = ctx.inject(['miniSlots'], (caller) => {
    outlet = caller.miniSlots.declare('test.actions', 'list');
  });
  await owner;
  const selected = outlet.getSnapshot();
  assert.deepEqual(
    selected.map(({ View }) => View),
    [ViewB, ViewA],
  );
  await owner.dispose();
  assert.deepEqual(outlet.getSnapshot(), []);
  assert.ok(selected.every(({ signal }) => signal.aborted));

  const replacement = ctx.miniSlots.declare('test.actions', 'list');
  assert.deepEqual(
    replacement.getSnapshot().map(({ View }) => View),
    [ViewB, ViewA],
  );
  assert.ok(replacement.getSnapshot().every(({ signal }) => !signal.aborted));

  remove();
  assert.deepEqual(
    replacement.getSnapshot().map(({ View }) => View),
    [ViewA],
  );
  await contributor.dispose();
  assert.deepEqual(replacement.getSnapshot(), []);
  await ctx.fiber.dispose();
});

test('single outlet rejects conflicting owners and contributions at the registration boundary', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  slots.register('test.body', ViewA);
  const remove = slots.register('test.body', ViewB);
  assert.throws(() => slots.declare('test.body', 'single'), /Multiple entries/);
  remove();
  const outlet = slots.declare('test.body', 'single');
  const first = outlet.getSnapshot();
  const [selected] = first;
  assert.ok(selected);
  assert.equal(selected.View, ViewA);
  assert.throws(() => slots.declare('test.body', 'single'), /Duplicate slot owner/);
  assert.throws(() => slots.register('test.body', ViewC), /Multiple entries/);
  assert.throws(() => slots.register('test.body', ViewA), /Conflicting contribution priority/);
  assert.equal(outlet.getSnapshot(), first);
  assert.equal(selected.signal.aborted, false);
  await ctx.fiber.dispose();
});

test('priority changes reset only the replaced instance and publish after revocation', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  const outlet = slots.declare('test.primary', 'list');
  const removeA = slots.register('test.primary', ViewA, { key: 'action', order: 5 });
  const removeB = slots.register('test.primary', ViewB, { order: 10 });
  const initial = outlet.getSnapshot();
  const [original, other] = initial;
  assert.ok(original && other);
  const notifications: boolean[] = [];
  const unsubscribe = outlet.subscribe(() => notifications.push(original.signal.aborted));

  const removeIgnored = slots.register('test.primary', ViewC, { key: 'action', priority: -1 });
  assert.equal(outlet.getSnapshot(), initial);
  removeIgnored();
  assert.equal(outlet.getSnapshot(), initial);
  const removeReplacement = slots.register('test.primary', ViewC, {
    key: 'action',
    order: 20,
    priority: 1,
  });
  const [sibling, replacement] = outlet.getSnapshot();
  assert.equal(sibling, other);
  assert.ok(replacement);
  assert.equal(replacement.View, ViewC);
  assert.deepEqual(notifications, [true]);
  removeReplacement();
  assert.ok(replacement.signal.aborted);
  const [restored, untouched] = outlet.getSnapshot();
  assert.ok(restored);
  assert.equal(restored.View, ViewA);
  assert.notEqual(restored.id, original.id);
  assert.equal(untouched, sibling);

  unsubscribe();
  removeA();
  removeB();
  assert.deepEqual(notifications, [true, true]);
  assert.deepEqual(outlet.getSnapshot(), []);
  await ctx.fiber.dispose();
});
