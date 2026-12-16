# 从输入到运行

[English](README.md) | 中文

对话模块决定何时把已接收的输入交给一次运行。相邻插件负责投递偏好、工具权限和结果展示。持久化历史由[会话包组](../session/README.zh.md)负责。

| 子包                                                  | 职责                                     |
| ----------------------------------------------------- | ---------------------------------------- |
| [input](input/README.zh.md)                           | 校验文本和附件引用。                     |
| [sending-mode](sending-mode/README.zh.md)             | 为新提交的消息指定默认投递方式。         |
| [conversation](conversation/README.zh.md)             | 协调收件箱、运行、历史投影和输入框。     |
| [tool-policy](tool-policy/README.zh.md)               | 管理对话的工具权限，落实继承的只读限制。 |
| [agent-reasoning](agent-reasoning/README.zh.md)       | 在时间线中显示实时及已提交的推理内容。   |
| [conversation-title](conversation-title/README.zh.md) | 提供确定性标题，也可让模型生成标题。     |
| [model-audit](model-audit/README.zh.md)               | 记录诊断信息，可选存储请求重放数据。     |
