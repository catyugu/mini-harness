# Cordis in mini-harness

The [vendored implementation](../vendor/cordis/README.md) is shared by Node and the browser and exposes Core as `@catyugu/mini-harness/cordis` and Loader as `@catyugu/mini-harness/cordis-loader`. Consult the owning modules for their contracts.

## Native framework mechanisms

The [plugin composition contracts](code-style/plugin-composition.md) govern which mechanisms a plugin uses. The sections below describe their runtime semantics.

A Context is the service and event lookup environment. A Fiber owns an activation of a plugin. Declare required services with `inject`, provided services with `provide`, and supply `apply(ctx, config)`. Missing dependencies leave the consumer waiting. Use `ctx.provide(name, value)` to supply a service; `ctx.get(name)` is appropriate for intentional optional dependencies. Type service contracts by augmenting the public Cordis module.

An effect owns resources and their disposers. Registration services that bind their own effects (such as Tools, Prompt, Models and Transport registrations) are called directly; use `ctx.effect()` only for resources not already owned by a registration contract. Event listeners registered by `ctx.on` are activation-owned. Events are dispatched in registration order unless explicitly prepended; the event owner selects scope and dispatch semantics. Do not invent an application-wide plugin event bus.

## Local runtime contracts

Each activation has a cancellation signal (`ctx.fiber.signal`). Use `ctx.fiber.run(work, requestSignal)` for asynchronous work whose completion must be drained during disposal. Teardown aborts and drains tracked work, then releases effects. Injected services stay available while their dependents dispose.

The Entry Tree serializes changes to named entries and their groups. Groups own child activations through their Cordis Fiber. A composition-owning plugin registers its child composer with the Entry Tree for the lifetime of its activation; the composer reconciles children in the same transaction. Native Config schemas validate effective configuration; the Entry holds raw and effective values. Loaded Fibers receive `internal/update` and a listener can handle or reject the candidate. Without a listener handling the update, Cordis restarts the activation. Nested fibers read their owning Entry's configuration but retain their own lifetime.

For differences from upstream, see the [vendored source and local changes](../vendor/cordis/README.md) and [framework tests](../test/framework/cordis.test.ts).

## Product-specific mechanisms

The application’s [Profile plugin](../packages/app/profile/src/index.ts) resolves Profile layers and persists accepted configuration. The server Loader owns the Entry Tree. The application chooses runtime placement before calling the Loader. Profile Scopes binds configured resource identities to Loader groups, and Web Server publishes browser assets. Runtime scope keys and persistent Profile addresses are distinct. See [scoped providers](scoped-providers.md). Feature services own their state. The browser has its own Context and Fibers and connects to the server over HTTP.

Read [composition](subsystems/composition.md) for the full application flow and [create a plugin](cookbook/creating-a-plugin.md) for an end-to-end example.
