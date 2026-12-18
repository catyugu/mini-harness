# 智能体循环与提示词

[English](README.md) | 中文

每一轮都要准备请求，再处理模型返回的结果。修改默认指令时，不必改动循环本身。

| 子包                                            | 职责                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------ |
| [prompt](prompt/README.zh.md)                   | 在调用方作用域内选择提示词片段并排序。                                   |
| [prompt-defaults](prompt-defaults/README.zh.md) | 提供默认指引、用户指令和工作区指令。                                     |
| [agent](agent/README.zh.md)                     | 接收模型的流式响应，调度工具调用并报告轮次事件。下一次请求由调用方准备。 |

- [agent-reasoning](agent-reasoning/README.zh.md): 在时间线中显示实时及已提交的推理内容。
- [agent-runner](agent-runner/README.zh.md): 默认模型与工具执行循环；替换它不需要更换收件箱。

- [run-execution](run-execution/README.zh.md): 可替换的 Run 执行端口及其输入。
- [run-hooks](run-hooks/README.zh.md): 按作用域转换输入、工具结果与模型消息。
