# 从输入到运行

[English](README.md) | 中文

对话模块决定何时把已接收的输入交给一次运行。相邻插件负责投递偏好、工具权限和结果展示。持久化历史由[会话包组](../session/README.zh.md)负责。

| 子包                                                    | 职责                                                                       |
| ------------------------------------------------------- | -------------------------------------------------------------------------- |
| [input](input/README.zh.md)                             | 组合正文和插件提供的输入。                                                 |
| [sending-mode](sending-mode/README.zh.md)               | 为新提交的消息指定默认投递方式。                                           |
| [conversation](conversation/README.zh.md)               | 协调收件箱、运行、历史投影和输入框。                                       |
| [tool-policy](tool-policy/README.zh.md)                 | 管理对话的工具权限，落实继承的只读限制。                                   |
| [agent-reasoning](agent-reasoning/README.zh.md)         | 在时间线中显示实时及已提交的推理内容。                                     |
| [conversation-title](conversation-title/README.zh.md)   | 提供确定性标题，也可让模型生成标题。                                       |
| [model-audit](model-audit/README.zh.md)                 | 记录诊断信息，可选存储请求重放数据。                                       |
| `session-event`                                         | 已发布会话事件的身份与解码。                                               |
| `session-event-delivery`                                | 分支内的事件投递与确认。                                                   |
| `session-transcript`                                    | 读写会话消息记录。                                                         |
| `tool-journal`                                          | 保存工具执行事实、投递回执及原始记录身份。                                 |
| `model-context`                                         | 将选定分支投影为模型消息，不复制会话记录。                                 |
| `model-request-history`                                 | 记录模型调用尝试，查询原请求参数。                                         |
| `text-delta`                                            | 编码并还原两个字符串间的差异。                                             |
| `record-source`                                         | 从产生记录的 Fiber 获取稳定的记录归属。                                    |
| `conversation-stream`                                   | 会话流的协议与增量状态。                                                   |
| `transcript-view`                                       | 与客户端无关的消息和历史展示。                                             |
| `run-execution`                                         | 可替换的 Run 执行端口及其输入。                                            |
| `conversation-inbox`                                    | 管理排队输入、引导、恢复和重复提交检查。                                   |
| `conversation-http`                                     | 会话 HTTP 传输与会话搜索，不持有收件箱。                                   |
| `conversation-submission`                               | 提交身份、修订和已接受输入的数据形状，是纯类型契约。                       |
| `agent-runner`                                          | 默认模型与工具执行循环；替换它不需要更换收件箱。                           |
| `run-hooks`                                             | 按作用域转换输入、工具结果与模型消息。                                     |
| `tool-display`                                          | 选择并调用对应作用域的工具展示提供者。                                     |
| `live-record`                                           | 验证实时展示内容并绑定到产生记录的身份。                                   |
| `client-sessions`                                       | 持有各会话独立的镜像，包括界面未选中的会话。                               |
| `session-selection`                                     | 持有当前工作区、会话选择及其访问生命周期。                                 |
| `conversation-composer`                                 | 持有编辑状态、草稿、补全和输入提交逻辑。                                   |
| `conversation-view`                                     | 独立的浏览器会话页面、时间线和界面扩展插槽。                               |
| [background-http](background-http/README.zh.md)         | 把后台任务、输出游标及取消操作公开为 HTTP 接口；任务仍由后台服务管理。     |
| [tool-policy-http](tool-policy-http/README.zh.md)       | 将会话工具权限的查询与修改交给已激活的权限服务。                           |
| [background-jobs](background-jobs/README.zh.md)         | 执行后台工具、维护输出游标，并在所有者结束时清理任务；不依赖 HTTP 适配器。 |
| [session-tool-policy](session-tool-policy/README.zh.md) | 用会话记录实现工具访问权限，包括分支继承的只读限制。                       |

标题由[默认提供方](default-conversation-title/README.zh.md)或 [AI 提供方](conversation-title/README.zh.md)设置；两者从[标题来源](conversation-title-source/README.zh.md)查找同一条原始用户输入。
