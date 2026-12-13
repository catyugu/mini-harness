import assert from 'node:assert/strict';
import test from 'node:test';
import { Context, Fiber, FiberState, type Plugin } from '@catyugu/mini-harness/cordis';
import {
  EntryTree,
  EntryUpdateError,
  pluginModule,
  type EntryOptions,
} from '@catyugu/mini-harness/cordis-loader';

declare module '@catyugu/mini-harness/cordis' {
  interface Context {
    fixtureService: string;
  }
}

test('Cordis activates consumers after their provider and drains them before it leaves', async () => {
  const context = new Context();
  const effects: string[] = [];
  const consumer: EntryOptions = { id: 'consumer', name: 'consumer' };
  const provider = (value: string): EntryOptions => ({ id: 'provider', name: value });
  const tree = new EntryTree(context, ({ name }) => ({
    plugin:
      name === 'consumer'
        ? {
            inject: ['fixtureService'],
            apply(ctx: Context) {
              const value = ctx.fixtureService;
              effects.push('consumer:' + value);
              ctx.effect(() => () => {
                assert.equal(ctx.fixtureService, value);
                effects.push('release consumer:' + value);
              });
            },
          }
        : {
            apply(ctx: Context) {
              ctx.provide('fixtureService', name);
              ctx.effect(() => () => {
                effects.push('release provider:' + name);
              });
            },
          },
  }));

  await tree.update([consumer]);
  assert.equal(tree.get('consumer')?.fiber?.state, FiberState.PENDING);
  await tree.update([consumer, provider('first')]);
  const fiber = tree.get('consumer')?.fiber;
  assert.ok(fiber instanceof Fiber);
  assert.equal(fiber.state, FiberState.ACTIVE);
  await tree.update([provider('second'), consumer]);
  assert.equal(tree.get('consumer')?.fiber, fiber);
  assert.deepEqual(effects, [
    'consumer:first',
    'release consumer:first',
    'release provider:first',
    'consumer:second',
  ]);
  await tree.close();
  assert.deepEqual(effects.slice(-2), ['release consumer:second', 'release provider:second']);
});

test('each Cordis activation aborts and drains owned calls before releasing effects', async () => {
  const context = new Context();
  const effects: string[] = [];
  const fiber = context.plugin({
    apply(ctx) {
      ctx.effect(() => () => {
        effects.push('cleanup');
      });
    },
  });
  await fiber.await();
  const lifetime = fiber.signal;
  let enter!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const active = fiber.run(async (signal) => {
    enter();
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    effects.push('drained');
  });
  const cancelled = assert.rejects(active, { name: 'AbortError' });
  await entered;
  await fiber.restart();
  await cancelled;
  assert.deepEqual(effects, ['drained', 'cleanup']);
  assert.ok(lifetime.aborted);
  assert.equal(fiber.signal.aborted, false);
  await fiber.dispose();
});

test('EntryTree distinguishes configuration, dependency changes and failed setup', async () => {
  const context = new Context();
  let starts = 0;
  const tree = new EntryTree(context, () => ({
    plugin: {
      apply(_ctx: Context, config: Record<string, unknown>) {
        starts++;
        if (config.fail) throw new Error('rejected config');
      },
    },
  }));
  const entry = { id: 'test', name: 'test', config: { a: 1, b: 2 } };
  await tree.update([entry]);
  await assert.rejects(tree.update([entry, entry]), /Duplicate loader entry ID/);
  await tree.update([{ ...entry, config: { b: 2, a: 1 } }]);
  assert.equal(starts, 1);
  await tree.update([{ ...entry, inject: ['fixtureService'] }]);
  assert.equal(tree.get(entry.id)?.fiber?.state, FiberState.PENDING);
  const failed = await tree.update([{ ...entry, config: { fail: true } }]);
  assert.match(String(failed.get(entry.id)), /rejected config/);
  assert.equal((await tree.update([entry])).size, 0);
  assert.equal(tree.get(entry.id)?.active, true);
  await tree.close();
  await assert.rejects(tree.update([entry]), /closed/);
  assert.equal(context.registry.size, 0);
});

