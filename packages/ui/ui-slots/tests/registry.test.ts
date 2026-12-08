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
    caller.miniSlots.registerView('sidebar.actions', ViewA, { order: 20 });
  });
  await contributor;
  const remove = ctx.miniSlots.registerView('sidebar.actions', ViewB, { order: 5 });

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
  slots.registerView('app.body', ViewA);
  const remove = slots.registerView('app.body', ViewB);
  assert.throws(() => slots.declare('app.body', 'single'), /Multiple entries/);
  remove();
  const outlet = slots.declare('app.body', 'single');
  const first = outlet.getSnapshot();
  assert.equal(first[0].View, ViewA);
  assert.throws(() => slots.declare('app.body', 'single'), /Duplicate slot owner/);
  assert.throws(() => slots.registerView('app.body', ViewC), /Multiple entries/);
  assert.throws(() => slots.registerView('app.body', ViewA), /Conflicting contribution priority/);
  assert.equal(outlet.getSnapshot(), first);
  assert.equal(first[0].signal.aborted, false);
  await ctx.fiber.dispose();
});

test('priority changes reset only the replaced instance and publish after revocation', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  const outlet = slots.declare('sidebar.primary', 'list');
  const removeA = slots.registerView('sidebar.primary', ViewA, { key: 'action', order: 5 });
  const removeB = slots.registerView('sidebar.primary', ViewB, { order: 10 });
  const initial = outlet.getSnapshot();
  const notifications: boolean[] = [];
  const unsubscribe = outlet.subscribe(() => notifications.push(initial[0].signal.aborted));

  const removeIgnored = slots.registerView('sidebar.primary', ViewC, { key: 'action', priority: -1 });
  assert.equal(outlet.getSnapshot(), initial);
  removeIgnored();
  assert.equal(outlet.getSnapshot(), initial);
  const removeReplacement = slots.registerView('sidebar.primary', ViewC, {
    key: 'action',
    order: 20,
    priority: 1,
  });
  const [sibling, replacement] = outlet.getSnapshot();
  assert.equal(sibling, initial[1]);
  assert.equal(replacement.View, ViewC);
  assert.deepEqual(notifications, [true]);
  removeReplacement();
  assert.ok(replacement.signal.aborted);
  const [restored, untouched] = outlet.getSnapshot();
  assert.equal(restored.View, ViewA);
  assert.notEqual(restored.id, initial[0].id);
  assert.equal(untouched, sibling);

  unsubscribe();
  removeA();
  removeB();
  assert.deepEqual(notifications, [true, true]);
  assert.deepEqual(outlet.getSnapshot(), []);
  await ctx.fiber.dispose();
});
