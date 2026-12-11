import test from 'node:test';
import assert from 'node:assert/strict';
import { Context, Service } from 'mini-harness/cordis';
import type { SlotOutlet } from '../src/browser/api.ts';
import { SlotRegistry } from '../src/browser/registry.ts';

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
    caller.miniSlots.register('sidebar.actions', ViewA, { order: 20 });
  });
  await contributor;
  const remove = ctx.miniSlots.register('sidebar.actions', ViewB, { order: 5 });

  let outlet!: SlotOutlet;
  const owner = ctx.inject(['miniSlots'], (caller) => {
    outlet = caller.miniSlots.declare('sidebar.actions', 'list');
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

  const replacement = ctx.miniSlots.declare('sidebar.actions', 'list');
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
  slots.register('conversation.history', ViewA);
  const remove = slots.register('conversation.history', ViewB);
  assert.throws(() => slots.declare('conversation.history', 'single'), /Multiple entries/);
  remove();
  const outlet = slots.declare('conversation.history', 'single');
  const first = outlet.getSnapshot();
  const [selected] = first;
  assert.ok(selected);
  assert.equal(selected.View, ViewA);
  assert.throws(() => slots.declare('conversation.history', 'single'), /Duplicate slot owner/);
  assert.throws(() => slots.register('conversation.history', ViewC), /Multiple entries/);
  assert.throws(() => slots.register('conversation.history', ViewA), /Conflicting contribution priority/);
  assert.equal(outlet.getSnapshot(), first);
  assert.equal(selected.signal.aborted, false);
  await ctx.fiber.dispose();
});

test('priority changes reset only the replaced instance and publish after revocation', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  const outlet = slots.declare('sidebar.primary', 'list');
  const removeA = slots.register('sidebar.primary', ViewA, { key: 'action', order: 5 });
  const removeB = slots.register('sidebar.primary', ViewB, { order: 10 });
  const initial = outlet.getSnapshot();
  const [original, other] = initial;
  assert.ok(original && other);
  const notifications: boolean[] = [];
  const unsubscribe = outlet.subscribe(() => notifications.push(original.signal.aborted));

  const removeIgnored = slots.register('sidebar.primary', ViewC, { key: 'action', priority: -1 });
  assert.equal(outlet.getSnapshot(), initial);
  removeIgnored();
  assert.equal(outlet.getSnapshot(), initial);
  const removeReplacement = slots.register('sidebar.primary', ViewC, {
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
