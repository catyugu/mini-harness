# 从输入到运行

[English](README.md) | 中文

对话模块决定何时把已接收的输入交给一次运行。相邻插件负责投递偏好、工具权限和结果展示。持久化历史由[会话包组](../session/README.zh.md)负责。

| 子包                                                  | 职责                                                 |
| ----------------------------------------------------- | ---------------------------------------------------- |
| [input](input/README.zh.md)                           | 组合正文和插件提供的输入。                           |
| [sending-mode](sending-mode/README.zh.md)             | 为新提交的消息指定默认投递方式。                     |
| [conversation](conversation/README.zh.md)             | 协调收件箱、运行、历史投影和输入框。                 |
| [conversation-title](conversation-title/README.zh.md) | 提供确定性标题，也可让模型生成标题。                 |
| `session-transcript`                                  | 读写会话消息记录。                                   |
| `conversation-stream`                                 | 会话流的协议与增量状态。                             |
| `transcript-view`                                     | 与客户端无关的消息和历史展示。                       |
| `run-execution`                                       | 可替换的 Run 执行端口及其输入。                      |
| `conversation-inbox`                                  | 管理排队输入、引导、恢复和重复提交检查。             |
| `conversation-http`                                   | 会话 HTTP 传输与会话搜索，不持有收件箱。             |
| `conversation-submission`                             | 提交身份、修订和已接受输入的数据形状，是纯类型契约。 |
| `run-hooks`                                           | 按作用域转换输入、工具结果与模型消息。               |
| `conversation-composer`                               | 持有编辑状态、草稿、补全和输入提交逻辑。             |
| `conversation-view`                                   | 独立的浏览器会话页面、时间线和界面扩展插槽。         |

标题由[默认提供方](default-conversation-title/README.zh.md)或 [AI 提供方](conversation-title/README.zh.md)设置；两者从[标题来源](conversation-title-source/README.zh.md)查找同一条原始用户输入。

- [message-actions](message-actions/README.zh.md): 在消息底部提供复制、编辑和分叉操作。
