# 创建插件

[English](creating-a-plugin.md) | 中文

插件就是 Cordis 模块。内置插件和外部插件使用同一套发行出口。导入 `@catyugu/mini-harness/*`，不要使用工作区别名或直接引用安装目录内的文件。

## 从可运行的工程开始

把[问候服务](../../examples/greeting-service/README.zh.md)复制到空目录，按说明构建并安装到临时 Web Profile。`pnpm run build` 编译 Host 和声明文件。安装前先用 `pnpm pack --dry-run` 检查内容。安装依赖不会自动激活插件；还要在 Profile 补丁中声明模块，再用 `mini-harness docs-example --dump-config` 查看组合。

## 声明服务和消费者

[提供方](../../examples/greeting-service/src/index.ts)增强 Cordis 的 `Context`，声明 `provide = ['exampleGreeting']`，用 `Config` 校验前缀，再调用 `ctx.provide`。[消费者](../../examples/greeting-service/src/route.ts)先声明 `inject = ['exampleGreeting', 'harnessRoutes']`，再公开[共享路由](../../examples/greeting-service/src/remote.ts)。YAML 条目顺序不能代替依赖声明。

## 验证生命周期

运行 `mini-harness docs-example --no-open` 并打开输出的网址。通过认证后，请求 `GET /api/greeting/hello/Harness` 应返回 `{"greeting":"Hello, Harness"}`。将前缀改为 `Hi`，确认下次响应随之改变。停用提供方后，消费者等待依赖，路由消失。恢复提供方后确认路由只挂载一次。卸载前先移除两个条目。

自己的工程也应让每个服务只有一个所有者，将副作用绑定到对应的 Fiber，并发布已编译的 JavaScript。接下来可阅读[打包](../plugins.zh.md)、[工具](adding-a-tool.zh.md)、[模型提供方](adding-a-model-provider.zh.md)、[子任务](adding-a-subagent-provider.zh.md)、[界面](adding-a-ui-component.zh.md)或[设置](adding-a-settings-page.zh.md)。
