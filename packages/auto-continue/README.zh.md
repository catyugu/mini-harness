# 自动继续

[English](README.md) | 中文

这个可选插件安排跟进任务。[对话](../conversation/conversation/README.zh.md)仍负责输入准入和收件箱。会话显式选择 `off`、`recovery` 或 `loop` 之前使用 `defaultMode`。显式选择模式或交付新的用户消息会重置两类预算。关闭时取消当前对话及其后代已安排的跟进。

## 预算与恢复

请求重试和上下文修复结束后，`maxRetries` 限制因长度、无响应、重复输出或中断而接受的恢复输入次数。设为零会禁用恢复。`graceMs` 留出用户干预时间。首次恢复后，延迟从 `cooldownMs` 开始加倍，最高到 `maxBackoffMs`，不低于宽限期。确认没有外部网络接口时会推迟暂时性重试，不消耗次数，也不向提供方发探测请求。

`resumeOnStartup` 和 `resumeWindowMs` 将启动恢复限制在近期已经交付输入的中断任务。重启会丢弃未提交的自动跟进，保留普通待处理消息。`continuePrompt` 引导恢复；`loopPrompt` 与 `maxLoopIterations` 控制成功后的继续执行。`stopMarker` 必须在引文和代码围栏外独占一行。

## 保护下一次执行

插件观察 `runs/ended`，将每个计划绑定到持久分支位置和序号。新提交使旧计划失效。准入时重新检查通道、待处理输入和等待状态。长行重复或调用与结果完全相同时，可能先停止当前执行再换方法。不要自动重放工具；缺少结果意味着无法确定副作用。

子智能体恢复需要 `resumeSubagents`，沿用现有任务池。每个子智能体有自己的预算。直接父级会收到关联新旧 Run ID 的事件。[子智能体等待](../subagents/README.zh.md)仍只结算请求的那次 Run；重新分配前先检查后续状态。
