# UI Slots

UI Slots owns the application's React root, declared composition positions, contribution selection and mounted view lifetimes. It does not own feature state. The root renders after initial Loader composition settles.

## Declarations and contributions

Owners augment `SlotMap` with a slot's `kind`, `scope`, owner `props`, optional `metadata` and optional keyed `keyProps`. The only builtin declaration is `root`. A parent registration's `children` table declares its positions atomically:

```tsx
ctx.miniSlots.register('root', Layout, {
  children: {
    sidebar: { kind: 'single', scope: 'root' },
    main: { kind: 'keyed', scope: 'root' },
  },
});
ctx.miniSlots.register('sidebar', Sidebar, { priority: 10 });
ctx.miniSlots.register('main', Conversation, { key: 'conversation' });
```

Render a position by name with `Slot` from `mini-harness/ui-slots/slot`:

```tsx
function Layout() {
  return <Slot name="main" entryKey="conversation" />;
}
```

The name resolves only within the current parent's or factory's declared children. It never looks up another owner's position in a global registry. Components do not receive or forward render handles. Declarations cannot have competing owners or cycles. Failed child claims leave no partial subtree.

`miniSlots.outlet(name)` is a readonly observable of selected contribution entries for metadata and availability inspection. Inject it as a hook source when navigation needs registered ids, titles or ordering. The source retains its identity while a declaration is absent, returns an empty snapshot during that absence, and publishes restored entries when the owner returns. Admission and recursive withdrawal finish before observers receive their notifications. Observing a name grants no rendering rights and acquires no view resources.

If an entry declares `metadata: M`, every contribution supplies that metadata and selected entries expose it as `M`. Including `undefined` in `M` makes the metadata optional. Each selected entry also exposes its immutable `ownerId` from the nearest real Loader entry at registration; bare Cordis contexts have no owner ID. Consumers associate domain inventory through that provenance, without guessing from contribution names. List occurrences can filter existing entries by stable id with `only="providers"` or `only={['general', 'providers']}`. Filtering preserves the canonical registry order, so section navigation and section contents share the same registered entries.

| Kind     | Selection and identity                                                                                                                                                                                |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `single` | One cell; higher priority replaces the current contribution independently of component identity.                                                                                                      |
| `list`   | One cell per required stable `id`; selected cells render by ascending `order`, then id.                                                                                                               |
| `keyed`  | One cell per required `key`; `entryKey` dispatches it. `keyProps` narrows registration and render props. Optional `keys` closes runtime admission; omit it for an augmentable key domain.             |
| `chain`  | Required `id` and pure `select(owner, snapshot)`; try higher priorities first, then id. The first result other than `undefined` exclusively renders with `matched`.                                   |
| `hoc`    | One cell per `(key, id)`; omitted key matches all dispatches. An exact key replaces the wildcard with the same id. Ascending order is outermost first. Each layer receives the inner `children` once. |

Equal priorities within one cell conflict. Removing an overriding contribution restores the lower contribution. Empty or unmatched single/list/keyed/chain outlets render their explicit `fallback` or nothing. An empty hoc renders its owner children. Each hoc layer guards child consumption after commit: even a wrapper that returns its children twice renders at most one copy. Abandoned renders consume nothing, and StrictMode replay releases and reacquires the committed claim. Rendering adds no DOM wrapper, so inline positions remain valid inside paragraphs. Errors are isolated by the view boundary; a failing hoc layer falls back to the same guarded inner content.

A caller-owned registration may precede its declaration. It remains unmounted until the owner appears. Admission validates the declared kind and key domain. Withdrawing a declaration immediately revokes selected views and recursively withdraws descendant declarations. Foreign registration intents retain no acquired view resources and remain owned by their contributors; they are admitted again if the host returns. Disposing the contributor removes the intent as well. This allows independent plugin activation without YAML ordering or readiness services.

## Scope and reactive chains

A `Slot` inherits its containing scope or accepts an explicit `scope` typed to that position. Root positions use `{ kind: 'root' }`; session positions require `{ kind: 'session', sessionId }`; session-maybe positions accept either. No renderer reads a globally selected session. Changing session identity ends the mounted occurrence, while ordinary owner props preserve it. Aborting an explicit occurrence signal immediately releases its resources and removes its mounted content; unrelated updates cannot reacquire that cancelled occurrence.

A chain can provide `source: Observable<S>` or `(scope, signal) => Observable<S>`. The latter acquires a scoped source after commit for each contribution and occurrence. Its readonly snapshots feed `select(owner, snapshot)`; source changes trigger one central election. Adding or removing unrelated candidates preserves unchanged sources and the selected view's local state. A source may represent pending or failed asynchronous data, and the selector decides whether that state takes over or leaves the owner fallback. No candidate mounts before selection. Acquired sources end with the occurrence or contribution, including hidden candidates. Domain resources and settlement remain with their owners.

## Reusable factories

Owners augment `SlotFactoryMap` with `scope`, `props` and optional `slots` describing local component positions. `registerFactory(name, View, { scope, children, slots })` provides one definition. Each local position supplies `{ scope, component }`, its owner-defined default. The factory's View receives `components.<name>` and supplies that local component's business props.

A consumer calls `miniSlots.factory(name, localOverrides?)` during plugin composition. The result is a reusable React function component. Overrides are partial; omitted positions retain their defaults. Each rendered occurrence has separate state, scope and lifetime, and local components inherit those boundaries. A local component belongs to the occurrence that supplied it; retaining its reference does not authorize rendering it under another occurrence or host. Its originating lifetime also ends when the occurrence or definition disappears. A definition's ordinary named children use the same slot registry and render authorization. Definition removal revokes every occurrence and child declaration. Plain controls remain directly imported React components.

## Observable and locale binding

`miniSlots.bind(inject, namespace)(View)` first infers owner props from the injector's `Observable<P>` parameter, injected props from its return, and locale keys from the namespace. The second call checks the View against those fixed inputs. A named or explicitly typed View cannot turn generated hooks, commands or locale fields into caller-owned props. Annotate the injector's owner when the View consumes owner data or framework scope/signal; a zero-argument injector declares no required owner fields.

The renderer calls `inject(owner, signal)` once after an occurrence commits. `owner` is an `Observable<P>` of committed owner props, and `signal` owns that binding. Callbacks read `owner.getSnapshot()` when invoked. Use the existing `ResourceProvider.follow` when resource descriptors change with owner props; subscribe through the binding lifetime for activation changes. Prop updates do not rerun injection, restart resources or discard local view state. Abandoned renders acquire nothing; injection failure, replacement and unmount release acquired resources.

The injection returns command callbacks and optional `hooks` sources. Each source becomes a typed `useName(selector)` hook. The renderer subscribes only to the selected snapshot, compares with `Object.is`, and caches selection for unchanged source snapshots. The wrapped view receives current committed owner props, injected callbacks, the namespace's `t`, `text(LocalizedText)` and `formatError`. It receives no Context or service. Locale changes update text without replacing occurrences or drafts.

Each prop has one owner. `bind` rejects business owner fields that collide with injected props or locale's `t`, `text`, `formatError`, and `localeRevision`. Injection cannot replace those locale fields or framework `signal` and `scope`. A generated `useName` hook cannot replace an owner field or another injected command. Owner props may include the framework's signal and scope; business data uses its own names, such as `markdown` instead of locale's `text`.

See [registry tests](tests/registry.test.ts) for admission, replacement, atomic declaration failure and recursive lifetime; the [composition fixture](tests/composition.fixture.tsx) runs in the existing browser rendering suite and checks committed resources, independent sessions, chain election, hoc order, default and overridden factory locals, and cleanup.
