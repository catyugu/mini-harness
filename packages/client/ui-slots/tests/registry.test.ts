import test from 'node:test';
import assert from 'node:assert/strict';
import { Context, Service } from 'mini-harness/cordis';
import { SlotRegistry } from '../src/browser/registry.ts';

interface NodeProps {
  text: { text: string };
  count: { count: number };
}

declare module '../src/browser/api.ts' {
  interface SlotMap {
    'test.parent': { kind: 'single'; scope: 'root' };
    'test.list': { kind: 'list'; scope: 'root'; metadata: { title: string } };
    'test.child': { kind: 'list'; scope: 'root' };
    'test.grandchild': { kind: 'single'; scope: 'root' };
    'test.conflict': { kind: 'single'; scope: 'root' };
    'test.keyed': {
      kind: 'keyed';
      scope: 'root';
      keyProps: NodeProps;
    };
    'test.open-keyed': {
      kind: 'keyed';
      scope: 'root';
      keyProps: NodeProps;
    };
    'test.chain': { kind: 'chain'; scope: 'session' };
    'test.hoc': { kind: 'hoc'; scope: 'root' };
  }
}

// A consumer augments the business map without changing the host's declaration.
interface NodeProps {
  mention: { account: { id: string } };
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
  ctx.provide('miniSlots', Service.track(new SlotRegistry(ctx.fiber.signal)));
  return ctx;
}

function declareParent(ctx: Context) {
  return ctx.miniSlots.register('root', ViewA, {
    children: { 'test.parent': { kind: 'single', scope: 'root' } },
  });
}

test('declaration admission preserves foreign contributions across owner withdrawal and return', async () => {
  const ctx = setup();
  const foreign = ctx.inject(['miniSlots'], (caller) => {
    caller.miniSlots.register('test.child', ViewB, {
      id: 'foreign',
      children: { 'test.grandchild': { kind: 'single', scope: 'root' } },
    });
    caller.miniSlots.register('test.grandchild', ViewC, {});
  });
  await foreign;
  const child = ctx.miniSlots.outlet('test.child');
  const grandchild = ctx.miniSlots.outlet('test.grandchild');
  const publications: number[][] = [];
  child.subscribe(() => publications.push([child.getSnapshot().length, grandchild.getSnapshot().length]));
  assert.deepEqual(child.getSnapshot(), []);
  declareParent(ctx);
  const declare = () =>
    ctx.miniSlots.register('test.parent', ViewA, {
      children: { 'test.child': { kind: 'list', scope: 'root' } },
    });
  const remove = declare();
  const original = child.getSnapshot()[0]!;
  const deep = grandchild.getSnapshot()[0]!;
  assert.equal(original.View, ViewB);
  remove();
  assert.ok(original.signal.aborted && deep.signal.aborted);
  assert.deepEqual(child.getSnapshot(), []);
  assert.deepEqual(grandchild.getSnapshot(), []);
  const removeAgain = declare();
  const restored = ctx.miniSlots.outlet('test.child').getSnapshot()[0]!;
  assert.equal(ctx.miniSlots.outlet('test.child'), child);
  assert.equal(restored.View, ViewB);
  assert.notEqual(restored.id, original.id);
  assert.equal(ctx.miniSlots.outlet('test.grandchild').getSnapshot()[0]!.View, ViewC);
  removeAgain();
  await foreign.dispose();
  declare();
  assert.deepEqual(ctx.miniSlots.outlet('test.child').getSnapshot(), []);
  assert.deepEqual(grandchild.getSnapshot(), []);
  assert.deepEqual(publications, [
    [1, 1],
    [0, 0],
    [1, 1],
    [0, 0],
  ]);
  await ctx.fiber.dispose();
});

test('priority replaces a single contribution independently of component identity and restores its subtree', async () => {
  const ctx = setup();
  declareParent(ctx);
  ctx.miniSlots.register('test.parent', ViewA, {
    children: { 'test.child': { kind: 'list', scope: 'root' } },
  });
  ctx.miniSlots.register('test.child', ViewB, { id: 'child' });
  const outlet = ctx.miniSlots.outlet('test.parent');
  const original = outlet.getSnapshot()[0]!;
  assert.throws(() => ctx.miniSlots.register('test.parent', ViewC, {}), /Conflicting contribution/);
  const revoked: boolean[] = [];
  outlet.subscribe(() => revoked.push(original.signal.aborted));
  const replace = ctx.miniSlots.register('test.parent', ViewC, { priority: 10 });
  const replacement = outlet.getSnapshot()[0]!;
  assert.equal(replacement.View, ViewC);
  assert.deepEqual(revoked, [true]);
  assert.equal(ctx.miniSlots.outlet('test.child').getSnapshot()[0]!.View, ViewB);
  replace();
  assert.ok(replacement.signal.aborted);
  assert.equal(outlet.getSnapshot()[0]!.View, ViewA);
  assert.notEqual(outlet.getSnapshot()[0]!.id, original.id);
  await ctx.fiber.dispose();
});

