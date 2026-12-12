import test from 'node:test';
import assert from 'node:assert/strict';
import { Context, Service } from '@catyugu/mini-harness/cordis';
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

test('declaration injection installs for each owner lifetime and follows its caller Fiber', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  assert.throws(() => slots.register({ name: 'sidebar.actions', id: 'early' }, ViewA), /not declared/);
  const outlet = slots.outlet('sidebar.actions');
  let setups = 0;
  const contributor = ctx.inject(['miniSlots'], (caller) => {
    caller.miniSlots.inject('sidebar.actions', () => {
      setups++;
      return caller.miniSlots.register({ name: 'sidebar.actions', id: 'a' }, ViewA);
    });
  });
  await contributor;
  assert.equal(setups, 0);
  const owner = ctx.inject(['miniSlots'], (caller) => {
    caller.miniSlots.declare('sidebar.actions', 'list', 'root');
  });
  await owner;
  assert.equal(setups, 1);
  const first = outlet.getSnapshot()[0]!;
  assert.equal(first.View, ViewA);
  await owner.dispose();
  assert.ok(first.signal.aborted);
  assert.equal(outlet.kind, undefined);
  assert.deepEqual(outlet.getSnapshot(), []);
  slots.declare('sidebar.actions', 'list', 'root');
  assert.equal(setups, 2);
  assert.notEqual(outlet.getSnapshot()[0]?.id, first.id);
  await contributor.dispose();
  assert.deepEqual(outlet.getSnapshot(), []);
  await ctx.fiber.dispose();
});

test('single cells reject equal priorities and restore a shadowed contribution', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  const outlet = slots.declare('app.root', 'single', 'root');
  slots.register({ name: 'app.root', key: 'default' }, ViewA);
  const first = outlet.getSnapshot()[0]!;
  assert.throws(() => slots.declare('app.root', 'single', 'root'), /Duplicate slot owner/);
  assert.throws(
    () => slots.register({ name: 'app.root', key: 'other' }, ViewC),
    /Conflicting contribution priority/,
  );
  assert.equal(outlet.getSnapshot()[0], first);
  const restore = slots.register({ name: 'app.root', key: 'replacement', priority: -1 }, ViewB);
  assert.equal(outlet.getSnapshot()[0]?.View, ViewB);
  assert.ok(first.signal.aborted);
  restore();
  assert.equal(outlet.getSnapshot()[0]?.View, ViewA);
  assert.notEqual(outlet.getSnapshot()[0], first);
  await ctx.fiber.dispose();
});

test('ledger mutations revoke only replaced instances and preserve unaffected snapshot identity', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  const outlet = slots.declare('sidebar.primary', 'list', 'root');
  slots.register({ name: 'sidebar.primary', id: 'action', order: 5 }, ViewA);
  slots.register({ name: 'sidebar.primary', id: 'other', order: 10 }, ViewB);
  const initial = outlet.getSnapshot();
  const [original, other] = initial;
  assert.ok(original && other);
  const ignored = slots.register({ name: 'sidebar.primary', id: 'action', priority: 1 }, ViewC);
  assert.equal(outlet.getSnapshot(), initial);
  ignored();
  assert.equal(outlet.getSnapshot(), initial);
  const replace = slots.register({ name: 'sidebar.primary', id: 'action', order: 20, priority: -1 }, ViewC);
  assert.equal(outlet.getSnapshot()[0], other);
  assert.ok(original.signal.aborted);
  const replacement = outlet.getSnapshot()[1]!;
  replace();
  assert.ok(replacement.signal.aborted);
  assert.equal(outlet.getSnapshot()[1], other);
  await ctx.fiber.dispose();
});

test('a declaration owns and recursively removes every descendant contribution', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  slots.declare('app.root', 'single', 'root');
  const removeParent = slots.register(
    { name: 'app.root', children: { 'settings.section': { kind: 'list', scope: 'root' } } },
    ViewA,
  );
  slots.register(
    {
      name: 'settings.section',
      id: 'general',
      children: { 'settings.general.item': { kind: 'list', scope: 'root' } },
    },
    ViewB,
  );
  slots.register({ name: 'settings.general.item', id: 'item' }, ViewC);
  const descendant = slots.outlet('settings.general.item').getSnapshot()[0]!;
  assert.throws(
    () =>
      slots.register(
        {
          name: 'settings.section',
          id: 'bad',
          children: { 'settings.general.item': { kind: 'list', scope: 'root' } },
        },
        ViewA,
      ),
    /Duplicate slot owner/,
  );
  removeParent();
  assert.ok(descendant.signal.aborted);
  assert.equal(slots.outlet('settings.section').kind, undefined);
  assert.equal(slots.outlet('settings.general.item').kind, undefined);
  slots.register(
    { name: 'app.root', children: { 'settings.section': { kind: 'list', scope: 'root' } } },
    ViewA,
  );
  assert.deepEqual(slots.outlet('settings.section').getSnapshot(), []);
  await ctx.fiber.dispose();
});

test('Factory definitions have one owner and release their children on disposal', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  const first = ctx.inject(['miniSlots'], (caller) => {
    caller.miniSlots.registerFactory(
      {
        name: 'settings.section.view',
        scope: 'root',
        children: { 'settings.section': { kind: 'list', scope: 'root' } },
      },
      ViewA,
    );
  });
  await first;
  assert.throws(
    () => slots.registerFactory({ name: 'settings.section.view', scope: 'root' }, ViewB),
    /Duplicate slot owner/,
  );
  await first.dispose();
  assert.equal(slots.outlet('settings.section').kind, undefined);
  const remove = slots.registerFactory({ name: 'settings.section.view', scope: 'root' }, ViewB);
  remove();
  slots.registerFactory({ name: 'settings.section.view', scope: 'root' }, ViewC);
  await ctx.fiber.dispose();
});

test('chain ties retain registration order and HOC cells shadow independently', async () => {
  const ctx = setup();
  const slots = ctx.miniSlots;
  const chain = slots.declare('conversation.composer-view', 'chain', 'session-maybe');
  slots.register({ name: 'conversation.composer-view', select: () => null }, ViewA);
  slots.register({ name: 'conversation.composer-view', select: () => true }, ViewB);
  slots.register({ name: 'conversation.composer-view', select: () => true, priority: -1 }, ViewC);
  assert.deepEqual(
    chain.getSnapshot().map(({ View }) => View),
    [ViewC, ViewA, ViewB],
  );
  const hoc = slots.declare('conversation.hero.frame', 'hoc', 'session-maybe');
  slots.register({ name: 'conversation.hero.frame', id: 'frame' }, ViewA);
  slots.register({ name: 'conversation.hero.frame', id: 'frame', key: 'hero' }, ViewB);
  assert.throws(
    () => slots.register({ name: 'conversation.hero.frame', id: 'frame', key: 'hero' }, ViewC),
    /Conflicting contribution priority/,
  );
  const release = slots.register(
    { name: 'conversation.hero.frame', id: 'frame', key: 'hero', priority: -1 },
    ViewC,
  );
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
