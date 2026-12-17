# React views

English | [中文](react.zh.md)

Cordis owns services and resources. The renderer owns composition, locale, subscriptions and occurrence lifetime. Business views receive data, selector hooks and actions, never a Context, service, configuration form or shared store through props, closures or proxies.

## Registration

Register directly with `miniSlots.register({ name, inject, locale, store, children }, View)`. For another owner's declaration, use `miniSlots.inject(name, effect)`. Keep owner data, child rendering, Factory rendering, store and business injection separate. Use `hooks` for passive sources and `keyedHooks` for addressed ones. Supply an explicit Session or Entry ID. Localize with `t`, `text` and `formatError`.

Use named components, automatic JSX and Hooks from `react`. Only the renderer owns `createRoot` and generic `useSyncExternalStore` subscriptions. Compose children through `renderSlot`, not cross-plugin business components or `ReactNode` props. Do not mount another root, portal or subscription adapter or move React-managed nodes between containers. Use native popovers and dialogs.

## State and effects

- Keep rendering, injection and model construction pure. Call Hooks unconditionally. Read the smallest stable snapshot with an injected selector. A callback performs a command; an effect does not watch a flag to issue it. Validate remote data at the endpoint, not with a generic cast.
- `source(address)` is passive. Effects begin after commit. The last subscriber releases work. Use `miniSessions.source(sessionId)` for a scoped session, not `miniSelection.current` from another view. A domain command may outlive its initiating view.
- Keep drafts and disclosure local. Never duplicate accepted shared state. A language change or unrelated configuration edit must not change a stable key or reset a draft. Effects attach and clean up local controls. Use the signal matching the actual lifetime.

Preserve unchanged history prefixes and coalesce streaming publication without losing ordered deltas. Do not rebuild history per token or store render counters as domain state. Memoization may save measured work, not determine correctness. See [UI Slots](../../packages/client/ui-slots/README.md), [Settings](../../packages/settings/README.md) and [UI design](ui-design.md).
