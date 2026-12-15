# LLM

Model contributions and transport overrides are bound automatically to the registering Fiber. Early withdrawal cancels selected requests; asynchronous catalog enumeration is drained with the source provider.

LLM owns the harness message protocol and scoped adapter selection. It translates a native request into a stream through a selected provider adapter. Pi-specific authentication and model discovery belong to [Pi provider](../provider-pi/README.md); conversation persistence belongs to [Sessions](../../session/sessions/README.md).

## Public API and usage

[`@catyugu/mini-harness/llm`](src/index.ts) exports requests, native user/assistant/tool messages, stream events, validation helpers and the `LlmAdapter`, `ModelCatalogPort` and request-scoped `ModelBinding` contracts. The same entry supplies model choices, thinking levels, schemas and image-capability helpers. Application selection contracts belong to [Model selection](../model-selection/README.md).

An adapter implements `stream(request)`; a transport-only override also supplies a synchronous `accepts(model)` predicate. It can supply `countInputTokens(request)` for exact system, tool and message totals, and classify failures as transient, permanent, context overflow or image limit. Report known usage with uncached input, cached reads, cached writes and output as disjoint counts. For a transport-only replacement, inject `harnessModels` and bind its registration to the plugin's activation:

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

When adding both a model and its transport, use [Models' paired registration](../models/README.md#model-contributions) instead. The [provider cookbook](../../../docs/cookbook/adding-a-model-provider.md) shows that path.

## Selection and lifetime

The LLM service publishes `models/catalog-changed` when model or adapter contributions change. Selection searches the caller's scope ancestry. The nearest matching scope wins, followed by the highest priority in that scope. `resolve` returns a binding only when both the model definition and transport are unambiguous.

`accepts` must be a pure predicate on the model choice. It must not re-enter aggregate model or adapter selection, which would recurse. Use provider/model identifiers or the adapter's own source.

Removing a registration prevents future selection. `harnessModels.resolve(choice)` binds capabilities and transport for a logical request. Its `countInputTokens` and `stream(request, emit)` use the same selection. Streaming consumes the adapter iterator and emits events under the registering Fiber. Provider unload aborts the request and waits for iteration and cleanup. Adapters must cooperate with the request signal.

## Native protocol

Model summaries and resolved capabilities publish the same ordered, duplicate-free `thinkingLevels` list. An empty list permits only the provider default. LLM checks identity and explicit levels before opening each request version, including recovery, and on direct binding streams and token counts. A declaration does not guarantee remote support.

A stream yields text or thinking deltas, tool calls and a final `done` event containing the complete assistant message. The final message preserves provider continuation data, text/thinking signatures and tool identities. Treat native messages and their content as read-only values. Consumers leave opaque provider fields to the adapter.

`validateNativeMessage` checks message shape. `validateRequestSnapshot` and `RequestMessages` validate a complete or incrementally built request, including unique tool-call IDs and exactly matched tool results. A partial tool exchange cannot become the next model request.

[`requestModel`](src/request.ts) calls `onRequest` with each validated request snapshot and its tool-call IDs before streaming. The callback can return a recorder that receives metrics for every settled stream invocation of that version, including on failure or cancellation. An unchanged retry uses the same recorder. Recovery opens a new version with its own recorder. Cancellation before a stream invocation produces no attempt metrics.

The `model-runtime` entry supplies selection without installing a provider. The optional Pi integration is one separate entry owned by Pi provider. There is no LLM configuration schema or transcript store.

## Verification

[Extension tests](../../../test/plugins/extensions.test.ts) exercise replacement and scoped adapters; [adapter tests](../provider-pi/tests/adapter.test.ts) verify the default transport. See the [execution reference](../../../docs/subsystems/execution.md) and [package index](../../../docs/packages.md).
