# Tools

Tools owns scoped registration, resolution, validation and execution of tool definitions. Inject `harnessTools` and use [`mini-harness/tools`](src/api.ts) to register typed tools or resource-specific factories.

## Invocation

[`mini-harness/tools/execution`](src/execution.ts) exposes `runTool`, which validates the arguments and returns a Promise for the result.

```ts
const tool = ctx.harnessTools.list({ resourceId: sessionId }).find(({ name }) => name === 'inspect');
if (tool) await runTool(tool, callId, { path: 'README.md' }, { signal });
```

Tool execution uses the providing Cordis Fiber. Registration uses the caller’s service and scope, with an optional explicit provider Context for contributions to another scope. The synchronous unregister function removes the definition and requests cancellation of accepted calls, including independently scheduled calls. It can be called from the tool itself. Fiber disposal waits for execution to settle before releasing its effects. Put resources that require independent disposal in a dedicated provider Fiber, with the registration owned by that Fiber. Removing a scoped override restores inherited selection. A definition selected before a replacement cannot invoke the replacement.

`ToolContext` provides the call ID, cancellation signal, progress updates, an output writer and a shared `executionScope`. Its object identity is stable across a Run's tool calls and independent work started by those calls. The optional `runId` identifies the originating Run; it does not govern cancellation or settlement. Standalone invocations receive their own scope. An execution environment can also supply a whole-task wait function or a background report function. A tool that supports independent execution declares `background: true`. [Background](../background/README.md) owns independent admission and result projection.

An executor presents the system prompt and tool schemas once per turn. It does not transform conversation messages; a plugin can contribute message projection through the scoped Agent hook.

The default executor runs concurrency-safe calls in bounded groups, with serial calls acting as barriers. It drains started calls before returning. Tool failures and skipped calls close the model protocol through tool results.

Tool results may select presentation metadata using `detailKeys` from their `details`. The execution layer transports `ToolContext.write(text, channel)` for both foreground and background work; consumers own the output buffers. A tool may report an explicit progress state with `update({ state: 'awaiting-user' })` or `update({ state: 'running' })`.

Tool executions return content blocks and an explicit terminal `state`: `finished`, `error`, `skipped`, `denied`, or `cancelled`.

## Presentation

Tools owns execution display records and their renderer. Runs publishes active records and commits source-backed display descriptors alongside native tool results. The tool output content is not stored a second time; metadata contains the tool name, arguments, state, elapsed time and selected details. The generic Record protocol carries live output channels and replaces the active record on settlement.

Browser plugins inject `miniToolViews` and import the contract from [`mini-harness/tools/view`](src/browser/api.ts). Register a view by tool name and placement (`body`, `summary`, `status`, `action`, `input` or `diagnostics`), with optional priority. Views receive a lifetime signal and a `ToolView`, including `streams` and the details selected by `detailKeys`. Background uses the same view registry. Tools contributes the execution record renderer to Conversation's generic record registry.

Server plugins can use [`mini-harness/tools/projection`](src/projection.ts) and `tools/projection` to transform a tool result's displayed content in its conversation scope, without modifying model input or durable output.
