# Tasks

English | [中文](README.zh.md)

Inject `harnessTasks` and import `TaskPool` from `@catyugu/mini-harness/tasks`. A resource owner groups work for removal, a lane grants exclusive execution and a pool limits concurrency. None of these identifies the Fiber responsible for cleanup.

```ts
const pool = new TaskPool(4);
const handle = ctx.harnessTasks.start({ owner: resourceId, pool, lane: resourceId }, async (task) => {
  await task.waitFor(dependencyTaskId);
  return doWork(task.signal);
});
await handle.result;
```

## Admission and settlement

Pass `id` to `start` to choose an ID before submission; otherwise a UUID is generated. Duplicate live IDs fail synchronously. Admission registers with the provider Fiber before publishing `tasks/changed`. The ID remains reserved through terminal notification. `TaskHandle.result` resolves with the executor value or rejects with the failure or cancellation reason. Read the terminal snapshot from the handle; runtime queries return only live tasks.

The submitter owns the lifetime unless admission explicitly delegates `fiber`. A settlement observer follows that owner. `task.runIn(fiber, work)` adds another lifetime: disposing it cancels the whole task and waits for the bound work. Cancellation interrupts `task.waitFor` without stopping its independent target. A whole-task wait yields pool capacity but retains the lane; resuming reacquires capacity. Circular waits fail.

Owner removal blocks new work while draining existing tasks. Shutdown seals all admission first. Consumers retain their own durable facts and output buffers after settlement.
