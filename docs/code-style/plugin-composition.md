# Native plugin composition contracts

These rules are mandatory for built-in and installed plugins on both the server and browser. Read [Cordis](../cordis.md) for framework semantics, [architecture](../architecture.md) for ownership and dependency direction, and the owning package or subsystem for concrete domain contracts.

## Services and dependencies

- Distinguish a service contract, its provider and its consumers. These are logical roles, not a requirement to create three packages.
- Plugins MUST declare required services with `inject` and supplied services with `provide`. Cordis controls activation and deactivation. Consumers MUST NOT poll for required dependencies, import another plugin's private implementation, or hide a missing injection with optional chaining, assertions or fallback providers.
- Use `ctx.get()` only for an intentionally optional capability or a runtime-selected composition. A missing required capability at a resource-selection boundary is an explicit admission failure.
- Public contracts MUST expose domain capabilities, not mutable internals or implementation details. Built-in and external providers MUST use the same contract. Do not add forwarding services merely to aggregate existing capabilities.

## Behavior composition

Choose the mechanism according to the interaction, not implementation convenience.

| Interaction                                   | Mechanism                       |
| --------------------------------------------- | ------------------------------- |
| Invoke a definite domain operation            | Service method                  |
| Replace a complete capability                 | Service provision and isolation |
| Contribute independent capabilities           | Domain registration             |
| Notify synchronous observers of a fact        | `ctx.emit()`                    |
| Await independent participants                | `ctx.parallel()`                |
| Await ordered participants with short circuit | `ctx.serial()`                  |
| Select the first synchronous decision         | `ctx.bail()`                    |
| Wrap, intercept or replace behavior           | `ctx.waterfall()`               |
| Transform domain values                       | Explicit domain transform       |
| Preserve facts across restarts                | Durable record                  |

- The semantic owner MUST declare typed, domain-namespaced events. A service method is the default command mechanism. Do not turn a required transaction into a broadcast.
- `emit` does not await promises. `parallel` awaits every participant and aggregates failures; participants MUST NOT rely on execution order. `serial` and `bail` stop on a Cordis bail value: neither `false`, `null` nor `undefined` stops the chain; zero and the empty string do.
- Waterfall listeners wrap a continuation and MUST NOT call it more than once. The domain contract decides whether omitting it is legal. Do not model ordinary value transformations as continuations.
- Each extension point MUST define scope, inputs, outputs, ordering, conflict handling, error propagation, cancellation, and the absence of contributions as applicable. Add hooks only for demonstrated extension needs.
- Use native events and listener enumeration; retain domain dispatch only where it supplies real semantics such as transforming values or binding asynchronous participants to their Fibers. MUST NOT create another general event bus or middleware framework.
- Core invariants and security checks MUST NOT depend on optional listeners or incidental plugin loading order.

## Contributions and resources

Service provision replaces one capability; contribution registration adds independently selectable objects such as tools, model sources, prompt sections, routes and renderers. Their domain registries own identity, selection, ordering and conflict rules. Do not create a universal registry.

- A registration service SHOULD bind ordinary contributions directly to the contributing activation using Cordis caller tracing and native effects. For example, `ctx.harnessTools.register(tool)` is the calling convention for Tools, Prompt and Models.
- Registration MUST have exactly one owner for each lifetime constraint. Do not wrap a registration in a second effect when its contract already owns that effect. Native `ctx.on()` and `ctx.provide()` already own their effects.
- When a contribution is bound to both a contributor and a distinct target, it MUST disappear when either lifetime ends. Distinguish the contributor from the target; pass a Context explicitly when tracing cannot express this relationship. Do not introduce a global caller tracker.
- An early removal operation MUST be safe to combine with ordinary owner disposal. Disallow new work after withdrawal. Do not cache service or contribution references beyond their validity.
- Use plain containers for internal data structures without plugin activation semantics. View-bound subscriptions and temporary resources need their actual view or operation lifetime, not automatically the application Fiber.

