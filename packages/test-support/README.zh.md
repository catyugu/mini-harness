# 插件测试支持

[English](README.md) | 中文

使用 `@catyugu/mini-harness/test-support` 的 `withTestContext`，在新的离线根上下文按需运行 Cordis 插件。需要配置的插件由回调通过 `ctx.plugin` 挂载。根上下文及其子项释放后，返回回调结果或抛出错误。不会创建 Home、模型、网络连接或权限策略。

已有调用方可以把注册表的 `list(resourceId)` 结果传给 `selectTool`，再用 `@catyugu/mini-harness/tool-invocation` 的 `runTool` 调用真实绑定。在隔离的测试环境中，自行挂载真实注册表并显式提供资源权限策略（仅测试独立静态工具时才省略 ID）。用 Cordis 原生的 `isolate` 覆盖服务。选取工具不会释放传入的调用方。直接调用使用参数校验、实时绑定、权限与取消机制，不执行模型调度或 Session 日志记录。参见[问候服务测试](../../examples/greeting-service/test.ts)。

## 测试已安装的插件

在 `node:test` 中使用 `fixture(t, reply, prepare)` 创建临时 Home、web Profile、已认证的 HTTP 客户端和本地模拟模型。可选的 `prepare` 回调在启动前执行。用 `sessionTool` 选择会话工具，或用 `sendRun` 执行完整一轮对话。测试结束时会关闭服务和模型并删除 Home，准备失败时也会清理。

```ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, sendRun } from '@catyugu/mini-harness/test-support';

test('local reply', async (t) => {
  const { app, request } = await fixture(t, () => 'Hello');
  const { body } = await request('/sessions', 'POST', {});
  assert.equal(await sendRun(app.runtime.ctx, body.id, 'Say hello'), 'Hello');
});
```

需要独立宿主进程时，使用 `createTestHome`，并在停止宿主后调用 `close()`。直接使用底层的 `createMockProvider` 和 `createFixturePaths` 时，调用方负责关闭服务并删除临时目录。Profile 来自已安装的包。临时 Home 不提供代码沙箱，请只运行可信插件。
