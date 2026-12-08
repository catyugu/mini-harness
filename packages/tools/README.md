# Tools

Tools owns scoped registration, resolution, validation and execution of tool definitions. Inject `harnessTools` and use [`mini-harness/tools`](src/api.ts) to register typed tools or resource-specific factories.

## Invocation

[`mini-harness/tools/execution`](src/execution.ts) exposes `runTool`, which validates the arguments and returns a Promise for the result.

```ts
const tool = ctx.harnessTools.list({ resourceId: sessionId }).find(({ name }) => name === 'inspect');
if (tool) await runTool(tool, callId, { path: 'README.md' }, { signal });
```

Tool execution uses the providing Cordis Fiber. Registration uses the caller’s service and scope and binds removal automatically to its Fiber. An explicit provider Context binds execution and removal to that provider as well; either activation ending withdraws the contribution. The synchronous unregister function removes the definition and requests cancellation of accepted calls, including independently scheduled calls. It can be called from the tool itself. Fiber disposal waits for execution to settle before releasing its effects. Put resources that require independent disposal in a dedicated provider Fiber, with the registration owned by that Fiber. Removing a scoped override restores inherited selection. A definition selected before a replacement cannot invoke the replacement. Tools checks the selected policy at discovery and invocation. Every tool declares `access: 'normal'` or `access: 'always'` (both modes). Resource-bound selections require an active policy; standalone selections do not. After asynchronous preparation, a provider must call `context.denial()` before starting a new side effect and return its denial result if present.

`ToolContext` provides the call ID, cancellation signal, progress updates and an output writer. An execution environment can also supply a whole-task wait function or a background report function. A tool that supports independent execution declares the `background` tag. [Background](../background/README.md) owns independent admission and result projection.

An executor presents the system prompt and tool schemas once per turn. It does not transform conversation messages; a plugin can contribute message projection through the scoped Agent hook.

`ToolExecution` supplies cancellation, admission and result delivery. The default executor runs concurrency-safe calls in bounded groups, with serial calls acting as barriers. It drains started calls before returning. Tool failures and skipped calls close the model protocol through tool results.

Tool results may select presentation metadata using `detailKeys` from their `details`. The execution layer transports `ToolContext.write(text, channel)` for both foreground and background work; consumers own the output buffers.

Tool definitions return `ToolResultInput` with content blocks and an explicit terminal `state`: `finished`, `error`, `skipped`, `denied`, or `cancelled`.

The invocation boundary supplies a fixed `ToolResult` with empty detail collections when no details are provided. Progress follows the same distinction: `ToolUpdateInput` is submitted by the provider and `ToolUpdate` is delivered to observers.
