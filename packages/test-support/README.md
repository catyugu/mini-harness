# Plugin test support

English | [中文](README.zh.md)

Use `withTestContext` from `@catyugu/mini-harness/test-support` to run selected Cordis plugins in a new offline root. Set up configured plugins using `ctx.plugin` in the callback. Its result or error is returned after the root and its children are disposed. No Home, model, network or permission policy is created.

For an existing caller, pass the result of its registry’s `list(resourceId)` to `selectTool`, then invoke the binding with `runTool` from `@catyugu/mini-harness/tool-invocation`. In an isolated fixture, mount the real registry and provide its resource policy explicitly (omit the ID only for standalone static tools). Use Cordis `isolate` for service overrides. Selection never disposes a caller you supply. Direct invocation uses schema validation, the live binding, policy and cancellation, not model scheduling or Session logging. See the [greeting service test](../../examples/greeting-service/test.ts).
