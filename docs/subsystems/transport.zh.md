# 服务端与浏览器通信

[English](transport.md) | 中文

[Web 应用](../../packages/app/web-app/README.zh.md)认证请求并提供浏览器引导数据。[传输](../../packages/transport/README.zh.md)管理路由、协议升级、消息边界、浏览器调用和重连。端点模式和数据归功能包管理。遵循[安全模型](../../SECURITY.zh.md)。

## 选择契约

- 类型化请求和结果共用一个 `endpoint`。需要完整能力跟随提供者激活时，使用 `defineRemoteService` 和 `harnessRoutes.expose`。原始文件传输使用自己的消息边界。
- 收到修订通知后读取快照。[界面运行时](../../packages/client/ui-runtime/README.zh.md)刷新受影响的投影，不从失效通知重构领域状态。
- 对话使用跨 Run 和空闲期的有序快照与增量流。缺少增量时重新读取快照。

撤销路由会取消并等待未完成的处理函数。如果流比处理函数返回的承诺活得更久，所有者必须单独关闭它。浏览器请求跟随调用者生命周期。参见[远程服务示例](../plugins.zh.md)。
