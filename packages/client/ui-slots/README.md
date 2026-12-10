# UI Slots

UI Slots owns the Web application's React root and the selection and ordering of contributions. The root renders after the initial loader composition settles, so users cannot interact with a partially activated application. An outlet owner declares the outlet during activation. React mounts selected views and preserves component identity across ordinary updates.

```tsx
import type { Context } from 'mini-harness/cordis';

export const inject = ['miniSlots'];

export function apply(ctx: Context) {
  ctx.miniSlots.register(
    'app.root',
    function ExampleLayout() {
      return <main>Example layout</main>;
    },
    { key: 'layout', priority: 1 },
  );
}
```

Use `miniSlots.declare(name, kind)` to obtain the outlet snapshot and render it with `Slot` from `mini-harness/ui-slots/slot`. Use TypeScript module augmentation of `SlotMap` to declare feature outlets. A `single` outlet selects one key, a `list` outlet renders its ordered keys, and a `keyed` outlet selects the requested business key. The declaration owns kind and owner-prop types.

The caller's Fiber owns both the declaration and each registration. A contribution may arrive before its outlet. Removing the outlet revokes its selected instances and preserves active registrations for a future outlet owner. Removing a registration restores the next eligible alternative. Higher priority wins for a key. Equal priorities for that key conflict. Order sorts selected contributions independently of priority.

A contribution declares the outlets it renders in `register(..., { children: [...] })`. Bound views used by a page or tab can declare the same children in the fourth argument to `bind`. Dynamic composition owners can supply a getter over their owned declaration list. Rendering an undeclared child outlet fails inside that view's error boundary. Child views inherit their ancestor's lifetime automatically; callers can also supply a narrower signal.

A view receives a signal that aborts as soon as its selected instance is withdrawn, its ancestor is revoked, or React unmounts it. Revocation and mounted lifetime remain distinct: replacing a parent immediately revokes descendants even before React finishes unmounting. Registration validates conflicts synchronously. A render error is reported through the browser error event and isolated to the affected view.

An outlet can declare a `metadata` type in `SlotMap`. Its contributions supply that metadata in registration options and the outlet exposes it with the selected view. The outlet owner interprets this data; the registry does not understand feature-specific grouping or presentation rules.

See [UI Layout](../ui-layout/README.md) for application outlets and the [registry tests](tests/registry.test.ts) for selection and revocation.

## Binding observables and locale

Use `miniSlots.bind(inject, View, namespace)` during plugin setup. After React commits a mounted view, `inject` supplies business callbacks and `hooks` sources implementing `getSnapshot` / `subscribe`. It receives the mounted lifetime signal for acquiring resources from their owning provider. Suspended or abandoned renders acquire nothing; injection failure and StrictMode cleanup revoke any acquired resources. Ordinary owner-prop updates reuse the lifetime while updating injected actions.

The React key or supplied parent signal must change when a view's resource identity changes. A tab uses workspace plus its canonical resource key; a dialog uses its own opening identity. Updating an active flag or streamed content keeps that identity and lifetime. A model following a changing selection uses `ResourceProvider.follow` to replace its lease without remounting the view.

The Renderer turns each source into a typed `useName(selector)` hook, owns the underlying subscription and injects the namespace's `t` plus `text(LocalizedText)`. The wrapped component receives no Context or source service. Namespaces augment `LocaleNamespaceMap`, so unavailable translation keys are type errors.

Each subscription compares the selected snapshot with `Object.is`, so updating an unrelated source field does not rerender a consumer whose selected value retains identity. The renderer also caches a selector result for an unchanged source snapshot, including object results. Select an existing stable part of a source rather than allocating a new object to represent an unchanged value. Locale invalidation re-renders text without replacing Slot instances or losing local drafts. The generic Slot component is the only outlet renderer; Feature code must not create another hook bridge, subscription adapter or root.

The existing [rendering scenarios](../../../test/browser/rendering.spec.ts) verify commit-only acquisition, selected-snapshot updates, inherited child revocation and cleanup, alongside Markdown rendering.

## 渲染器职责

Slot 的拥有者声明 single、list 或 keyed 语义及 props 类型，注册者声明稳定键、优先级和顺序。Renderer 统一处理选择、订阅、错误隔离及生命周期。`miniSlots.bind` 把只读 observable 变为选择器 hook，同时注入功能命名空间的翻译函数和静态双语文本解析器。组件只处理业务 props 和回调。语言切换只更新文本，不替换实例或清空草稿。
