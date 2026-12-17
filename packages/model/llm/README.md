# LLM

English | [中文](README.zh.md)

`@catyugu/mini-harness/llm` defines native messages, request snapshots, stream events and the catalog contracts. It selects a scoped provider adapter, not a conversation or a credential. [Pi](../provider-pi/README.md) owns its authentication; [Sessions](../../session/sessions/README.md) persists history.

Use `modelOptions(inputs)` to project ordered inputs onto model fields. Later explicit fields win, including `null` to reset thinking. Invalid fields return a reason.

## Resolve once per request

A `ModelSource` paired with an `LlmAdapter` contributes discovery and transport together. For a transport-only override, inject `harnessModels` and supply a pure synchronous predicate. Never call aggregate resolution inside `accepts`.

```ts
import type { Context } from '@catyugu/mini-harness/cordis';
import type { LlmAdapter } from '@catyugu/mini-harness/llm';

export function registerTransport(
  ctx: Context,
  adapter: LlmAdapter & {
    accepts(model: import('@catyugu/mini-harness/llm').ModelChoice): boolean;
  },
) {
  ctx.harnessModels.registerOverride(adapter);
}
```

Nearest scope wins, then highest priority. Equal winners make resolution unavailable. A `ModelBinding` fixes capabilities and transport for both `countInputTokens` and streaming. Withdrawal prevents selection and cancels dependent work. Disposing the provider drains discovery and iterator cleanup. Adapters must respect the request signal.

## Native protocol

Use `validateNativeMessage` for a message and `validateRequestSnapshot` or `RequestMessages` for an entire request. Each tool call ID must be unique and have one matching result. Do not mutate received content. Emit text, reasoning and calls, then a `done` event with the complete message, signatures and opaque continuation data. Separate uncached input, cache reads, cache writes and output when reporting known usage.

The request executor calls `onRequest` before streaming. A recorder sees each settled attempt, including failures and cancellation. Unchanged retries use the same version. Recovery opens a new version. Cancellation before invocation produces no attempt. Classify transient, permanent, context and image failures distinctly. Each version, direct stream and count validates identity and explicit `thinkingLevels`. Declaring a level does not prove remote support.

The `model-runtime` entry supplies selection alone. See [Models](../models/README.md) and [Add a provider](../../../docs/cookbook/adding-a-model-provider.md).
