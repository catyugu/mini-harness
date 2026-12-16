# UI Slots

English | [中文](README.zh.md)

Declare a slot at its render site. Contribute a component from its own browser plugin. `miniSlots.inject` runs for each lifetime of the named declaration, immediately if present. Direct `register` requires an existing declaration. The calling Fiber owns the registration.

```tsx
import type { Context } from '@catyugu/mini-harness/cordis';

export const inject = ['miniSlots'];
export function apply(ctx: Context) {
  ctx.miniSlots.inject('sidebar.actions', () =>
    ctx.miniSlots.register(
      {
        name: 'sidebar.actions',
        id: 'example',
        locale: 'common',
        inject: () => ({ open: () => alert('Example') }),
      },
      function Example({ open, t }) {
        return <button onClick={open}>{t('details')}</button>;
      },
    ),
  );
}
```

## Scope and injection

Owners augment `SlotMap` with `kind`, `scope` and owner props. A `root` seat has no resource argument. A `resource` seat requires a `ScopeProvider`. An `optional-resource` seat accepts an absent scope. Child rendering is limited to the declared keys. Removing an owner revokes child declarations and contributions and aborts occurrence signals before notifying consumers.

Use `store` for `useStore(selector)` and `actions`, `hooks` for passive sources, `keyedHooks` for addressed sources and `locale` for typed translations. Select stable snapshot pieces. Keep `inject` pure: do not start a request, acquire a lease or subscribe during render. See [UI Runtime](../ui-runtime/README.md).

## Selection and failure

- A single seat has one cell. A list uses `id` and display `order`. A keyed seat uses `key` and selects with `entryKey`. Lower numeric priority wins; ties conflict. Removal or ordinary view failure reveals the next healthy candidate.
- A chain elects the first non-null `select(owner)` result. A throwing selector declines. A selected component failure is isolated, not a new election. HOC layers nest by order; an exact key shadows the same wildcard ID. A failed layer passes through its inner content.

## Factories

Describe reusable inputs and local props in `SlotFactoryMap`. `registerFactory` installs one definition. `renderFactorySlot` creates an occurrence; choose local components once at its root with `useFactorySlot`. Pass them down recursive rows instead of recursively invoking the Factory. `store: () => model` supplies occurrence-local state. Acquire effects only after commit. Disposing the definition revokes all occurrences.
