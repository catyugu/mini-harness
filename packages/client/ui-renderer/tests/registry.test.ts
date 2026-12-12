import test from 'node:test';
import assert from 'node:assert/strict';
import { Context, Service } from 'mini-harness/cordis';
import type { SlotOutlet } from '@mini-harness/ui-slots/browser/api';
import { SlotRegistry } from '../src/browser/renderer.ts';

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
  ctx.provide('miniSlots', Service.track(new SlotRegistry(ctx)));
  return ctx;
}

test('slot contributions survive replacement of their outlet owner and follow their caller Fiber', async () => {
  const ctx = setup();
  const contributor = ctx.inject(['miniSlots'], (caller) => {
    caller.miniSlots.register('sidebar.actions', ViewA, { id: 'a', order: 20 });
  });
  await contributor;
  const remove = ctx.miniSlots.register('sidebar.actions', ViewB, { id: 'b', order: 5 });

  const outlet: SlotOutlet = ctx.miniSlots.outlet('sidebar.actions');
  const seen: number[] = [];
  const unsubscribe = outlet.subscribe(() => seen.push(outlet.getSnapshot().length));
  const owner = ctx.inject(['miniSlots'], (caller) => {
    assert.equal(caller.miniSlots.declare('sidebar.actions', 'list'), outlet);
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
  assert.equal(replacement, outlet);
  assert.deepEqual(seen, [2, 0, 2]);
  unsubscribe();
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

test('single outlet has one cell and restores a shadowed contribution regardless of its key', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  slots.register('app.root', ViewA, { key: 'default' });
  const remove = slots.register('app.root', ViewB, { key: 'replacement' });
  assert.throws(() => slots.declare('app.root', 'single'), /Conflicting contribution priority/);
  remove();
  const outlet = slots.declare('app.root', 'single');
  const first = outlet.getSnapshot();
  const [selected] = first;
  assert.ok(selected);
  assert.equal(selected.View, ViewA);
  assert.throws(() => slots.declare('app.root', 'single'), /Duplicate slot owner/);
  assert.throws(
    () => slots.register('app.root', ViewC, { key: 'other' }),
    /Conflicting contribution priority/,
  );
  assert.equal(outlet.getSnapshot(), first);
  assert.equal(selected.signal.aborted, false);

  const restore = slots.register('app.root', ViewB, { key: 'replacement', priority: -1 });
  assert.equal(outlet.getSnapshot()[0]?.View, ViewB);
  assert.ok(selected.signal.aborted);
  restore();
  assert.equal(outlet.getSnapshot()[0]?.View, ViewA);
  assert.notEqual(outlet.getSnapshot()[0], selected);
  await ctx.fiber.dispose();
});

test('priority changes reset only the replaced instance and publish after revocation', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  const outlet = slots.declare('sidebar.primary', 'list');
  const removeA = slots.register('sidebar.primary', ViewA, { id: 'action', order: 5 });
  const removeB = slots.register('sidebar.primary', ViewB, { id: 'other', order: 10 });
  const initial = outlet.getSnapshot();
  const [original, other] = initial;
  assert.ok(original && other);
  const notifications: boolean[] = [];
  const unsubscribe = outlet.subscribe(() => notifications.push(original.signal.aborted));

  const removeIgnored = slots.register('sidebar.primary', ViewC, { id: 'action', priority: 1 });
  assert.equal(outlet.getSnapshot(), initial);
  removeIgnored();
  assert.equal(outlet.getSnapshot(), initial);
  const removeReplacement = slots.register('sidebar.primary', ViewC, {
    id: 'action',
    order: 20,
    priority: -1,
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

test('a registration owns its child declarations and a conflict leaves the table unchanged', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  const sections = slots.outlet('settings.section');
  const preferences = slots.outlet('settings.general.item');
  slots.register('settings.general.item', ViewA, { id: 'preference' });
  slots.registerFactory('settings.section.view', ViewA, {
    children: { 'settings.section': { kind: 'list' } },
  });
  assert.throws(
    () =>
      slots.register('settings.section', ViewB, {
        id: 'bad',
        children: { 'settings.general.item': { kind: 'list' }, 'settings.section': { kind: 'list' } },
      }),
    /Duplicate slot owner/,
  );
  assert.equal(preferences.kind, undefined);
  assert.deepEqual(sections.getSnapshot(), []);
  const remove = slots.register('settings.section', ViewB, {
    id: 'general',
    children: { 'settings.general.item': { kind: 'list' } },
  });
  const [preference] = preferences.getSnapshot();
  assert.ok(preference);
  const winner = slots.register('settings.section', ViewC, { id: 'general', priority: -1 });
  assert.equal(sections.getSnapshot()[0]?.View, ViewC);
  assert.equal(preferences.getSnapshot()[0], preference);
  winner();
  assert.equal(sections.getSnapshot()[0]?.View, ViewB);
  remove();
  assert.equal(preference.signal.aborted, true);
  assert.equal(preferences.kind, undefined);
  assert.deepEqual(preferences.getSnapshot(), []);
  await ctx.fiber.dispose();
});

test('a factory definition is unique and its caller owns installation and disposal', async () => {
  const ctx = setup();
  const first = ctx.inject(['miniSlots'], (caller) => {
    caller.miniSlots.registerFactory('models.picker', ViewA);
  });
  await first;
  assert.throws(() => ctx.miniSlots.registerFactory('models.picker', ViewB), /Duplicate slot owner/);
  await first.dispose();
  const remove = ctx.miniSlots.registerFactory('models.picker', ViewB);
  remove();
  ctx.miniSlots.registerFactory('models.picker', ViewC);
  await ctx.fiber.dispose();
});

test('chain registration retains equal-priority elections and HOC cells shadow independently', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  const chain = slots.declare('conversation.composer-view', 'chain');
  const removeA = slots.register('conversation.composer-view', ViewA, { select: () => null });
  slots.register('conversation.composer-view', ViewB, { select: () => true });
  slots.register('conversation.composer-view', ViewC, { select: () => true, priority: -1 });
  assert.deepEqual(
    chain.getSnapshot().map(({ View }) => View),
    [ViewC, ViewA, ViewB],
  );
  removeA();
  assert.deepEqual(
    chain.getSnapshot().map(({ View }) => View),
    [ViewC, ViewB],
  );

  const hoc = slots.declare('conversation.hero.frame', 'hoc');
  slots.register('conversation.hero.frame', ViewA, { id: 'frame' });
  slots.register('conversation.hero.frame', ViewB, { id: 'frame', key: 'hero' });
  assert.throws(
    () => slots.register('conversation.hero.frame', ViewC, { id: 'frame', key: 'hero' }),
    /Conflicting contribution priority/,
  );
  const release = slots.register('conversation.hero.frame', ViewC, {
    id: 'frame',
    key: 'hero',
    priority: -1,
  });
  assert.deepEqual(
    hoc.getSnapshot().map(({ View }) => View),
    [ViewC, ViewA],
  );
  release();
  assert.deepEqual(
    hoc.getSnapshot().map(({ View }) => View),
    [ViewA, ViewB],
  );
  await ctx.fiber.dispose();
});
