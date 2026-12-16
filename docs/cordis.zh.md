# mini-harness 中的 Cordis

[English](cordis.md) | 中文

Node 和浏览器使用同一框架，但分别构建插件图。Core 从 `@catyugu/mini-harness/cordis` 导入，Loader 从 `@catyugu/mini-harness/cordis-loader` 导入。Context 解析服务和事件，Fiber 持有一次激活。

## 激活

在 `inject` 声明必需服务，在 `provide` 声明提供的服务。缺少依赖时使用者等待。在 `apply(ctx, config)` 中通过 `ctx.provide` 发布服务，仅对确实可选的查询使用 `ctx.get`，并扩充公开 Cordis 模块的类型。使用 `ctx.on` 监听归本次激活所有的事件。作用域和分派由事件所有者决定，不需要全局总线。

工具、提示词、模型和传输服务已管理注册生命周期，不要重复包装释放函数。未被管理的资源用 `ctx.effect`。观察 `ctx.fiber.signal`，通过 `ctx.fiber.run(work, requestSignal)` 跟踪异步工作。退出时先中止并等待工作结束，再释放副作用；在释放过程中依赖仍可使用。

## 变更

Loader 串行更新条目树。分组激活拥有子项。原生 `Config` 校验生效值，条目保留原始和生效配置。`internal/update` 处理函数可接受或拒绝更改。未处理的更新会重启该激活。Include 持久化已接受的层，[作用域](scoped-providers.zh.md)绑定领域标识。继续了解[组合过程](subsystems/composition.zh.md)或[创建插件](cookbook/creating-a-plugin.zh.md)。
