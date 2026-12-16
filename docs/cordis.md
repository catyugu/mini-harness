# Cordis in mini-harness

English | [中文](cordis.zh.md)

Node and the browser use the same framework but separate graphs. Import Core from `@catyugu/mini-harness/cordis` and Loader from `@catyugu/mini-harness/cordis-loader`. A Context resolves services and events; a Fiber owns one activation.

## Activation

Declare required services in `inject` and provided ones in `provide`. A missing dependency leaves the consumer waiting. In `apply(ctx, config)`, publish with `ctx.provide`, use `ctx.get` for genuinely optional lookups and augment the public Cordis module for typing. Use `ctx.on` for activation-owned events. The event owner specifies scope and dispatch, not a global bus.

Tools, Prompt, Models and Transport already own registrations. Do not wrap their disposers twice. Use `ctx.effect` for unowned resources. Observe `ctx.fiber.signal` and track asynchronous work with `ctx.fiber.run(work, requestSignal)`. Teardown aborts and drains work before releasing effects; dependencies remain available during disposal.

## Changes

The Loader serializes Entry Tree updates. Group activations own their children. Native `Config` validates effective values; Entries retain raw and effective configuration. An `internal/update` handler can accept or reject changes. Unhandled updates restart that activation. Include persists accepted layers; [scopes](scoped-providers.md) bind domain identities. Follow [composition](subsystems/composition.md) or [build a plugin](cookbook/creating-a-plugin.md).
