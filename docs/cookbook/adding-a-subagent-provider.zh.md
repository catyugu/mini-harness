# 使用指定模型运行子智能体

[English](adding-a-subagent-provider.md) | 中文

子智能体复用普通会话、对话和模型提供方。若要接入其他后端，先[注册模型提供方](adding-a-model-provider.zh.md)，再为子 Run 选择它。

## 通过工具委托

在子智能体设置中开启模型选择，并允许使用已配置的回声模型。让支持工具调用的父智能体用 `spawn` 提交任务和 `model: { provider: "example", id: "echo" }`。省略 `model` 即继承父模型。子智能体需要之前的历史时使用 `fork`。用 `sessionId` 标识子对话，用 `runId` 标识本次执行。详见[子智能体](../../packages/subagents/README.zh.md)。

## 从插件提交

参照[任务笔记实现](../../examples/task-notes/src/plugin.ts)和[安装指南](../../examples/task-notes/README.zh.md)：

1. 校验 `parentId` 和 `message`，先解析 `session:<parentId>`，再访问作用域内的模型服务。
2. 在该组合中解析父对话已提交的模型。
3. 用 `harnessSessions.create` 创建归属于父对话的子对话，再由 `harnessConversation.send` 提交输入。
4. 记录 `currentRun(child.id)` 并等待这个 Run ID，不要改为等待稍后碰巧处于当前状态的 Run。

HTTP 请求断开只会结束该请求的等待。若想立即确认接收，应让生命周期更长的提供方 Context 持有执行，并返回两个标识。串行模型工具要协作式等待，使排队中的子任务能够运行；HTTP 处理函数本身不持有 Run 许可。按[任务契约](../../packages/tasks/README.zh.md)验证取消、移除提供方及删除父对话的行为。
