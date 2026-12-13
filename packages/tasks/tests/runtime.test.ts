import assert from 'node:assert/strict';
import test from 'node:test';
import tasksPlugin from '../src/runtime.ts';
import { Context } from '@mini-harness/cordis';
import { TaskPool, type TaskHandle } from '../src/index.ts';

async function runtimeIn(ctx = new Context()) {
  await ctx.plugin(tasksPlugin);
  return ctx.harnessTasks;
}

test('cancellation drains only its task; owner removal closes admission and drains remaining work', async () => {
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
  const background = runtime.start({ owner: 'resource' }, async () => {
    await cleanup.promise;
    return 'independent';
  });
  assert.equal(task.cancel(), true);
  assert.equal(task.cancel(), false);
  assert.equal(runtime.get(task.id)?.state, 'running');
  assert.equal(runtime.get(task.id)?.cancellationRequested, true);
  cleanup.resolve();
  await assert.rejects(task.result, /cancelled/);
  assert.equal(task.snapshot().state, 'cancelled');
  assert.equal(states.filter((state) => state === 'cancelled').length, 1);
  assert.equal(await background.result, 'independent');
  const draining = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const remaining = runtime.start({ owner: 'resource' }, async () => {
    draining.resolve();
    await release.promise;
  });
  await draining.promise;
  const removing = runtime.removeOwner('resource');
  assert.throws(() => runtime.start({ owner: 'resource' }, async () => {}), /removed/);
  assert.strictEqual(runtime.removeOwner('resource'), removing);
  release.resolve();
  await removing;
  await assert.rejects(remaining.result);
  assert.equal(runtime.list().length, 0);
});

test('queued and reentrant admission cancellation prevent executor calls; shutdown interrupts active work', async () => {
  const ctx = new Context();
  const runtime = await runtimeIn(ctx);
  let executed = false;
  const queued = runtime.start({ owner: 'one' }, async () => {
    executed = true;
  });
  queued.cancel();
  await assert.rejects(queued.result);
  assert.equal(executed, false);
  const stop = ctx.on('tasks/changed', ({ task }) => {
    if (task.state === 'running') runtime.cancel(task.id);
  });
  const handle = runtime.start({ owner: 'one' }, async () => {
    executed = true;
  });
  await assert.rejects(handle.result, /cancelled/);
  assert.equal(executed, false);
  assert.equal(handle.snapshot().state, 'cancelled');
  stop();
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

test('preallocated IDs identify tasks until settlement; results and observed waits survive release', async () => {
  const ctx = new Context();
  const tasks = await runtimeIn(ctx);
  const id = 'preallocated';
  const events: string[] = [];
  let terminalCollision: unknown;
  const cancel = new AbortController();
  const value = () => 42;
  const task = tasks.start(
    {
      id,
      owner: 'one',
      onEvent(event) {
        events.push(event.task.id);
        if (event.task.state === 'completed') {
          cancel.abort();
          try {
            tasks.start({ id, owner: 'two' }, async () => {});
          } catch (error) {
            terminalCollision = error;
          }
        }
      },
    },
    async (context) => {
      assert.equal(context.id, id);
      return value;
    },
  );
  const observed = tasks.wait(id, cancel.signal);
  assert.equal(task.id, id);
  assert.equal(tasks.get(id)?.state, 'queued');
  assert.throws(() => tasks.start({ id, owner: 'two' }, async () => {}), /Task ID is already in use/);
  assert.strictEqual(await task.result, value);
  assert.equal((await observed).state, 'completed');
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

test('waiting releases pool capacity, rejects cycles, keeps its lane and reacquires before resuming', async () => {
  const runtime = await runtimeIn();
  const pool = new TaskPool(1);
  const ready = Promise.withResolvers<void>();
  const wake = Promise.withResolvers<void>();
  let first!: TaskHandle<number>;
  const target = runtime.start({ owner: 'target' }, async (task) => {
    await wake.promise;
    await assert.rejects(task.waitFor(first.id), /Circular task wait/);
  });
  first = runtime.start({ owner: 'one', lane: 'one', pool }, async (task) => {
    assert.equal(pool.active, 1);
    ready.resolve();
    await task.waitFor(target.id);
    assert.equal(pool.active, 1);
    return 42;
  });
  await ready.promise;
  assert.equal(runtime.active('one')?.id, first.id);
  assert.equal(first.snapshot().state, 'waiting');
  assert.equal(pool.active, 0);
  assert.throws(() => runtime.start({ owner: 'one', lane: 'one' }, async () => {}), /occupied/);
  const second = runtime.start({ owner: 'two', lane: 'two', pool }, async () => 42);
  assert.equal(await second.result, 42);
  wake.resolve();
  assert.equal(await first.result, 42);
  assert.equal(first.snapshot().state, 'completed');
  assert.equal(runtime.active('one'), undefined);
  assert.equal(pool.active, 0);
  await runtime.removeOwner('one');
  assert.equal(runtime.get(first.id), undefined);
});
