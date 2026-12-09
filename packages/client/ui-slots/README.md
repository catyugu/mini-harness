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

Use `miniSlots.declare(name, kind)` to obtain the outlet snapshot and render it with `Slot` from `mini-harness/ui-slots/slot`. Use TypeScript module augmentation of `SlotMap` to declare feature outlets. A `single` outlet admits one key; a `list` outlet admits multiple keys.

The caller's Fiber owns both the declaration and each registration. A contribution may arrive before its outlet. Removing the outlet revokes its selected instances and preserves active registrations for a future outlet owner. Removing a registration restores the next eligible alternative. Higher priority wins for a key. Equal priorities for that key conflict. Order sorts selected contributions independently of priority.

A view receives a signal that aborts as soon as its selected instance is withdrawn. React handles mount and unmount, including any resources set up by its Effects. Registration validates conflicts synchronously. A render error is reported through the browser error event and isolated to the affected view.

See [UI Layout](../ui-layout/README.md) for application outlets and the [registry tests](tests/registry.test.ts) for selection and revocation.
