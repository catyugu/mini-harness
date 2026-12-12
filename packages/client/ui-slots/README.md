# UI Slots

SlotCore owns the declaration and contribution ledger, cell selection and revocation without importing Cordis or React at runtime. The renderer service attaches registrations to their calling Fiber, owns bindings and mounts the React root. The root renders after the initial loader composition settles, so users cannot interact with a partially activated application. An outlet owner declares the outlet during activation. React mounts selected views and preserves component identity across ordinary updates.

```tsx
import type { Context } from 'mini-harness/cordis';

export const inject = ['miniSlots'];

export function apply(ctx: Context) {
  ctx.miniSlots.register(
    'app.root',
    function ExampleLayout() {
      return <main>Example layout</main>;
    },
    { priority: -1 },
  );
}
```

Use TypeScript module augmentation of `SlotMap` to define a seat's kind and owner props. Registered views receive `renderSlot(name, owner, options)` for declared children and `renderFactorySlot(name, owner, options)` for reusable components. The renderer derives these props through `SlotComponentPropsOf<N>` or `FactoryComponentPropsOf<N>`. Pure composition views can register directly.

A `single` outlet has one cell. A `list` outlet requires stable registration IDs and renders its selected cells in order. Use `{ only: id }` to render one list entry. A `keyed` outlet requires a business key (including an empty string where meaningful). Pass an ordered list of candidates in `entryKey` for exact and wildcard lookup. The renderer selects the first registered candidate. A `chain` entry declares a pure `select(owner)`: the first non-null result in ascending priority order elects its component and supplies `matched`; all declines render the owner's fallback. Use `renderSlotChain` for this kind. The composer uses the overlay option to retain its original editor while a replacement is shown. A `hoc` entry declares an ID and optional dispatch key; the exact key replaces the wildcard of the same ID, and layers nest in ascending order around the owner's children. The optional fallback of ordinary slots covers a missing or failed view.

A registration declares the child outlets it owns in its `children` table, such as `{ 'settings.section': { kind: 'list' } }`. The renderer binds the render shares to the selected registration, rather than authorizing a call by its React position. An undeclared child or a call through a withdrawn registration's render share fails immediately. Withdrawing the registration withdraws its declarations. The root and slots owned directly by a service can use `miniSlots.declare(name, kind)`. Child views inherit their ancestor's lifetime, and callers can supply a narrower signal.

The caller's Fiber owns each registration. A contribution can arrive before its outlet. Withdrawing a declaration revokes selected instances. The per-name observable stays stable across redeclaration, so consumers observe empty and restored snapshots without reacquiring it. The lower numeric priority wins within each cell and an equal priority conflicts. Removing a winner restores the next eligible alternative. The effective snapshot is stable between selection changes and supplies metadata to the owning surface.

A view receives a signal that aborts as soon as its selected instance is withdrawn, its ancestor is revoked, or React unmounts it. Revocation and mounted lifetime remain distinct: replacing a parent immediately revokes descendants even before React finishes unmounting. Registration validates conflicts synchronously. A render error is reported through the browser error event and isolated to the affected view.

An outlet can declare a `metadata` type in `SlotMap`. List registrations can also provide a localized `label`. The outlet exposes these fields and the registering Loader Entry on its selected views. The consuming feature interprets them.

See [UI Layout](../ui-layout/README.md) for application outlets and the [registry tests](../ui-renderer/tests/registry.test.ts) for selection and revocation.

## Component factories

Declare reusable components in `SlotFactoryMap` with their input props and named local component props. Register the definition once using `miniSlots.registerFactory(name, View)` and render it through injected `renderFactorySlot(name, owner, { slots })`. The factory reads a local choice with `useFactorySlot(name, Default)`. Local choices belong to the occurrence, not the global ledger. The renderer supervises a caller-selected component independently, restores that local slot's default component on failure, and preserves its component identity across unchanged choices. Choose each local component at the factory root and pass it to ordinary descendant components, including recursive tree levels. Do not recursively render the same Factory to implement its internal component tree. Component identity is memoized at the occurrence, not in a global cache. Feature views never import the renderer's supervision implementation. Each occurrence inherits its parent's lifetime; unregistering the definition revokes all its occurrences. Ordinary child Slots still require declarations and authorization. The same SlotCore and renderer implement selection, binding, error isolation and disposal for both. Factories have one definition; a replacement unloads the previous owner before installing the new definition.

## Binding observables and locale

Use `miniSlots.bind(inject, View, namespace)` during plugin setup. After React commits a mounted view, `inject(owner, viewSignal)` supplies business callbacks and `hooks` sources implementing `getSnapshot` / `subscribe`. `owner.signal` belongs to that committed binding: acquire descriptor-dependent resources with this signal. A replacement binding acquires its resources before releasing the previous binding, so the same resource remains shared across ordinary prop changes. Rendered props and injected actions always come from the same committed binding. Suspended or abandoned renders acquire nothing; injection failure, replacement and unmount revoke the corresponding resources.

The second argument, `viewSignal`, remains stable across owner-prop updates and is also the signal passed to the React view and inherited by child outlets. Use it for state whose identity is the entire view, such as a tab's expansion intent or one task's incremental output cursor; the React key or parent signal must represent that identity. Updating an active flag or streamed content retains local UI state. StrictMode cleanup still revokes the old mounted lifetime. A model following a changing selection uses `ResourceProvider.follow` to replace its lease without remounting the view.

The Renderer turns each source into a typed `useName(selector)` hook, owns the underlying subscription and injects the namespace's `t` plus `text(LocalizedText)`. The wrapped component receives no Context or source service. Namespaces augment `LocaleNamespaceMap`, so unavailable translation keys are type errors.

Each subscription compares the selected snapshot with `Object.is`, so updating an unrelated source field does not rerender a consumer whose selected value retains identity. The renderer also caches a selector result for an unchanged source snapshot, including object results. Select an existing stable part of a source rather than allocating a new object to represent an unchanged value. Locale invalidation re-renders text without replacing Slot instances or losing local drafts. The generic Slot component is private to the renderer; Feature views compose children through injected `renderSlot`. Feature code must not create another hook bridge, subscription adapter or root.

The existing [rendering scenarios](../../../test/browser/rendering.spec.ts) verify commit-only acquisition, prop-driven resource replacement without remounting UI state, selected-snapshot updates, inherited child revocation and cleanup, alongside Markdown rendering.

## 渲染器职责

Slot 的拥有者声明 single、list 或 keyed 语义及 props 类型，注册者声明稳定键、优先级和顺序。Renderer 统一处理选择、订阅、错误隔离及生命周期。`miniSlots.bind` 把只读 observable 变为选择器 hook，同时注入功能命名空间的翻译函数和静态双语文本解析器。组件只处理业务 props 和回调。语言切换只更新文本，不替换实例或清空草稿。
