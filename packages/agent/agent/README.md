# Agent

Agent executes the native model-and-tool turn loop. The caller supplies a signal, model input and tool capabilities; Agent returns the final native assistant message. [Conversation](../../conversation/conversation/README.md) adds conversation admission, persistence, model selection and replay.

## Public API and usage

[`@catyugu/mini-harness/agent`](src/index.ts) exposes `AgentPort`, `AgentRun`, turn events and request observation. The caller owns the model-visible context. Inject `harnessAgent`, `harnessModels` and `harnessToolScheduler` to execute a single model turn without tools:

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import type { ModelRequestSnapshot } from '@catyugu/mini-harness/llm';
import '@catyugu/mini-harness/agent';

export function respond(ctx: Context, request: ModelRequestSnapshot, signal: AbortSignal) {
  return ctx.harnessAgent.run({
    signal,
    prepare() {
      const binding = ctx.harnessModels.resolve(request.model);
      if (!binding) throw new Error('Model unavailable');
      return {
        binding,
        request,
        scheduleTools: ctx.harnessToolScheduler,
        tools: new Map(),
        execution: { bind: () => async () => {} },
      };
    },
  });
}
```

Await the returned Promise for the assistant message. `prepare(turn)` supplies the request, selected model binding, scheduler and tool map for each turn. The returned turn may supply a `recover(request, failure)` callback to repair the last attempted `ModelRequestSnapshot` without preparing a new turn. The failure context carries the signal. For multi-turn work the caller retains assistant messages from `onEvent` and tool results from the delivery function returned by `execution.bind`, then prepares the next request from that context. `afterTurn` can request another turn after accepting new input. Use Conversation when the work belongs to a persisted conversation.

The caller supplies the request and its tool schemas; the Tools contract binds invocation and delivery. Agent rejects duplicate call IDs; Tools rejects repeated invocation and omitted settlements before another model turn. Scheduler implementations and reusable execution helpers belong to [Tools](../../tools/README.md).

## Prompt capability

[`@catyugu/mini-harness/prompt`](../prompt/src/index.ts) declares `harnessPrompt`. Register named sections in an activation-owned effect. Selection uses the nearest scope, then the highest priority for the same section ID; equal winning priorities conflict. Selected sections render by ascending order and then ID. The caller supplies the fields required by each section, and rendering runs under the section provider's Fiber and the request signal.

## Configuration, lifetime and failures

The base Profile mounts separate `agent`, `prompt` and `prompt-defaults` entries. [Agent configuration](src/index.ts) bounds a run's model steps. The Web Profile attaches the Agent browser view to the Agent entry. [Context Management](../../context-management/README.md) prepares and repairs persistent conversation requests.

The caller's signal owns cancellation. `AgentTurn.onRequest` observes request versions and their attempts through the [LLM request lifecycle](../../model/llm/README.md#native-protocol). `onEvent` reports assistant starts, text and thinking deltas, and assistant messages. Replacement Agent implementations emit an `assistant` event for each completed assistant message, including the final answer. Conversation persists the messages delivered by that event. The optional Agent Reasoning plugin publishes reasoning for conversation-bound runs. Model errors, invalid tool calls and exhausting the turn limit reject the run. Transient retry applies before streamed output. A normalized context-limit error can invoke the caller’s recovery callback to replace the request for the same step.

## Verification

[Execution tests](../../conversation/conversation/tests/agent-execution.test.ts) cover alternate executors, tool identity, cancellation, retry boundaries and background receipts. See [model provider development](../../../docs/cookbook/adding-a-model-provider.md) and the [package index](../../../docs/packages.md).
