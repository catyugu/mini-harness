# UI Slots

SlotCore owns declarations, registrations, cell selection and revocation without a runtime dependency on Cordis or React. The renderer attaches registrations to the calling Fiber and supplies React composition, observable selectors, locale and occurrence lifetimes. The application root mounts after the initial Cordis composition settles.

Register the component directly, with options first. `miniSlots.inject(name, effect)` installs an effect for each lifetime of the named declaration. It runs synchronously when the declaration already exists; withdrawing that declaration disposes the effect, and redeclaring it installs a fresh effect. The calling plugin owns both pending and installed effects.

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

A direct `register` call requires an existing declaration. Each declaration has one owner. Removing an owner recursively removes its child declarations and every contribution in that subtree. A waiting declaration effect may register again under a new owner; withdrawn contributions are never retained as an undeclared backlog.

## Contracts and shares

Owners augment `SlotMap` with `kind`, `scope` and optional owner `props`. Child declarations repeat the kind and scope at the registration that owns their render sites. The registration component composes five independent shares:

| Share              | Contract                                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime and owner  | `SlotComponentPropsOf` supplies declared owner data, the occurrence `signal`, and `scopeId` for scoped seats.                                                                         |
| Child rendering    | `PropsRenderSlots<Keys>` authorizes exactly the registration's declared children. `renderSlotChain` dispatches chain seats. `ScopeProvider` establishes or inherits a resource scope. |
| Factory rendering  | `PropsRenderFactorySlots` renders reusable definitions. The supplier's registration owns this capability.                                                                             |
| Store              | `store: model` supplies `useStore(selector)` and the same model's `actions`. The model remains the sole state owner.                                                                  |
| Business injection | `inject` supplies callbacks, values, `hooks` and `keyedHooks`; `InjectFace` derives the component face. `locale` supplies typed `t`, `text` and `formatError`.                        |

The render share is stable for its registration. Calling an undeclared child or retaining a render method after registration revocation throws. Its TypeScript key union and runtime authority check enforce the same declaration. Root infrastructure uses `declare(name, kind, scope)`; feature parents declare their children in registration options.

A `root` seat receives no scope argument. A `resource` seat requires a surrounding `ScopeProvider` and calls `inject(scopeId)`. An `optional-resource` seat calls `inject(scopeId | undefined)`. With a store, the final injection argument is that model's actions. An explicit `<ScopeProvider id={id}>` establishes an independent target; omission inherits the surrounding target, while explicit `undefined` establishes absence. Nested slots and Factories inherit this scope. Resource-bound views remount when their identity changes. An optional seat born without an identity adopts its first identity without resetting its DOM, then remounts on later target changes. The feature chooses what the resource identity means.

## Selection and failure

A single seat has one cell. Lists use a stable `id` per cell and render in `order`; `only` selects one list cell. Keyed seats use a business `key`, with `entryKey` selecting one key or an ordered candidate list. Lower numeric priority wins a cell, equal priorities conflict, and removing a winner reveals the next survivor. Unrelated ledger changes preserve selected entry and snapshot identity.

A chain registration supplies a pure `select(owner)`. The first non-null result in priority order elects its component and becomes `matched`; all declines render the owner's fallback. A throwing selector is reported and treated as a decline. A render failure in the elected component is isolated without electing a different component. Composer overlay dispatch keeps the original editor mounted while a replacement is visible.

HOC registrations use an ID and optional dispatch key. Exact-key layers replace wildcard layers with the same ID; selected layers nest in ascending order. A failing layer passes through its inner content for that occurrence. Failures in wrapped content propagate to its owner, without blaming a healthy layer. Unrelated dispatch keys preserve the current chain's component instances.

A failing ordinary single/list/keyed contribution abdicates its cell, allowing a healthy lower-priority contribution to render. A cell with no survivor displays an error surface. The owner's normal fallback covers an unoccupied seat. Browser diagnostics identify the failing seat and registrant.

A mounted signal aborts on unmount, registration withdrawal or ancestor revocation. Source subscriptions and imperative controls release their own effects on cleanup. Declaration revocation aborts selected instances before notifying consumers, independently of React's unmount scheduling.

## Factories

`SlotFactoryMap` describes a reusable definition's input and local component props. `registerFactory({ name, scope, slots, children, inject, locale, store }, View)` installs its sole definition. `renderFactorySlot(name, input, { slots })` creates an occurrence; `useFactorySlot(name, Default)` selects a local component once at the Factory root. Pass that selected component to ordinary descendants, including recursive tree rows. Internal recursion does not recursively invoke the Factory.

The occurrence's local choices do not enter the global registration ledger. Both fallback and caller-selected local components receive the Factory's registration shares. Their scope is declared by the Factory; a caller-selected component retains its supplier's Factory-rendering authority and error attribution. Unknown local names and recursive Factory graphs are rejected. A local failure uses its default, and a whole occurrence failure leaves the shared definition and other occurrences available.

A Factory may declare `store: () => model` for exclusive occurrence state. Its constructor and injection remain pure; subscriptions acquire external effects only after commit. Discarding a render therefore retains no external resources. Static store instances remain explicitly shared. Definition disposal revokes every occurrence and owned child declaration.

`settings.section.view` renders the active page in the Settings dialog. `files.tree` is a controlled recursive tree with an occurrence-local accessory choice. Tool records use ordinary keyed views and a plain `ToolCard`; the composer's model menu uses ordinary label/options/pane children.

## Observable and locale injection

Put passive sources implementing `getSnapshot` and `subscribe` in `hooks`. The renderer supplies `useName(selector)`. Put identity-parameterized source functions in `keyedHooks`; they become `useName(key, selector)`. These sources must be safe to obtain during rendering. Do not acquire a lease, start a request, mutate shared state or register an effect in `inject`.

`ResourceProvider.source(address)` creates or retrieves an idle identity-stable source. Its first subscriber acquires work; its final subscriber aborts work and resets the snapshot while retaining the passive source identity. Optional addresses select an idle source. `miniSessions.source(id)` likewise observes the explicitly addressed shared session only while subscribed. Domain commands may retain their own request lifetime through settlement.

Selectors preserve selected snapshot identity when unrelated fields change. Select existing stable pieces rather than creating an equivalent new object per read. Locale revisions renew the translation function identity, so ordinary memoized components update text while retaining drafts and UI state. Features do not create another subscription bridge, renderer root or wrapper binding API.

See the [registry tests](tests/registry.test.ts) and [browser rendering tests](../../../test/browser/rendering.spec.ts) for declaration ownership, dispatch, committed subscriptions, scoped occurrences and error supervision.
