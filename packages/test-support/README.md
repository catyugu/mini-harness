# Plugin test support

English | [中文](README.zh.md)

Use `withTestContext` from `@catyugu/mini-harness/test-support` to run selected Cordis plugins in a new offline root. Set up configured plugins using `ctx.plugin` in the callback. Its result or error is returned after the root and its children are disposed. No Home, model, network or permission policy is created.

For an existing caller, pass the result of its registry’s `list(resourceId)` to `selectTool`, then invoke the binding with `runTool` from `@catyugu/mini-harness/tool-invocation`. The helper never disposes a caller you supply. Use the normal Cordis `isolate` method for service overrides. See the [greeting service test](../../examples/greeting-service/test.ts).
