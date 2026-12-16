# Native plugin composition contracts

English | [中文](plugin-composition.zh.md)

These rules apply to built-in and external plugins in both graphs. See [Cordis](../cordis.md) for framework semantics and [architecture](../architecture.md) for boundaries.

## Services and behavior

Declare `inject` and `provide`. Use `ctx.get()` for optional or runtime-selected capabilities. Reject missing required providers at admission. Never poll, use `Context.root` from a feature, borrow another session's selection or fall back silently to a parent. Contract, provider and consumer are roles, not three mandatory packages. Delete forwarding-only services.

| Intent                                                      | Mechanism                                                                          |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Operate, replace or contribute                              | Domain method, isolated service or owner registration                              |
| Notify without awaiting promises                            | `ctx.emit()`                                                                       |
| Await independent participants and aggregate errors         | `ctx.parallel()`                                                                   |
| Await ordered participants or select a synchronous decision | `ctx.serial()` or `ctx.bail()`; stop on values other than false, null or undefined |
| Wrap behavior                                               | `ctx.waterfall()`; call the continuation at most once                              |
| Transform values or preserve facts                          | Explicit domain transform or durable record                                        |

## Contributions and scope

The domain owns identity, order, selection, conflicts, errors and cancellation. A slot has one declaration owner and explicit child outlets. Pass data and commands, not business components or `ReactNode`. Revocation stops new mounts and disposes existing occurrences. Do not wrap registrations that already bind the caller. A cross-Fiber contribution ends with either participant. Name the contributor explicitly when tracing identifies only the target.

Application, workspace, session, Run and view have distinct lifetimes. The domain defines ancestry. Inheritance is not contribution selection. Scope routing is not authorization. Use [scoped providers](../scoped-providers.md), not a universal registry.

## Resource ownership

Give each mutable state, listener, timer, process and pending operation one owner. Expose read-only snapshots. Use `ctx.fiber.run(work, requestSignal)` for work that disposal must drain. Seal admission, cancel, wait for settlement, then release dependencies. Concurrent cleanup joins existing work. Failed setup releases resources before partial state can escape.

Domain deletion drains the selected resources, not the entire plugin. Keep deletion participation active until they settle. Browser disconnection does not cancel independently owned server work. Durable effects survive plugin unload.

## Transactions and protocols

The transaction owner defines admission, preconditions, concurrency, required participants, commit, publication and recovery. Await required updates. Optional observers cannot enforce security or invariants. Publish facts after commit; isolate listener failures when others must run. Events are not durable records and projections are not authorities.

Libraries own neutral mechanisms; features own semantics. Host never imports browser implementations. Share validated endpoint and configuration schemas, not unchecked DTOs. Host reads accepted Fiber configuration; the browser uses the Entry mirror. A model integration may own a collection with independent connection lifetimes, not synthetic Entries. Feature dictionaries stay namespaced; keep metadata as `LocalizedText` until rendering.

Verify real replacement, cancellation, cleanup and observable behavior at the owning layer. Do not repeat framework guarantees in every plugin. Delete superseded callers, contracts, tests and documentation together.
