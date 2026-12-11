# Native plugin composition contracts

These rules apply to built-in and installed plugins on both server and browser. See [Cordis](../cordis.md) for framework semantics, [architecture](../architecture.md) for system boundaries, and the owning packages for domain contracts.

## Services and behavior

- Declare required services with `inject` and supplied services with `provide`. Let Cordis control activation. Use `ctx.get()` only for optional or runtime-selected capabilities; reject missing required providers at admission. Never poll for injection, import another plugin's private implementation or silently fall back to a parent provider.
- Resolve services from the injected scope. Feature plugins must not read `Context.root`; only the low-level scope implementation establishes application resource routing. Do not cache a mutable `current` service as a substitute for a Session/Entry identity.
- Service contracts expose domain operations and readonly state. Provider, contract and consumer are roles, not a requirement for separate packages or forwarding services. Built-in and external plugins use the same contracts.

| Interaction                                                 | Mechanism                       |
| ----------------------------------------------------------- | ------------------------------- |
| Invoke a domain operation                                   | Service method                  |
| Replace a capability                                        | Service provision and isolation |
| Contribute independent capabilities                         | Domain registration             |
| Notify synchronous listeners                                | `ctx.emit()`                    |
| Await independent participants or isolate listener failures | `ctx.parallel()`                |
| Await ordered participants with short circuit               | `ctx.serial()`                  |
| Select the first synchronous decision                       | `ctx.bail()`                    |
| Wrap or replace behavior                                    | `ctx.waterfall()`               |
| Transform values                                            | Explicit domain transform       |
| Preserve facts across restarts                              | Durable record                  |

- The semantic owner declares typed, namespaced extension points with explicit selection, scope, conflict, error and cancellation semantics where applicable. Do not turn a required transaction into a broadcast or add hooks without a demonstrated need.
- `emit` does not await promises. `parallel` invokes independent listeners and aggregates failures. `serial` and `bail` stop on a value other than `false`, `null` or `undefined`. Waterfall listeners may invoke their continuation at most once. Do not build another event bus or middleware framework.

Capabilities have an explicit owner; these roles do not imply additional packages:

| Role                   | Existing owners                                                                  | Extension contract                                                |
| ---------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Core services          | Sessions, Tasks, Conversation                                                    | Identity, durable facts, admission and lifecycle                  |
| Replaceable capability | LLM, Session persistence, Tools/Tool Executor, Run Strategy, file/process access | Injected service provided by an independent Loader entry          |
| Composition point      | Agent Prompt/instructions/skills, Slots, plugin records                          | Owner registration with identity, ordering and withdrawal         |
| Independent feature    | Approval, Context Management, Subagents, Tool Policy                             | Private resource state and operations; shared lifetime mechanisms |

A service needs either domain ownership or a real replacement/composition boundary. Remove a service whose only purpose is forwarding to another owner. Remote endpoints belong to those same capabilities, not to the page that happens to display them.

## Contributions and scope

- A registration or reusable factory atomically declares the child outlets it owns and may render. Contributions provide data and action callbacks; factory local component positions are the explicit exception to passing business Components across plugin contracts. The contributor owns registration intent; the declaration owns render admission. Withdrawal revokes mounted resources recursively, while foreign intents can be admitted if the host returns.
- Domain registries own contribution identity, selection, ordering and conflicts. Bind ordinary registrations directly to the caller with native effects; do not wrap an already-owned registration in another effect. Use an explicitly owned effect when the resource must settle before registration withdrawal.
- A contribution to another Fiber disappears when either activation ends. Pass the contributor explicitly when caller tracing identifies only the target. Early removal must revoke admission and be safe with ordinary disposal. Do not cache stale bindings or introduce a universal registry.
- Application, workspace, session, run and view lifetimes are distinct. Use Cordis Context and isolation; the domain owner defines resource ancestry. Service inheritance is not contribution selection, and scope routing is not authorization.

## Resource ownership and lifetime

- Every mutable state, listener, timer, process, pending operation and render resource has one authoritative owner and the smallest relevant lifetime. Mutate through that owner's operations. Expose readonly snapshots, not writable internal references.
- Use `ctx.fiber.run(work, requestSignal)` for activation-owned asynchronous work. Seal admission, cancel, await settlement, then release dependencies. A concurrent cleanup joins work already in progress. Failed setup releases acquired resources without publishing partial state. Do not create a second task or lifecycle manager.
- Domain deletion waits for the selected resources, not the full plugin lifecycle. A plugin retains its deletion participation until its own resources settle. Browser disconnection and view replacement do not cancel independently owned server work. Durable records and external effects survive plugin unload.
- Validate external input at the authoritative boundary and rely on internal invariants. Nullable fields and flags express domain semantics. Host plugins read accepted configuration from their Fiber; Client plugins use the Entry-keyed read-only Config mirror. Neither forwards defaults into a second state owner. Caches and projections define their source, invalidation and reconstruction.

## Cross-domain transactions and facts

- The transaction owner defines admission, preconditions, concurrency, required participation, commit, publication and failure or recovery. Core invariants and security checks cannot depend on optional observers or incidental activation order. Use explicit required participants; do not introduce a generic application coordinator or repository layer.
- Commands request operations; facts describe committed occurrences. Complete required state updates synchronously or await them before dependent work proceeds. Publish observations after commit, using synchronous notification by default; isolate errors where listener failures must not prevent other participants or make a committed operation appear uncommitted.
- Runtime events are not durable records. Feature owners interpret their own record payloads and provide presentation; generic record infrastructure does not. Projections are derived views, not business authorities.

## Shared protocols and independent Entries

Libraries contain domain-neutral mechanisms; Features own business semantics. Host code does not import Client implementations. A shared endpoint descriptor owns both wire schemas, and a shared Config schema owns public/editable fields. Consumers derive types from those declarations instead of adding unchecked generic readers or duplicate DTOs.

Independent provider identities belong to independent Loader Entries. A provider's native template is read-only input to that Entry; scoped routing stays in the existing model registry. Client Sessions likewise have stable per-ID models with reference-owned synchronization. UI selection must not own their data or mutation locks.

Locale follows the same composition: a typed namespace belongs to its Feature, static metadata remains `LocalizedText`, and the preferred language is a versioned Home Config field. Keep common mechanics in Renderer and Locale, not in per-Feature forwarding hooks.

### 中文约定

库只拥有通用机制，功能包拥有业务语义，Host 不导入 Client。共享 endpoint 同时声明可验证的输入输出，Config schema 同时声明校验及公开、可编辑字段。独立提供方是独立 Loader 条目；独立会话是按 ID 持有的模型。选择状态不拥有业务数据。字典命名空间属于功能，静态双语元数据由 Renderer 实时解析，语言偏好通过统一 Home Config 持久化。

## Verification

Verify actual domain behavior, composition, replacement, cancellation and cleanup at the owning or integration layer. Do not retest native Cordis guarantees in every plugin. Delete superseded contracts, callers, tests and documentation together. Prefer subtraction without weakening required behavior or security.