test('Entry children follow dependency-driven activation and reactivation without another tree update', async () => {
  const ctx = new Context();
  const effects: string[] = [];
  const tree = new EntryTree(ctx, ({ name }) => ({
    plugin:
      name === 'parent'
        ? {
            inject: ['fixtureService'],
            apply(owner: Context) {
              owner.provide('childService', owner.fixtureService);
              tree.compose(owner, async (entries, composition) => {
                await composition.children(owner, entries);
              });
            },
          }
        : {
            inject: ['childService'],
            apply(owner: Context) {
              const value = owner.get('childService');
              effects.push('start:' + value);
              return () => {
                effects.push('stop:' + value);
              };
            },
          },
  }));
  try {
    await tree.update([
      {
        id: 'parent',
        name: 'parent',
        group: true,
        config: [{ id: 'parent/child', name: 'child' }],
      },
    ]);
    const parent = tree.get('parent')!.fiber!;
    assert.equal(parent.state, FiberState.PENDING);
    assert.equal(tree.get('parent/child'), undefined);

    const release = ctx.provide('fixtureService', 'first');
    await tree.settle();
    assert.equal(tree.get('parent/child')?.active, true);
    await release();
    await tree.settle();
    assert.equal(parent.state, FiberState.PENDING);
    assert.equal(tree.get('parent/child'), undefined);

    const releaseSecond = ctx.provide('fixtureService', 'second');
    await tree.settle();
    assert.equal(tree.get('parent')?.fiber, parent);
    assert.equal(tree.get('parent/child')?.active, true);
    assert.deepEqual(effects, ['start:first', 'stop:first', 'start:second']);
    await releaseSecond();
    await tree.settle();
    assert.deepEqual(effects, ['start:first', 'stop:first', 'start:second', 'stop:second']);
  } finally {
    await tree.close();
  }
});

test('EntryTree waits for an import and the lifecycle work it starts', async () => {
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }
  const { promise: importing, resolve: importingStarted } = deferred();
  const { promise: allowImport, resolve: finishImport } = deferred();
  const { promise: applying, resolve: applyingStarted } = deferred();
  const { promise: allowApply, resolve: finishApply } = deferred();
  const tree = new EntryTree(new Context(), async () => {
    importingStarted();
    await allowImport;
    return {
      plugin: (ctx: Context) => {
        ctx.plugin(async () => {
          applyingStarted();
          await allowApply;
        });
      },
    };
  });
  const update = tree.update([{ id: 'test', name: 'test' }]);
  await importing;
  let settled = false;
  const settlement = tree.settle(['test']).then(() => {
    settled = true;
  });
  await Promise.resolve();
  assert.equal(settled, false);
  finishImport();
  await applying;
  assert.equal(settled, false);
  finishApply();
  await Promise.all([update, settlement]);
  await tree.close();
});

test('EntryTree classifies failed candidates and restores the previous entry', async () => {
  const reason = new Error('cannot import plugin');
  const tree = new EntryTree(new Context(), ({ name }) => {
    if (name === 'missing') throw reason;
    return { plugin: () => {} };
  });
  const previous = { id: 'test', name: 'available' };
  await tree.update([previous]);
  const hooks: string[] = [];
  await assert.rejects(
    tree.update([{ ...previous, name: 'missing' }], () => {
      hooks.push('commit');
    }),
    (error) => error instanceof EntryUpdateError && error.entryId === previous.id && error.cause === reason,
  );
  assert.deepEqual(hooks, []);
  assert.equal(tree.get(previous.id)?.options, previous);
  assert.equal(tree.get(previous.id)?.active, true);
  await tree.close();
});

test('pluginModule unwraps a CommonJS default marked as transpiled ESM', () => {
  const plugin = { apply() {} } satisfies Plugin.Object;
  assert.equal(pluginModule({ default: { __esModule: true, default: plugin } }), plugin);
  assert.throws(() => pluginModule({ default: { default: plugin } }), /Expected a Cordis plugin/);
});

test('a running config update skips a listener removed by an earlier hook', async () => {
  const context = new Context();
  const visits: string[] = [];
  const fiber = await context.plugin({
    apply(ctx) {
      const remove = ctx.on('internal/update', () => {
        visits.push('removed');
      });
      ctx.on(
        'internal/update',
        async (_config, next) => {
          await Promise.resolve();
          remove();
          await next();
        },
        { prepend: true },
      );
    },
  });
  await fiber.update({});
  assert.deepEqual(visits, []);
  await fiber.dispose();
});

test('event dispatch preserves prepend and registration order and skips removed listeners after awaiting', async () => {
  const context = new Context();
  const event = Symbol('test');
  const visits: string[] = [];
  const included = context.extend();
  const excluded = context.extend();
  const scope = context.extend({ [Context.filter]: (listener: Context) => listener === included });
  const remove = included.on(event, () => {
    visits.push('removed');
  });
  excluded.on(event, () => {
    visits.push('excluded');
  });
  excluded.on(
    event,
    () => {
      visits.push('global');
    },
    { global: true },
  );
  included.on(
    event,
    async () => {
      visits.push('first');
      await Promise.resolve();
      remove();
    },
    { prepend: true },
  );
  assert.equal(context.events.listeners(event, scope).length, 3);
  await context.serial(scope, event);
  assert.deepEqual(visits, ['first', 'global']);
  visits.length = 0;
  context.emit(scope, event);
  assert.deepEqual(visits, ['first', 'global']);
});
