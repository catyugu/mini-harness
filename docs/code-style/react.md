# React views

Cordis owns services and plugin resources. Renderer owns Slot composition, observable subscriptions, locale injection and view lifetime. React business views receive business props, injected selector hooks and command callbacks. Do not pass or capture Context, Service, ConfigForm, RemoteStore or another domain owner in a component.

Register components directly with `miniSlots.register({ name, inject, locale, store, children }, View)`. Use `miniSlots.inject(name, effect)` when contributing to another owner's declaration. Owner/runtime, child render, Factory render, store, and injected business props are separate shares. `hooks` sources become typed `useName(selector)` hooks; `keyedHooks` become keyed selector hooks. Scoped registrations receive the explicit session ID in `inject`, without borrowing another area's current selection. Components receive localized `t`, `text` and `formatError` and invoke injected actions. Keep wire validation in endpoint clients and domain owners.

| Prefer                                               | Avoid                                                                   |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| Injected `useSession(value => value.data?.timeline)` | Direct `useSyncExternalStore` or a service read in a business component |
| One actual schema deriving a remote result type      | `call<T>()`, `read<T>()` or assertions that invent boundary types       |
| Local state for an unfinished draft/disclosure       | An Effect copying accepted shared state into a second owner             |
| An explicit Session or Entry ID                      | A mutable globally selected projection reused by independent views      |
| Stable contribution and resource keys                | Labels, array positions or a new key on every render                    |
| A callback performing a user action                  | A flag watched by an Effect to trigger an owner command                 |
| `t('key')` and `text(metadata)`                      | English text as a translation key or translated text cached in state    |

Use named function components and the automatic JSX runtime. Import Hooks and types from `react`. Renderer alone owns `createRoot` and the generic external-store subscription hook. Business views compose declared child slots through the injected `renderSlot(name, owner, options)` instead of importing the renderer or receiving outlet objects. Only contribution owners read registry snapshots when interpreting metadata. Cross-plugin composition uses declared child outlets rather than business Components or `ReactNode` props. Do not mount another root, use a portal, move React-managed nodes between containers or build a second subscription adapter in a Feature. Native popovers and dialogs stay in their own DOM tree.

Injection and model constructors are pure: they may supply passive sources but must not acquire resources or begin network work. React subscriptions acquire effects only after commit; abandoned renders acquire nothing. Selector subscriptions expose the selected snapshot and preserve its identity when unrelated fields change.

Use the existing resource provider for shared asynchronous data. `source(address)` preserves one passive source per identity, and subscribing acquires its lifetime. Final release aborts the request and resets its snapshot. Scoped views use `miniSessions.source(sessionId)`; the application's selected visit remains owned by `miniSessions.current`. A domain command can retain its own operation after its initiating view leaves.

Keep rendering pure and call Hooks unconditionally. Subscribe to the smallest useful snapshot part. A stable key defines an editing or resource lifetime; it must not change for a language update or an unrelated configuration change. Effects attach and release view-local imperative controls, not shared network connections or business tasks. Use component lifetime signals for view work and domain lifetime signals for independently owned work.

Conversation assembly retains unchanged prefixes and updates affected nodes/groups; record owners declare grouping participation alongside rendering. Coalesce streaming publication without dropping the ordered session deltas. Do not rebuild the complete history on each token. MarkdownText is an ordinary content component; callers supply text, streaming state and localized labels.

A re-render counter is not domain state. Keep real protocol sequence numbers and concurrency versions only at their owner. Memoization may avoid measured work or retain a required identity, but correctness must not depend on its cache. Use standard controls, CSS and nearby domain styling; see [UI design](ui-design.md).

## React 视图规范

Cordis 管理服务与插件资源，Renderer 管理插槽、快照订阅、本地化和视图生命周期。业务组件只接收业务 props、注入的选择器 hook 和操作回调。不得通过 props、组件闭包、通用代理或反射把 Context、服务、配置表单或共享 store 传入组件。

入口直接用 `miniSlots.register({ name, inject, locale, store, children }, View)` 注册，依赖外部声明时使用 `miniSlots.inject`。只读 observable 放入 `hooks`，按地址选择的源放入 `keyedHooks`，操作以回调传入；注入函数保持纯粹，由提交后的订阅获取资源。组件使用 `useSession(selector)`、`useConfig(selector)` 等 hook 读取所需片段，用 `t` 翻译功能字典，用 `text` 解析静态双语元数据。组件不直接订阅 store、不拼业务请求、不复制已经接受的共享状态。

局部草稿和展开状态属于组件；历史、分支、运行、队列和操作锁属于对应 Session Model；配置属于 Profile。语言改变和无关配置更新不得重置草稿或改变组件身份。仅 Renderer 内部可以使用通用的外部 store 订阅机制。

See [UI Slots](../../packages/client/ui-slots/README.md), [Settings](../../packages/settings/README.md) and [plugin SDK](../plugins.md).
