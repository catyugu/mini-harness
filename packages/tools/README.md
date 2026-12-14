# Tools

Tools owns scoped registration, resolution, validation and execution of tool definitions. Inject `harnessTools` and use [`@catyugu/mini-harness/tools`](src/index.ts) to register typed tools or resource-specific factories.

## Invocation

[`@catyugu/mini-harness/tools/execution`](src/execution.ts) exposes `runTool`, which validates the arguments and returns a Promise for the result.

```ts
const tool = ctx.harnessTools.list({ resourceId: sessionId }).find(({ name }) => name === 'inspect');
if (tool) await runTool(tool, callId, { path: 'README.md' }, { signal });
```

Tool execution uses the providing Cordis Fiber. Registration uses the caller’s service and scope and binds removal automatically to its Fiber. An explicitly delegated Fiber binds execution and removal to that activation as well; either activation ending withdraws the contribution. The synchronous unregister function removes the definition and requests cancellation of accepted calls, including independently scheduled calls. It can be called from the tool itself. Fiber disposal waits for execution to settle before releasing its effects. Put resources that require independent disposal in a dedicated provider Fiber, with the registration owned by that Fiber. Removing a scoped override restores inherited selection. A definition selected before a replacement cannot invoke the replacement. Tools checks the selected policy at discovery and invocation. Every tool declares `access: 'normal'` or `access: 'always'` (both modes). Resource-bound selections require an active policy; standalone selections do not. After asynchronous preparation, a provider must call `context.assertAllowed()` before starting a new side effect.

`ToolContext` provides the call ID, cancellation signal, progress updates and an output writer. An execution environment can also supply a whole-task wait function or a background report function. A tool that supports independent execution declares the `background` tag. [Background](../background/README.md) owns independent admission and result projection.

An executor delivers tool results and does not build the model request or transform conversation messages. Conversation owns the system prompt, tool schemas and message projection, with scoped hooks for request preparation and projection.

`executeToolCalls` binds each call to its selected tool and owns invocation and settlement. The `ToolExecutor` schedules the resulting jobs and drains started work before returning. A job can run its bound invocation or deliver a synthetic result, which cannot acknowledge tool-owned events. The default executor runs concurrency-safe jobs in bounded groups, with serial jobs acting as barriers. Tool failures and skipped calls close the model protocol through tool results. The `toolFailure` helper is exported from the root Tools contract so model projections need not load the executor.

Tool results supply public presentation metadata directly in `details`. Tool-specific business results belong in `content`; durable plugin state belongs to its owning plugin. The execution layer transports `ToolContext.write(text, channel)` for both foreground and background work; consumers own the output buffers.

Tool executions return content blocks and an explicit terminal `state`: `finished`, `error`, `skipped`, `denied`, or `cancelled`.
