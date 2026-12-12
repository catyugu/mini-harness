import assert from 'node:assert/strict';
import test from 'node:test';
import tasksPlugin from '../src/runtime.ts';
import { Context } from '@catyugu/mini-harness/cordis';
import { TaskPool, type TaskHandle } from '../src/index.ts';

async function runtimeIn(ctx = new Context()) {
  await ctx.plugin(tasksPlugin);
  return ctx.harnessTasks;
}

test('cancellation is a request until execution finishes cleaning up', async () => {
  const ctx = new Context();
  const runtime = await runtimeIn(ctx);
  const entered = Promise.withResolvers<void>();
  const cleanup = Promise.withResolvers<void>();
  const states: string[] = [];
  ctx.on('tasks/changed', ({ task: { state } }) => {
    states.push(state);
  });
  const task = runtime.start({ owner: 'resource' }, async ({ signal }) => {
    entered.resolve();
    await cleanup.promise;
    signal.throwIfAborted();
  });
  assert.equal(runtime.get(task.id)?.state, 'queued');
  await entered.promise;
  assert.equal(task.cancel(), true);
  assert.equal(task.cancel(), false);
  assert.equal(runtime.get(task.id)?.state, 'running');
  assert.equal(runtime.get(task.id)?.cancellationRequested, true);
  cleanup.resolve();
  await assert.rejects(task.result, /cancelled/);
  assert.equal(task.snapshot().state, 'cancelled');
  assert.equal(states.filter((state) => state === 'cancelled').length, 1);
});

test('suspending releases admission and resumes only after reacquisition', async () => {
  const runtime = await runtimeIn();
  const ready = Promise.withResolvers<void>();
  const wake = Promise.withResolvers<void>();
  const target = runtime.start({ owner: 'target' }, () => wake.promise);
  const pool = new TaskPool(1);
  const task = runtime.start({ owner: 'resource', pool }, async (context) => {
    assert.equal(pool.active, 1);
    ready.resolve();
    await context.waitFor(target.id);
    assert.equal(pool.active, 1);
    return 42;
  });
  await ready.promise;
  assert.equal(pool.active, 0);
  assert.equal(runtime.get(task.id)?.state, 'waiting');
  wake.resolve();
  assert.equal(await task.result, 42);
  assert.equal(pool.active, 0);
  assert.equal(task.snapshot().state, 'completed');
  await runtime.removeOwner('resource');
  assert.equal(runtime.get(task.id), undefined);
});

