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

A view receives a signal that aborts as soon as its selected instance is withdrawn. React handles mount and unmount, including any resources set up by its Effects. Registration validates conflicts synchronously. A render error is reported through the browser error event and isolated to the affected view.

See [UI Layout](../ui-layout/README.md) for application outlets and the [registry tests](tests/registry.test.ts) for selection and revocation.

## Binding observables and locale

Use `miniSlots.bind(inject, View, namespace)` during plugin setup. `inject` supplies business callbacks and `hooks` sources implementing `getSnapshot` / `subscribe`. The Renderer turns each source into a typed `useName(selector)` hook, owns the underlying subscription and injects the namespace's `t` plus `text(LocalizedText)`. The wrapped component receives no Context or source service. Namespaces augment `LocaleNamespaceMap`, so unavailable translation keys are type errors.

Snapshot selectors retain identity when their selected value is unchanged. Locale invalidation re-renders text without replacing Slot instances or losing local drafts. The contribution's signal and React mounted lifetime both delimit view work. The generic Slot component is the only outlet renderer; Feature code must not create another hook bridge, subscription adapter or root.

## 渲染器职责

Slot 的拥有者声明 single、list 或 keyed 语义及 props 类型，注册者声明稳定键、优先级和顺序。Renderer 统一处理选择、订阅、错误隔离及生命周期。`miniSlots.bind` 把只读 observable 变为选择器 hook，同时注入功能命名空间的翻译函数和静态双语文本解析器。组件只处理业务 props 和回调。语言切换只更新文本，不替换实例或清空草稿。
