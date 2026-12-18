# Agent

English | [中文](README.zh.md)

`@catyugu/mini-harness/agent` defines the type-only agent port. The [default implementation](../turn-agent/README.md) runs the model-and-tool loop and returns its final assistant message. The caller owns the model-visible context. [Conversation](../../conversation/conversation/README.md) adds admission, persistence, model selection and replay.

## Run a turn

Inject `harnessAgent`, `harnessModels` and `harnessToolScheduler`. This example supplies no tools:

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

`prepare(turn)` supplies the model binding, request, tool map and settlement binding. The scheduler and execution hooks belong to the run. For another turn, retain assistant messages from `onEvent` and tool results from the delivery function returned by `bindTool`. Build the next request from that history. `afterTurn` can request another turn after accepting new input.

The caller supplies tool schemas. Agent rejects duplicate call IDs. [Tools](../../tools/tools/README.md) rejects repeated invocation or missing settlement before the next model turn. Replacement executors must emit an `assistant` event for every completed message, including the final one: Conversation persists those events.

## Cancellation and recovery

The caller’s signal cancels the Run. `onRequest` observes request versions and attempts. Transient failures can retry before output starts. On context overflow, `recover(request, failure)` may repair the last attempted snapshot in the same step. An unhandled failure, invalid call or exhausted step budget rejects the Run. [Context management](../../context/context-management/README.md) handles persistent conversation recovery; [Prompt](../prompt/README.md) selects system sections independently.
