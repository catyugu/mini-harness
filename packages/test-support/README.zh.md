# 插件测试支持

[English](README.md) | 中文

使用 `@catyugu/mini-harness/test-support` 的 `withTestContext`，在新的离线根上下文按需运行 Cordis 插件。需要配置的插件由回调通过 `ctx.plugin` 挂载。根上下文及其子项释放后，返回回调结果或抛出错误。不会创建 Home、模型、网络连接或权限策略。

已有调用方可以把注册表的 `list(resourceId)` 结果传给 `selectTool`，再用 `@catyugu/mini-harness/tool-invocation` 的 `runTool` 调用真实绑定。辅助函数不释放传入的调用方。用 Cordis 原生的 `isolate` 覆盖服务。参见[问候服务测试](../../examples/greeting-service/test.ts)。
