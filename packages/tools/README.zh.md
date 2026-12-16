# 工具

[English](README.md) | 中文

`@catyugu/mini-harness/tools` 负责按作用域注册和选择工具，并定义调用契约。像[添加工具](../../docs/cookbook/adding-a-tool.zh.md)中那样，在调用方插件注入 `harnessTools` 并调用 `ToolPort.register`。若实现依赖调用方的资源 ID，使用 `ToolFactory`，不要从界面推断所在会话。若工厂需要在执行时重新列出工具，请通过同一调用方传入原资源 ID 和 `resolve` 接收到的作用域。显式指定的作用域可能与调用方继承的作用域不同。

## 选择和释放

注册绑定到调用方的服务、作用域和 Fiber。显式传入提供方 Fiber 后，执行和注销也会绑定到该激活实例。任一方结束即撤销注册。移除局部覆盖后会恢复继承的定义，旧选择不能借机调用替代实现。

`register` 返回的同步注销函数可以在工具自身内部调用。它移除定义，并请求取消正在执行的任务，包括后台调用。要先等待在途工作结束再释放资源，应销毁提供方 Fiber。需要独立释放的资源应由独立的提供方 Fiber 持有。

绑定资源时，发现和调用两个阶段都会检查策略。独立选择不需要资源策略。`access: 'normal'` 要求普通模式，`access: 'always'` 在两种模式下均可用。异步准备结束后，在产生新的副作用前调用 `context.assertAllowed()` 复核权限。

## 调用

从 `@catyugu/mini-harness/tools/execution` 导入 `runTool`。它会验证参数，并在提供方 Fiber 上执行和结算。

```ts
const tool = ctx.harnessTools.list({ resourceId: sessionId }).find(({ name }) => name === 'documentation');
if (tool) await runTool(tool, callId, { path: 'modules/tools' }, { signal });
```

`executeToolCalls` 把每个调用绑定到已选定义。`ToolScheduler` 等已启动的工作结束才返回。可并发的工作分组限流执行，串行工作构成屏障。只有串行工具能用 `context.waitFor` 代表所属 Run 等待其他任务。跳过的工作不能确认工具事件。声明 `background` 标签表示允许独立调度；后台插件负责准入和结果投影。

将 `context.signal` 传给 I/O，用 `context.update` 更新进度。消费者负责缓冲 `context.write` 的输出。模型结果放在 `content`，展示所需事实放在 `details`，持久数据由所属插件保存。终态为 `finished`、`error`、`skipped`、`denied` 或 `cancelled`。对话插件负责向模型提交结果，包括失败结果。
