# 架构

[English](architecture.md) | 中文

一个 npm 包发布启动器和 Cordis 插件。私有工作区界定[源码归属](packages.zh.md)，其导出界定模块依赖，[Profile](profiles.zh.md) 选择插件，Fiber 管理每次激活。源码目录、已安装的包和运行中的插件是不同概念。

## 库与功能边界

库提供可复用的机制，功能包负责业务决策。Host 和浏览器运行独立的 [Cordis](cordis.zh.md) 插件图，共享模式而非服务实例。

```mermaid
flowchart TD
  Client[Client Feature] --> Shared[Shared endpoint and Config schemas]
  Host[Host Feature] --> Shared
  Client --> Renderer[Library: Renderer]
  Client --> Transport[Library: Client Transport]
  Host --> Runtime[Library: Cordis and domain-neutral transport]
  View[React business view] --> Props[Injected props, hooks and commands]
  Renderer --> Props
```

| 使用方     | 允许依赖                             | 不应引入                        |
| ---------- | ------------------------------------ | ------------------------------- |
| 库         | 中性词汇和其他库                     | 功能专属策略                    |
| Host 功能  | Host 服务与共享模式                  | 浏览器实现和 React              |
| 浏览器功能 | 浏览器服务与共享传输契约             | Node 资源与 Host 实现           |
| React 视图 | 注入的选择器、数据、本地化标签和操作 | Context、领域服务和直接远程调用 |

## 组合与替换

[Host](../packages/app/host/README.zh.md) 管理进程和 Home。Profile 启动 Include 和 Loader。服务要求允许替代提供者；条目要求指明必需的激活项。界面开关是独立策略。替换时在同一事务内启用新提供者并禁用旧提供者。[作用域分组](scoped-providers.zh.md)按资源祖先关系继承，不跟随浏览器选中的标签页。

[Web 应用](../packages/app/web-app/README.zh.md)发布活跃的浏览器配套模块和独立选中的 `frontend/browser` 条目。[传输](subsystems/transport.zh.md)校验端点两侧。[界面运行时](../packages/client/ui-runtime/README.zh.md)按 Host 条目 ID 镜像公开配置。Profile 校验并提交每次编辑。普通值或语言变化无需重建浏览器插件图。

## 状态归属

1. [会话](subsystems/sessions.zh.md)负责持久历史和身份。[对话](../packages/conversation/conversation/README.zh.md)区分受理输入、投递输入、时间轴和模型上下文。[任务](../packages/tasks/README.zh.md)负责调度；每个 Run 独占一条对话执行通道。
2. 默认[执行策略](subsystems/execution.zh.md)在作用域内解析[模型](../packages/model/models/README.zh.md)、Agent 和工具。一次请求绑定一个提供者版本。替换一个 Pi 连接时只撤销该版本，不接管其他提供者。
3. [浏览器](subsystems/frontend.zh.md)选择 ID，并为每个被观察的会话持有一个模型。该模型管理历史、重放、队列、错误和修改保护。输入框持有草稿，[布局](../packages/client/ui-layout/README.zh.md)管理标签页。投影不是第二个可变权威来源。

## 术语

| 术语                        | 含义                                         |
| --------------------------- | -------------------------------------------- |
| Entry（条目）               | 插件声明及其 Loader 身份                     |
| Fiber（激活实例）           | 一次激活的资源所有者                         |
| Model（模型对象）           | 领域或客户端状态所有者，区别于大语言模型选项 |
| Observable（可观察源）      | 只读的 `getSnapshot` 和 `subscribe`          |
| Renderer（渲染器）          | 插槽选择、钩子注入、本地化和视图生命周期     |
| Config override（配置覆盖） | 在一层补丁中写入的原始值                     |
| Endpoint（端点）            | 方法、路径和可校验的输入输出模式             |

了解安装版本时请使用[文档工具](../packages/documentation/README.zh.md)。其参考资料来自正式导出和声明，不反映当前运行实例。扩展能力时请[创建插件](cookbook/creating-a-plugin.zh.md)并[发布普通导出](plugins.zh.md)。
