# 执行流程

[English](execution.md) | 中文

[对话](../../packages/conversation/conversation/README.zh.md)将输入受理到持久收件箱，并通过[任务](../../packages/tasks/README.zh.md)请求独占 Run。任务 ID 就是 Run ID。关闭浏览器只会停止观察。

## 一轮模型调用

策略在投递时解析作用域内的提供者。[模型选择](../../packages/model/model-selection/README.zh.md)处理显式指定、继承和最近使用的选项。[Agent](../../packages/agent/agent/README.zh.md)接收准备好的上下文，流式发出事件并调用[工具](../../packages/tools/tools/README.zh.md)。策略通过会话服务提交结果。上下文和展示归调用方管理，不归 Agent 管理。

排队输入等待下一次 Run。引导输入在完整的模型响应和工具批次结束后进入。中断先受理新输入，再取消并等待当前 Run。停止先暂停收件箱，再取消指定 Run。重启后未完成的 Run 标为中断而非重放；未暂停的待处理工作可再次启动。

## 独立生命周期

[后台任务](../../packages/background/background/README.zh.md)在提供者 Fiber 下提交符合条件的工具。[子智能体](../../packages/subagents/README.zh.md)创建自带收件箱的受管会话。分叉会排除助手当前整批工具调用。[终端](../../packages/terminal/terminal/README.zh.md)可以在 Run 结束后继续工作。删除对话时会等待选中树的资源释放。
