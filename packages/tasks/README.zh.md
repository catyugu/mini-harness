# 任务调度

[English](README.md) | 中文

注入 `harnessTasks`，从 `@catyugu/mini-harness/tasks` 导入 `TaskPool`。资源所有者用于成组移除工作，通道保证独占执行，任务池限制并发。这三者都不代表负责清理的 Fiber。

```ts
const pool = new TaskPool(4);
const handle = ctx.harnessTasks.start({ owner: resourceId, pool, lane: resourceId }, async (task) => {
  await task.waitFor(dependencyTaskId);
  return doWork(task.signal);
});
await handle.result;
```

## 准入与结算

需要预先指定标识时给 `start` 传入 `id`，否则自动生成 UUID。与活动任务 ID 重复时会同步报错。准入时先向提供方 Fiber 注册，再发布 `tasks/changed`。ID 一直保留到终态通知结束。`TaskHandle.result` 返回执行结果，或以失败、取消原因拒绝。终态快照从句柄读取；运行时查询只返回活动任务。

默认由提交方持有生命周期，除非准入时显式委托 `fiber`。结算观察者跟随该所有者。`task.runIn(fiber, work)` 绑定另一份生命周期：销毁它会取消整个任务，并等待所绑定的工作结束。取消会打断 `task.waitFor`，但不会停止独立的目标任务。整任务等待时让出任务池容量，保留独占通道；恢复前重新取得容量。循环等待会失败。

移除所有者时先阻止新工作，再等现有任务结束。应用关闭前先停止全部准入。结算后，持久事实和输出缓冲由使用方自行保存。
