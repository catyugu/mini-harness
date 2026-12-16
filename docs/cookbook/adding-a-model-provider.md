# Add a model provider

English | [中文](adding-a-model-provider.zh.md)

The [local echo project](../../examples/model-provider/README.md) pairs model discovery with a streaming adapter. It needs neither credentials nor a network connection. It exercises registration, not inference or tool calling.

## Publish the model

Implement `ModelSource` from `@catyugu/mini-harness/llm`. List `example/echo` and resolve it to text-only capabilities. Use `available` for asynchronous discovery. Report the same effective `thinkingLevels` in discovery and resolution, without duplicates and in enumeration order. Keep credentials, connection settings and SDK mappings private to the provider.

## Stream a complete response

The [adapter](../../examples/model-provider/src/echo.ts) implements `LlmAdapter`. It emits `text-delta` followed by `done` carrying the full assistant message, not just the final chunk. Forward the signal to network I/O, preserve provider signatures needed to continue, translate reasoning and tool calls explicitly, and stop emitting on cancellation. See the [LLM contract](../../packages/model/llm/README.md).

## Register and test

Inject `harnessModels`. The registration belongs to the calling Fiber:

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import type { LlmAdapter, ModelSource } from '@catyugu/mini-harness/llm';

export function registerProvider(ctx: Context, source: ModelSource, adapter: LlmAdapter) {
  ctx.harnessModels.register(source, adapter);
}
```

After activation, choose **Example echo** and send `Hello`. Expect `Echo: Hello`. Test failures and cancellation separately. The disposer removes future selection; disposing the provider Fiber also cancels its streams. For a transport-only change reuse the existing catalog and [scope](../scoped-providers.md) the override. No Pi settings UI or replacement Run is needed.
