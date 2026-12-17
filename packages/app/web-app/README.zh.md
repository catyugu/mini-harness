# Web 应用

[English](README.md) | 中文

Web 补丁启用 `core:web-server`，由它管理监听器、公开资源、经过认证的协议升级和状态网址。独立的认证插件为每次 Host 启动生成随机凭据，在 Web 重新激活时继续使用。[HTTP 路由](../../transport/http-routes/README.zh.md)负责路由和升级处理器；[投影通知](../../transport/projection-notices/README.zh.md)维护修订号。

## 启动

模块声明 `--port`、`--no-open` 和 `--detached`。端口覆盖只对本次启动有效。Web 负责监听和打开浏览器，Host 启动独立子进程并等待就绪，不向日志写入浏览器凭据。Web 在 Profile 事务中校验浏览器声明。Headless 不挂载 Web。

HTML 外壳是 `public/index.html`。`src/client.ts` 中的引导代码从网址片段取出令牌，交给传输层，清除片段并启动浏览器端的 Cordis 依赖图。它通过 `src/browser/projections.ts` 分发通知。只有私有构建清单列出的分块、样式和资源可以对外提供。

## 浏览器资源

导入映射包含应用出口和配置的 `libraries`。修改映射需重启 Profile 并刷新页面，普通开关不会改变映射。导入映射和编辑器样式使用页面的 CSP 随机值。

Host 可以用 `contributeFrontend` 相对自身模块选择[配套浏览器入口](../../../docs/plugins.zh.md)。独立的 `runtime: browser` 条目按声明位置解析。提交或生命周期变化时，服务端投影已就绪的条目、端点和公开配置，保留完整 ID、版本及每个条目的失败信息。浏览器在最后一个持有样式的 Fiber 释放时清理样式。设置写入交给 Profile 事务。
