# Tools

English | [中文](README.zh.md)

`@catyugu/mini-harness/tools` owns scoped registration, selection and the tool contract. Inject `harnessTools` and call `ToolPort.register` from the calling plugin, as in [Add a tool](../../../docs/cookbook/adding-a-tool.md). Use a `ToolFactory` if the implementation depends on the caller’s resource ID. Never infer a session from the UI.

## Selection and disposal

A registration belongs to the caller’s service, scope and Fiber. Passing a provider Fiber also binds execution and removal to that activation. Ending either activation withdraws it. Removing a scoped override restores the inherited definition; a stale selection cannot invoke its replacement.

The synchronous disposer returned by `register` may run inside the tool itself. It removes the definition and requests cancellation, including background calls. Dispose the provider Fiber to wait for outstanding work before releasing resources. Give independently disposable resources their own provider Fiber.

Replace `list({ resourceId: id })` with `list(id)`. Always pass the ID for session calls. The ID identifies a resource; it neither switches services nor grants access. The caller’s Cordis `Context` determines the registry, visible contributions, factory dependencies and `harnessToolPolicy`. An invisible factory yields to the next layer. A policy denial never does. Discovery and execution both require a policy that admits the tool.

Use `list()` only for standalone static tools. It neither instantiates factories nor checks resource policy. `access: 'normal'` requires Normal mode; `access: 'always'` permits both modes. Recheck `context.assertAllowed()` after asynchronous preparation and before a new side effect.

## Invocation

During a Run, use the Run context supplied by `runs/setup`. To cross environments, inject `harnessProfileScopes`, wait for the target session to be ready and read the service there. Do not pass a scope to the root tool service. Import `runTool` from `@catyugu/mini-harness/tool-invocation`. It validates the arguments and settles on the provider Fiber.

```ts
const target = await ctx.harnessProfileScopes.resolve(`session:${id}`, signal);
const tool = target
  .get('harnessTools')
  ?.list(id)
  .find(({ name }) => name === 'documentation');
if (tool) await runTool(tool, callId, { path: 'modules/tools' }, { signal });
```

`executeToolCalls` binds each call to its selection. `ToolScheduler` drains started jobs before returning. Concurrent-safe jobs run in bounded groups; serial jobs form barriers. Only serial tools may use `context.waitFor` to wait for another task on behalf of the enclosing Run. A skipped job cannot acknowledge tool-owned events. A tool declaring the `background` tag allows independent scheduling; Background owns admission and result projection.

Pass `context.signal` through I/O and use `context.update` for progress. Consumers buffer output from `context.write`. Put the model result in `content`, presentation facts in `details` and durable data in the owning plugin. End with `finished`, `error`, `skipped`, `denied` or `cancelled`. Conversation handles model delivery, including failures.
