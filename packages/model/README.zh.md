# 模型发现与选择

[English](README.md) | 中文

模型能否被发现和某次请求选用哪个模型是两个问题。接入新提供方时无需改写选择策略。

| 子包                                                      | 职责                                                                                     |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [llm](llm/README.zh.md)                                   | 定义原生消息、提供方适配器、目录契约和流式事件。                                         |
| [provider-pi](provider-pi/README.zh.md)                   | 接入 Pi 连接并管理认证。                                                                 |
| [models](models/README.zh.md)                             | 提供不依赖特定提供方的目录和模型选择器。                                                 |
| [model-selection](model-selection/README.zh.md)           | 在当前作用域内根据显式请求、分支历史和最近偏好选择模型。                                 |
| [model-preference](model-preference/README.zh.md)         | 在输入交付时记录最近一次显式选择。                                                       |
| [context-http](context-http/README.zh.md)                 | 提供上下文检查、配置与压缩的 HTTP 接口，监听会话提交但不持有模型上下文。                 |
| [context-compaction](context-compaction/README.zh.md)     | 为模型输入投影、计量并压缩会话分支，不持有模型，也不开放 HTTP 路由。                     |
| [pi-administration](pi-administration/README.zh.md)       | 定义可替换的 Pi 管理服务及其模型、协议和提供者配置数据。导入契约不会启动 Pi 或读取凭据。 |
| [pi-administration-ui](pi-administration-ui/README.zh.md) | 将当前 Pi 管理服务接入 HTTP 及浏览器管理页；停用管理界面不会停用模型提供者。             |
| [context-controls](context-controls/README.zh.md)         | 为会话与插件设置提供相同的压缩比例、摘要模型和表单控件；导入组件不会注册插件。           |
| [context-status](context-status/README.zh.md)             | 显示分支用量，并打开会话的压缩设置。挂载视图不会激活插件配置，也不会改动会话。           |
| [context-settings](context-settings/README.zh.md)         | 编辑当前上下文提供者的持久插件配置，不持有会话弹层及统计。                               |

- [model-audit](model-audit/README.zh.md): 记录诊断信息，可选存储请求重放数据。
- [model-context](model-context/README.zh.md): 将选定分支投影为模型消息，不复制会话记录。
- [model-request-history](model-request-history/README.zh.md): 记录模型调用尝试，查询原请求参数。
