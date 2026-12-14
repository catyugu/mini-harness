# Tasks

Tasks schedules independently managed async work. It owns opaque resource owners, exclusive lanes, concurrency pools and task observations.

## Public API

Inject `harnessTasks` and use [`@catyugu/mini-harness/tasks`](src/index.ts).

```ts
const pool = new TaskPool(4);
const handle = ctx.harnessTasks.start({ owner: resourceId, pool, lane: resourceId }, async (task) => {
  await task.waitFor(dependencyTaskId);
  return doWork(task.signal);
});
await handle.result;
```

Pass `id` in the start options if you need a Task ID before submission. Otherwise, Tasks generates a UUID. `start` throws if the ID is already in use anywhere in the runtime. The ID remains reserved through terminal event delivery and becomes available again after settlement.

`TaskHandle.result` resolves to the executor's value and rejects with the execution failure or cancellation reason. Use the handle to read its terminal snapshot. Runtime queries address live tasks by ID or opaque resource owner. The Cordis `tasks/changed` event reports submission, transitions and cancellation requests.

## Lifetime and admission

A task uses its submitting activation unless explicit delegation at admission supplies `fiber`, independently of its resource owner. `task.runIn(fiber, work)` binds additional work to a Fiber. Disposing that Fiber cancels the whole task and waits for the bound work to finish. Cancellation aborts the same signal used by `task.waitFor`, and task settlement waits for cleanup. A cancelled waiter leaves the independent work it was waiting for running. At a whole-task wait point the executor yields pool capacity, then reacquires capacity before resuming. Exclusive lanes remain occupied during waits. The runtime rejects circular waits.

Owner removal blocks admission while draining that owner's work. Application shutdown seals admission before draining all tasks. After settlement, the runtime releases its references. Consumers own any durable records or output buffers.

Task admission registers work with its provider Fiber before publishing the creation notification. A task's settlement observer shares the admitted task lifetime, not the submitting caller's activation; an explicit provider can outlive that caller.
