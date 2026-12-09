# React views

Cordis owns composition, service injection, contributions, and plugin resources. Capture the services used by a view at activation and pass narrow data, actions and subscriptions through props or a stable component closure. A component must not receive a Cordis Context or acquire required services during rendering. Tracked Cordis service lookups create new caller-bound proxies; do not use render-time lookups as Hook dependencies. An optional service replacement is observed through its registration lifetime, not inferred from a global selection or a separate cached availability flag. React Context is for interaction within a view subtree.

Register stable function components at activation, never construct component types during render. Cross-plugin markup is composed through declared slots, not undeclared ReactNode-valued service fields. Use named function components and the automatic JSX runtime. Import Hooks and types from `react`. UI Slots alone owns `createRoot` from `react-dom/client`. Render each component in its own DOM subtree. Do not use `createPortal`, mount another React root, or move React-managed nodes between DOM containers. Use native popovers and dialogs in the same DOM tree. Use native elements, shared controls, and CSS classes.

| Prefer                                                          | Avoid                                                      |
| --------------------------------------------------------------- | ---------------------------------------------------------- |
| `useSyncExternalStore(store.subscribe, store.getSnapshot)`      | A state copy synchronized with an Effect                   |
| A value computed from props or a snapshot                       | A second state variable for a derived value                |
| A component key defining an editing or resource lifetime        | Resetting several state variables in an Effect             |
| A selected resource ID                                          | Copying the selected domain object into view state         |
| Calling the owner in an event handler                           | Setting a flag so an Effect can call the owner             |
| A stable key identifying the contribution or resource           | Position, label, or a new key each render                  |
| An Effect that attaches and cleans up an editor or DOM observer | Starting a shared connection or business task in an Effect |
| An editor managing the contents of its own host                 | Two renderers writing to the same DOM subtree              |

Do not maintain revision counters or force-update tokens for view invalidation. Subscribe to actual immutable values, and let component mounting and unmounting delimit interaction lifetimes. Keep protocol sequence numbers and genuine concurrency guards where they express independent domain constraints.

Keep rendering pure and call Hooks unconditionally at the top of components or Hooks. Subscribe to the smallest useful part of a shared snapshot. Keep temporary UI state local. Use memoization only to avoid measured work or preserve an identity required by a consumer. Do not make component correctness depend on a memoization cache. Keep logic readable and use English for names and comments.

See [UI Slots](../../packages/client/ui-slots/README.md) for contribution lifetime and the [SDK](../plugins.md) for the browser runtime contract.
