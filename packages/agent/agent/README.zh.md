# 智能体

[English](README.md) | 中文

`@catyugu/mini-harness/agent` 定义智能体端口，仅供类型导入。[默认执行器](../turn-agent/README.zh.md)运行模型与工具循环，返回最终助手消息。模型能看到的上下文由调用方管理。[对话](../../conversation/conversation/README.zh.md)负责准入、持久化、模型选择和回放。

## 执行一轮

注入 `harnessAgent`、`harnessModels` 和 `harnessToolScheduler`。下面的示例不提供工具：

```ts
import type { AgentPort } from '@catyugu/mini-harness/agent';
import type { ModelCatalogPort, ModelRequestSnapshot } from '@catyugu/mini-harness/llm';
import type { ToolScheduler } from '@catyugu/mini-harness/tool-execution';

export function respond(
  agent: AgentPort,
  models: ModelCatalogPort,
  scheduleTools: ToolScheduler,
  request: ModelRequestSnapshot,
  signal: AbortSignal,
) {
  return agent.run({
    signal,
    scheduleTools,
    execution: {},
    prepare() {
      const binding = models.resolve(request.model);
      if (!binding) throw new Error('Model unavailable');
      return {
        binding,
        request,
        tools: new Map(),
        bindTool: () => async () => {},
      };
    },
  });
}
```

`prepare(turn)` 提供模型绑定、请求、工具映射和结算入口。调度器和执行回调由整个 Run 共用。若要继续下一轮，保存 `onEvent` 送来的助手消息及 `bindTool` 返回的交付函数收到的工具结果，再用这段历史构造后续请求。`afterTurn` 可在接收新输入后要求再执行一轮。

调用方提供工具 Schema。智能体拒绝重复的调用 ID，[工具](../../tools/tools/README.zh.md)会在下一轮模型请求前拒绝重复调用或遗漏的结算。替代执行器必须为每条完整消息发送 `assistant` 事件，包括最后一条；对话插件根据这些事件持久化。

## 取消与恢复

调用方信号可取消 Run。`onRequest` 用于观察请求版本和尝试次数。开始输出前遇到暂时性失败可重试。上下文超限时，`recover(request, failure)` 可以在同一步修复最后尝试的快照。未处理的失败、无效调用或耗尽步数都会使 Run 失败。[上下文管理](../../context/context-management/README.zh.md)负责持久对话的恢复；[提示词](../prompt/README.zh.md)独立选择系统片段。