## Scope and replacement

- Application, workspace, session, run/task and browser lifetimes are distinct. Use native Context, isolation and Fiber composition; do not reconstruct per-service dependency resolution.
- The domain owning a resource establishes its identity and ancestry. Resource contribution selection is distinct from service inheritance. A missing isolated provider MUST NOT silently fall back to the parent.
- Do not accept new work through a retired binding. A replacement does not retroactively authorize calls selected against an older implementation.
- Scope routing is not authorization. Preserve the actual file access, policy and approval boundaries.

## Resource lifetime

Every listener, registration, timer, process, pending operation and render resource MUST have a single authoritative owner and the smallest relevant lifetime. Use native effects for activation-owned resources and `ctx.fiber.run(work, requestSignal)` for async work that must be cancelled and drained before dependent resources are released. Do not introduce a second generic task or lifecycle manager.

- Application: process-wide services and resources.
- Fiber: activation-owned service provisions, contributions and listeners.
- Workspace/session: resources with those domain identities and persistence rules.
- Run/task: admission, model and tool requests, temporary execution resources.
- View/render: DOM, subscriptions and transient presentation resources.

For asynchronous teardown, seal admission, request cancellation, drain accepted work and necessary settlement, then dispose dependencies and resources. Seal and capture of accepted work MUST be race-free; cancellation is not completion. Dependent services MUST remain usable until required cleanup finishes. Failed initialization must release acquired resources without publishing partial state. Do not report failed cleanup as success.

Browser disconnection or view replacement MUST NOT cancel independently owned server work. Durable facts and completed external effects are not activation-owned registrations and MUST NOT be rolled back merely because a plugin unloads.

## Ownership and domain invariants

Every mutable state and significant invariant MUST have one authority. Its contract specifies valid state, transitions, mutation operations, publication, concurrency, failure, cancellation, persistence and recovery where relevant.

- Other plugins mutate state only through the owner. Expose readonly values, snapshots and domain operations rather than writable internal references.
- Validate external data at the authoritative boundary. Internal operations rely on established contracts; do not duplicate validation or repair state through synchronization between plugins.
- Nullable types, unions and Boolean flags MUST express real domain semantics, not missing injection, partial initialization or confused lifetime.
- A cache or projection is not another authority. Define its source, invalidation and reconstruction rules. Read effective configuration from its owning Fiber; do not maintain a second copy through `internal/update`. A listener that handles an update without restarting may retain the activation; a derived view should refresh from the accepted configuration.
- Do not add generic Entity, Repository, UnitOfWork or StateMachine infrastructure just to enforce these rules.

## Cross-domain operations and facts

A cross-domain transaction MUST have a domain owner responsible for admission, preconditions, concurrency, required participants, commit, publication, failure and recovery. Participants own their respective resources and state. Use explicit required participation contracts, not a generic application coordinator. For durable operations, document the commit point and interruption behavior in the relevant subsystem.

Distinguish commands (requested operations), facts (committed occurrences), policies (decisions), records (durable facts or state), and projections (derived views). Publish facts after commit. Use `emit` for synchronous notifications; use `parallel` when participants must be awaited or when independent observer failures must be isolated. Required domain updates must complete before dependent work proceeds; do not defer them to asynchronous observers. Observer failure MUST NOT make a committed operation appear uncommitted. Runtime events are not durable records; generic record infrastructure MUST NOT interpret feature-specific payloads. Feature plugins own their record production, interpretation and presentation. Projections MUST NOT become business authorities.

## Verification

Test domain invariants, actual composition, replacement, cancellation, failure and cleanup at the owning or integration layer. Reuse framework guarantees instead of testing them independently in every consumer. Remove superseded contracts, their callers, obsolete tests and stale documents together. Prefer subtraction; do not weaken the security boundary or correctness to reduce line count.