test('display order is deterministic and a cell replacement does not revoke unrelated contributions', async () => {
  const ctx = setup();
  ctx.miniSlots.register('root', ViewA, { children: { 'test.list': { kind: 'list', scope: 'root' } } });
  ctx.miniSlots.register('test.list', ViewB, { id: 'z', order: 10, metadata: { title: 'Z' } });
  ctx.miniSlots.register('test.list', ViewA, { id: 'a', order: 10, metadata: { title: 'A' } });
  if (false) {
    // @ts-expect-error A slot with required metadata cannot register an untitled entry.
    ctx.miniSlots.register('test.list', ViewA, { id: 'untitled' });
  }
  const outlet = ctx.miniSlots.outlet('test.list');
  assert.deepEqual(
    outlet.getSnapshot().map(({ identity }) => identity),
    ['a', 'z'],
  );
  const [first, other] = outlet.getSnapshot();
  const title: string = first!.metadata.title;
  assert.equal(title, 'A');
  const replacement = ctx.miniSlots.register('test.list', ViewC, {
    id: 'a',
    priority: 1,
    order: 20,
    metadata: { title: 'Replacement' },
  });
  assert.equal(outlet.getSnapshot()[0], other);
  assert.ok(first!.signal.aborted);
  replacement();
  assert.equal(outlet.getSnapshot()[1], other);
  await ctx.fiber.dispose();
});

test('failed child claims roll back atomically, including cycles and shadowed descendant owners', async () => {
  const ctx = setup();
  declareParent(ctx);
  ctx.miniSlots.register('test.conflict', ViewB, {
    children: { 'test.child': { kind: 'list', scope: 'root' } },
  });
  const partial: number[] = [];
  const observed = ctx.miniSlots.outlet('test.child');
  observed.subscribe(() => partial.push(observed.getSnapshot().length));
  assert.throws(
    () =>
      ctx.miniSlots.register('test.parent', ViewA, {
        children: {
          'test.child': { kind: 'list', scope: 'root' },
          'test.conflict': { kind: 'single', scope: 'root' },
        },
      }),
    /Duplicate slot owner/,
  );
  assert.deepEqual(ctx.miniSlots.outlet('test.child').getSnapshot(), []);
  assert.deepEqual(ctx.miniSlots.outlet('test.conflict').getSnapshot(), []);
  assert.deepEqual(partial, []);
  assert.deepEqual(ctx.miniSlots.outlet('test.parent').getSnapshot(), []);
  const pendingCycle = ctx.miniSlots.register('test.child', ViewA, {
    id: 'cycle',
    children: { 'test.parent': { kind: 'single', scope: 'root' } },
  });
  assert.throws(
    () =>
      ctx.miniSlots.register('test.parent', ViewA, {
        children: { 'test.child': { kind: 'list', scope: 'root' } },
      }),
    /Duplicate slot owner/,
  );
  pendingCycle();
  const remove = ctx.miniSlots.register('test.parent', ViewA, {
    children: { 'test.child': { kind: 'list', scope: 'root' } },
  });
  ctx.miniSlots.register('test.child', ViewB, { id: 'replacement', priority: 1 });
  remove();
  assert.deepEqual(ctx.miniSlots.outlet('test.child').getSnapshot(), []);
  await ctx.fiber.dispose();
});

test('keyed dispatch validates declared keys and preserves distinct prop contracts', async () => {
  const ctx = setup();
  ctx.miniSlots.register('root', ViewA, {
    children: {
      'test.keyed': { kind: 'keyed', scope: 'root', keys: ['text', 'count'] },
      'test.open-keyed': { kind: 'keyed', scope: 'root' },
    },
  });
  ctx.miniSlots.register(
    'test.keyed',
    ({ text }) => {
      assert.equal(typeof text, 'string');
      return null;
    },
    { key: 'text' },
  );
  ctx.miniSlots.register(
    'test.keyed',
    ({ count }) => {
      assert.equal(typeof count, 'number');
      return null;
    },
    { key: 'count' },
  );
  assert.throws(() => {
    // @ts-expect-error JavaScript callers are validated against the same key domain.
    ctx.miniSlots.register('test.keyed', ViewA, { key: 'missing' });
  }, /Invalid keyed slot key/);
  assert.throws(
    () => ctx.miniSlots.register('test.keyed', ViewA, { key: 'mention' }),
    /Invalid keyed slot key/,
  );
  ctx.miniSlots.register(
    'test.open-keyed',
    ({ account }) => {
      const id: string = account.id;
      assert.equal(typeof id, 'string');
      return null;
    },
    { key: 'mention' },
  );
  if (false) {
    // @ts-expect-error Open runtime admission still enforces each augmented key's props.
    ctx.miniSlots.register('test.open-keyed', ({ count }: { count: number }) => null, { key: 'mention' });
  }
  assert.equal(ctx.miniSlots.outlet('test.open-keyed').getSnapshot()[0]!.key, 'mention');
  const outlet = ctx.miniSlots.outlet('test.keyed');
  assert.deepEqual(
    outlet.getSnapshot().map(({ key }) => key),
    ['count', 'text'],
  );
  await ctx.fiber.dispose();
});
