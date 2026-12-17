# 对话

[English](README.md) | 中文

导入 `@catyugu/mini-harness/conversation` 并注入 `harnessConversation`。`conversation-runtime` 条目负责输入、Run 协调和投影。`run-execution` 提供可替换的 `harnessRunExecution` 策略。`conversation-services` 暴露 HTTP 和浏览器服务。[会话](../../session/sessions/README.zh.md)负责持久身份和分支。每个 Run 使用所属[任务](../../tasks/README.zh.md)的 ID，独占该对话的执行通道。

## 受理与投递

`send(id, input)` 确认原始文本、具名贡献和模式已经持久受理。重复提交相同的 `messageId` 是幂等的，即使原消息已取消或失败。投递时在同一操作中提交转换后的模型输入并确认消息。条目 ID 标识分支节点，不标识原始提交。

| 状态                       | 时间轴             | 队列               | 模型         |
| -------------------------- | ------------------ | ------------------ | ------------ |
| 等待或失败的引导输入       | 原输入及可能的错误 | 无                 | 无           |
| 等待或失败的排队或中断输入 | 无                 | 原输入及可能的错误 | 无           |
| 已投递                     | 已提交消息         | 无                 | 准备后的内容 |

取消队列不影响引导输入。停止 Run 会暂停收件箱并取消等待中的引导输入，排队内容保留到用户下次发送。停止手动压缩等独立 `runTask` 时只取消那项任务，不暂停收件箱。应使用活动的 `summary.task` 标识，不要拿最近一个 Run 代替。

浏览器在草稿创建时分配 `draftId`。切换工作区或会话不会改变 ID，提交或丢弃后结束该草稿。首次发送前不会创建会话。贡献方可以通过 `composer/submit` 提供有界引用，在 Host 的 `conversation/compose` 中通过认证上下文解析；会话按消息 ID 检查幂等后，才解析新输入。[附件](../../attachments/attachments/README.zh.md)拥有自己的草稿内容和展示，对话不知道文件传输状态。

## 分支与重试

`revise` 在准备成功前保持原选中历史不变。投递时把编辑后的输入追加到源节点的父节点，同时切换分支。`selectBranch` 要求通道空闲、没有待投递输入且叶节点符合预期。`toolCallParent` 标识助手一批工具调用之前的位置。

投递前只有用户能重试失败的原始输入，检查原始输入资源后复用原 ID 和修订目标。投递后 `retry` 沿失败或中断的 Run 所在当前分支继续，不重复提交原消息。显式用户请求使用 `UserRetry`。插件通过 `send` 发送后续输入，引用已投递且已结束的 Run 的 `taskId`，要求通道空闲、未暂停且不受限制；用户发送新消息或停止时会让位。

## 执行与观察

策略在首个请求之前以及每轮完整响应和工具批次之后调用 `advance`。对话接纳初始工作，依次投递引导输入，再投递来自 `postEvent` 的插件事件。排队输入等待下一次 Run。策略可以校验输入、准备模型可见内容。[模型服务](../../model/models/README.zh.md)负责解析模型。撤销选中的策略会取消并等待依赖它的工作结束。

`conversation/input-delivered` 可观察两种 ID，`runs/ended` 报告已持久化的结束状态。两者不控制受理。启动时会将未完成的 Run 标记为中断，并恢复未暂停的输入。写入结束记录失败属于日志故障，不能当作已完成结果。参见[执行流程](../../../docs/subsystems/execution.zh.md)。

## 浏览器镜像

用 `SessionSnapshot` 和 `applySessionEvent` 处理 `/api/sessions/:id/events` 的有序事件流。投递同时更新分支条目和 `inputs`。序号中断、时期失效或分支替换时需要快照。独立查阅历史使用 `/api/sessions/:id/branch-history`。通过 `@catyugu/mini-harness/conversation-view/client` 添加消息或草稿操作，参见[会话助手](../../client/session-helper/README.zh.md)。
