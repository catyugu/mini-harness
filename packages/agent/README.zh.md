# 智能体循环与提示词

[English](README.md) | 中文

每一轮都要准备请求，再处理模型返回的结果。修改默认指令时，不必改动循环本身。

| 子包                                            | 职责                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------ |
| [prompt](prompt/README.zh.md)                   | 在调用方作用域内选择提示词片段并排序。                                   |
| [prompt-defaults](prompt-defaults/README.zh.md) | 提供默认指引、用户指令和工作区指令。                                     |
| [agent](agent/README.zh.md)                     | 接收模型的流式响应，调度工具调用并报告轮次事件。下一次请求由调用方准备。 |
| [skills-http](skills-http/README.zh.md)         | 通过当前技能提供者返回工作区可用技能。                                   |
| [skill-discovery](skill-discovery/README.zh.md) | 在 Home 和工作区目录中发现及校验技能，把选中的技能说明提供给智能体。     |