test('queued cancellation does not run user code; shutdown interrupts active work', async () => {
  const ctx = new Context();
  const runtime = await runtimeIn(ctx);
  let executed = false;
  const queued = runtime.start({ owner: 'one' }, async () => {
    executed = true;
  });
  queued.cancel();
  await assert.rejects(queued.result);
  assert.equal(executed, false);
  const entered = Promise.withResolvers<void>();
  const running = runtime.start({ owner: 'two' }, async ({ signal }) => {
    entered.resolve();
    await new Promise<void>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  await entered.promise;
  await ctx.parallel('harness/quiesce');
  assert.equal(running.snapshot().state, 'interrupted');
  assert.throws(() => runtime.start({ owner: 'three' }, async () => {}), /closing/);
});

test('ownership, not creation, controls cancellation and deletion', async () => {
  const runtime = await runtimeIn();
  const entered = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  const parent = runtime.start({ owner: 'shared' }, async ({ signal }) => {
    entered.resolve();
    await released.promise;
    signal.throwIfAborted();
  });
  await entered.promise;
  const background = runtime.start({ owner: 'shared' }, async () => {
    await released.promise;
    return 'independent';
  });
  parent.cancel();
  released.resolve();
  await assert.rejects(parent.result);
  assert.equal(await background.result, 'independent');
  await runtime.removeOwner('shared');
  assert.equal(runtime.list().length, 0);
});

test('owner removal rejects new work immediately and drains until cleanup', async () => {
  const ctx = new Context();
  const runtime = await runtimeIn(ctx);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const events: string[] = [];
  ctx.on('tasks/changed', ({ type }) => {
    events.push(type);
  });
  const task = runtime.start({ owner: 'resource' }, async () => {
    entered.resolve();
    await release.promise;
  });
  await entered.promise;
  const removing = runtime.removeOwner('resource');
  assert.throws(() => runtime.start({ owner: 'resource' }, async () => {}), /removed/);
  assert.strictEqual(runtime.removeOwner('resource'), removing);
  release.resolve();
  await removing;
  await assert.rejects(task.result);
  assert.equal(runtime.get(task.id), undefined);
  assert.equal(events.at(-1), 'transition');
});

test('preallocated IDs identify tasks and are reserved until settlement', async () => {
  const ctx = new Context();
  const tasks = await runtimeIn(ctx);
  const id = 'preallocated';
  const events: string[] = [];
  let terminalCollision: unknown;
  const task = tasks.start(
    {
      id,
      owner: 'one',
      onEvent(event) {
        events.push(event.task.id);
        if (event.task.state === 'completed') {
          try {
            tasks.start({ id, owner: 'two' }, async () => {});
          } catch (error) {
            terminalCollision = error;
          }
        }
      },
    },
    async (context) => context.id,
  );
  assert.equal(task.id, id);
  assert.equal(tasks.get(id)?.state, 'queued');
  assert.throws(() => tasks.start({ id, owner: 'two' }, async () => {}), /Task ID is already in use/);
  assert.equal(await task.result, id);
  assert.equal(events[0], id);
  assert.ok(events.every((eventId) => eventId === id));
  assert.match(String(terminalCollision), /Task ID is already in use/);
  assert.equal(tasks.get(id), undefined);

  const next = tasks.start({ id, owner: 'two' }, async () => 'next');
  const generated = tasks.start({ owner: 'two' }, async () => {});
  assert.equal(next.id, id);
  assert.match(generated.id, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.throws(
    () => tasks.start({ id: generated.id, owner: 'one' }, async () => {}),
    /Task ID is already in use/,
  );
  assert.equal(await next.result, 'next');
  await generated.result;
});

test('arbitrary results are delivered without retaining arbitrary objects', async () => {
  const runtime = await runtimeIn();
  const value = () => 42;
  const handle = runtime.start({ owner: 'resource' }, async () => value);
  const terminal = runtime.wait(handle.id);
  assert.strictEqual(await handle.result, value);
  assert.equal((await terminal).state, 'completed');
  assert.equal(runtime.get(handle.id), undefined);
});

test('terminal observation cannot retroactively cancel a wait', async () => {
  const ctx = new Context();
  const runtime = await runtimeIn(ctx);
  const cancel = new AbortController();
  const gatekeeper = Promise.withResolvers<void>();
  const task = runtime.start({ owner: 'one' }, async () => {
    await gatekeeper.promise;
  });
  ctx.on('tasks/changed', ({ task: snapshot }) => {
    if (snapshot.id === task.id && snapshot.state === 'completed') cancel.abort();
  });
  const result = runtime.wait(task.id, cancel.signal);
  gatekeeper.resolve();
  assert.equal((await result).state, 'completed');
});

test('a cancellation during running observation prevents invocation of executor code', async () => {
  const ctx = new Context();
  const runtime = await runtimeIn(ctx);
  let executed = false;
  ctx.on('tasks/changed', ({ task }) => {
    if (task.state === 'running') runtime.cancel(task.id);
  });
  const handle = runtime.start({ owner: 'one' }, async () => {
    executed = true;
  });
  await assert.rejects(handle.result, /cancelled/);
  assert.equal(executed, false);
  assert.equal(handle.snapshot().state, 'cancelled');
});

test('creator disposal does not cancel a task executed by another provider fiber', async () => {
  const ctx = new Context();
  await runtimeIn(ctx);
  const entered = Promise.withResolvers<void>();
  const cleaning = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const provider = ctx.plugin(() => {});
  await provider;
  let handle!: TaskHandle<void>;
  let observations = 0;
  const creator = ctx.plugin({
    inject: ['harnessTasks'],
    apply(caller) {
      caller.on('tasks/changed', () => {
        observations++;
      });
      handle = caller.harnessTasks.start(
        { owner: 'resource', provider: provider.ctx },
        async ({ signal }) => {
          entered.resolve();
          await new Promise<void>((_, reject) => {
            if (signal.aborted) reject(signal.reason);
            else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          }).finally(async () => {
            cleaning.resolve();
            await release.promise;
          });
        },
      );
    },
  });
  try {
    await creator;
    await entered.promise;
    await creator.dispose();
    assert.equal(handle.signal.aborted, false);
    const count = observations;
    const stopping = provider.dispose();
    await cleaning.promise;
    assert.equal(handle.signal.aborted, true);
    assert.equal(handle.snapshot().state, 'running');
    release.resolve();
    await stopping;
    await assert.rejects(handle.result);
    assert.equal(handle.snapshot().state, 'cancelled');
    assert.equal(observations, count);
  } finally {
    release.resolve();
    await creator.dispose();
    await provider.dispose();
    await ctx.parallel('harness/quiesce');
  }
});

test('pool resizing, queued cancellation and failed execution return capacity', async () => {
  const runtime = await runtimeIn();
  const pool = new TaskPool(1);
  const hold = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const first = runtime.start({ owner: 'one', pool }, async () => {
    entered.resolve();
    await hold.promise;
  });
  await entered.promise;
  const cancelled = runtime.start({ owner: 'two', pool }, async () => assert.fail('cancelled work ran'));
  const third = runtime.start({ owner: 'three', pool }, async () => {
    assert.equal(pool.active, 2);
    throw new Error('expected');
  });
  cancelled.cancel();
  await assert.rejects(cancelled.result);
  pool.limit = 2;
  await assert.rejects(third.result, /expected/);
  assert.equal(pool.active, 1);
  hold.resolve();
  await first.result;
  assert.equal(pool.active, 0);
});

test('task waits release capacity and reject circular waits', async () => {
  const runtime = await runtimeIn();
  const pool = new TaskPool(1);
  let first!: TaskHandle<void>;
  let second!: TaskHandle<void>;
  first = runtime.start({ owner: 'one', pool }, async (task) => {
    assert.equal((await task.waitFor(second.id)).state, 'completed');
  });
  second = runtime.start({ owner: 'two', pool }, async (task) => {
    await assert.rejects(task.waitFor(first.id), /Circular task wait/);
  });
  await Promise.all([first.result, second.result]);
  assert.equal(pool.active, 0);
});

test('a wait follows its original task when that task ID is reused', async () => {
  const runtime = await runtimeIn();
  const hold = Promise.withResolvers<void>();
  const id = 'reusable';
  const waiterId = 'waiter';
  let next: TaskHandle<string> | undefined;
  runtime.start(
    {
      id,
      owner: 'one',
      onEvent({ task }) {
        if (task.state !== 'completed') return;
        queueMicrotask(() => {
          next = runtime.start({ id, owner: 'two' }, async (task) => (await task.waitFor(waiterId)).id);
        });
      },
    },
    () => hold.promise,
  );
  const waiter = runtime.start(
    {
      id: waiterId,
      owner: 'one',
      onEvent({ task }) {
        if (task.state === 'waiting') hold.resolve();
      },
    },
    (task) => task.waitFor(id),
  );
  assert.equal((await waiter.result).state, 'completed');
  assert.ok(next);
  assert.equal(await next.result, waiterId);
});

test('a lane stays exclusive while its task releases pool capacity', async () => {
  const runtime = await runtimeIn();
  const pool = new TaskPool(1);
  const ready = Promise.withResolvers<void>();
  const wake = Promise.withResolvers<void>();
  const target = runtime.start({ owner: 'target' }, () => wake.promise);
  const first = runtime.start({ owner: 'one', lane: 'one', pool }, async (task) => {
    ready.resolve();
    await task.waitFor(target.id);
  });
  await ready.promise;
  assert.equal(runtime.active('one')?.id, first.id);
  assert.equal(pool.active, 0);
  assert.throws(() => runtime.start({ owner: 'one', lane: 'one' }, async () => {}), /occupied/);
  const second = runtime.start({ owner: 'two', lane: 'two', pool }, async () => 42);
  assert.equal(await second.result, 42);
  wake.resolve();
  await first.result;
  assert.equal(runtime.active('one'), undefined);
});
